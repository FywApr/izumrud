import { HttpException, Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  type KpiCard,
  type NetworkBranchType,
  type NetworkMetric,
  type NetworkMetricKey,
  type NetworkOrganizationRow,
  type NetworkOverview,
  type NetworkProblem,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { validatePeriod } from '../../analytics/scope.js';
import { KpiDashboardService } from '../../analytics/kpi/dashboard.service.js';
import { KpiFinanceBlockService } from '../../analytics/kpi/finance-block.service.js';
import { ratioPercent } from '../../analytics/kpi/kpi-core.js';
import { TrialsAnalyticsService } from '../../analytics/kpi/trials-analytics.service.js';
import { AcademySummaryService } from '../../academy/academy-summary.service.js';
import { SummaryService } from '../../checklists/summary.service.js';
import { D, money, ZERO, type Decimal } from '../../finance/domain/money.js';
import { assertNetworkScope } from '../franchise-scope.js';
import { RestrictedModeService } from '../restrictions/restricted-mode.service.js';
import { RoyaltyService } from '../royalty/royalty.service.js';
import type { NetworkOverviewQueryDto } from './network.dto.js';

const P = PERMISSIONS;
const ADDITIVE: readonly NetworkMetricKey[] = [
  'activeChildren',
  'revenue',
  'newSales',
  'debt',
  'auditsCompleted',
  'openCriticalFindings',
  'trainingOverdue',
  'checklistRuns',
];
const RATIO: readonly NetworkMetricKey[] = ['renewals', 'attendance', 'parentFeedback'];
const MONEY: readonly NetworkMetricKey[] = ['revenue', 'debt'];

/** Метрика с исходными числителем/знаменателем для корректного объединения (в ответ не попадают). */
interface Internal {
  metric: NetworkMetric;
  num?: Decimal;
  den?: Decimal;
}
type Row = Record<NetworkMetricKey, Internal>;

const na = (reason: string, source: string): Internal => ({
  metric: { value: null, reason, source },
});
const val = (value: string | number, source: string, extra: Partial<Internal> = {}): Internal => ({
  metric: { value, reason: null, source },
  ...extra,
});

/** 401/403/404 источника → показатель без значения с причиной, а не 500 и не молчаливый ноль. */
async function safe<T>(fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof HttpException && [401, 403, 404].includes(e.getStatus())) return null;
    throw e;
  }
}

function cardMetric(card: KpiCard | undefined, source: string): Internal {
  if (!card) return na('Источник не вернул показатель', source);
  if (card.status !== 'OK' || card.value === null)
    return na(card.reason ?? `Показатель недоступен (${card.status})`, source);
  const comp = (k: string) => card.components.find((c) => c.key === k)?.value;
  const n = comp('numerator');
  const d = comp('denominator');
  return val(card.value, source, {
    ...(typeof n === 'string' && typeof d === 'string' ? { num: D(n), den: D(d) } : {}),
  });
}

/**
 * Контроль сети ГО (ТЗ 2.5.11; ADR-075). Каждое число берётся из существующего сервиса-источника при вызове с
 * контекстом пользователя (панель KPI, финансовый блок, аналитика пробных, сводки аудитов/чек-листов/академии,
 * роялти, ограниченный режим) — собственных формул нет, поэтому значение панели совпадает с источником.
 * Недоступное — `null` с причиной. Только область «Сеть» (`franchise.network.read`).
 */
