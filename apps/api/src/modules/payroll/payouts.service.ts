import { Injectable } from '@nestjs/common';
import {
  PAYROLL_PAYOUT_AUDIT_ACTIONS,
  PAYROLL_RUN_AUDIT_ACTIONS,
  PERMISSIONS,
  type PayrollPayoutRegisterItem,
  type PayrollPayoutResult,
  type PayrollPayoutView,
  type PayrollStatementPayouts,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { D, money } from '../finance/domain/money.js';
import { assertNotSelf } from './own-access.js';
import { derivePayout, paidByStatement } from './payout-status.js';
import { assertAnyPayrollAccess, assertPermission, canSeeAmounts } from './periods.service.js';
import { asDate, dateOnly, mapDbError, parseDecimal } from './settings/settings-common.js';

const P = PERMISSIONS;
type Tx = Prisma.TransactionClient;
type PayoutRow = Prisma.PayrollPayoutGetPayload<object>;

export interface RegisterPayoutInput {
  amount: string;
  paidOn: string;
  method: string;
  reference?: string;
  requestKey: string;
}

export interface ReversePayoutInput {
  reason: string;
  requestKey: string;
}

/** Не позднее «завтра» по UTC: покрывает любую зону сети; будущая дата — не «фактическая операция» (ТЗ 2.3.12). */
function assertNotFuture(paidOn: string) {
  const limit = new Date(Date.now() + 24 * 3600 * 1000).toISOString().slice(0, 10);
  if (paidOn > limit)
    throw AppException.validation([
      {
        field: 'paidOn',
        messages: ['Дата выплаты не может быть в будущем: фиксируется только фактическая операция'],
      },
    ]);
}

function parseDate(raw: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(Date.parse(`${raw}T00:00:00Z`)))
    throw AppException.validation([{ field: 'paidOn', messages: ['Дата в формате ГГГГ-ММ-ДД'] }]);
  return raw;
}

/**
 * Выплаты (ТЗ 2.3.12, 2.3.16; ADR-057). Только по ведомости актуального расчёта УТВЕРЖДЁННОГО периода;
 * утверждение выплат не создаёт. Σ выплат ≤ «К выплате» проверяется под блокировкой ведомости и
 * дублируется триггером БД. Выплата и отмена — отдельные неизменяемые записи; повтор по requestKey
 * возвращает прежний результат. Период становится PAID, когда все ведомости с «К выплате» > 0 покрыты.
 */
