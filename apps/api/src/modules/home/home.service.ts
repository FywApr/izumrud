import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  type HomeSummary,
  type HomeTrialItem,
  type HomeWidgetKey,
} from '@izumrud/shared';
import type { RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { ChildrenAccessPolicy } from '../children-parents/shared/access.policy.js';
import { fullName, parseDateOnly, todayIso } from '../children-parents/shared/normalize.js';
import { monthEnd } from '../finance/domain/billing.js';
import { AwaitingPaymentService } from '../finance/awaiting-payment.service.js';
import { DebtorsService } from '../finance/debtors.service.js';
import { myCoachIds } from '../tasks/accounting-scope.js';
import { TasksService } from '../tasks/tasks.service.js';

const P = PERMISSIONS;
const UPCOMING_LIMIT = 5;
const ANALYTICS_PERMISSIONS = [
  P.ANALYTICS_KPI_READ,
  P.ANALYTICS_REPORTS_READ,
  P.ANALYTICS_EMPLOYEES_READ,
  P.BRANCHES_ANALYTICS_READ,
  P.CLIENT_WORK_ANALYTICS_READ,
  P.TRIALS_ANALYTICS_READ,
  P.COACHES_ANALYTICS_READ,
] as const;

/**
 * Главная под роль (Д5, Доработки 17.12.2026). Виджеты выбираются по РАЗРЕШЕНИЯМ пользователя (роли
 * редактируемые, назначений может быть несколько), а не по коду роли. Только агрегаты и короткие списки:
 * без ИИН, контактов, документов и сумм вне права `finance.read`. Область данных — всегда по назначениям
 * доступа; «мои» для МОП — ответственный/автор записи на пробное и продавец абонемента (Q-FB17-04).
 */
@Injectable()
export class HomeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: ChildrenAccessPolicy,
    private readonly awaiting: AwaitingPaymentService,
    private readonly debtors: DebtorsService,
    private readonly tasks: TasksService,
  ) {}

  async summary(ctx: AccessContext, user: RequestUser): Promise<HomeSummary> {
    const widgets: HomeWidgetKey[] = [];
    const [mop, admin, accounting] = await Promise.all([
      ctx.has(P.TRIALS_MANAGE) || ctx.has(P.SERVICES_ENROLL) ? this.mop(ctx, user) : null,
      ctx.has(P.FINANCE_READ) ? this.admin(ctx, user) : null,
      this.accounting(ctx),
    ]);
    const manager = ANALYTICS_PERMISSIONS.some((p) => ctx.has(p))
      ? {
          kpi: ctx.has(P.ANALYTICS_KPI_READ),
          reports: ctx.has(P.ANALYTICS_REPORTS_READ),
          employees: ctx.has(P.ANALYTICS_EMPLOYEES_READ),
        }
      : null;
    if (mop) widgets.push('MOP');
    if (admin) widgets.push('ADMIN');
    if (manager) widgets.push('MANAGER');
    if (accounting) widgets.push('ACCOUNTING');
    return { mop, admin, manager, accounting, widgets, generatedAt: new Date().toISOString() };
  }

  private async mop(ctx: AccessContext, user: RequestUser): Promise<HomeSummary['mop']> {
    const now = new Date();
    // Мои ближайшие пробные: я ответственный или автор записи; область — по праву на пробные.
    const trialPermission = ctx.has(P.TRIALS_MANAGE) ? P.TRIALS_MANAGE : P.TRIALS_READ;
    const trialScope = ctx.scopeFilter(trialPermission);
    let upcoming: HomeTrialItem[] = [];
    let upcomingTotal = 0;
    if (trialScope.kind !== 'none') {
      const where: Prisma.TrialBookingWhereInput = {
        status: 'BOOKED',
        lesson: { startsAt: { gt: now } },
        OR: [{ responsibleUserId: user.id }, { createdById: user.id }],
        ...(trialScope.kind === 'scoped'
          ? {
              AND: [
                {
                  OR: [
                    ...(trialScope.organizationIds.length
                      ? [{ organizationId: { in: trialScope.organizationIds } }]
                      : []),
                    ...(trialScope.branchIds.length
                      ? [{ branchId: { in: trialScope.branchIds } }]
                      : []),
                  ],
                },
              ],
            }
          : {}),
      };
      const [total, rows] = await this.prisma.$transaction([
        this.prisma.trialBooking.count({ where }),
        this.prisma.trialBooking.findMany({
          where,
          orderBy: [{ lesson: { startsAt: 'asc' } }, { id: 'asc' }],
          take: UPCOMING_LIMIT,
          select: {
            id: true,
            child: { select: { id: true, lastName: true, firstName: true, middleName: true } },
            group: { select: { id: true, name: true } },
            branch: { select: { id: true, name: true } },
            lesson: { select: { startsAt: true } },
          },
        }),
      ]);
      upcomingTotal = total;
      upcoming = rows.map((r) => ({
        bookingId: r.id,
        startsAt: r.lesson.startsAt.toISOString(),
        child: { id: r.child.id, fullName: fullName(r.child) },
        group: r.group,
        branch: r.branch,
      }));
    }
    // «Не записаны» (Д4): статус «Пробное» без действующей записи — в моей области карточек.
    const childScope = this.policy.childScopeWhere(ctx, P.CHILDREN_READ);
    const notBooked = childScope
      ? await this.prisma.child.count({
          where: {
            AND: [
              childScope,
              { status: 'TRIAL' },
              { trialBookings: { none: { status: 'BOOKED' } } },
            ],
          },
        })
      : 0;
    // Мои неоплаченные (Ф4, `mine` = продавец текущий пользователь); без finance.read — null.
    let awaitingPayment: { count: number; amount: string } | null = null;
    if (ctx.has(P.FINANCE_READ)) {
      const r = await this.awaiting.list(ctx, user, { mine: true, page: 1, pageSize: 1 });
      awaitingPayment = { count: r.totals.rows, amount: r.totals.amountDue };
    }
    return {
      upcomingTrials: upcoming,
      upcomingTrialsTotal: upcomingTotal,
      notBooked,
      awaitingPayment,
    };
  }

  private async admin(ctx: AccessContext, user: RequestUser): Promise<HomeSummary['admin']> {
    void user;
    const d = await this.debtors.summary(ctx, { months: 3 });
    // Продления: действующие услуги, плановое окончание в текущем месяце — в области услуг и карточек.
    let renewalsDue: number | null = null;
    const servicesScope = ctx.scopeFilter(P.SERVICES_READ);
    const childScope = this.policy.childScopeWhere(ctx, P.CHILDREN_READ);
    if (servicesScope.kind !== 'none' && childScope) {
      const month = todayIso().slice(0, 7);
      const and: Prisma.ChildServiceWhereInput[] = [
        { child: childScope },
        { status: 'ACTIVE' },
        {
          plannedEndDate: {
            gte: parseDateOnly(`${month}-01`),
            lte: parseDateOnly(monthEnd(`${month}-01`)),
          },
        },
      ];
      if (servicesScope.kind === 'scoped')
        and.push({
          OR: [
            ...(servicesScope.organizationIds.length
              ? [{ organizationId: { in: servicesScope.organizationIds } }]
              : []),
            ...(servicesScope.branchIds.length
              ? [{ branchId: { in: servicesScope.branchIds } }]
              : []),
          ],
        });
      renewalsDue = await this.prisma.childService.count({ where: { AND: and } });
    }
    return { debtors: { count: d.total, amount: d.amount }, renewalsDue };
  }

  /** Блок учёта: у сотрудника есть закрепления либо право создавать заявления на перерасчёт. */
  private async accounting(ctx: AccessContext): Promise<HomeSummary['accounting']> {
    if (!ctx.has(P.FINANCE_RECALC_REQUEST) && !ctx.has(P.TASKS_PROCESS)) return null;
    const coaches = await myCoachIds(this.prisma, ctx.userId);
    if (coaches.length === 0 && !ctx.has(P.FINANCE_RECALC_REQUEST)) return null;
    return this.tasks.accountingSummary(ctx);
  }
}