@Injectable()
export class NetworkOverviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly kpi: KpiDashboardService,
    private readonly finance: KpiFinanceBlockService,
    private readonly trials: TrialsAnalyticsService,
    private readonly audits: SummaryService,
    private readonly academy: AcademySummaryService,
    private readonly royalty: RoyaltyService,
    private readonly restricted: RestrictedModeService,
  ) {}

  async overview(ctx: AccessContext, q: NetworkOverviewQueryDto): Promise<NetworkOverview> {
    if (!ctx.has(P.FRANCHISE_NETWORK_READ)) throw AppException.forbidden();
    assertNetworkScope(ctx, P.FRANCHISE_NETWORK_READ);
    validatePeriod(q.from, q.to);

    let organizationFilter = q.organizationId;
    let branchFilter: { id: string; city: string | null } | null = null;
    if (q.branchId) {
      const b = await this.prisma.branch.findUnique({
        where: { id: q.branchId },
        select: { id: true, organizationId: true, city: true },
      });
      if (!b || (q.organizationId && b.organizationId !== q.organizationId))
        throw AppException.notFound('Филиал не найден');
      organizationFilter = b.organizationId;
      branchFilter = b;
    }
    const where: Prisma.OrganizationWhereInput = {
      status: 'ACTIVE',
      ...(organizationFilter ? { id: organizationFilter } : {}),
      ...(q.type ? { type: q.type } : {}),
      ...(q.city
        ? { branches: { some: { city: { equals: q.city, mode: 'insensitive' as const } } } }
        : {}),
    };
    const orgs = await this.prisma.organization.findMany({
      where,
      select: {
        id: true,
        name: true,
        type: true,
        branches: { where: { status: { not: 'ARCHIVED' } }, select: { city: true } },
      },
      orderBy: { name: 'asc' },
    });

    const rows: NetworkOrganizationRow[] = [];
    const internals = new Map<string, Row>();
    const problems: NetworkProblem[] = [];
    for (const o of orgs) {
      const metrics = await this.metricsFor(ctx, o.id, q, branchFilter?.id);
      internals.set(o.id, metrics);
      rows.push({
        organizationId: o.id,
        organizationName: o.name,
        type: o.type,
        cities: [...new Set(o.branches.map((b) => b.city).filter((c): c is string => !!c))].sort(),
        metrics: Object.fromEntries(
          Object.entries(metrics).map(([k, v]) => [k, v.metric]),
        ) as NetworkOrganizationRow['metrics'],
      });
      problems.push(...(await this.problemsFor(ctx, o, metrics)));
    }

    const comparison = {} as NetworkOverview['comparison'];
    for (const type of ['OWN', 'FRANCHISE'] as NetworkBranchType[]) {
      const ids = orgs.filter((o) => o.type === type).map((o) => o.id);
      comparison[type] = this.combine(ids.map((id) => internals.get(id) as Row));
    }

    const notes = [
      'Значения — из сервисов-источников (панель KPI, финансы, аналитика пробных, аудиты, академия, роялти); собственных формул панель не содержит.',
      '«Выручка» = «Оплачено» за период (карточка PAID); «оборот основных услуг» методикой не утверждён (на согласовании с заказчиком).',
      'Регион = город филиала: фильтр по городу отбирает организации; показатели считаются по организации целиком, по одному филиалу — при фильтре «филиал».',
      'Проценты в сравнении объединяются из числителей и знаменателей; конверсия пробных и «KPI франчайзи» не объединяются — методика не утверждена.',
      'Продления, посещаемость и обратная связь родителей: пустые значения означают отсутствие данных, а не ноль.',
    ];
    return {
      period: { from: q.from, to: q.to },
      filters: {
        organizationId: q.organizationId ?? null,
        branchId: q.branchId ?? null,
        city: q.city ?? null,
        type: q.type ?? null,
      },
      rows,
      comparison,
      problems,
      notes,
      generatedAt: new Date().toISOString(),
    };
  }

  // ---------------------------------------------------------------------------- показатели организации

  private async metricsFor(
    ctx: AccessContext,
    organizationId: string,
    q: NetworkOverviewQueryDto,
    branchId: string | undefined,
  ): Promise<Row> {
    const kq = { from: q.from, to: q.to, organizationId, ...(branchId ? { branchId } : {}) };
    const aq = {
      organizationId,
      ...(branchId ? { branchId } : {}),
      dateFrom: q.from,
      dateTo: q.to,
    };
    const [dash, fin, trial, audit, checklist, training, nps] = await Promise.all([
      // Из каждого источника берутся только нужные показатели: остальное (и предыдущий период) не считается.
      safe(() =>
        this.kpi.dashboard(ctx, kq, {
          cards: ['ACTIVE_CHILDREN', 'RENEWAL', 'DEBT', 'AVG_ATTENDANCE'],
          withPrevious: false,
        }),
      ),
      safe(() => this.finance.paidCard(ctx, kq)),
      safe(() => this.trials.view(ctx, kq, { withAdministrators: false })),
      ctx.has(P.AUDITS_READ) ? safe(() => this.audits.audits(ctx, aq)) : null,
      ctx.has(P.CHECKLISTS_READ) ? safe(() => this.audits.checklists(ctx, aq)) : null,
      ctx.has(P.ACADEMY_READ) || ctx.has(P.ACADEMY_ASSIGN)
        ? safe(() => this.academy.summary(ctx, { organizationId }))
        : null,
      this.nps(organizationId, q, branchId),
    ]);
    const card = (code: string) => dash?.cards.find((c) => c.code === code);
    const noKpi = na('Нет права на панель KPI или организация недоступна', 'KpiDashboardService');
    const SRC_KPI = 'KpiDashboardService.dashboard';
    return {
      activeChildren: dash
        ? cardMetric(card('ACTIVE_CHILDREN'), `${SRC_KPI}:ACTIVE_CHILDREN`)
        : noKpi,
      renewals: dash ? cardMetric(card('RENEWAL'), `${SRC_KPI}:RENEWAL`) : noKpi,
      debt: dash ? cardMetric(card('DEBT'), `${SRC_KPI}:DEBT`) : noKpi,
      attendance: dash ? cardMetric(card('AVG_ATTENDANCE'), `${SRC_KPI}:AVG_ATTENDANCE`) : noKpi,
      revenue: fin
        ? cardMetric(fin, 'KpiFinanceBlockService.finance:PAID')
        : na('Нет права на финансовый блок KPI', 'KpiFinanceBlockService.finance:PAID'),
      newSales: trial
        ? val(trial.totals.firstSales, 'TrialsAnalyticsService.view:totals.firstSales')
        : na('Нет права на аналитику пробных', 'TrialsAnalyticsService.view'),
      trialConversion: trial
        ? trial.totals.conversion === null
          ? na('Нет пробных для расчёта конверсии', 'TrialsAnalyticsService.view:totals.conversion')
          : val(trial.totals.conversion, 'TrialsAnalyticsService.view:totals.conversion')
        : na('Нет права на аналитику пробных', 'TrialsAnalyticsService.view'),
      auditsCompleted: audit
        ? val(audit.totals.auditsCompleted, 'SummaryService.audits:totals.auditsCompleted')
        : na('Нет права на аудиты', 'SummaryService.audits'),
      openCriticalFindings: audit
        ? val(
            audit.totals.openCriticalFindings,
            'SummaryService.audits:totals.openCriticalFindings',
          )
        : na('Нет права на аудиты', 'SummaryService.audits'),
      parentFeedback: nps,
      trainingOverdue: training
        ? val(training.totals.overdue, 'AcademySummaryService.summary:totals.overdue')
        : na('Нет права на академию', 'AcademySummaryService.summary'),
      checklistRuns: checklist
        ? val(checklist.totals.completed, 'SummaryService.checklists:totals.completed')
        : na('Нет права на чек-листы', 'SummaryService.checklists'),
      franchiseKpi: na(
        'Показатели франчайзи (KPI) методикой не утверждены (на согласовании с заказчиком)',
        'не определено',
      ),
    };
  }

  /** Обратная связь родителей (NPS этапа 6): средняя оценка и число ответов за период. */
  private async nps(
    organizationId: string,
    q: NetworkOverviewQueryDto,
    branchId: string | undefined,
  ): Promise<Internal> {
    const source = 'nps_responses (этап 6): средняя оценка за период';
    const agg = await this.prisma.npsResponse.aggregate({
      where: {
        organizationId,
        recordedAt: {
          gte: new Date(`${q.from}T00:00:00+05:00`),
          lt: new Date(new Date(`${q.to}T00:00:00+05:00`).getTime() + 86_400_000),
        },
        ...(branchId ? { child: { branches: { some: { branchId } } } } : {}),
      },
      _avg: { score: true },
      _sum: { score: true },
      _count: { _all: true },
    });
    if (agg._count._all === 0) return na('Нет ответов за период', source);
    return val((agg._avg.score ?? 0).toFixed(2), source, {
      num: D(agg._sum.score ?? 0),
      den: D(agg._count._all),
    });
  }

  private combine(rows: Row[]): Record<NetworkMetricKey, NetworkMetric> {
    const out = {} as Record<NetworkMetricKey, NetworkMetric>;
    const all: NetworkMetricKey[] = [
      'activeChildren',
      'revenue',
      'newSales',
      'renewals',
      'trialConversion',
      'debt',
      'attendance',
      'auditsCompleted',
      'openCriticalFindings',
      'parentFeedback',
      'trainingOverdue',
      'checklistRuns',
      'franchiseKpi',
    ];
    for (const key of all) {
      const src = rows[0]?.[key]?.metric.source ?? 'не определено';
      if (rows.length === 0) {
        out[key] = { value: null, reason: 'Нет организаций такого типа в выборке', source: src };
        continue;
      }
      if (ADDITIVE.includes(key)) {
        const have = rows.filter((r) => r[key].metric.value !== null);
        if (have.length === 0) {
          out[key] = { value: null, reason: 'Нет данных ни по одной организации', source: src };
          continue;
        }
        const total = have.reduce((a, r) => a.add(D(r[key].metric.value as string | number)), ZERO);
        out[key] = {
          value: MONEY.includes(key) ? money(total) : total.toNumber(),
          reason:
            have.length < rows.length
              ? `Учтено организаций: ${have.length} из ${rows.length} (по остальным нет данных)`
              : null,
          source: src,
        };
      } else if (RATIO.includes(key)) {
        const have = rows.filter((r) => r[key].num && r[key].den);
        const den = have.reduce((a, r) => a.add(r[key].den as Decimal), ZERO);
        if (have.length === 0 || den.isZero()) {
          out[key] = {
            value: null,
            reason: 'Нет данных для объединения числителей и знаменателей',
            source: src,
          };
          continue;
        }
        const num = have.reduce((a, r) => a.add(r[key].num as Decimal), ZERO);
        out[key] = {
          value:
            key === 'parentFeedback'
              ? num.div(den).toDecimalPlaces(2).toFixed(2)
              : (ratioPercent(num.toString(), den.toString()) ?? null),
          reason:
            have.length < rows.length
              ? `Учтено организаций: ${have.length} из ${rows.length}`
              : null,
          source: src,
        };
      } else {
        out[key] = {
          value: null,
          reason:
            'Объединение по сети не определено: методика не утверждена (на согласовании с заказчиком)',
          source: src,
        };
      }
    }
    return out;
  }

  // ---------------------------------------------------------------------------- проблемы сети

  private async problemsFor(
    ctx: AccessContext,
    org: { id: string; name: string; type: NetworkBranchType },
    metrics: Row,
  ): Promise<NetworkProblem[]> {
    const out: NetworkProblem[] = [];
    const base = { organizationId: org.id, organizationName: org.name };
    const critical = Number(metrics.openCriticalFindings.metric.value ?? 0);
    if (critical > 0)
      out.push({
        ...base,
        kind: 'CRITICAL_FINDING',
        title: 'Открытые критические нарушения',
        count: critical,
        link: `/audits/findings?severity=CRITICAL&status=OPEN&organizationId=${org.id}`,
      });
    if (org.type !== 'FRANCHISE') return out;

    const state = await this.restricted.state(org.id);
    if (state.overdue.length > 0)
      out.push({
        ...base,
        kind: 'OVERDUE_REPORT',
        title: 'Просрочены обязательные отчёты',
        count: state.overdue.length,
        link: `/franchise/reports?organizationId=${org.id}&overdue=true`,
      });
    if (state.restricted)
      out.push({
        ...base,
        kind: 'RESTRICTED_MODE',
        title: 'Ограниченный режим',
        count: 1,
        link: `/franchise/organizations/${org.id}/restriction`,
      });
    const royalty = ctx.has(P.ROYALTY_READ)
      ? await safe(() => this.royalty.summary(ctx, org.id))
      : null;
    if (royalty && D(royalty.overdueDebt).gt(0))
      out.push({
        ...base,
        kind: 'ROYALTY_DEBT',
        title: `Просроченная задолженность по роялти: ${royalty.overdueDebt} ₸`,
        count: royalty.overdueCount,
        link: `/franchise/royalty/accruals?organizationId=${org.id}`,
      });
    const blocked = await this.launchBlocked(org.id);
    if (blocked > 0)
      out.push({
        ...base,
        kind: 'LAUNCH_BLOCKED',
        title: 'Запуск заблокирован: просрочены обязательные этапы пути запуска',
        count: blocked,
        link: `/franchise/organizations/${org.id}/launch`,
      });
    return out;
  }

  /**
   * «Запуск заблокирован» (Q-FR-33, предложение разработки): этап «Запуск» не завершён, а обязательные этапы с
   * плановой датой в прошлом не завершены — по правилу ADR-069 запуск недоступен, пока они не завершены.
   */
  private async launchBlocked(organizationId: string): Promise<number> {
    const launch = await this.prisma.franchiseLaunchStage.findUnique({
      where: { organizationId_code: { organizationId, code: 'LAUNCH' } },
      select: { status: true },
    });
    if (!launch || launch.status === 'COMPLETED') return 0;
    return this.prisma.franchiseLaunchStage.count({
      where: {
        organizationId,
        mandatory: true,
        code: { not: 'LAUNCH' },
        status: { not: 'COMPLETED' },
        plannedDate: { lt: new Date() },
      },
    });
  }
}
