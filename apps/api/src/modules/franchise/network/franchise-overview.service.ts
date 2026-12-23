import { HttpException, Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  type FranchiseOverviewView,
  type KpiCard,
  type OverviewSection,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { validatePeriod } from '../../analytics/scope.js';
import { KpiDashboardService } from '../../analytics/kpi/dashboard.service.js';
import { KpiFinanceBlockService } from '../../analytics/kpi/finance-block.service.js';
import { TrialsAnalyticsService } from '../../analytics/kpi/trials-analytics.service.js';
import { AcademySummaryService } from '../../academy/academy-summary.service.js';
import { SummaryService } from '../../checklists/summary.service.js';
import { D } from '../../finance/domain/money.js';
import { RestrictedModeService } from '../restrictions/restricted-mode.service.js';
import { RoyaltyService } from '../royalty/royalty.service.js';
import type { OverviewQueryDto } from './network.dto.js';

const P = PERMISSIONS;

async function safe<T>(fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof HttpException && [401, 403, 404].includes(e.getStatus())) return null;
    throw e;
  }
}

const noAccess = (source: string, what: string): OverviewSection => ({
  status: 'NO_ACCESS',
  reason: `Нет права на источник: ${what}`,
  data: null,
  source,
});

function fromCard(card: KpiCard | undefined, source: string): OverviewSection {
  if (!card)
    return { status: 'NO_DATA', reason: 'Источник не вернул показатель', data: null, source };
  if (card.status === 'NO_ACCESS')
    return { status: 'NO_ACCESS', reason: card.reason, data: null, source };
  if (card.status !== 'OK')
    return { status: 'NO_DATA', reason: card.reason ?? card.status, data: null, source };
  return { status: 'OK', reason: null, data: { value: card.value, unit: card.unit }, source };
}

/**
 * Обзор карточки франчайзи (ТЗ 2.5.13; ADR-076): те же источники, что у панели KPI и сводок; блок без права на
 * источник помечается NO_ACCESS (а не нулём). Сам доступ к обзору — `franchise.overview.read` в области
 * организации или «Сеть»; чужая организация — 404.
 */
@Injectable()
export class FranchiseOverviewService {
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

  private period(q: OverviewQueryDto): { from: string; to: string } {
    const today = new Date(Date.now() + 5 * 3_600_000).toISOString().slice(0, 10);
    const from = q.from ?? `${today.slice(0, 7)}-01`;
    const to = q.to ?? today;
    validatePeriod(from, to);
    return { from, to };
  }

