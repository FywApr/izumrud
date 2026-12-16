import { Injectable } from '@nestjs/common';
import {
  type ClientWorkReport,
  type ClientWorkRow,
  type ClientWorkSeries,
  type MoneyRatioMetric,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext } from '../access-control/access-context.js';
import { monthEnd } from '../finance/domain/billing.js';
import { AnalyticsSettingsService } from './analytics-settings.service.js';
import {
  ClientWorkFactsRepository,
  type BaseFilter,
  type TimelyRow,
} from './client-work-facts.repository.js';
import {
  buildClientWorkMetrics,
  renewalMetric,
  resolveFact,
  retentionMetric,
  timelyPaymentMetric,
} from './domain/client-metrics.js';
import { MAX_SERIES_MONTHS, P, resolveScope, validatePeriod } from './scope.js';

export interface ClientWorkQuery {
  from: string;
  to: string;
  organizationId?: string;
  branchId?: string;
  adminId?: string;
}

/**
 * Показатели клиентской работы (ТЗ 2.4.3) и своевременная оплата (ТЗ 2.3.10). Только чтение.
 *
 * Область: `client_work.analytics.read` — по назначениям доступа (организация/филиал), любой
 * администратор области; иначе `client_work.manage` — только собственная база (фильтр администратора
 * принудительно равен пользователю, чужой — 403).
 */
@Injectable()
export class ClientWorkMetricsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly facts: ClientWorkFactsRepository,
    private readonly settings: AnalyticsSettingsService,
  ) {}

  /** Область и принудительный фильтр администратора по правам пользователя. */
  async resolve(
    ctx: AccessContext,
    q: { organizationId?: string; branchId?: string; adminId?: string },
  ): Promise<BaseFilter> {
    if (ctx.has(P.CLIENT_WORK_ANALYTICS_READ)) {
      const scope = await resolveScope(
        this.prisma,
        ctx,
        P.CLIENT_WORK_ANALYTICS_READ,
        q.organizationId,
        q.branchId,
      );
      return { ...scope, adminId: q.adminId ?? null };
    }
    if (ctx.has(P.CLIENT_WORK_MANAGE)) {
      if (q.adminId && q.adminId !== ctx.userId) throw AppException.forbidden();
      const scope = await resolveScope(
        this.prisma,
        ctx,
        P.CLIENT_WORK_MANAGE,
        q.organizationId,
        q.branchId,
      );
      return { ...scope, adminId: ctx.userId };
    }
    throw AppException.forbidden();
  }

  async report(ctx: AccessContext, q: ClientWorkQuery): Promise<ClientWorkReport> {
    validatePeriod(q.from, q.to);
    const filter = await this.resolve(ctx, q);
    return this.reportFor(filter, q.from, q.to);
  }

  /** Расчёт для уже проверенной области (используется и расчётом зарплаты B8). */
  async reportFor(filter: BaseFilter, from: string, to: string): Promise<ClientWorkReport> {
    const settings = await this.settings.get(filter.organizationId);
    const target = settings.retentionTargetPercent;
    const facts = await this.facts.loadFacts(filter, from, to);

    const timelyRows: TimelyRow[] = [];
    for (const m of ClientWorkFactsRepository.timelyMonths(from, to))
      timelyRows.push(...(await this.facts.loadTimely(filter, m)));

    const snapshots = await this.facts.loadSnapshots(
      filter.organizationId,
      [...new Set(facts.map((f) => f.childId))],
      from,
      to,
    );

    const slice = (pred: (id: { adminId: string; branchId: string }) => boolean) => {
      const sf = facts.filter(pred);
      const ids = new Set(sf.map((f) => f.childId));
      return buildClientWorkMetrics({
        facts: sf,
        timelyRows: timelyRows.filter(pred),
        snapshots: snapshots.filter((s) => ids.has(s.childId)),
        retentionTargetPercent: target,
      });
    };

    const adminIds = [...new Set([...facts, ...timelyRows].map((r) => r.adminId))];
    const branchIds = [...new Set([...facts, ...timelyRows].map((r) => r.branchId))];
    const [admins, branches] = await Promise.all([
      this.prisma.user.findMany({
        where: { id: { in: adminIds } },
        select: { id: true, fullName: true },
        orderBy: { fullName: 'asc' },
      }),
      this.prisma.branch.findMany({
        where: { id: { in: branchIds } },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
    ]);
    const byAdmin: ClientWorkRow[] = admins.map((a) => ({
      admin: a,
      branch: null,
      metrics: slice((r) => r.adminId === a.id),
    }));
    const byBranch: ClientWorkRow[] = branches.map((b) => ({
      admin: null,
      branch: b,
      metrics: slice((r) => r.branchId === b.id),
    }));
    return {
      organizationId: filter.organizationId,
      period: { from, to },
      retentionTargetPercent: target,
      total: slice(() => true),
      byAdmin,
      byBranch,
    };
  }

  /** Помесячный ряд: две отдельные линии — продление и удержание (ТЗ 2.4.3). */
  async series(
    ctx: AccessContext,
    q: {
      fromMonth: string;
      toMonth: string;
      organizationId?: string;
      branchId?: string;
      adminId?: string;
    },
  ): Promise<ClientWorkSeries> {
    if (q.fromMonth > q.toMonth)
      throw AppException.validation([{ field: 'fromMonth', messages: ['Начало позже конца'] }]);
    const months: string[] = [];
    let m = q.fromMonth;
    while (m <= q.toMonth) {
      months.push(m);
      const [y, mo] = m.split('-').map(Number) as [number, number];
      m = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
    }
    if (months.length > MAX_SERIES_MONTHS)
      throw AppException.validation([
        { field: 'toMonth', messages: [`Не более ${MAX_SERIES_MONTHS} месяцев`] },
      ]);
    const filter = await this.resolve(ctx, q);
    const target = (await this.settings.get(filter.organizationId)).retentionTargetPercent;
    const items = [];
    for (const month of months) {
      const facts = await this.facts.loadFacts(filter, `${month}-01`, monthEnd(`${month}-01`));
      const resolved = facts.map(resolveFact);
      items.push({
        month,
        renewal: renewalMetric(resolved),
        retention: retentionMetric(resolved, target),
      });
    }
    return { organizationId: filter.organizationId, retentionTargetPercent: target, items };
  }

  /**
   * Своевременная оплата (ТЗ 2.3.10) за расчётный месяц `month` (YYYY-MM) по базе области/администратора.
   * Используется расчётом зарплаты (B8) для факта KPI; B8 замораживает значение в ведомости.
   */
  async timelyPayment(filter: BaseFilter, month: string): Promise<MoneyRatioMetric> {
    return timelyPaymentMetric(await this.facts.loadTimely(filter, month));
  }

  /** Удержание и продление за период для KPI зарплаты (B8): один расчёт с аналитикой 2.4.3. */
  async kpiFacts(filter: BaseFilter, from: string, to: string, targetPercent: string) {
    const resolved = (await this.facts.loadFacts(filter, from, to)).map(resolveFact);
    return {
      retention: retentionMetric(resolved, targetPercent),
      renewal: renewalMetric(resolved),
    };
  }
}
