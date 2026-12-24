import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  PAYROLL_RUN_AUDIT_ACTIONS,
  type PayrollPeriodEventView,
  type PayrollPeriodView,
  type PayrollRunView,
  type PayrollWarning,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { money } from '../finance/domain/money.js';
import { priorStampOf } from './calculator.service.js';
import { derivePayout, paidByStatement } from './payout-status.js';
import { asDate, dateOnly, mapDbError } from './settings/settings-common.js';

const P = PERMISSIONS;
type Tx = Prisma.TransactionClient;

export function canSeeAmounts(ctx: AccessContext, organizationId: string): boolean {
  return ctx.canAccess(P.PAYROLL_READ, { organizationId });
}

/** Любое из прав модуля расчёта в организации (чтение обзора периода без сумм допустимо). */
export function assertAnyPayrollAccess(ctx: AccessContext, organizationId: string): void {
  const ok = [
    P.PAYROLL_READ,
    P.PAYROLL_CALCULATE,
    P.PAYROLL_APPROVE,
    P.PAYROLL_CORRECTIONS_MANAGE,
  ].some((p) => ctx.canAccess(p, { organizationId }));
  if (!ok) throw AppException.forbidden();
}

export function assertPermission(
  ctx: AccessContext,
  permission: Parameters<AccessContext['canAccess']>[0],
  organizationId: string,
): void {
  if (!ctx.canAccess(permission, { organizationId })) throw AppException.forbidden();
}

export const warningsOf = (summary: unknown): PayrollWarning[] =>
  ((summary as { warnings?: PayrollWarning[] } | null)?.warnings ?? []) as PayrollWarning[];

/** Денежные параметры предупреждений (security review M3): только при payroll.read. */
const MONEY_WARNING_PARAMS = new Set(['oldValue', 'newValue', 'carried']);
/** Тексты, которые в старых запусках (до структурированных params) содержали суммы. */
const AMOUNT_TEXT_CODES: Record<string, (p: Record<string, string>, message: string) => string> = {
  CORRECTION_STALE: (p, message) =>
    `Строка «${p.lineKey ?? /«([^»]*)»/.exec(message)?.[1] ?? '—'}» изменилась после корректировки: отмените корректировку встречной`,
};

/**
 * Предупреждения расчёта для ответа API. Без payroll.read денежные `params` удаляются, а текст
 * предупреждений с суммами (в т. ч. сохранённых в summary старых запусков) заменяется безопасным.
 */
export function presentWarnings(warnings: PayrollWarning[], amounts: boolean): PayrollWarning[] {
  if (amounts) return warnings;
  return warnings.map((w) => {
    const params = w.params
      ? Object.fromEntries(Object.entries(w.params).filter(([k]) => !MONEY_WARNING_PARAMS.has(k)))
      : undefined;
    const safeText = AMOUNT_TEXT_CODES[w.code];
    return {
      ...w,
      ...(params ? { params } : {}),
      message: safeText ? safeText(params ?? {}, w.message) : w.message,
    };
  });
}

/** Ввод изменился после запуска расчёта: ведомости устарели. */
export async function inputsChangedSince(
  db: Prisma.TransactionClient | PrismaService,
  organizationId: string,
  since: Date,
): Promise<boolean> {
  const gt = { gt: since };
  const counts = await Promise.all([
    db.payrollOneOffItem.count({
      where: { organizationId, OR: [{ createdAt: gt }, { cancelledAt: gt }] },
    }),
    db.payrollAdjustment.count({ where: { organizationId, createdAt: gt } }),
    db.payrollKpiPlan.count({ where: { organizationId, updatedAt: gt } }),
    db.payrollPayTerm.count({ where: { organizationId, createdAt: gt } }),
    db.payrollRateVersion.count({ where: { organizationId, createdAt: gt } }),
    db.payrollTaxRuleVersion.count({
      where: { organizationId, OR: [{ createdAt: gt }, { approvedAt: gt }] },
    }),
    db.payrollTaxRule.count({ where: { organizationId, updatedAt: gt } }),
    db.payrollItemType.count({ where: { organizationId, updatedAt: gt } }),
    db.payrollMotivationTemplateVersion.count({ where: { organizationId, createdAt: gt } }),
  ]);
  return counts.some((n) => n > 0);
}

