import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  type CapacityRanking,
  type CapacityRankingRow,
  type FreeWindow,
  type KpiBranchAnalytics,
  type KpiPeriod,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { CapacityService, resolvePeriod } from '../../branches/capacity.service.js';
import { freeWindows } from '../../branches/capacity.js';
import { validatePeriod, type AnalyticsScope } from '../scope.js';
import {
  buildRecommendations,
  loadPercentOf,
  rankLargestReserve,
  rankLimitedGrowth,
} from './capacity-ranking.js';
import { KpiDashboardService, type KpiQuery } from './dashboard.service.js';
import { sourceScope } from './kpi-scope.js';

const P = PERMISSIONS;
const DEFAULT_MIN_WINDOW_MINUTES = 60;

export interface RankingQuery {
  organizationId?: string;
  from?: string;
  to?: string;
  /** Явный порог загрузки, %: пользовательский параметр, а не утверждённое правило (Q-AN-06). */
  loadThresholdPercent?: number;
  /** Минимальная длина свободного окна, минут (по умолчанию 60). */
  minWindowMinutes?: number;
}

/**
 * Сравнение филиалов и производственной мощности (ТЗ 2.5.5). Расчёт мощности — `CapacityService`
 * (`factsFor`, пакетно); здесь только упорядочивание и рекомендации из измеримых данных
 * (`capacity-ranking.ts`). Права: `analytics.kpi.read` + `branches.analytics.read` в области.
 */