  async overview(
    ctx: AccessContext,
    organizationId: string,
    q: OverviewQueryDto,
  ): Promise<FranchiseOverviewView> {
    if (!ctx.canAccess(P.FRANCHISE_OVERVIEW_READ, { organizationId }))
      throw ctx.has(P.FRANCHISE_OVERVIEW_READ)
        ? AppException.notFound('Организация не найдена')
        : AppException.forbidden();
    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true, name: true, type: true },
    });
    if (!org || org.type !== 'FRANCHISE') throw AppException.notFound('Франчайзи не найден');
    const period = this.period(q);
    const kq = { ...period, organizationId };
    const aq = { organizationId, dateFrom: period.from, dateTo: period.to };
    const now = new Date();

    const [dash, fin, trial, audit, training, state, royalty, profile, reportGroups, acts] =
      await Promise.all([
        safe(() => this.kpi.dashboard(ctx, kq)),
        safe(() => this.finance.finance(ctx, kq)),
        safe(() => this.trials.view(ctx, kq)),
        ctx.has(P.AUDITS_READ) ? safe(() => this.audits.audits(ctx, aq)) : null,
        ctx.has(P.ACADEMY_READ) ? safe(() => this.academy.summary(ctx, { organizationId })) : null,
        this.restricted.state(organizationId, now),
        ctx.has(P.ROYALTY_READ) ? safe(() => this.royalty.summary(ctx, organizationId)) : null,
        this.prisma.franchiseProfile.findUnique({
          where: { organizationId },
          select: { registrationId: true, contractNumber: true, contractDate: true },
        }),
        this.prisma.franchiseReport.groupBy({
          by: ['status'],
          where: { organizationId },
          _count: { _all: true },
        }),
        this.prisma.franchiseTransferAct.count({ where: { organizationId } }),
      ]);
    const registrationDocs = profile?.registrationId
      ? await this.prisma.franchiseRegistrationDocument.count({
          where: { registrationId: profile.registrationId },
        })
      : 0;
    const card = (code: string) => dash?.cards.find((c) => c.code === code);
    const rep = (s: string) => reportGroups.find((g) => g.status === s)?._count._all ?? 0;

    const sections: FranchiseOverviewView['sections'] = {
      revenue: fin
        ? fromCard(fin.paid, 'KpiFinanceBlockService.finance:PAID (оплачено за период)')
        : noAccess('KpiFinanceBlockService.finance', 'финансовый блок KPI'),
      attendance: dash
        ? fromCard(card('AVG_ATTENDANCE'), 'KpiDashboardService.dashboard:AVG_ATTENDANCE')
        : noAccess('KpiDashboardService.dashboard', 'панель KPI'),
      sales: trial
        ? {
            status: 'OK',
            reason: null,
            data: {
              firstSales: trial.totals.firstSales,
              bookings: trial.totals.bookings,
              conversion: trial.totals.conversion,
            },
            source: 'TrialsAnalyticsService.view:totals',
          }
        : noAccess('TrialsAnalyticsService.view', 'аналитика пробных'),
      quality: audit
        ? {
            status: 'OK',
            reason: null,
            data: {
              auditsCompleted: audit.totals.auditsCompleted,
              openFindings: audit.totals.openFindings,
              openCriticalFindings: audit.totals.openCriticalFindings,
            },
            source: 'SummaryService.audits:totals',
          }
        : noAccess('SummaryService.audits', 'аудиты'),
      training: training
        ? {
            status: 'OK',
            reason: null,
            data: { ...training.totals },
            source: 'AcademySummaryService.summary:totals',
          }
        : noAccess('AcademySummaryService.summary', 'академия'),
      documents: {
        status: 'OK',
        reason: null,
        data: {
          contractNumber: profile?.contractNumber ?? null,
          contractDate: profile?.contractDate?.toISOString().slice(0, 10) ?? null,
          registrationDocuments: registrationDocs,
          transferActs: acts,
        },
        source: 'franchise_profiles, franchise_registration_documents, franchise_transfer_acts',
      },
      reporting: {
        status: 'OK',
        reason: null,
        data: {
          draft: rep('DRAFT'),
          submitted: rep('SUBMITTED'),
          inReview: rep('IN_REVIEW'),
          needsRevision: rep('NEEDS_REVISION'),
          accepted: rep('ACCEPTED'),
          overdueMandatory: state.overdue.length,
        },
        source: 'franchise_reports; RestrictedModeService.state',
      },
      obligations: royalty
        ? {
            status: 'OK',
            reason: null,
            data: {
              overdueReports: state.overdue.length,
              restrictedMode: state.restricted,
              royaltyDebt: royalty.debt,
              royaltyOverdueDebt: royalty.overdueDebt,
              royaltyOverdueCount: royalty.overdueCount,
            },
            source: 'RoyaltyService.summary; RestrictedModeService.state',
          }
        : {
            status: 'NO_ACCESS',
            reason: 'Нет права на реестр роялти; показаны только отчёты',
            data: { overdueReports: state.overdue.length, restrictedMode: state.restricted },
            source: 'RestrictedModeService.state',
          },
    };

    const warnings: FranchiseOverviewView['warnings'] = [];
    if (state.restricted)
      warnings.push({
        kind: 'RESTRICTED_MODE',
        title: 'Ограниченный режим: просрочен обязательный отчёт',
        link: '/franchise/reports',
      });
    else if (state.overdue.length)
      warnings.push({
        kind: 'OVERDUE_REPORT',
        title: `Просрочено обязательных отчётов: ${state.overdue.length}`,
        link: '/franchise/reports',
      });
    if (audit && audit.totals.openCriticalFindings > 0)
      warnings.push({
        kind: 'CRITICAL_FINDING',
        title: `Открытых критических нарушений: ${audit.totals.openCriticalFindings}`,
        link: '/audits/findings',
      });
    if (royalty && D(royalty.overdueDebt).gt(0))
      warnings.push({
        kind: 'ROYALTY_DEBT',
        title: `Просроченная задолженность по роялти: ${royalty.overdueDebt} ₸`,
        link: '/franchise/royalty',
      });
    if (training && training.totals.overdue > 0)
      warnings.push({
        kind: 'TRAINING_OVERDUE',
        title: `Просрочено назначений обучения: ${training.totals.overdue}`,
        link: '/academy/my/assignments',
      });
    if (ctx.has(P.FRANCHISE_RECOMMENDATIONS_READ)) {
      const open = await this.prisma.franchiseRecommendation.count({
        where: { organizationId, status: 'NOT_ANSWERED', withdrawnAt: null },
      });
      if (open > 0)
        warnings.push({
          kind: 'RECOMMENDATION_NOT_ANSWERED',
          title: `Рекомендации ГО без ответа: ${open}`,
          link: '/franchise/recommendations',
        });
    }
    return {
      organizationId,
      organizationName: org.name,
      period,
      sections,
      warnings,
      generatedAt: now.toISOString(),
    };
  }
}
