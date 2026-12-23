import { Injectable } from '@nestjs/common';
import {
  EMPLOYEE_CATEGORIES,
  EMPLOYEE_CATEGORY_LABELS,
  PERMISSIONS,
  type ClientWorkReport,
  type CoachMetrics,
  type EmployeeAnalyticsRow,
  type EmployeeCategory,
  type EmployeeCategoryTab,
  type EmployeesAnalyticsDashboard,
  type KpiPeriod,
} from '@izumrud/shared';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { parseDateOnly } from '../../children-parents/shared/normalize.js';
import { money } from '../../finance/domain/money.js';
import { ClientWorkMetricsService } from '../client-work-metrics.service.js';
import { CoachMetricsService } from '../coach-metrics.service.js';
import { resolveScope, validatePeriod } from '../scope.js';
import { uuidList } from '../sql-fragments.js';
import { loadEmployeeCategories } from './employee-category.js';
import { METHODOLOGY, cell, noAccessCell, notConnectedCell } from './kpi-core.js';
import { isDenied, sourceScope } from './kpi-scope.js';
import type { KpiQuery } from './dashboard.service.js';

const P = PERMISSIONS;
const notApplicable = (reason = 'Не применимо для категории') => cell(null, reason);

/**
 * Аналитика сотрудников по категориям (ТЗ 2.5.6): Тренеры / Администраторы / МОПы / Другие. Показатели —
 * из существующих сервисов: тренеры — `CoachMetricsService` (ТЗ 2.3.9), администраторы — клиентская аналитика
 * 2.4.3 (`ClientWorkMetricsService`, без отдельного экрана менеджера продления — ТЗ 2.5.3), МОПы — первые
 * продажи (FIRST_SALE, `sold_by`), зарплата — ведомости (только `analytics.fot.read` + `payroll.read`).
 * Тайм-трекер не входит в пакет (Q-HR-03). Контакты, ИИН и документы сотрудников не выдаются.
 */