@Injectable()
export class PayoutsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async names(ids: string[]) {
    const users = ids.length
      ? await this.prisma.user.findMany({
          where: { id: { in: ids } },
          select: { id: true, fullName: true },
        })
      : [];
    return new Map(users.map((u) => [u.id, u.fullName]));
  }

  view(row: PayoutRow, names: Map<string, string>, reversedIds: Set<string>): PayrollPayoutView {
    return {
      id: row.id,
      statementId: row.statementId,
      kind: row.kind,
      amount: money(row.amount),
      paidOn: dateOnly(row.paidOn),
      method: row.method,
      reference: row.reference,
      reason: row.reason,
      reversesId: row.reversesId,
      reversed: reversedIds.has(row.id),
      authorId: row.authorId,
      authorName: names.get(row.authorId) ?? null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  /** Операции ведомости (старые → новые) с признаком «отменена». */
  async items(db: Prisma.TransactionClient | PrismaService, statementId: string) {
    const rows = await db.payrollPayout.findMany({
      where: { statementId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const reversed = new Set(rows.filter((r) => r.reversesId).map((r) => r.reversesId as string));
    const names = await this.names([...new Set(rows.map((r) => r.authorId))]);
    return rows.map((r) => this.view(r, names, reversed));
  }

  private async loadStatement(statementId: string) {
    const st = await this.prisma.payrollStatement.findUnique({
      where: { id: statementId },
      select: {
        id: true,
        organizationId: true,
        employeeId: true,
        month: true,
        net: true,
        runId: true,
      },
    });
    if (!st) throw AppException.notFound('Ведомость не найдена');
    return st;
  }

  async statementPayouts(
    ctx: AccessContext,
    statementId: string,
  ): Promise<PayrollStatementPayouts> {
    const st = await this.loadStatement(statementId);
    if (!canSeeAmounts(ctx, st.organizationId)) throw AppException.forbidden();
    const items = await this.items(this.prisma, statementId);
    const paid = (await paidByStatement(this.prisma, [statementId])).get(statementId) ?? D(0);
    return { statementId, net: money(st.net), summary: derivePayout(st.net, paid), items };
  }

  /** Реестр выплат периода (операции актуального запуска), фильтры — по сотруднику. */
  async register(
    ctx: AccessContext,
    organizationId: string,
    month: string,
    employeeId?: string,
  ): Promise<PayrollPayoutRegisterItem[]> {
    assertAnyPayrollAccess(ctx, organizationId);
    if (!canSeeAmounts(ctx, organizationId)) throw AppException.forbidden();
    const period = await this.prisma.payrollPeriod.findUnique({
      where: { organizationId_month: { organizationId, month: asDate(month) } },
    });
    if (!period?.currentRunId) return [];
    const rows = await this.prisma.payrollPayout.findMany({
      where: {
        organizationId,
        statement: { runId: period.currentRunId, ...(employeeId ? { employeeId } : {}) },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      include: {
        statement: {
          select: {
            employeeId: true,
            month: true,
            employee: {
              select: { lastName: true, firstName: true, middleName: true, personnelNumber: true },
            },
          },
        },
      },
    });
    const reversed = new Set(rows.filter((r) => r.reversesId).map((r) => r.reversesId as string));
    const names = await this.names([...new Set(rows.map((r) => r.authorId))]);
    return rows.map((r) => ({
      ...this.view(r, names, reversed),
      employeeId: r.statement.employeeId,
      employeeName: [
        r.statement.employee.lastName,
        r.statement.employee.firstName,
        r.statement.employee.middleName,
      ]
        .filter(Boolean)
        .join(' '),
      personnelNumber: r.statement.employee.personnelNumber,
      month: dateOnly(r.statement.month).slice(0, 7),
    }));
  }

  // ------------------------------------------------------------------ запись

  private async lockStatement(tx: Tx, statementId: string) {
    await tx.$queryRaw`SELECT id FROM payroll_statements WHERE id = ${statementId}::uuid FOR UPDATE`;
  }

  /**
   * Период ведомости должен быть утверждён, а ведомость — из актуального запуска. Строка периода
   * блокируется (порядок везде: ведомость → период), чтобы выплата/отмена по одной ведомости и
   * закрытие периода (APPROVED → PAID) по другой не пересекались: иначе отмена могла бы зафиксироваться
   * после того, как параллельная выплата закрыла период.
   */
  private async assertOpenForPayouts(tx: Tx, st: { id: string; runId: string }, reversal: boolean) {
    const run = await tx.payrollRun.findUniqueOrThrow({
      where: { id: st.runId },
      select: { periodId: true },
    });
    await tx.$queryRaw`SELECT id FROM payroll_periods WHERE id = ${run.periodId}::uuid FOR UPDATE`;
    const period = await tx.payrollPeriod.findUniqueOrThrow({ where: { id: run.periodId } });
    if (period.currentRunId !== st.runId)
      throw AppException.conflictCode(
        'PAYROLL_PAYOUT_NOT_ALLOWED',
        'Ведомость не относится к актуальному расчёту периода',
      );
    if (period.status === 'PAID')
      throw AppException.conflictCode(
        'PAYROLL_PAYOUT_NOT_ALLOWED',
        reversal
          ? 'Период полностью выплачен: отмена выплат после закрытия периода не предусмотрена'
          : 'Период полностью выплачен',
      );
    if (period.status !== 'APPROVED')
      throw AppException.conflictCode(
        'PAYROLL_PAYOUT_NOT_ALLOWED',
        'Выплаты принимаются только по утверждённому периоду',
      );
    return period;
  }

  /** Повтор по requestKey: тот же запрос → прежний результат; иной → 409. */
  private async replay(
    ctx: AccessContext,
    requestKey: string,
    matches: (row: PayoutRow) => boolean,
    expectedKind: 'PAYOUT' | 'REVERSAL',
  ): Promise<PayrollPayoutResult | null> {
    const prior = await this.prisma.payrollPayout.findUnique({ where: { requestKey } });
    if (!prior) return null;
    if (prior.kind !== expectedKind || !matches(prior))
      throw AppException.conflictCode(
        'IDEMPOTENCY_KEY_REUSED',
        'Ключ запроса уже использован для другой операции',
      );
    assertPermission(ctx, P.PAYROLL_PAYOUTS_MANAGE, prior.organizationId);
    return this.result(prior.id, true);
  }

  private async result(payoutId: string, reused: boolean): Promise<PayrollPayoutResult> {
    const row = await this.prisma.payrollPayout.findUniqueOrThrow({
      where: { id: payoutId },
      include: { statement: { select: { net: true, runId: true } } },
    });
    const items = await this.items(this.prisma, row.statementId);
    const paid =
      (await paidByStatement(this.prisma, [row.statementId])).get(row.statementId) ?? D(0);
    const period = await this.prisma.payrollRun.findUniqueOrThrow({
      where: { id: row.statement.runId },
      select: { period: { select: { status: true } } },
    });
    return {
      payout: items.find((i) => i.id === payoutId)!,
      statement: {
        statementId: row.statementId,
        net: money(row.statement.net),
        summary: derivePayout(row.statement.net, paid),
        items,
      },
      periodStatus: period.period.status,
      reused,
    };
  }

  async registerPayout(
    ctx: AccessContext,
    user: RequestUser,
    statementId: string,
    dto: RegisterPayoutInput,
    client: ClientInfo,
  ): Promise<PayrollPayoutResult> {
    const st = await this.loadStatement(statementId);
    assertPermission(ctx, P.PAYROLL_PAYOUTS_MANAGE, st.organizationId);
    await assertNotSelf(this.prisma, user.id, st.employeeId);
    const amount = parseDecimal(dto.amount, 'money', 'amount');
    if (amount.lte(0))
      throw AppException.validation([
        { field: 'amount', messages: ['Сумма должна быть больше нуля'] },
      ]);
    const paidOn = parseDate(dto.paidOn);
    assertNotFuture(paidOn);
    const method = dto.method.trim();
    if (!method)
      throw AppException.validation([{ field: 'method', messages: ['Укажите способ выплаты'] }]);
    const reference = dto.reference?.trim() || null;
    const sameRequest = (r: PayoutRow) =>
      r.statementId === statementId &&
      r.amount.equals(amount) &&
      dateOnly(r.paidOn) === paidOn &&
      r.method === method &&
      (r.reference ?? null) === reference;
    const prior = await this.replay(ctx, dto.requestKey, sameRequest, 'PAYOUT');
    if (prior) return prior;
    try {
      const id = await this.prisma.$transaction(
        async (tx) => {
          await this.lockStatement(tx, statementId);
          const again = await tx.payrollPayout.findUnique({
            where: { requestKey: dto.requestKey },
          });
          if (again) return { id: again.id, replay: true };
          const period = await this.assertOpenForPayouts(tx, st, false);
          const fresh = await tx.payrollStatement.findUniqueOrThrow({ where: { id: statementId } });
          const paid = (await paidByStatement(tx, [statementId])).get(statementId) ?? D(0);
          if (fresh.net.lte(0))
            throw AppException.conflictCode(
              'PAYROLL_PAYOUT_LIMIT_EXCEEDED',
              'По ведомости нечего выплачивать: «К выплате» не больше нуля',
            );
          if (paid.add(amount).gt(fresh.net))
            throw AppException.conflictCode(
              'PAYROLL_PAYOUT_LIMIT_EXCEEDED',
              `Сумма выплат не может превышать «К выплате»: осталось ${money(fresh.net.sub(paid))}`,
            );
          const row = await tx.payrollPayout.create({
            data: {
              organizationId: st.organizationId,
              statementId,
              kind: 'PAYOUT',
              amount,
              paidOn: asDate(paidOn),
              method,
              reference,
              requestKey: dto.requestKey,
              authorId: user.id,
            },
          });
          await this.audit.record(
            {
              actorUserId: user.id,
              action: PAYROLL_PAYOUT_AUDIT_ACTIONS.PAYOUT_REGISTERED,
              entityType: 'PayrollPayout',
              entityId: row.id,
              organizationId: st.organizationId,
              data: {
                statementId,
                employeeId: st.employeeId,
                month: dateOnly(st.month),
                amount: money(amount),
                paidOn,
                method,
              },
              client,
            },
            tx,
          );
          await this.closePeriodIfPaid(tx, period.id, st.organizationId, user, client);
          return { id: row.id, replay: false };
        },
        { timeout: 30_000 },
      );
      if (id.replay) return (await this.replay(ctx, dto.requestKey, sameRequest, 'PAYOUT'))!;
      return this.result(id.id, false);
    } catch (e) {
      if (e instanceof AppException) throw e;
      if ((e as { code?: string })?.code === 'P2002') {
        const raced = await this.replay(ctx, dto.requestKey, sameRequest, 'PAYOUT');
        if (raced) return raced;
      }
      return mapDbError(e);
    }
  }

  async reversePayout(
    ctx: AccessContext,
    user: RequestUser,
    statementId: string,
    payoutId: string,
    dto: ReversePayoutInput,
    client: ClientInfo,
  ): Promise<PayrollPayoutResult> {
    const st = await this.loadStatement(statementId);
    assertPermission(ctx, P.PAYROLL_PAYOUTS_MANAGE, st.organizationId);
    await assertNotSelf(this.prisma, user.id, st.employeeId);
    const reason = dto.reason.trim();
    if (!reason)
      throw AppException.validation([{ field: 'reason', messages: ['Укажите причину отмены'] }]);
    const sameRequest = (r: PayoutRow) =>
      r.statementId === statementId && r.reversesId === payoutId;
    const prior = await this.replay(ctx, dto.requestKey, sameRequest, 'REVERSAL');
    if (prior) return prior;
    try {
      const out = await this.prisma.$transaction(
        async (tx) => {
          await this.lockStatement(tx, statementId);
          const again = await tx.payrollPayout.findUnique({
            where: { requestKey: dto.requestKey },
          });
          if (again) return { id: again.id, replay: true };
          await this.assertOpenForPayouts(tx, st, true);
          const original = await tx.payrollPayout.findFirst({
            where: { id: payoutId, statementId },
          });
          if (!original || original.kind !== 'PAYOUT')
            throw AppException.notFound('Выплата не найдена');
          if (await tx.payrollPayout.findUnique({ where: { reversesId: payoutId } }))
            throw AppException.conflictCode('PAYROLL_PAYOUT_NOT_ALLOWED', 'Выплата уже отменена');
          const today = new Date().toISOString().slice(0, 10);
          const row = await tx.payrollPayout.create({
            data: {
              organizationId: st.organizationId,
              statementId,
              kind: 'REVERSAL',
              amount: original.amount.neg(),
              paidOn: asDate(today),
              method: original.method,
              reference: original.reference,
              reason,
              reversesId: original.id,
              requestKey: dto.requestKey,
              authorId: user.id,
            },
          });
          await this.audit.record(
            {
              actorUserId: user.id,
              action: PAYROLL_PAYOUT_AUDIT_ACTIONS.PAYOUT_REVERSED,
              entityType: 'PayrollPayout',
              entityId: row.id,
              organizationId: st.organizationId,
              data: {
                statementId,
                employeeId: st.employeeId,
                month: dateOnly(st.month),
                reversesId: original.id,
                amount: money(original.amount),
                reason,
              },
              client,
            },
            tx,
          );
          return { id: row.id, replay: false };
        },
        { timeout: 30_000 },
      );
      if (out.replay) return (await this.replay(ctx, dto.requestKey, sameRequest, 'REVERSAL'))!;
      return this.result(out.id, false);
    } catch (e) {
      if (e instanceof AppException) throw e;
      if ((e as { code?: string })?.code === 'P2002') {
        const raced = await this.replay(ctx, dto.requestKey, sameRequest, 'REVERSAL');
        if (raced) return raced;
        throw AppException.conflictCode('PAYROLL_PAYOUT_NOT_ALLOWED', 'Выплата уже отменена');
      }
      return mapDbError(e);
    }
  }

  /**
   * APPROVED → PAID, когда все ведомости актуального запуска с «К выплате» > 0 покрыты (ТЗ 2.3.16:
   * «Выплачено» — по подтверждённым операциям). Строка периода блокируется после блокировки ведомости
   * (порядок везде: ведомость → период), параллельные выплаты по разным ведомостям не пропускают переход.
   */
  private async closePeriodIfPaid(
    tx: Tx,
    periodId: string,
    organizationId: string,
    user: RequestUser,
    client: ClientInfo,
  ) {
    await tx.$queryRaw`SELECT id FROM payroll_periods WHERE id = ${periodId}::uuid FOR UPDATE`;
    const period = await tx.payrollPeriod.findUniqueOrThrow({ where: { id: periodId } });
    if (period.status !== 'APPROVED' || !period.currentRunId) return;
    const statements = await tx.payrollStatement.findMany({
      where: { runId: period.currentRunId },
      select: { id: true, net: true },
    });
    const paid = await paidByStatement(
      tx,
      statements.map((s) => s.id),
    );
    const open = statements.some((s) => s.net.gt(0) && (paid.get(s.id) ?? D(0)).lt(s.net));
    if (open) return;
    const now = new Date();
    await tx.payrollPeriod.update({
      where: { id: periodId },
      data: { status: 'PAID', paidAt: now, paidById: user.id },
    });
    await tx.payrollPeriodEvent.create({
      data: {
        organizationId,
        periodId,
        action: 'PAID',
        fromStatus: 'APPROVED',
        toStatus: 'PAID',
        runId: period.currentRunId,
        authorId: user.id,
      },
    });
    await this.audit.record(
      {
        actorUserId: user.id,
        action: PAYROLL_RUN_AUDIT_ACTIONS.PERIOD_PAID,
        entityType: 'PayrollPeriod',
        entityId: periodId,
        organizationId,
        before: { status: 'APPROVED' },
        after: { status: 'PAID' },
        data: { month: dateOnly(period.month), runId: period.currentRunId },
        client,
      },
      tx,
    );
  }
}