@Injectable()
export class CapacityRankingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly dashboard: KpiDashboardService,
    private readonly capacity: CapacityService,
  ) {}

  private async scopeFor(
    ctx: AccessContext,
    q: { organizationId?: string; branchId?: string },
  ): Promise<AnalyticsScope> {
    const base = await this.dashboard.baseScope(ctx, q);
    const scope = await sourceScope(this.prisma, ctx, P.BRANCHES_ANALYTICS_READ, base);
    if (!scope) throw AppException.forbidden();
    return scope;
  }

  async ranking(ctx: AccessContext, q: RankingQuery): Promise<CapacityRanking> {
    const scope = await this.scopeFor(ctx, q);
    const period = this.period(q);
    const { rows, noData, recommendations } = await this.compute(scope, period, q.minWindowMinutes);
    const threshold = q.loadThresholdPercent ?? null;
    return {
      organizationId: scope.organizationId,
      period,
      largestReserve: rankLargestReserve(rows),
      limitedByHallsOrTime: rankLimitedGrowth(rows, threshold),
      thresholdStatus: threshold === null ? 'METHODOLOGY_PENDING' : 'OK',
      thresholdQuestionId: 'Q-AN-06',
      loadThresholdPercent: threshold === null ? null : String(threshold),
      noData,
      recommendations,
      rules: [
        '«Наибольший резерв»: свободные часы залов (график доступности − занятое время) по убыванию, затем свободные места в группах.',
        '«Некуда расти без нового зала/времени»: порядок по загрузке залов (занятые / доступные часы) по убыванию; порог не утверждён — флаг выставляется только при явно заданном пороге загрузки.',
        'Филиалы без графика доступности залов в рейтинги не входят (мощность не измерима) и перечислены отдельным списком.',
        'Рекомендации — только факты: свободные окна залов, залы без графика, группы со свободными местами / сверх лимита.',
      ],
    };
  }

  /** Аналитика филиала (вкладка «Аналитика», ТЗ 2.5.2, 2.5.5): карточки, мощность, группы, рекомендации. */
  async branchAnalytics(
    ctx: AccessContext,
    branchId: string,
    q: KpiQuery & { minWindowMinutes?: number },
  ): Promise<KpiBranchAnalytics> {
    validatePeriod(q.from, q.to);
    const base = await this.dashboard.baseScope(ctx, { ...q, branchId });
    const org = base.organizationId;
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, organizationId: org },
      select: { id: true, name: true },
    });
    if (!branch) throw AppException.notFound('Филиал не найден');
    const period: KpiPeriod = { from: q.from, to: q.to };
    const dashboard = await this.dashboard.dashboard(ctx, { ...q, branchId, organizationId: org });
    const groups = await this.dashboard.groupTable(ctx, { ...q, branchId, organizationId: org });
    let capacityRow: CapacityRankingRow | null = null;
    let recommendations: KpiBranchAnalytics['recommendations'] = [];
    const scope = await sourceScope(this.prisma, ctx, P.BRANCHES_ANALYTICS_READ, {
      organizationId: org,
      branchIds: [branchId],
    });
    if (scope) {
      const r = await this.compute(
        { organizationId: org, branchIds: [branchId] },
        period,
        q.minWindowMinutes,
      );
      capacityRow = r.rows[0] ?? null;
      recommendations = r.recommendations;
    }
    return {
      organizationId: org,
      branch,
      dashboard,
      capacity: capacityRow,
      groups,
      recommendations,
    };
  }

  private period(q: { from?: string; to?: string }): KpiPeriod {
    if (q.from && q.to) validatePeriod(q.from, q.to);
    return resolvePeriod(q.from, q.to);
  }

  /** Мощность и рекомендации пакетно для филиалов области. */
  private async compute(scope: AnalyticsScope, period: KpiPeriod, minWindow?: number) {
    const branches = await this.dashboard.branchesOf(scope);
    const ids = branches.map((b) => b.id);
    const [facts, templates, groupNames] = await Promise.all([
      this.capacity.factsFor(ids, period.from, period.to),
      this.capacity.weeklyTemplates(ids),
      this.prisma.group.findMany({
        where: { branchId: { in: ids }, status: 'ACTIVE' },
        select: { id: true, name: true },
      }),
    ]);
    const nameOfGroup = new Map(groupNames.map((g) => [g.id, g.name]));
    const minMinutes = Math.max(minWindow ?? DEFAULT_MIN_WINDOW_MINUTES, 1);
    const rows: CapacityRankingRow[] = [];
    const noData: Array<{ branchId: string; name: string; reason: string }> = [];
    const recommendations: KpiBranchAnalytics['recommendations'] = [];
    for (const b of branches) {
      const f = facts.get(b.id);
      if (!f) continue;
      const loadPercent = loadPercentOf(f.totals.load);
      const row: CapacityRankingRow = {
        branchId: b.id,
        name: b.name,
        availableHours: f.totals.availableHours,
        occupiedHours: f.totals.occupiedHours,
        freeHours: f.totals.freeHours,
        loadPercent: loadPercent === null ? null : loadPercent.toFixed(1),
        groupCapacity: f.groups.capacity,
        groupEnrollments: f.groups.enrollments,
        freePlaces: f.groups.freePlaces,
        hallsWithoutSchedule: f.withoutSchedule,
        analyticsPath: `/analytics/branches/${b.id}`,
      };
      rows.push(row);
      if (f.totals.availableHours === null)
        noData.push({
          branchId: b.id,
          name: b.name,
          reason: 'Ни для одного зала не задан график доступности — резерв и загрузка не измеримы',
        });
      const windows: FreeWindow[] = [];
      for (const h of templates.halls.filter((x) => x.branchId === b.id))
        for (const w of freeWindows(
          h.availability,
          templates.slots.filter((s) => s.hallId === h.id),
          minMinutes,
        ))
          windows.push({
            hallId: h.id,
            hallName: h.name,
            dayOfWeek: w.dayOfWeek,
            startMinute: w.startMinute,
            endMinute: w.endMinute,
            minutes: w.endMinute - w.startMinute,
          });
      recommendations.push(
        ...buildRecommendations({
          branchId: b.id,
          halls: f.halls.map((h) => ({
            id: h.id,
            name: h.name,
            availabilityDefined: h.availabilityDefined,
          })),
          windows,
          groups: f.groupRows.map((g) => ({
            id: g.id,
            name: nameOfGroup.get(g.id) ?? g.id,
            capacity: g.capacity,
            enrolled: g.enrolled,
          })),
        }),
      );
    }
    return { rows, noData, recommendations };
  }
}