@Injectable()
export class EmployeesAnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clientWork: ClientWorkMetricsService,
    private readonly coaches: CoachMetricsService,
  ) {}

  async view(
    ctx: AccessContext,
    q: KpiQuery & { category?: EmployeeCategory },
  ): Promise<EmployeesAnalyticsDashboard> {
    validatePeriod(q.from, q.to);
    const scope = await resolveScope(
      this.prisma,
      ctx,
      P.ANALYTICS_EMPLOYEES_READ,
      q.organizationId,
      q.branchId,
    );
    const org = scope.organizationId;
    const period: KpiPeriod = { from: q.from, to: q.to };
    const toDate = parseDateOnly(q.to);

    const employees = await this.prisma.employee.findMany({
      where: {
        organizationId: org,
        hiredOn: { lte: toDate },
        OR: [{ dismissedOn: null }, { dismissedOn: { gt: toDate } }],
        ...(scope.branchIds
          ? {
              assignments: {
                some: {
                  branchId: { in: scope.branchIds },
                  validFrom: { lte: toDate },
                  OR: [{ validTo: null }, { validTo: { gte: toDate } }],
                },
              },
            }
          : {}),
      },
      select: {
        id: true,
        userId: true,
        personnelNumber: true,
        lastName: true,
        firstName: true,
        middleName: true,
        status: true,
        assignments: {
          where: {
            validFrom: { lte: toDate },
            OR: [{ validTo: null }, { validTo: { gte: toDate } }],
          },
          select: {
            isPrimary: true,
            branch: { select: { id: true, name: true } },
            position: { select: { name: true } },
          },
          orderBy: [{ isPrimary: 'desc' }, { validFrom: 'desc' }],
          take: 1,
        },
      },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { id: 'asc' }],
    });
    const categories = await loadEmployeeCategories(this.prisma, org, employees, q.to);

    const [cwReport, coachItems, firstSales, accrued] = await Promise.all([
      this.clientWorkReport(ctx, scope, period),
      this.coachMetrics(ctx, scope, period),
      this.firstSalesBySeller(ctx, scope, period),
      this.accruedByEmployee(ctx, scope, period),
    ]);
    const coachByEmployee = new Map<string, CoachMetrics>();
    for (const c of coachItems ?? []) if (c.employeeId) coachByEmployee.set(c.employeeId, c);
    const adminByUser = new Map(
      (cwReport?.byAdmin ?? []).flatMap((a) => (a.admin ? [[a.admin.id, a.metrics] as const] : [])),
    );

    const rowsOf = (category: EmployeeCategory): EmployeeAnalyticsRow[] =>
      employees
        .filter((e) => (categories.get(e.id) ?? 'OTHER') === category)
        .map((e) => {
          const a = e.assignments[0];
          const coach = coachByEmployee.get(e.id);
          const admin = e.userId ? adminByUser.get(e.userId) : undefined;
          return {
            employeeId: e.id,
            personnelNumber: e.personnelNumber,
            fullName: [e.lastName, e.firstName, e.middleName].filter(Boolean).join(' '),
            branch: a?.branch ?? null,
            position: a?.position.name ?? null,
            status: e.status,
            renewal:
              category === 'COACH'
                ? !coachItems
                  ? noAccessCell()
                  : cell(coach?.renewal.percent ?? null, 'Нет детей на продление')
                : category === 'ADMINISTRATOR'
                  ? !cwReport
                    ? noAccessCell()
                    : cell(admin?.renewal.percent ?? null, 'Нет детей на продление')
                  : notApplicable(),
            retention:
              category === 'COACH'
                ? !coachItems
                  ? noAccessCell()
                  : cell(coach?.retention.percent ?? null, 'Нулевая база на начало периода')
                : category === 'ADMINISTRATOR'
                  ? !cwReport
                    ? noAccessCell()
                    : cell(admin?.retention.percent ?? null, 'Нулевая база на начало периода')
                  : notApplicable(),
            attendance:
              category === 'COACH'
                ? !coachItems
                  ? noAccessCell()
                  : cell(coach?.attendance.percent ?? null, 'Нет отметок посещаемости')
                : notApplicable(),
            firstSales:
              category === 'MOP'
                ? !firstSales
                  ? noAccessCell()
                  : cell(e.userId ? (firstSales.get(e.userId) ?? 0) : 0)
                : notApplicable(),
            payrollAccrued: !accrued ? noAccessCell() : cell(accrued.get(e.id) ?? '0.00'),
          };
        });

    const tabs: EmployeeCategoryTab[] = EMPLOYEE_CATEGORIES.filter(
      (c) => !q.category || q.category === c,
    ).map((category) => {
      const rows = rowsOf(category);
      return {
        category,
        label: EMPLOYEE_CATEGORY_LABELS[category],
        headcount: rows.length,
        rows,
      };
    });

    return {
      organizationId: org,
      period,
      tabs,
      classification: { ...METHODOLOGY.EMPLOYEE_CATEGORY },
      timeTracker: notConnectedCell('Тайм-трекер реализуется отдельным пакетом', 'Q-HR-03'),
      notes: [
        'Продление/удержание администраторов — по правилам ТЗ 2.4.3; отдельного экрана менеджера продления нет (ТЗ 2.5.3).',
        'Посещаемость тренера — по правилу тренерского дашборда (ТЗ 2.3.9): без праздников, будущих занятий и пробных.',
        'Зарплатные суммы показываются только при payroll.read и analytics.fot.read на уровне организации.',
      ],
    };
  }

  private async clientWorkReport(
    ctx: AccessContext,
    scope: { organizationId: string; branchIds: string[] | null },
    p: KpiPeriod,
  ): Promise<ClientWorkReport | null> {
    const s = await sourceScope(this.prisma, ctx, P.CLIENT_WORK_ANALYTICS_READ, scope);
    return s ? this.clientWork.reportFor({ ...s, adminId: null }, p.from, p.to) : null;
  }

  private async coachMetrics(
    ctx: AccessContext,
    scope: { organizationId: string; branchIds: string[] | null },
    p: KpiPeriod,
  ): Promise<CoachMetrics[] | null> {
    if (!ctx.has(P.COACHES_ANALYTICS_READ)) return null;
    try {
      const single =
        scope.branchIds && scope.branchIds.length === 1 ? scope.branchIds[0] : undefined;
      const r = await this.coaches.list(ctx, {
        from: p.from,
        to: p.to,
        organizationId: scope.organizationId,
        ...(single ? { branchId: single } : {}),
      });
      return r.items;
    } catch (e) {
      if (isDenied(e)) return null;
      throw e;
    }
  }

  /** Первые продажи (FIRST_SALE) по продавцу за период (дата — в зоне филиала продажи). */
  private async firstSalesBySeller(
    ctx: AccessContext,
    scope: { organizationId: string; branchIds: string[] | null },
    p: KpiPeriod,
  ): Promise<Map<string, number> | null> {
    const s = await sourceScope(this.prisma, ctx, P.TRIALS_ANALYTICS_READ, scope);
    if (!s) return null;
    const branch = s.branchIds
      ? Prisma.sql`AND ss.branch_id IN (${uuidList(s.branchIds)})`
      : Prisma.empty;
    const rows = await this.prisma.$queryRaw<{ seller: string; n: bigint }[]>(Prisma.sql`
      SELECT ss.sold_by_id AS seller, COUNT(*) AS n
      FROM service_sales ss
      JOIN child_services cs ON cs.id = ss.service_id
      LEFT JOIN branches b ON b.id = ss.branch_id
      WHERE cs.organization_id = ${s.organizationId}::uuid AND ss.sale_type = 'FIRST_SALE'
        AND ss.sold_by_id IS NOT NULL ${branch}
        AND (ss.sold_at AT TIME ZONE COALESCE(b.time_zone, 'Asia/Almaty'))::date
          BETWEEN ${p.from}::date AND ${p.to}::date
      GROUP BY 1`);
    return new Map(rows.map((r) => [r.seller, Number(r.n)]));
  }

  /** «Начислено» по сотруднику: ведомости актуального запуска APPROVED/PAID (как ФОТ каталога). */
  private async accruedByEmployee(
    ctx: AccessContext,
    scope: { organizationId: string; branchIds: string[] | null },
    p: KpiPeriod,
  ): Promise<Map<string, string> | null> {
    const org = scope.organizationId;
    if (
      scope.branchIds !== null ||
      !ctx.canAccess(P.PAYROLL_READ, { organizationId: org }) ||
      !ctx.canAccess(P.ANALYTICS_FOT_READ, { organizationId: org })
    )
      return null;
    const rows = await this.prisma.$queryRaw<{ employee_id: string; accrued: Prisma.Decimal }[]>(
      Prisma.sql`
      SELECT ps.employee_id, SUM(ps.accrued) AS accrued
      FROM payroll_statements ps
      JOIN payroll_runs pr ON pr.id = ps.run_id
      JOIN payroll_periods pp ON pp.id = pr.period_id AND pp.current_run_id = pr.id
      WHERE ps.organization_id = ${org}::uuid AND pp.status IN ('APPROVED', 'PAID')
        AND ps.month BETWEEN ${p.from}::date AND ${p.to}::date
      GROUP BY 1`,
    );
    return new Map(rows.map((r) => [r.employee_id, money(r.accrued)]));
  }
}
