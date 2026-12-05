import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { AdjustmentKind } from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo } from '../../common/http/request-context.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { AuditService } from '../audit/audit.service.js';
import { allocate, type OpenCharge } from './domain/billing.js';
import { Decimal, ZERO, minD, money } from './domain/money.js';
import { FinanceCore, asDate, currentMonth, dateOnly } from './finance-core.js';

type Tx = Prisma.TransactionClient;

export interface AdjustmentRequest {
  chargeId: string;
  kind: AdjustmentKind;
  /** Со знаком: отрицательная уменьшает начисление. */
  amount: Decimal;
  reason: string;
  sourceKey: string;
  userId: string | null;
  recalculationId?: string | null;
  taskId?: string | null;
  client?: ClientInfo;
  auditAction: string;
  auditData?: Record<string, unknown>;
}

/**
 * Операции журнала, общие для сервисов модуля. Вызываются внутри транзакции после блокировки
 * ребёнка (`FinanceCore.lockChild`). Исходные записи не изменяются: корректировка — новая строка,
 * изменение распределения — отзыв строк с причиной и новые строки.
 */
@Injectable()
export class FinanceOps {
  constructor(
    private readonly core: FinanceCore,
    private readonly audit: AuditService,
  ) {}

  /**
   * Корректировка начисления (перерасчёт, исправление, списание). Проводится в текущем открытом
   * периоде; если исходный период закрыт — помечается как корректировка прошлого периода (ТЗ 2.2.4).
   * Если после уменьшения распределено больше нового итога — излишек возвращается на лицевой счёт
   * (отзыв распределений с причиной), двойного зачёта нет.
   */
  async postAdjustment(tx: Tx, req: AdjustmentRequest) {
    const existing = await tx.chargeAdjustment.findUnique({ where: { sourceKey: req.sourceKey } });
    if (existing) throw AppException.conflict('Корректировка по этому основанию уже проведена');
    if (req.amount.eq(0))
      throw AppException.badRequest('Сумма корректировки не может быть нулевой');
    const [state] = await this.core.chargeStates(tx, { id: req.chargeId });
    if (!state) throw AppException.notFound('Начисление не найдено');
    const netAfter = state.net.add(req.amount);
    if (netAfter.lt(0))
      throw AppException.badRequest(
        `Уменьшение больше итога начисления (итог ${money(state.net)} ₸)`,
      );
    let released = ZERO;
    if (state.paid.gt(netAfter)) {
      released = await this.trimAllocations(
        tx,
        req.chargeId,
        state.paid.sub(netAfter),
        `${req.reason} — излишек оплаты возвращён на лицевой счёт`,
        req.userId,
      );
    }
    const priorPeriod = await this.core.isClosed(state.organizationId, state.period, tx);
    const row = await tx.chargeAdjustment.create({
      data: {
        organizationId: state.organizationId,
        branchId: state.branchId,
        childId: state.childId,
        chargeId: state.id,
        kind: req.kind,
        amount: req.amount,
        netBefore: state.net,
        netAfter,
        reason: req.reason,
        postingPeriod: asDate(currentMonth()),
        priorPeriod,
        recalculationId: req.recalculationId ?? null,
        taskId: req.taskId ?? null,
        sourceKey: req.sourceKey,
        createdById: req.userId,
      },
    });
    await this.audit.record(
      {
        actorUserId: req.userId,
        action: req.auditAction,
        entityType: 'Charge',
        entityId: state.id,
        organizationId: state.organizationId,
        branchId: state.branchId,
        data: {
          adjustmentId: row.id,
          number: row.number,
          kind: req.kind,
          amount: money(req.amount),
          netBefore: money(state.net),
          netAfter: money(netAfter),
          releasedToBalance: money(released),
          priorPeriod,
          reason: req.reason,
          ...req.auditData,
        },
        client: req.client,
      },
      tx,
    );
    return { adjustment: row, state, netAfter, released };
  }

  /** Отзывает распределения начисления (сначала самые поздние) на сумму `excess`. */
  private async trimAllocations(
    tx: Tx,
    chargeId: string,
    excess: Decimal,
    reason: string,
    userId: string | null,
  ) {
    const rows = await tx.paymentAllocation.findMany({
      where: { chargeId, revokedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    const operationId = randomUUID();
    const now = new Date();
    let left = excess;
    for (const a of rows) {
      if (left.lte(0)) break;
      const cut = minD(left, a.amount);
      await tx.paymentAllocation.update({
        where: { id: a.id },
        data: {
          revokedAt: now,
          revokedById: userId,
          revokeReason: reason,
          revokeOperationId: operationId,
        },
      });
      const keep = a.amount.sub(cut);
      if (keep.gt(0))
        await tx.paymentAllocation.create({
          data: {
            organizationId: a.organizationId,
            childId: a.childId,
            chargeId: a.chargeId,
            paymentId: a.paymentId,
            source: a.source,
            amount: keep,
            explicit: a.explicit,
            operationId,
            createdById: userId,
          },
        });
      left = left.sub(cut);
    }
    return excess.sub(left);
  }

  /** Открытые начисления ребёнка для распределения. */
  async openCharges(tx: Tx, childId: string): Promise<OpenCharge[]> {
    const states = await this.core.chargeStates(tx, { childId });
    return states
      .filter((s) => s.remaining.gt(0))
      .map((s) => ({
        id: s.id,
        number: s.number,
        period: s.period,
        accrualDate: s.accrualDate,
        primary: s.primary,
        remaining: s.remaining,
      }));
  }

  /**
   * Распределяет сумму по открытым начислениям ребёнка (ТЗ 2.2.10). `source = BALANCE` — зачёт
   * остатка лицевого счёта; проверка доступного остатка — у вызывающего.
   */
  async allocateAmount(
    tx: Tx,
    input: {
      organizationId: string;
      childId: string;
      amount: Decimal;
      paymentId: string | null;
      source: 'PAYMENT' | 'BALANCE';
      explicitChargeIds?: readonly string[];
      /** Ограничить распределение указанными начислениями (зачёт на новую услугу). */
      onlyChargeIds?: readonly string[];
      userId: string | null;
    },
  ) {
    let open = await this.openCharges(tx, input.childId);
    if (input.onlyChargeIds) {
      const only = new Set(input.onlyChargeIds);
      open = open.filter((c) => only.has(c.id));
    }
    let result: ReturnType<typeof allocate>;
    try {
      result = allocate(input.amount, open, input.explicitChargeIds ?? []);
    } catch (error) {
      throw AppException.badRequest((error as Error).message);
    }
    const operationId = randomUUID();
    if (result.lines.length)
      await tx.paymentAllocation.createMany({
        data: result.lines.map((l) => ({
          organizationId: input.organizationId,
          childId: input.childId,
          chargeId: l.chargeId,
          paymentId: input.paymentId,
          source: input.source,
          amount: l.amount,
          explicit: l.explicit,
          operationId,
          createdById: input.userId,
        })),
      });
    return { operationId, lines: result.lines, rest: result.rest, open };
  }
}

export { dateOnly };
