import { Injectable, Logger } from '@nestjs/common';
import {
  PERMISSIONS,
  ROYALTY_METHODOLOGY_VERSION,
  ROYALTY_SKIP_LABELS,
  type Paginated,
  type RoyaltyBatchResult,
  type RoyaltyBatchRowView,
  type RoyaltyCalculateResult,
  type RoyaltyCalculation,
  type RoyaltyDetailView,
  type RoyaltyModel,
  type RoyaltyPaymentView,
  type RoyaltyPreviewResult,
  type RoyaltyRowView,
  type RoyaltySkipReason,
  type RoyaltySummaryView,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AuditService } from '../../audit/audit.service.js';
import { monthEnd } from '../../finance/domain/billing.js';
import { D, money, ZERO, type Decimal } from '../../finance/domain/money.js';
import { currentMonth, endOfDayInstant, today } from '../../finance/finance-core.js';
import { assertNetworkScope, isoDate } from '../franchise-scope.js';
import { RoyaltyBaseRepository } from './royalty-base.repository.js';
import {
  ROYALTY_FORMULA,
  computeParts,
  dueDate,
  isOverdue,
  royaltyDebt,
  royaltyStatus,
  skipReason,
  type VersionTerms,
} from './royalty-domain.js';
import type {
  RoyaltyAdjustmentCreateDto,
  RoyaltyCalculateDto,
  RoyaltyListQueryDto,
  RoyaltyMonthQueryDto,
  RoyaltyPaymentCreateDto,
  RoyaltyPaymentReverseDto,
} from './royalty.dto.js';

type Db = Prisma.TransactionClient | PrismaService;
const P = PERMISSIONS;
const by = { select: { id: true, fullName: true } } as const;

type AccrualRow = Prisma.RoyaltyAccrualGetPayload<{
  include: { organization: { select: { id: true; name: true } } };
}>;
interface Totals {
  adjustments: Decimal;
  adjustmentsCount: number;
  paid: Decimal;
}

interface Plan {
  versionId: string;
  terms: VersionTerms;
  parts: ReturnType<typeof computeParts>;
  calculation: RoyaltyCalculation;
  dueDate: string | null;
}

type PlanResult = { skip: RoyaltySkipReason } | { plan: Plan };

function assertMonth(month: string): void {
  if (!/^\d{4}-(0[1-9]|1[0-2])-01$/.test(month))
    throw AppException.validation([
      { field: 'month', messages: ['Месяц — первый день, ГГГГ-ММ-01'] },
    ]);
}

/**
 * Реестр роялти (ТЗ 2.5.9, 2.5.12; ADR-065). Отдельный от долгов детей: ни `charges`, ни лицевые счета не
 * используются. Расчёт — снимок организации×месяца (идемпотентно по `source_key`), изменения — только корректировки
 * и сторно оплат; оплата блокирует строку начисления (`FOR UPDATE`), поэтому переплата при гонке невозможна.
 */
@Injectable()
export class RoyaltyService {
  private readonly logger = new Logger(RoyaltyService.name);