@Injectable()
export class PeriodsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async orgExists(organizationId: string): Promise<void> {
    const o = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true },
    });
    if (!o) throw AppException.notFound('Организация не найдена');
  }

  /** Период организации и месяца; создаётся в DRAFT при первом обращении на запись. */
  async ensure(
    tx: Tx,
    organizationId: string,
    month: string,
    user: RequestUser,
    client: ClientInfo,
  ) {
    const existing = await tx.payrollPeriod.findUnique({
      where: { organizationId_month: { organizationId, month: asDate(month) } },
    });
    if (existing) return existing;
    const created = await tx.payrollPeriod.create({
      data: { organizationId, month: asDate(month) },
    });
    await tx.payrollPeriodEvent.create({
      data: {
        organizationId,
        periodId: created.id,
        action: 'CREATED',
        toStatus: 'DRAFT',
        authorId: user.id,
      },
    });
    await this.audit.record(
      {
        actorUserId: user.id,
        action: PAYROLL_RUN_AUDIT_ACTIONS.PERIOD_CREATED,
        entityType: 'PayrollPeriod',
        entityId: created.id,
        organizationId,
        data: { month },
        client,
      },
      tx,
    );
    return created;
  }

  /** Блокирующая строка периода (FOR UPDATE) в рамках транзакции. */
  async lockRow(tx: Tx, periodId: string) {
    await tx.$queryRaw`SELECT id FROM payroll_periods WHERE id = ${periodId}::uuid FOR UPDATE`;
    return tx.payrollPeriod.findUniqueOrThrow({ where: { id: periodId } });
  }

  async tryMonthLock(tx: Tx, organizationId: string, month: string): Promise<boolean> {
    const r = await tx.$queryRaw<{ ok: boolean }[]>`
      SELECT pg_try_advisory_xact_lock(hashtext(${`payroll:${organizationId}:${month}`})) AS ok`;
    return r[0]?.ok === true;
  }

  /** `amounts` — у вызывающего есть payroll.read организации (иначе суммы в предупреждениях маскируются). */
  async runView(
    runId: string,
    amounts: boolean,
    reused = false,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<PayrollRunView> {
    const run = await db.payrollRun.findUniqueOrThrow({ where: { id: runId } });
    const agg = await db.payrollStatement.aggregate({
      where: { runId },
      _count: true,
      _sum: { unresolvedCount: true },
    });
    return {
      id: run.id,
      month: dateOnly(run.month).slice(0, 7),
      status: run.status,
      cutoffAt: run.cutoffAt.toISOString(),
      startedAt: run.startedAt.toISOString(),
      finishedAt: run.finishedAt?.toISOString() ?? null,
      startedById: run.startedById,
      inputDigest: run.inputDigest,
      statementsCount: agg._count,
      unresolvedCount:
        (agg._sum.unresolvedCount ?? 0) +
        warningsOf(run.summary).filter((w) => !w.employeeId).length,
      warnings: presentWarnings(warningsOf(run.summary), amounts),
      reused,
    };
  }

  async view(
    ctx: AccessContext,
    organizationId: string,
    month: string,
  ): Promise<PayrollPeriodView> {
    assertAnyPayrollAccess(ctx, organizationId);
    await this.orgExists(organizationId);
    const period = await this.prisma.payrollPeriod.findUnique({
      where: { organizationId_month: { organizationId, month: asDate(month) } },
      include: { events: { orderBy: { createdAt: 'asc' } } },
    });
    const base = {
      organizationId,
      month: month.slice(0, 7),
      history: [] as PayrollPeriodEventView[],
    };
    if (!period)
      return {
        ...base,
        id: null,
        status: 'DRAFT',
        currentRunId: null,
        currentRun: null,
        submittedAt: null,
        approvedAt: null,
        approvedById: null,
        paidAt: null,
        statementsCount: 0,
        unresolvedCount: 0,
        canSubmit: false,
        totals: canSeeAmounts(ctx, organizationId)
          ? { accrued: '0.00', taxes: '0.00', net: '0.00' }
          : null,
        payoutCounts: null,
      };
    const currentRun = period.currentRunId
      ? await this.runView(period.currentRunId, canSeeAmounts(ctx, organizationId))
      : null;
    let totals: PayrollPeriodView['totals'] = null;
    if (canSeeAmounts(ctx, organizationId)) {
      const a = period.currentRunId
        ? await this.prisma.payrollStatement.aggregate({
            where: { runId: period.currentRunId },
            _sum: { accrued: true, taxes: true, net: true },
          })
        : null;
      totals = {
        accrued: money(a?._sum.accrued),
        taxes: money(a?._sum.taxes),
        net: money(a?._sum.net),
      };
    }
    let payoutCounts: PayrollPeriodView['payoutCounts'] = null;
    if ((period.status === 'APPROVED' || period.status === 'PAID') && period.currentRunId) {
      const sts = await this.prisma.payrollStatement.findMany({
        where: { runId: period.currentRunId },
        select: { id: true, net: true },
      });
      const paid = await paidByStatement(
        this.prisma,
        sts.map((x) => x.id),
      );
      payoutCounts = { TO_PAY: 0, IN_PROGRESS: 0, PAID: 0, NOT_REQUIRED: 0 };
      for (const x of sts) payoutCounts[derivePayout(x.net, paid.get(x.id) ?? 0).status]++;
    }
    const authorIds = [...new Set(period.events.map((e) => e.authorId))];
    const users = authorIds.length
      ? await this.prisma.user.findMany({
          where: { id: { in: authorIds } },
          select: { id: true, fullName: true },
        })
      : [];
    const names = new Map(users.map((u) => [u.id, u.fullName]));
    return {
      ...base,
      id: period.id,
      status: period.status,
      currentRunId: period.currentRunId,
      currentRun,
      submittedAt: period.submittedAt?.toISOString() ?? null,
      approvedAt: period.approvedAt?.toISOString() ?? null,
      approvedById: period.approvedById,
      paidAt: period.paidAt?.toISOString() ?? null,
      statementsCount: currentRun?.statementsCount ?? 0,
      unresolvedCount: currentRun?.unresolvedCount ?? 0,
      canSubmit: period.status === 'DRAFT' && !!currentRun && currentRun.unresolvedCount === 0,
      totals,
      payoutCounts,
      history: period.events.map((e) => ({
        id: e.id,
        action: e.action,
        fromStatus: e.fromStatus,
        toStatus: e.toStatus,
        runId: e.runId,
        reason: e.reason,
        authorId: e.authorId,
        authorName: names.get(e.authorId) ?? null,
        createdAt: e.createdAt.toISOString(),
      })),
    };
  }

  async list(ctx: AccessContext, organizationId: string, year?: number) {
    assertAnyPayrollAccess(ctx, organizationId);
    await this.orgExists(organizationId);
    const y = year ?? new Date().getUTCFullYear();
    const rows = await this.prisma.payrollPeriod.findMany({
      where: {
        organizationId,
        month: { gte: asDate(`${y}-01-01`), lte: asDate(`${y}-12-01`) },
      },
      orderBy: { month: 'asc' },
    });
    return rows.map((p) => ({
      id: p.id,
      month: dateOnly(p.month).slice(0, 7),
      status: p.status,
      currentRunId: p.currentRunId,
    }));
  }

  // ------------------------------------------------------------------ переходы

  /** Проверки готовности к утверждению: расчёт актуален, нет блокирующих строк. */
  private async assertReady(
    tx: Tx,
    period: { id: string; organizationId: string; month: Date; currentRunId: string | null },
  ) {
    if (!period.currentRunId)
      throw AppException.conflictCode('PAYROLL_RUN_REQUIRED', 'Сначала выполните расчёт периода');
    const run = await tx.payrollRun.findUniqueOrThrow({ where: { id: period.currentRunId } });
    if (run.status !== 'DONE')
      throw AppException.conflictCode('PAYROLL_RUN_REQUIRED', 'Расчёт периода не завершён');
    // Сначала актуальность: при изменённых входах нерешённые строки устаревшего расчёта неинформативны.
    const stamp = await priorStampOf(tx, period.organizationId, dateOnly(period.month));
    if (stamp !== run.priorStamp)
      throw AppException.conflictCode(
        'PAYROLL_RUN_STALE',
        'Состав утверждённых периодов изменился после расчёта: перезапустите расчёт',
      );
    if (await inputsChangedSince(tx, period.organizationId, run.startedAt))
      throw AppException.conflictCode(
        'PAYROLL_RUN_STALE',
        'Исходные данные (настройки, разовые, корректировки) изменены после расчёта: перезапустите расчёт',
      );
    const agg = await tx.payrollStatement.aggregate({
      where: { runId: run.id },
      _sum: { unresolvedCount: true },
    });
    const blockingRun = warningsOf(run.summary).filter(
      (w) => w.severity === 'BLOCKING' && !w.employeeId,
    );
    if ((agg._sum.unresolvedCount ?? 0) > 0 || blockingRun.length > 0)
      throw AppException.conflictCode(
        'PAYROLL_UNRESOLVED_LINES',
        'В расчёте есть нерешённые строки (ставка не задана, нет условий оплаты и т. п.): исправьте настройки или внесите корректировку и пересчитайте',
      );
    return run;
  }

  private async transition(
    ctx: AccessContext,
    user: RequestUser,
    organizationId: string,
    month: string,
    action: 'SUBMIT' | 'APPROVE' | 'RETURN',
    reason: string | undefined,
    client: ClientInfo,
  ): Promise<PayrollPeriodView> {
    assertPermission(
      ctx,
      action === 'SUBMIT' ? P.PAYROLL_CALCULATE : P.PAYROLL_APPROVE,
      organizationId,
    );
    if (action === 'RETURN' && !reason?.trim())
      throw AppException.validation([{ field: 'reason', messages: ['Укажите причину возврата'] }]);
    await this.orgExists(organizationId);
    const found = await this.prisma.payrollPeriod.findUnique({
      where: { organizationId_month: { organizationId, month: asDate(month) } },
      select: { id: true },
    });
    if (!found) throw AppException.notFound('Период не найден: расчёт не запускался');
    try {
      await this.prisma.$transaction(
        async (tx) => {
          if (!(await this.tryMonthLock(tx, organizationId, month)))
            throw AppException.conflictCode(
              'PAYROLL_RUN_IN_PROGRESS',
              'Период обрабатывается другим запросом, повторите позже',
            );
          const period = await this.lockRow(tx, found.id);
          const from = period.status;
          let to: typeof from;
          if (action === 'SUBMIT') {
            if (from !== 'DRAFT')
              throw AppException.conflictCode(
                'PAYROLL_PERIOD_LOCKED',
                'Период уже передан на утверждение',
              );
            await this.assertReady(tx, period);
            to = 'ON_APPROVAL';
          } else if (action === 'APPROVE') {
            if (from !== 'ON_APPROVAL')
              throw AppException.conflictCode(
                'PAYROLL_PERIOD_LOCKED',
                'Утвердить можно только период на утверждении',
              );
            // Разделение обязанностей (security review L6, Q-SEC-01 — ожидает подтверждения заказчика):
            // утверждает не тот, кто передал период на утверждение.
            if (period.submittedById && period.submittedById === user.id)
              throw AppException.forbiddenCode(
                'PAYROLL_SELF_APPROVAL_FORBIDDEN',
                'Период утверждает другой сотрудник: вы передали его на утверждение',
              );
            const run = await this.assertReady(tx, period);
            // Нельзя утверждать период со своей ведомостью.
            const self = await tx.employee.findFirst({
              where: { organizationId, userId: user.id },
              select: { id: true },
            });
            if (self) {
              const own = await tx.payrollStatement.count({
                where: { runId: run.id, employeeId: self.id },
              });
              if (own > 0)
                throw AppException.forbiddenCode(
                  'PAYROLL_SELF_ACTION_FORBIDDEN',
                  'Нельзя утверждать период, в котором есть ваша собственная ведомость',
                );
            }
            to = 'APPROVED';
          } else {
            if (from !== 'ON_APPROVAL')
              throw AppException.conflictCode(
                'PAYROLL_PERIOD_LOCKED',
                from === 'APPROVED' || from === 'PAID'
                  ? 'Возврат утверждённого периода не предусмотрен'
                  : 'Вернуть можно только период на утверждении',
              );
            to = 'DRAFT';
          }
          const now = new Date();
          await tx.payrollPeriod.update({
            where: { id: period.id },
            data: {
              status: to,
              ...(action === 'SUBMIT' ? { submittedAt: now, submittedById: user.id } : {}),
              ...(action === 'APPROVE' ? { approvedAt: now, approvedById: user.id } : {}),
            },
          });
          await tx.payrollPeriodEvent.create({
            data: {
              organizationId,
              periodId: period.id,
              action:
                action === 'SUBMIT' ? 'SUBMITTED' : action === 'APPROVE' ? 'APPROVED' : 'RETURNED',
              fromStatus: from,
              toStatus: to,
              runId: period.currentRunId,
              reason: reason?.trim() || null,
              authorId: user.id,
            },
          });
          await this.audit.record(
            {
              actorUserId: user.id,
              action:
                action === 'SUBMIT'
                  ? PAYROLL_RUN_AUDIT_ACTIONS.PERIOD_SUBMITTED
                  : action === 'APPROVE'
                    ? PAYROLL_RUN_AUDIT_ACTIONS.PERIOD_APPROVED
                    : PAYROLL_RUN_AUDIT_ACTIONS.PERIOD_RETURNED,
              entityType: 'PayrollPeriod',
              entityId: period.id,
              organizationId,
              before: { status: from },
              after: { status: to },
              data: { month, runId: period.currentRunId, reason: reason?.trim() ?? null },
              client,
            },
            tx,
          );
        },
        { timeout: 60_000 },
      );
    } catch (e) {
      if (e instanceof AppException) throw e;
      return mapDbError(e);
    }
    return this.view(ctx, organizationId, month);
  }

  submit(ctx: AccessContext, user: RequestUser, org: string, month: string, client: ClientInfo) {
    return this.transition(ctx, user, org, month, 'SUBMIT', undefined, client);
  }
  approve(ctx: AccessContext, user: RequestUser, org: string, month: string, client: ClientInfo) {
    return this.transition(ctx, user, org, month, 'APPROVE', undefined, client);
  }
  returnToDraft(
    ctx: AccessContext,
    user: RequestUser,
    org: string,
    month: string,
    reason: string,
    client: ClientInfo,
  ) {
    return this.transition(ctx, user, org, month, 'RETURN', reason, client);
  }
}
