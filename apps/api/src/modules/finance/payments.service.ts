import { createHash, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  type AllocationPreview,
  type PaymentDetail,
  type PaymentWarning,
  type PaymentListResponse,
  type PaymentQuery,
  type PaymentView,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import type { UploadedFileLike } from '../children-parents/shared/file-validation.js';
import { ChargesService, allocationView } from './charges.service.js';
import { allocate } from './domain/billing.js';
import { Decimal, ZERO, money, parseMoney } from './domain/money.js';
import { FinanceCore, asDate, childView, dateOnly, person, today, ym } from './finance-core.js';
import { FinanceFiles } from './finance-files.js';
import { FinanceOps } from './finance-ops.js';
import { PartialFirstMonthService } from './partial-first-month.service.js';

const PAYMENT_INCLUDE = {
  child: { select: { id: true, lastName: true, firstName: true, middleName: true, code: true } },
  branch: { select: { id: true, name: true } },
  method: { select: { id: true, name: true, channel: true } },
  receipt: { select: { id: true, originalName: true } },
  seller: person,
  createdBy: person,
  allocations: {
    include: {
      payment: { select: { number: true } },
      createdBy: person,
      revokedBy: person,
      charge: { select: { number: true, period: true } },
    },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.PaymentInclude;

type PaymentRow = Prisma.PaymentGetPayload<{ include: typeof PAYMENT_INCLUDE }>;

export interface PaymentCreateInput {
  childId: string;
  branchId?: string | null;
  amount: string;
  methodId: string;
  paidOn: string;
  purpose?: string | null;
  comment?: string | null;
  sellerId?: string | null;
  chargeIds?: string[];
  /** Запрос учёта «Проверка оплаты», из которого проводится оплата (Замечания 1.9). */
  taskId?: string | null;
  requestKey: string;
  /** Ф8: номер чека/перевода; обязателен, если у способа оплаты requiresReference. */
  externalReference?: string | null;
}

export const MAX_EXTERNAL_REFERENCE = 100;

/**
 * Ф8: номер чека/перевода. Обязательность определяется способом оплаты (справочник организации).
 * Уникальность не требуется (Q-FB17-13): повтор даёт только предупреждение.
 */
export function normalizeReference(
  method: { name: string; requiresReference: boolean },
  raw: string | null | undefined,
): string | null {
  const reference = raw?.trim() || null;
  if (reference && reference.length > MAX_EXTERNAL_REFERENCE)
    throw AppException.validation([
      {
        field: 'externalReference',
        messages: [`Номер не длиннее ${MAX_EXTERNAL_REFERENCE} символов`],
      },
    ]);
  if (!reference && method.requiresReference)
    throw AppException.validation([
      {
        field: 'externalReference',
        messages: [`Для способа «${method.name}» укажите номер чека или перевода`],
      },
    ]);
  return reference;
}

/**
 * Оплаты (ТЗ 2.2.8–2.2.10). Ручная оплата проводится сразу и сразу уменьшает долг (ТЗ 2.2.9,
 * Google Docs): этапа подтверждения нет. Автор — вошедший пользователь, не выбирается.
 */
@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly core: FinanceCore,
    private readonly ops: FinanceOps,
    private readonly files: FinanceFiles,
    private readonly audit: AuditService,
    private readonly charges: ChargesService,
    private readonly partialFirst: PartialFirstMonthService,
  ) {}

  /** Предпросмотр распределения до сохранения (сервер считает тем же алгоритмом). */
  async preview(
    ctx: AccessContext,
    dto: { childId: string; amount: string; chargeIds?: string[] },
  ): Promise<AllocationPreview> {
    await this.core.childInScope(ctx, PERMISSIONS.FINANCE_READ, dto.childId);
    const amount = this.parse(dto.amount);
    const states = await this.core.chargeStates(this.prisma, { childId: dto.childId });
    const open = states
      .filter((s) => s.remaining.gt(0))
      .map((s) => ({ ...s, remaining: s.remaining }));
    let r: ReturnType<typeof allocate>;
    try {
      r = allocate(amount, open, dto.chargeIds ?? []);
    } catch (error) {
      throw AppException.badRequest((error as Error).message);
    }
    const titles = await this.chargeTitles(r.lines.map((l) => l.chargeId));
    const debt = open.reduce((a, c) => a.add(c.remaining), ZERO);
    const allocated = r.lines.reduce((a, l) => a.add(l.amount), ZERO);
    return {
      lines: r.lines.map((l) => {
        const s = states.find((x) => x.id === l.chargeId)!;
        return {
          chargeId: l.chargeId,
          chargeNumber: s.number,
          period: ym(s.period),
          title: titles.get(l.chargeId) ?? '',
          amount: money(l.amount),
        };
      }),
      toBalance: money(r.rest),
      debtBefore: money(debt),
      debtAfter: money(debt.sub(allocated)),
    };
  }

  async create(
    ctx: AccessContext,
    user: RequestUser,
    dto: PaymentCreateInput,
    file: UploadedFileLike | undefined,
    client: ClientInfo,
  ): Promise<PaymentDetail & { duplicate: boolean; warnings: PaymentWarning[] }> {
    const requestKey = dto.requestKey?.trim();
    if (!requestKey) throw AppException.badRequest('Нет ключа повтора формы');
    const fingerprint = this.fingerprint(dto);
    const repeat = await this.prisma.payment.findUnique({
      where: { requestKey },
      select: { id: true },
    });
    if (repeat) return this.replay(ctx, repeat.id, fingerprint);

    const child = await this.core.childInScope(
      ctx,
      PERMISSIONS.FINANCE_PAYMENTS_CREATE,
      dto.childId,
    );
    const branchId = this.pickBranch(ctx, child, dto.branchId ?? null);
    const amount = this.parse(dto.amount);
    const paidOn = dto.paidOn;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn) || paidOn > today())
      throw AppException.validation([
        { field: 'paidOn', messages: ['Дата оплаты не может быть в будущем'] },
      ]);
    await this.core.assertOpen(child.organizationId, paidOn);
    const method = await this.prisma.paymentMethod.findUnique({ where: { id: dto.methodId } });
    if (!method || method.organizationId !== child.organizationId)
      throw AppException.validation([{ field: 'methodId', messages: ['Способ оплаты не найден'] }]);
    if (method.status !== 'ACTIVE')
      throw AppException.validation([{ field: 'methodId', messages: ['Способ оплаты в архиве'] }]);
    const reference = normalizeReference(method, dto.externalReference);
    if (dto.sellerId) {
      const seller = await this.prisma.user.findUnique({
        where: { id: dto.sellerId },
        select: { id: true },
      });
      if (!seller)
        throw AppException.validation([{ field: 'sellerId', messages: ['Продавец не найден'] }]);
    }

    const upload = await this.files.prepare(
      file,
      { organizationId: child.organizationId, branchId },
      'payment-receipts',
    );
    try {
      const outcome = await this.prisma.$transaction(async (tx) => {
        await this.core.lockChild(tx, child.id);
        const again = await tx.payment.findUnique({ where: { requestKey }, select: { id: true } });
        if (again) {
          await this.assertSameRequest(again.id, fingerprint, tx);
          return { id: again.id, duplicate: true };
        }
        const task = dto.taskId
          ? await this.charges.linkableTask(tx, dto.taskId, child.id, 'PAYMENT', ['PAYMENT_CHECK'])
          : null;
        const receiptFileId = upload
          ? await this.files.record(tx, upload, child.organizationId, 'payment-receipt', user.id)
          : null;
        const payment = await tx.payment.create({
          data: {
            organizationId: child.organizationId,
            branchId,
            childId: child.id,
            methodId: method.id,
            amount,
            paidOn: asDate(paidOn),
            purpose: dto.purpose?.trim() || null,
            comment: dto.comment?.trim() || null,
            source: 'MANUAL',
            receiptFileId,
            sellerId: dto.sellerId ?? null,
            requestKey,
            requestFingerprint: fingerprint,
            externalReference: reference,
            createdById: user.id,
          },
        });
        const alloc = await this.ops.allocateAmount(tx, {
          organizationId: child.organizationId,
          childId: child.id,
          amount,
          paymentId: payment.id,
          source: 'PAYMENT',
          explicitChargeIds: dto.chargeIds ?? [],
          userId: user.id,
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'finance.payment_created',
            entityType: 'Payment',
            entityId: payment.id,
            organizationId: child.organizationId,
            branchId,
            data: {
              number: payment.number,
              childId: child.id,
              amount: money(amount),
              method: method.name,
              paidOn,
              allocated: alloc.lines.map((l) => ({
                chargeId: l.chargeId,
                amount: money(l.amount),
                explicit: l.explicit,
              })),
              toBalance: money(alloc.rest),
              receipt: Boolean(receiptFileId),
              taskId: task?.id ?? null,
              // Номер чека/перевода — не персональные данные, но и не секрет: сохраняется для сверки (Ф8).
              externalReference: reference,
            },
            client,
          },
          tx,
        );
        // Операция проведена из запроса учёта: задача закрывается в той же транзакции (ТЗ 2.1.29).
        if (task) await this.charges.completeTask(tx, task.id, task.status, payment.id, user.id);
        // Ф2 (ADR-085): оплата полностью покрыла первое начисление — перерасчёт неполного месяца.
        await this.partialFirst.afterAllocation(
          tx,
          alloc.lines.map((l) => l.chargeId),
          user.id,
        );
        return { id: payment.id, duplicate: false };
      });
      if (outcome.duplicate) return this.replay(ctx, outcome.id, fingerprint);
      const id = outcome.id;
      return {
        ...(await this.detail(ctx, id)),
        duplicate: false,
        warnings: await this.referenceWarnings(ctx, child.organizationId, method, reference, id),
      };
    } catch (error) {
      await this.files.discard(upload);
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const existing = await this.prisma.payment.findUnique({
          where: { requestKey },
          select: { id: true },
        });
        if (existing) return this.replay(ctx, existing.id, fingerprint);
      }
      throw error;
    }
  }

  /** Отпечаток значимых параметров оплаты: ребёнок, сумма, способ, выбранные начисления. */
  private fingerprint(dto: PaymentCreateInput): string {
    const amount = this.parse(dto.amount).toFixed(2);
    const charges = [...new Set(dto.chargeIds ?? [])].sort();
    return createHash('sha256')
      .update(JSON.stringify([dto.childId, amount, dto.methodId, charges]))
      .digest('hex');
  }

  /** Повтор: сначала доступ к записи (ничего не раскрываем чужому), затем сверка параметров. */
  private async replay(ctx: AccessContext, id: string, fingerprint: string) {
    const detail = await this.detail(ctx, id);
    await this.assertSameRequest(id, fingerprint, this.prisma);
    return { ...detail, duplicate: true, warnings: [] as PaymentWarning[] };
  }

  /** Тот же ключ с другими параметрами — 409. У прежних записей отпечатка нет: проверка пропускается. */
  private async assertSameRequest(
    id: string,
    fingerprint: string,
    db: Pick<PrismaService, 'payment'> | Prisma.TransactionClient,
  ) {
    const stored = await db.payment.findUnique({
      where: { id },
      select: { requestFingerprint: true },
    });
    if (stored?.requestFingerprint && stored.requestFingerprint !== fingerprint)
      throw AppException.conflictCode(
        'IDEMPOTENCY_KEY_REUSED',
        'Ключ повтора формы уже использован с другими параметрами оплаты',
      );
  }

  /**
   * Ф8: тот же номер у того же способа в организации — не блокирует (Q-FB17-13), но возвращается
   * предупреждением. Это не сверка с банком: интеграции с Kaspi нет.
   */
  private async referenceWarnings(
    ctx: AccessContext,
    organizationId: string,
    method: { id: string; name: string },
    reference: string | null,
    selfId: string,
  ): Promise<PaymentWarning[]> {
    if (!reference) return [];
    // Только оплаты в области finance.read вызывающего: чужие филиалы не раскрываются ни id, ни числом.
    const scope = ctx.scopeFilter(PERMISSIONS.FINANCE_READ);
    if (scope.kind === 'none') return [];
    const same = await this.prisma.payment.findMany({
      where: {
        ...(scope.kind === 'scoped'
          ? {
              OR: [
                { organizationId: { in: scope.organizationIds } },
                { branchId: { in: scope.branchIds } },
              ],
            }
          : {}),
        organizationId,
        methodId: method.id,
        externalReference: { equals: reference, mode: 'insensitive' },
        id: { not: selfId },
      },
      select: { id: true },
      take: 20,
    });
    return same.length
      ? [
          {
            code: 'DUPLICATE_REFERENCE',
            message: `Номер «${reference}» уже указан в ${same.length} оплат(е/ах) вашей области доступа (способ «${method.name}»). Проверьте, что это не повторный ввод.`,
            paymentIds: same.map((p) => p.id),
          },
        ]
      : [];
  }

  async list(ctx: AccessContext, q: PaymentQuery): Promise<PaymentListResponse> {
    const scope = this.core.scopeSql(ctx, PERMISSIONS.FINANCE_READ, 'p');
    if (!scope) throw AppException.forbidden();
    const page = Math.max(1, q.page ?? 1);
    const pageSize = Math.min(200, Math.max(1, q.pageSize ?? 50));
    const where: Prisma.Sql[] = [scope, this.core.searchClause(q.search, 'ch')];
    if (q.branchId) where.push(Prisma.sql`p.branch_id = ${q.branchId}::uuid`);
    if (q.childId) where.push(Prisma.sql`p.child_id = ${q.childId}::uuid`);
    if (q.methodId) where.push(Prisma.sql`p.method_id = ${q.methodId}::uuid`);
    if (q.from) where.push(Prisma.sql`p.paid_on >= ${q.from}::date`);
    if (q.to) where.push(Prisma.sql`p.paid_on <= ${q.to}::date`);
    if (q.authorId) where.push(Prisma.sql`p.created_by_id = ${q.authorId}::uuid`);
    if (q.source) where.push(Prisma.sql`p.source = ${q.source}::payment_source`);
    if (q.category || q.directionId) {
      // Оплата относится к категории/направлению через начисления, по которым она распределена.
      const parts: Prisma.Sql[] = [];
      if (q.category) parts.push(Prisma.sql`c.category = ${q.category}::tariff_category`);
      if (q.directionId) parts.push(Prisma.sql`t.direction_id = ${q.directionId}::uuid`);
      where.push(Prisma.sql`EXISTS (SELECT 1 FROM payment_allocations a JOIN charges c ON c.id = a.charge_id
        JOIN tariffs t ON t.id = c.tariff_id WHERE a.payment_id = p.id AND a.revoked_at IS NULL AND ${Prisma.join(parts, ' AND ')})`);
    }
    const rows = await this.prisma.$queryRaw<
      { id: string; total: bigint; t_amount: Prisma.Decimal }[]
    >`
      SELECT p.id, COUNT(*) OVER () AS total, SUM(p.amount) OVER () AS t_amount
      FROM payments p JOIN children ch ON ch.id = p.child_id
      WHERE ${Prisma.join(where, ' AND ')}
      ORDER BY p.paid_on DESC, p.created_at DESC
      LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`;
    const full = await this.prisma.payment.findMany({
      where: { id: { in: rows.map((r) => r.id) } },
      include: PAYMENT_INCLUDE,
    });
    const byId = new Map(full.map((p) => [p.id, p]));
    return {
      items: rows.map((r) => this.view(byId.get(r.id)!)),
      total: rows[0] ? Number(rows[0].total) : 0,
      page,
      pageSize,
      totals: { amount: money(rows[0]?.t_amount ?? 0) },
    };
  }

  async detail(ctx: AccessContext, id: string): Promise<PaymentDetail> {
    const p = await this.prisma.payment.findUnique({ where: { id }, include: PAYMENT_INCLUDE });
    if (!p) throw AppException.notFound('Оплата не найдена');
    this.core.assertResource(ctx, PERMISSIONS.FINANCE_READ, p);
    return {
      ...this.view(p),
      allocations: p.allocations.map((a) =>
        allocationView(a, a.charge.number, ym(a.charge.period)),
      ),
    };
  }

  /**
   * Изменение распределения уполномоченным сотрудником (ТЗ 2.2.10): причина обязательна, прежние
   * строки отзываются и остаются в журнале, остаток — на лицевой счёт; двойной зачёт исключён
   * блокировкой ребёнка, проверкой сумм и отложенной проверкой в БД.
   */
  async reallocate(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: { reason: string; lines: { chargeId: string; amount: string }[]; expectedVersion: string },
    client: ClientInfo,
  ) {
    const payment = await this.prisma.payment.findUnique({ where: { id } });
    if (!payment) throw AppException.notFound('Оплата не найдена');
    this.core.assertResource(ctx, PERMISSIONS.FINANCE_PAYMENTS_REALLOCATE, payment);
    const reason = dto.reason?.trim();
    if (!reason)
      throw AppException.validation([{ field: 'reason', messages: ['Укажите причину изменения'] }]);
    const lines = dto.lines.map((l) => ({ chargeId: l.chargeId, amount: this.parse(l.amount) }));
    if (new Set(lines.map((l) => l.chargeId)).size !== lines.length)
      throw AppException.badRequest('Начисление указано несколько раз');
    const total = lines.reduce((a, l) => a.add(l.amount), ZERO);
    if (total.gt(payment.amount))
      throw AppException.badRequest(
        `Распределено больше суммы оплаты (${money(payment.amount)} ₸)`,
      );

    await this.prisma.$transaction(async (tx) => {
      await this.core.lockChild(tx, payment.childId);
      const version = await this.core.accountVersion(tx, payment.childId);
      if (version !== dto.expectedVersion)
        throw AppException.conflict('Лицевой счёт изменился другим сотрудником. Обновите данные.');
      const before = await tx.paymentAllocation.findMany({
        where: { paymentId: id, revokedAt: null },
      });
      const now = new Date();
      const revokeOperationId = randomUUID();
      for (const a of before)
        await tx.paymentAllocation.update({
          where: { id: a.id },
          data: { revokedAt: now, revokedById: user.id, revokeReason: reason, revokeOperationId },
        });
      const states = await this.core.chargeStates(tx, { id: { in: lines.map((l) => l.chargeId) } });
      for (const l of lines) {
        const s = states.find((x) => x.id === l.chargeId);
        // Оплаты разных детей не смешиваются (ТЗ 2.2.10).
        if (!s || s.childId !== payment.childId)
          throw AppException.badRequest('Начисление относится к другому ребёнку');
        if (l.amount.gt(s.remaining))
          throw AppException.badRequest(`Начисление ${s.number}: остаток ${money(s.remaining)} ₸`);
      }
      if (lines.length)
        await tx.paymentAllocation.createMany({
          data: lines.map((l) => ({
            organizationId: payment.organizationId,
            childId: payment.childId,
            chargeId: l.chargeId,
            paymentId: id,
            source: 'PAYMENT' as const,
            amount: l.amount,
            explicit: true,
            operationId: revokeOperationId,
            createdById: user.id,
          })),
        });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'finance.payment_reallocated',
          entityType: 'Payment',
          entityId: id,
          organizationId: payment.organizationId,
          branchId: payment.branchId,
          data: {
            reason,
            before: before.map((a) => ({ chargeId: a.chargeId, amount: money(a.amount) })),
            after: lines.map((l) => ({ chargeId: l.chargeId, amount: money(l.amount) })),
            toBalance: money(payment.amount.sub(total)),
          },
          client,
        },
        tx,
      );
    });
    return this.detail(ctx, id);
  }

  /**
   * Зачёт остатка лицевого счёта (ТЗ 2.2.11) — только явным действием. Зарезервированное под
   * возврат не расходуется; один остаток не проводится дважды (блокировка + проверка БД).
   */
  async offsetBalance(
    ctx: AccessContext,
    user: RequestUser,
    dto: {
      childId: string;
      amount: string;
      chargeIds?: string[];
      expectedVersion: string;
      confirm: boolean;
    },
    client: ClientInfo,
  ) {
    if (!dto.confirm) throw AppException.badRequest('Зачёт выполняется только после подтверждения');
    const child = await this.core.childInScope(
      ctx,
      PERMISSIONS.FINANCE_PAYMENTS_REALLOCATE,
      dto.childId,
    );
    const amount = this.parse(dto.amount);
    return this.prisma.$transaction(async (tx) => {
      await this.core.lockChild(tx, child.id);
      const version = await this.core.accountVersion(tx, child.id);
      if (version !== dto.expectedVersion)
        throw AppException.conflict('Лицевой счёт изменился другим сотрудником. Обновите данные.');
      const totals = await this.core.accountTotals(tx, child.id);
      if (amount.gt(totals.available))
        throw AppException.badRequest(
          `Доступно к зачёту ${money(totals.available)} ₸ (резерв возвратов не расходуется)`,
        );
      const r = await this.ops.allocateAmount(tx, {
        organizationId: child.organizationId,
        childId: child.id,
        amount,
        paymentId: null,
        source: 'BALANCE',
        explicitChargeIds: dto.chargeIds ?? [],
        onlyChargeIds: dto.chargeIds?.length ? dto.chargeIds : undefined,
        userId: user.id,
      });
      const used = amount.sub(r.rest);
      if (used.lte(0)) throw AppException.badRequest('Нет неоплаченных начислений для зачёта');
      await this.partialFirst.afterAllocation(
        tx,
        r.lines.map((l) => l.chargeId),
        user.id,
      );
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'finance.balance_offset',
          entityType: 'Child',
          entityId: child.id,
          organizationId: child.organizationId,
          data: {
            amount: money(used),
            lines: r.lines.map((l) => ({ chargeId: l.chargeId, amount: money(l.amount) })),
          },
          client,
        },
        tx,
      );
      return { used: money(used), notUsed: money(r.rest) };
    });
  }

  async receipt(ctx: AccessContext, user: RequestUser, id: string, client: ClientInfo) {
    const p = await this.prisma.payment.findUnique({ where: { id }, include: { receipt: true } });
    if (!p || !p.receipt) throw AppException.notFound('Чек не найден');
    this.core.assertResource(ctx, PERMISSIONS.FINANCE_READ, p);
    const object = await this.files.stream(p.receipt.storageKey);
    await this.audit.record({
      actorUserId: user.id,
      action: 'finance.receipt_downloaded',
      entityType: 'Payment',
      entityId: id,
      organizationId: p.organizationId,
      branchId: p.branchId,
      client,
    });
    return {
      stream: object.stream,
      contentType: p.receipt.contentType,
      fileName: p.receipt.originalName,
    };
  }

  // -------------------------------------------------------------------------
  private view(p: PaymentRow): PaymentView {
    const allocated = p.allocations
      .filter((a) => !a.revokedAt)
      .reduce((a, x) => a.add(x.amount), ZERO);
    return {
      id: p.id,
      number: p.number,
      child: childView(p.child),
      branch: p.branch,
      method: p.method,
      amount: money(p.amount),
      allocated: money(allocated),
      toBalance: money(p.amount.sub(allocated)),
      paidOn: dateOnly(p.paidOn),
      purpose: p.purpose,
      comment: p.comment,
      source: p.source,
      receipt: p.receipt ? { fileId: p.receipt.id, name: p.receipt.originalName } : null,
      seller: p.seller,
      author: p.createdBy,
      createdAt: p.createdAt.toISOString(),
      bankOperationId: p.bankOperationId,
      externalReference: p.externalReference,
    };
  }

  /** Филиал оплаты: указанный (если ребёнок прикреплён и есть право) или первый доступный. */
  private pickBranch(
    ctx: AccessContext,
    child: { organizationId: string; branchIds: string[] },
    wanted: string | null,
  ) {
    const allowed = child.branchIds.filter((b) =>
      ctx.canAccess(PERMISSIONS.FINANCE_PAYMENTS_CREATE, {
        organizationId: child.organizationId,
        branchId: b,
      }),
    );
    if (wanted) {
      if (!allowed.includes(wanted))
        throw AppException.validation([{ field: 'branchId', messages: ['Филиал недоступен'] }]);
      return wanted;
    }
    if (!allowed.length)
      throw AppException.validation([
        { field: 'branchId', messages: ['Ребёнок не прикреплён к доступному филиалу'] },
      ]);
    return allowed[0]!;
  }

  async chargeTitles(ids: string[]) {
    const rows = await this.prisma.charge.findMany({
      where: { id: { in: ids } },
      select: { id: true, period: true, tariff: { select: { name: true } } },
    });
    return new Map(rows.map((r) => [r.id, `${r.tariff.name} · ${ym(r.period)}`]));
  }

  private parse(raw: string): Decimal {
    try {
      return parseMoney(raw);
    } catch (error) {
      throw AppException.validation([{ field: 'amount', messages: [(error as Error).message] }]);
    }
  }
}