  /** AppException отдаётся как есть; прочее — общий текст, детали только в серверный лог. */
  private safeMessage(e: unknown, fallback: string, organizationId: string): string {
    if (e instanceof AppException) return e.message;
    this.logger.error(
      `${fallback} (organizationId=${organizationId}): ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`,
    );
    return fallback;
  }

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly baseRepo: RoyaltyBaseRepository,
  ) {}

  // --------------------------------------------------------------------------- расчёт

  /** Версия пакета, действовавшая на конец месяца, и результат расчёта (без записи). */
  private async plan(
    organizationId: string,
    month: string,
    options: { allowOpenMonth: boolean },
    db: Db,
  ): Promise<PlanResult> {
    const org = await db.organization.findUnique({
      where: { id: organizationId },
      select: { type: true },
    });
    if (!org) throw AppException.notFound('Организация не найдена');
    if (org.type !== 'FRANCHISE') return { skip: 'NOT_FRANCHISE' };
    if (!options.allowOpenMonth && month >= currentMonth()) return { skip: 'MONTH_NOT_CLOSED' };
    const at = endOfDayInstant(monthEnd(month));
    const assignment = await db.franchisePackageAssignment.findFirst({
      where: {
        organizationId,
        validFrom: { lte: at },
        OR: [{ validTo: null }, { validTo: { gt: at } }],
      },
      orderBy: { validFrom: 'desc' },
      include: { packageVersion: { include: { package: true } } },
    });
    if (!assignment) return { skip: 'NO_PACKAGE' };
    const v = assignment.packageVersion;
    const terms: VersionTerms = {
      model: v.royaltyModel as RoyaltyModel,
      fixedAmount: v.fixedAmount?.toFixed(2) ?? null,
      percent: v.percent?.toString() ?? null,
      royaltyStartDate: isoDate(v.royaltyStartDate),
      paymentTermDays: v.paymentTermDays,
    };
    const skip = skipReason(terms, month);
    if (skip) return { skip };
    const needBase =
      terms.model === 'PERCENT_OF_PAID_MAIN_REVENUE' || terms.model === 'FIXED_PLUS_PERCENT';
    const base = needBase ? await this.baseRepo.collect(organizationId, month, db) : null;
    const parts = computeParts(terms, base?.net ?? null);
    return {
      plan: {
        versionId: v.id,
        terms,
        parts,
        dueDate: dueDate(month, terms.paymentTermDays),
        calculation: {
          methodologyVersion: ROYALTY_METHODOLOGY_VERSION,
          formula: ROYALTY_FORMULA,
          packageVersion: {
            id: v.id,
            packageCode: v.package.code,
            packageName: v.package.name,
            version: v.version,
            royaltyStartDate: terms.royaltyStartDate,
            paymentTermDays: terms.paymentTermDays,
          },
          base: base
            ? {
                appliedToMain: money(base.appliedToMain),
                releasedFromMain: money(base.releasedFromMain),
                net: money(base.net),
                refundsDoneInfo: money(base.refundsDoneInfo),
                allocationsApplied: base.allocationsApplied,
                allocationsReleased: base.allocationsReleased,
              }
            : null,
        },
      },
    };
  }

  private skipped(reason: RoyaltySkipReason) {
    return { reason, message: ROYALTY_SKIP_LABELS[reason] };
  }

  /** Предварительный расчёт (DRAFT): в реестр не пишется; для месяца со снимком — расхождение с ним. */
  async preview(ctx: AccessContext, q: RoyaltyMonthQueryDto): Promise<RoyaltyPreviewResult> {
    assertMonth(q.month);
    assertNetworkScope(ctx, P.ROYALTY_CALCULATE);
    const res = await this.plan(q.organizationId, q.month, { allowOpenMonth: true }, this.prisma);
    const orgRow = await this.prisma.organization.findUniqueOrThrow({
      where: { id: q.organizationId },
      select: { id: true, name: true },
    });
    const existing = await this.prisma.royaltyAccrual.findUnique({
      where: { sourceKey: this.sourceKey(q.organizationId, q.month) },
    });
    if ('skip' in res) return { draft: null, skipped: this.skipped(res.skip), existing: null };
    const { plan } = res;
    const draft: RoyaltyDetailView = {
      id: null,
      organization: orgRow,
      month: q.month,
      status: 'DRAFT',
      model: plan.terms.model,
      packageVersionId: plan.versionId,
      fixedPart: plan.parts.fixedPart,
      percent: plan.parts.percent,
      baseAmount: plan.parts.baseAmount,
      percentPart: plan.parts.percentPart,
      accrued: plan.parts.amount,
      adjustments: '0.00',
      total: plan.parts.amount,
      paid: '0.00',
      debt: plan.parts.amount,
      dueDate: plan.dueDate,
      overdue: false,
      adjusted: false,
      createdAt: null,
      calculation: plan.calculation,
      adjustmentsHistory: [],
      payments: [],
    };
    return {
      draft,
      skipped: null,
      existing: existing
        ? {
            id: existing.id,
            baseAmount: existing.baseAmount?.toFixed(2) ?? null,
            accrued: existing.amount.toFixed(2),
            difference: money(D(plan.parts.amount).sub(existing.amount)),
          }
        : null,
    };
  }

  private sourceKey(organizationId: string, month: string) {
    return `royalty:${organizationId}:${month}`;
  }

  /**
   * Расчёт и фиксация снимка закрытого месяца. Повтор возвращает существующую запись (`EXISTS`); гонка двух
   * расчётов сериализуется advisory-блокировкой на ключе, вторая запись невозможна (UNIQUE source_key).
   */
  async calculate(
    ctx: AccessContext,
    user: RequestUser,
    dto: RoyaltyCalculateDto,
    client: ClientInfo,
  ): Promise<RoyaltyCalculateResult> {
    assertMonth(dto.month);
    assertNetworkScope(ctx, P.ROYALTY_CALCULATE);
    const key = this.sourceKey(dto.organizationId, dto.month);
    const out = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
      const existing = await tx.royaltyAccrual.findUnique({ where: { sourceKey: key } });
      if (existing) return { outcome: 'EXISTS' as const, id: existing.id };
      const res = await this.plan(dto.organizationId, dto.month, { allowOpenMonth: false }, tx);
      if ('skip' in res) return { outcome: 'NOT_ACCRUED' as const, reason: res.skip };
      const { plan } = res;
      const row = await tx.royaltyAccrual.create({
        data: {
          organizationId: dto.organizationId,
          month: new Date(`${dto.month}T00:00:00.000Z`),
          packageVersionId: plan.versionId,
          model: plan.terms.model,
          fixedPart: plan.parts.fixedPart,
          percent: plan.parts.percent,
          baseAmount: plan.parts.baseAmount,
          percentPart: plan.parts.percentPart,
          amount: plan.parts.amount,
          dueDate: plan.dueDate ? new Date(`${plan.dueDate}T00:00:00.000Z`) : null,
          methodologyVersion: ROYALTY_METHODOLOGY_VERSION,
          calculation: plan.calculation as unknown as Prisma.InputJsonValue,
          sourceKey: key,
          createdById: user.id,
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'royalty.accrual.calculated',
          entityType: 'RoyaltyAccrual',
          entityId: row.id,
          organizationId: dto.organizationId,
          data: {
            month: dto.month,
            model: plan.terms.model,
            packageVersionId: plan.versionId,
            baseAmount: plan.parts.baseAmount,
            amount: plan.parts.amount,
            methodologyVersion: ROYALTY_METHODOLOGY_VERSION,
          },
          client,
        },
        tx,
      );
      return { outcome: 'CREATED' as const, id: row.id };
    });
    if (out.outcome === 'NOT_ACCRUED')
      return {
        outcome: 'NOT_ACCRUED',
        reason: out.reason,
        message: ROYALTY_SKIP_LABELS[out.reason],
      };
    return { outcome: out.outcome, accrual: await this.detail(out.id) };
  }

  /**
   * Пакетный расчёт по всем организациям-франчайзи за закрытый месяц (без расписания): для каждой вызывается тот же
   * идемпотентный `calculate` (свой advisory lock и UNIQUE source_key), поэтому повторный запуск ничего не дублирует.
   * Сбой одной организации не прерывает остальные — он возвращается строкой ERROR.
   */
  async calculateAll(
    ctx: AccessContext,
    user: RequestUser,
    month: string,
    client: ClientInfo,
  ): Promise<RoyaltyBatchResult> {
    assertMonth(month);
    assertNetworkScope(ctx, P.ROYALTY_CALCULATE);
    const orgs = await this.prisma.organization.findMany({
      where: { type: 'FRANCHISE' },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true },
    });
    const rows: RoyaltyBatchRowView[] = [];
    for (const org of orgs) {
      const base = { organizationId: org.id, organizationName: org.name };
      try {
        const r = await this.calculate(ctx, user, { organizationId: org.id, month }, client);
        rows.push(
          r.outcome === 'NOT_ACCRUED'
            ? {
                ...base,
                outcome: 'NOT_ACCRUED',
                accrualId: null,
                reason: r.reason,
                message: r.message,
              }
            : { ...base, outcome: r.outcome, accrualId: r.accrual.id, reason: null, message: null },
        );
      } catch (e) {
        rows.push({
          ...base,
          outcome: 'ERROR',
          accrualId: null,
          reason: null,
          message: this.safeMessage(e, 'Ошибка расчёта', org.id),
        });
      }
    }
    const count = (o: RoyaltyBatchRowView['outcome']) => rows.filter((r) => r.outcome === o).length;
    return {
      month,
      totals: {
        organizations: rows.length,
        created: count('CREATED'),
        existing: count('EXISTS'),
        notAccrued: count('NOT_ACCRUED'),
        errors: count('ERROR'),
      },
      rows,
    };
  }

  // --------------------------------------------------------------------------- чтение

  private async totals(db: Db, ids: string[]): Promise<Map<string, Totals>> {
    const map = new Map<string, Totals>();
    if (ids.length === 0) return map;
    const rows = await db.$queryRaw<
      { id: string; adj: Prisma.Decimal; adj_n: bigint; paid: Prisma.Decimal }[]
    >`
      SELECT a.id,
        COALESCE((SELECT SUM(j.amount) FROM royalty_adjustments j WHERE j.accrual_id = a.id), 0) AS adj,
        (SELECT COUNT(*) FROM royalty_adjustments j WHERE j.accrual_id = a.id) AS adj_n,
        COALESCE((SELECT SUM(p.amount) FROM royalty_payments p WHERE p.accrual_id = a.id), 0) AS paid
      FROM royalty_accruals a WHERE a.id = ANY(${ids}::uuid[])`;
    for (const r of rows)
      map.set(r.id, {
        adjustments: D(r.adj),
        adjustmentsCount: Number(r.adj_n),
        paid: D(r.paid),
      });
    return map;
  }

  private row(a: AccrualRow, t: Totals): RoyaltyRowView {
    const total = D(a.amount).add(t.adjustments);
    const totals = { total, paid: t.paid };
    const due = isoDate(a.dueDate);
    return {
      id: a.id,
      organization: a.organization,
      month: isoDate(a.month) as string,
      status: royaltyStatus(totals),
      model: a.model as RoyaltyModel,
      packageVersionId: a.packageVersionId,
      fixedPart: a.fixedPart.toFixed(2),
      percent: a.percent?.toString() ?? null,
      baseAmount: a.baseAmount?.toFixed(2) ?? null,
      percentPart: a.percentPart.toFixed(2),
      accrued: a.amount.toFixed(2),
      adjustments: money(t.adjustments),
      total: money(total),
      paid: money(t.paid),
      debt: money(royaltyDebt(totals)),
      dueDate: due,
      overdue: isOverdue(totals, due, today()),
      adjusted: t.adjustmentsCount > 0,
      createdAt: a.createdAt.toISOString(),
    };
  }

  private canRead(ctx: AccessContext, organizationId: string): boolean {
    return ctx.canAccess(P.ROYALTY_READ, { organizationId });
  }

  /** Строка реестра; чужая организация — 404 (не раскрываем существование). */
  private async load(ctx: AccessContext | null, id: string, db: Db = this.prisma) {
    const a = await db.royaltyAccrual.findUnique({
      where: { id },
      include: { organization: { select: { id: true, name: true } } },
    });
    if (!a || (ctx && !this.canRead(ctx, a.organizationId)))
      throw AppException.notFound('Начисление роялти не найдено');
    return a;
  }

  private async detail(id: string, db: Db = this.prisma): Promise<RoyaltyDetailView> {
    const a = await this.load(null, id, db);
    const [totals, adjustments, payments] = await Promise.all([
      this.totals(db, [id]),
      db.royaltyAdjustment.findMany({
        where: { accrualId: id },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        include: { createdBy: by },
      }),
      db.royaltyPayment.findMany({
        where: { accrualId: id },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        include: { createdBy: by },
      }),
    ]);
    const reversed = new Set(payments.map((p) => p.reversesId).filter((x): x is string => !!x));
    return {
      ...this.row(a, totals.get(id) ?? { adjustments: ZERO, adjustmentsCount: 0, paid: ZERO }),
      calculation: a.calculation as unknown as RoyaltyCalculation,
      adjustmentsHistory: adjustments.map((j) => ({
        id: j.id,
        amount: j.amount.toFixed(2),
        reason: j.reason,
        createdAt: j.createdAt.toISOString(),
        createdBy: j.createdBy,
      })),
      payments: payments.map((p): RoyaltyPaymentView => ({
        id: p.id,
        amount: p.amount.toFixed(2),
        paidOn: isoDate(p.paidOn) as string,
        method: p.method,
        comment: p.comment,
        reason: p.reason,
        reversesId: p.reversesId,
        reversed: reversed.has(p.id),
        createdAt: p.createdAt.toISOString(),
        createdBy: p.createdBy,
      })),
    };
  }

  async get(ctx: AccessContext, id: string): Promise<RoyaltyDetailView> {
    await this.load(ctx, id);
    return this.detail(id);
  }

  private readonly rowsSql = Prisma.sql`
    SELECT a.id, a.organization_id, a.month, a.due_date, o.name AS org_name,
      a.amount + COALESCE((SELECT SUM(j.amount) FROM royalty_adjustments j WHERE j.accrual_id = a.id), 0) AS total,
      COALESCE((SELECT SUM(p.amount) FROM royalty_payments p WHERE p.accrual_id = a.id), 0) AS paid
    FROM royalty_accruals a JOIN organizations o ON o.id = a.organization_id`;

  async list(ctx: AccessContext, q: RoyaltyListQueryDto): Promise<Paginated<RoyaltyRowView>> {
    const where = this.filterSql(ctx, q);
    const ids = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT x.id FROM (${this.rowsSql}) x WHERE ${where}
      ORDER BY x.month DESC, x.org_name ASC, x.id ASC
      LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`;
    const [count] = await this.prisma.$queryRaw<{ n: bigint }[]>`
      SELECT COUNT(*) AS n FROM (${this.rowsSql}) x WHERE ${where}`;
    const rows = await this.hydrate(ids.map((r) => r.id));
    const total = Number(count?.n ?? 0);
    return {
      items: rows,
      meta: {
        page: q.page,
        pageSize: q.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / q.pageSize)),
      },
    };
  }

  /**
   * Область и фильтры по алиасу подзапроса `x`: сеть — все; организация — только свои; грант филиала роялти не даёт
   * (ресурс организации).
   */
  private filterSql(ctx: AccessContext, q: RoyaltyListQueryDto): Prisma.Sql {
    const f = ctx.scopeFilter(P.ROYALTY_READ);
    if (f.kind === 'none') throw AppException.forbidden();
    const parts: Prisma.Sql[] = [];
    if (f.kind === 'scoped') {
      if (f.organizationIds.length === 0) return Prisma.sql`FALSE`;
      parts.push(Prisma.sql`x.organization_id = ANY(${f.organizationIds}::uuid[])`);
    }
    if (q.organizationId) parts.push(Prisma.sql`x.organization_id = ${q.organizationId}::uuid`);
    if (q.from) parts.push(Prisma.sql`x.month >= ${q.from}::date`);
    if (q.to) parts.push(Prisma.sql`x.month <= ${q.to}::date`);
    if (q.status === 'PAID') parts.push(Prisma.sql`x.total - x.paid <= 0`);
    if (q.status === 'PARTIALLY_PAID') parts.push(Prisma.sql`x.total - x.paid > 0 AND x.paid > 0`);
    if (q.status === 'ACCRUED') parts.push(Prisma.sql`x.total - x.paid > 0 AND x.paid <= 0`);
    if (q.overdue)
      parts.push(
        Prisma.sql`x.due_date IS NOT NULL AND x.total - x.paid > 0 AND x.due_date < ${today()}::date`,
      );
    return parts.length ? Prisma.join(parts, ' AND ') : Prisma.sql`TRUE`;
  }

  private async hydrate(ids: string[]): Promise<RoyaltyRowView[]> {
    if (ids.length === 0) return [];
    const [rows, totals] = await Promise.all([
      this.prisma.royaltyAccrual.findMany({
        where: { id: { in: ids } },
        include: { organization: { select: { id: true, name: true } } },
      }),
      this.totals(this.prisma, ids),
    ]);
    const byId = new Map(rows.map((r) => [r.id, r]));
    return ids
      .map((id) => byId.get(id))
      .filter((r): r is AccrualRow => !!r)
      .map((r) =>
        this.row(r, totals.get(r.id) ?? { adjustments: ZERO, adjustmentsCount: 0, paid: ZERO }),
      );
  }

  /** Итоги по организации (или по всем доступным): начислено, оплачено, долг, просрочка. */
  async summary(ctx: AccessContext, organizationId?: string): Promise<RoyaltySummaryView> {
    const q = Object.assign({ page: 1, pageSize: 1 }, organizationId ? { organizationId } : {});
    const where = this.filterSql(ctx, q as RoyaltyListQueryDto);
    const [r] = await this.prisma.$queryRaw<
      {
        accrued: Prisma.Decimal | null;
        adj: Prisma.Decimal | null;
        paid: Prisma.Decimal | null;
        debt: Prisma.Decimal | null;
        od: Prisma.Decimal | null;
        odn: bigint;
        n: bigint;
      }[]
    >`
      SELECT SUM(x.total - x.adj) AS accrued, SUM(x.adj) AS adj, SUM(x.paid) AS paid,
        SUM(GREATEST(x.total - x.paid, 0)) AS debt,
        SUM(CASE WHEN x.due_date IS NOT NULL AND x.total - x.paid > 0 AND x.due_date < ${today()}::date
                 THEN x.total - x.paid ELSE 0 END) AS od,
        COUNT(*) FILTER (WHERE x.due_date IS NOT NULL AND x.total - x.paid > 0 AND x.due_date < ${today()}::date) AS odn,
        COUNT(*) AS n
      FROM (SELECT y.*, (SELECT COALESCE(SUM(j.amount), 0) FROM royalty_adjustments j WHERE j.accrual_id = y.id) AS adj
            FROM (${this.rowsSql}) y) x WHERE ${where}`;
    return {
      organizationId: organizationId ?? null,
      accrued: money(r?.accrued),
      adjustments: money(r?.adj),
      paid: money(r?.paid),
      debt: money(r?.debt),
      overdueDebt: money(r?.od),
      overdueCount: Number(r?.odn ?? 0),
      rows: Number(r?.n ?? 0),
    };
  }

  /** Строки реестра за период месяцев без пагинации — для отчёта/Excel (область уже проверена по ROYALTY_READ). */
  async rowsForReport(
    ctx: AccessContext,
    organizationId: string,
    from: string,
    to: string,
  ): Promise<RoyaltyRowView[]> {
    if (!this.canRead(ctx, organizationId)) throw AppException.notFound('Организация не найдена');
    const rows = await this.prisma.royaltyAccrual.findMany({
      where: {
        organizationId,
        month: { gte: new Date(`${from}T00:00:00.000Z`), lte: new Date(`${to}T00:00:00.000Z`) },
      },
      orderBy: { month: 'asc' },
      take: 600,
      select: { id: true },
    });
    return this.hydrate(rows.map((r) => r.id));
  }

  // --------------------------------------------------------------------------- запись

  /** Блокировка строки начисления до конца транзакции: оплаты/корректировки одной строки выполняются по очереди. */
  private async lockAccrual(tx: Prisma.TransactionClient, id: string): Promise<void> {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM royalty_accruals WHERE id = ${id}::uuid FOR UPDATE`;
    if (rows.length === 0) throw AppException.notFound('Начисление роялти не найдено');
  }

  private async currentTotals(tx: Prisma.TransactionClient, accrualId: string) {
    const a = await tx.royaltyAccrual.findUniqueOrThrow({
      where: { id: accrualId },
      select: { amount: true, organizationId: true, month: true },
    });
    const t = (await this.totals(tx, [accrualId])).get(accrualId) ?? {
      adjustments: ZERO,
      adjustmentsCount: 0,
      paid: ZERO,
    };
    return { accrual: a, total: D(a.amount).add(t.adjustments), paid: t.paid };
  }

  async registerPayment(
    ctx: AccessContext,
    user: RequestUser,
    accrualId: string,
    dto: RoyaltyPaymentCreateDto,
    client: ClientInfo,
  ): Promise<RoyaltyDetailView> {
    assertNetworkScope(ctx, P.ROYALTY_PAYMENTS_MANAGE);
    const amount = D(dto.amount);
    if (amount.lte(ZERO))
      throw AppException.validation([
        { field: 'amount', messages: ['Сумма должна быть больше нуля'] },
      ]);
    if (dto.paidOn > today())
      throw AppException.validation([
        {
          field: 'paidOn',
          messages: [
            'Дата оплаты не может быть в будущем: регистрируются только фактические оплаты',
          ],
        },
      ]);
    await this.load(ctx, accrualId);
    await this.prisma.$transaction(async (tx) => {
      await this.lockAccrual(tx, accrualId);
      const again = await tx.royaltyPayment.findUnique({ where: { requestKey: dto.requestKey } });
      if (again) {
        if (
          again.accrualId !== accrualId ||
          !again.amount.equals(amount) ||
          isoDate(again.paidOn) !== dto.paidOn
        )
          throw AppException.conflictCode(
            'IDEMPOTENCY_KEY_REUSED',
            'Ключ идемпотентности уже использован для другой оплаты',
          );
        return;
      }
      const { accrual, total, paid } = await this.currentTotals(tx, accrualId);
      const debt = royaltyDebt({ total, paid });
      if (amount.gt(debt))
        throw AppException.conflict(
          `Сумма оплаты ${money(amount)} превышает долг по роялти ${money(debt)}`,
        );
      const row = await tx.royaltyPayment.create({
        data: {
          organizationId: accrual.organizationId,
          accrualId,
          amount: money(amount),
          paidOn: new Date(`${dto.paidOn}T00:00:00.000Z`),
          method: dto.method ?? null,
          comment: dto.comment ?? null,
          requestKey: dto.requestKey,
          createdById: user.id,
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'royalty.payment.registered',
          entityType: 'RoyaltyPayment',
          entityId: row.id,
          organizationId: accrual.organizationId,
          data: {
            accrualId,
            amount: money(amount),
            paidOn: dto.paidOn,
            debtAfter: money(debt.sub(amount)),
          },
          client,
        },
        tx,
      );
    });
    return this.detail(accrualId);
  }

  async reversePayment(
    ctx: AccessContext,
    user: RequestUser,
    paymentId: string,
    dto: RoyaltyPaymentReverseDto,
    client: ClientInfo,
  ): Promise<RoyaltyDetailView> {
    assertNetworkScope(ctx, P.ROYALTY_PAYMENTS_MANAGE);
    const original = await this.prisma.royaltyPayment.findUnique({ where: { id: paymentId } });
    if (!original) throw AppException.notFound('Оплата роялти не найдена');
    if (original.amount.lte(ZERO)) throw AppException.badRequest('Сторно сторно не выполняется');
    await this.prisma.$transaction(async (tx) => {
      await this.lockAccrual(tx, original.accrualId);
      const again = await tx.royaltyPayment.findUnique({ where: { requestKey: dto.requestKey } });
      if (again) {
        if (again.reversesId !== paymentId)
          throw AppException.conflictCode(
            'IDEMPOTENCY_KEY_REUSED',
            'Ключ идемпотентности уже использован для другой операции',
          );
        return;
      }
      const done = await tx.royaltyPayment.findUnique({ where: { reversesId: paymentId } });
      if (done) throw AppException.conflict('Оплата уже сторнирована');
      const row = await tx.royaltyPayment.create({
        data: {
          organizationId: original.organizationId,
          accrualId: original.accrualId,
          amount: money(original.amount.neg()),
          paidOn: new Date(`${today()}T00:00:00.000Z`),
          reason: dto.reason,
          reversesId: paymentId,
          requestKey: dto.requestKey,
          createdById: user.id,
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'royalty.payment.reversed',
          entityType: 'RoyaltyPayment',
          entityId: row.id,
          organizationId: original.organizationId,
          data: {
            accrualId: original.accrualId,
            reversesId: paymentId,
            amount: money(original.amount.neg()),
            reason: dto.reason,
          },
          client,
        },
        tx,
      );
    });
    return this.detail(original.accrualId);
  }

  async adjust(
    ctx: AccessContext,
    user: RequestUser,
    accrualId: string,
    dto: RoyaltyAdjustmentCreateDto,
    client: ClientInfo,
  ): Promise<RoyaltyDetailView> {
    assertNetworkScope(ctx, P.ROYALTY_ADJUST);
    const delta = D(dto.amount);
    if (delta.isZero())
      throw AppException.validation([
        { field: 'amount', messages: ['Корректировка не может быть нулевой'] },
      ]);
    await this.load(ctx, accrualId);
    await this.prisma.$transaction(async (tx) => {
      await this.lockAccrual(tx, accrualId);
      const again = await tx.royaltyAdjustment.findUnique({
        where: { requestKey: dto.requestKey },
      });
      if (again) {
        if (again.accrualId !== accrualId || !again.amount.equals(delta))
          throw AppException.conflictCode(
            'IDEMPOTENCY_KEY_REUSED',
            'Ключ идемпотентности уже использован для другой корректировки',
          );
        return;
      }
      const { accrual, total, paid } = await this.currentTotals(tx, accrualId);
      const after = total.add(delta);
      if (after.lt(paid))
        throw AppException.conflict(
          `После корректировки начислено ${money(after)} — меньше уже оплаченного ${money(paid)}; сначала сторнируйте оплату`,
        );
      const row = await tx.royaltyAdjustment.create({
        data: {
          accrualId,
          amount: money(delta),
          reason: dto.reason,
          requestKey: dto.requestKey,
          createdById: user.id,
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'royalty.adjustment.created',
          entityType: 'RoyaltyAdjustment',
          entityId: row.id,
          organizationId: accrual.organizationId,
          data: {
            accrualId,
            amount: money(delta),
            reason: dto.reason,
            totalBefore: money(total),
            totalAfter: money(after),
          },
          client,
        },
        tx,
      );
    });
    return this.detail(accrualId);
  }
}
