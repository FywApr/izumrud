import { Injectable } from '@nestjs/common';
import {
  COACH_REQUIRED_DOCUMENT_TYPES,
  DEFAULT_DOCUMENT_EXPIRING_DAYS,
  OPEN_TASK_STATUSES,
  SLA_RUNNING_STATUSES,
  type CoachMetrics,
  type CoachMetricsReport,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { dateOnly, todayIso } from '../children-parents/shared/normalize.js';
import { toScopeInfo } from '../employees/employee-access.js';
import { money, ZERO, D } from '../finance/domain/money.js';
import { AnalyticsSettingsService } from './analytics-settings.service.js';
import { coachAttentionReasons, coachCertificateStatuses } from './domain/coach-attention.js';
import {
  churnMetric,
  isActiveClient,
  ratioMetric,
  renewalMetric,
  resolveFact,
  retentionMetric,
  type ChildFact,
} from './domain/client-metrics.js';
import { P, resolveScope, validatePeriod, type AnalyticsScope } from './scope.js';
import {
  childStatusAt,
  serviceActiveOn,
  serviceContinuesAfter,
  serviceCoachAt,
  serviceRenewalDue,
  uuidList,
} from './sql-fragments.js';

const TZ = 'Asia/Almaty';

interface PairRow {
  coach_id: string;
  child_id: string;
  status_start: string | null;
  status_end: string | null;
  main_start: boolean;
  main_end_coach: boolean;
  main_end_any: boolean;
  renewal_required: boolean;
  renewal_continued: boolean;
}

/**
 * Показатели тренеров для дашбордов (ТЗ 2.3.13, 2.4.3): только реальные данные.
 *  - дети: действующие клиенты с основной услугой у тренера на конец периода;
 *  - тренер услуги на дату: у группового абонемента — по истории назначений группы
 *    (`group_coach_assignments`, иначе текущий тренер группы), иначе тренер услуги;
 *  - посещаемость: присутствовал / все отметки на проведённых занятиях тренера в периоде
 *    (праздники, отменённые и перенесённые занятия, пробные — не входят);
 *  - удержание и продление — те же формулы, что для администраторов (основа — дети тренера на начало);
 *  - пробные — записи на пробные занятия тренера в периоде (без отменённых);
 *  - задолженность — только при праве `coaches.analytics.finance.read`.
 * Границы суток — Asia/Almaty (зона сети).
 */
export interface CoachesListQuery {
  from: string;
  to: string;
  organizationId?: string;
  branchId?: string;
  departmentId?: string;
  coachId?: string;
}

/** Результат расчёта показателей с контекстом области (для сводного и индивидуального дашбордов). */
export interface CoachReportContext {
  scope: AnalyticsScope;
  /** Тренер-зритель (своя запись `coaches`), если доступ — «только себя». */
  ownCoachId: string | null;
  withFinance: boolean;
  targetPercent: string;
  items: CoachMetrics[];
  signals: CoachSignals;
}

/** Справки тренера и задачи — сигналы зоны внимания (ТЗ 2.3.9) и разделы дашборда 2.3.8. */
export interface CoachSignals {
  /** null — справки не оценены (скрыты от зрителя или нет кадровой карточки). */
  certificates: Map<string, ReturnType<typeof coachCertificateStatuses> | null>;
  /** null — у тренера нет учётной записи. */
  tasks: Map<string, { open: number; overdue: number } | null>;
}

@Injectable()
export class CoachMetricsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AnalyticsSettingsService,
  ) {}

  /**
   * Область чтения показателей тренеров: руководство — `coaches.analytics.read` в области; тренер —
   * `schedule.read.own`, только своя запись `coaches`. `self` — запрос «мой дашборд»: используется
   * своя запись тренера и при наличии у пользователя прав руководителя.
   */
  async scopeFor(
    ctx: AccessContext,
    q: { organizationId?: string; branchId?: string },
    self = false,
  ): Promise<{ scope: AnalyticsScope; ownCoachId: string | null }> {
    if (!ctx.has(P.COACHES_ANALYTICS_READ) && !ctx.has(P.SCHEDULE_READ_OWN))
      throw AppException.forbidden();
    if (self) {
      const coach = await this.prisma.coach.findUnique({
        where: { userId: ctx.userId },
        select: { id: true, organizationId: true },
      });
      if (!coach) throw AppException.notFound('Тренер не найден');
      const permission = ctx.has(P.SCHEDULE_READ_OWN)
        ? P.SCHEDULE_READ_OWN
        : P.COACHES_ANALYTICS_READ;
      const scope = await resolveScope(
        this.prisma,
        ctx,
        permission,
        q.organizationId ?? coach.organizationId,
        q.branchId,
      );
      if (scope.organizationId !== coach.organizationId)
        throw AppException.notFound('Данные не найдены');
      return { scope, ownCoachId: coach.id };
    }
    if (ctx.has(P.COACHES_ANALYTICS_READ))
      return {
        scope: await resolveScope(
          this.prisma,
          ctx,
          P.COACHES_ANALYTICS_READ,
          q.organizationId,
          q.branchId,
        ),
        ownCoachId: null,
      };
    const coach = await this.prisma.coach.findUnique({
      where: { userId: ctx.userId },
      select: { id: true, organizationId: true },
    });
    if (!coach) throw AppException.forbidden();
    const scope = await resolveScope(
      this.prisma,
      ctx,
      P.SCHEDULE_READ_OWN,
      q.organizationId ?? coach.organizationId,
      q.branchId,
    );
    if (scope.organizationId !== coach.organizationId)
      throw AppException.notFound('Данные не найдены');
    return { scope, ownCoachId: coach.id };
  }

  /** Финансовые колонки — только при `coaches.analytics.finance.read` на всю запрошенную область. */
  private financeVisible(ctx: AccessContext, scope: AnalyticsScope): boolean {
    if (ctx.canAccess(P.COACHES_ANALYTICS_FINANCE_READ, { organizationId: scope.organizationId }))
      return true;
    return scope.branchIds
      ? scope.branchIds.every((b) =>
          ctx.canAccess(P.COACHES_ANALYTICS_FINANCE_READ, {
            organizationId: scope.organizationId,
            branchId: b,
          }),
        )
      : false;
  }

  /**
   * Тренеры подразделения: сотрудник тренера имел назначение в подразделении, действовавшее в периоде
   * (кадровая история, ТЗ 2.3.2). Подразделение другой организации → 404.
   */
  private async departmentCoachIds(
    organizationId: string,
    departmentId: string,
    from: string,
    to: string,
  ): Promise<Set<string>> {
    const dep = await this.prisma.department.findFirst({
      where: { id: departmentId, organizationId },
      select: { id: true },
    });
    if (!dep) throw AppException.notFound('Подразделение не найдено');
    const rows = await this.prisma.coach.findMany({
      where: {
        organizationId,
        employee: {
          assignments: {
            some: {
              departmentId,
              validFrom: { lte: new Date(`${to}T00:00:00Z`) },
              OR: [{ validTo: null }, { validTo: { gte: new Date(`${from}T00:00:00Z`) } }],
            },
          },
        },
      },
      select: { id: true },
    });
    return new Set(rows.map((r) => r.id));
  }

  /** Общий расчёт для сводного (2.3.9) и индивидуального (2.3.8) дашбордов. */
  async build(
    ctx: AccessContext,
    q: CoachesListQuery,
    opts: { only?: string; self?: boolean } = {},
  ): Promise<CoachReportContext> {
    validatePeriod(q.from, q.to);
    const { scope, ownCoachId } = await this.scopeFor(ctx, q, opts.self ?? false);
    for (const requested of [opts.only, q.coachId])
      if (requested && ownCoachId && requested !== ownCoachId)
        throw AppException.notFound('Тренер не найден');
    const filterCoach = ownCoachId ?? opts.only ?? q.coachId ?? null;
    const withFinance = this.financeVisible(ctx, scope);
    const { retentionTargetPercent } = await this.settings.get(scope.organizationId);
    const restrict = q.departmentId
      ? await this.departmentCoachIds(scope.organizationId, q.departmentId, q.from, q.to)
      : null;
    const base = await this.compute(scope, q.from, q.to, filterCoach, withFinance, {
      targetPercent: retentionTargetPercent,
      restrictCoachIds: restrict,
      forceInclude: ownCoachId !== null,
    });
    const signals = await this.signals(
      ctx,
      scope,
      base.map((m) => m.coach.id),
    );
    const items = base.map((m) => {
      const certs = signals.certificates.get(m.coach.id) ?? null;
      const tasks = signals.tasks.get(m.coach.id) ?? null;
      return {
        ...m,
        certificatesChecked: certs !== null,
        attention: coachAttentionReasons({
          retention: m.retention,
          certificates: certs ? certs.map((c) => c.status) : null,
          overdueTasks: tasks ? tasks.overdue : null,
        }),
      };
    });
    return {
      scope,
      ownCoachId,
      withFinance,
      targetPercent: retentionTargetPercent,
      items,
      signals,
    };
  }

  async list(ctx: AccessContext, q: CoachesListQuery, only?: string): Promise<CoachMetricsReport> {
    const r = await this.build(ctx, q, { only });
    if (only && r.items.length === 0) throw AppException.notFound('Тренер не найден');
    return {
      organizationId: r.scope.organizationId,
      period: { from: q.from, to: q.to },
      retentionTargetPercent: r.targetPercent,
      financeVisible: r.withFinance,
      items: r.items,
    };
  }

  /**
   * Справки (только статусы) и задачи тренеров. Справки видны самому тренеру и держателям
   * `employees.documents.medical.read` в области сотрудника (как вкладка «Документы», ТЗ 2.3.3);
   * задачи — открытые/просроченные, назначенные учётной записи тренера, в области запроса.
   */
  async signals(
    ctx: AccessContext,
    scope: AnalyticsScope,
    coachIds: readonly string[],
  ): Promise<CoachSignals> {
    const certificates: CoachSignals['certificates'] = new Map();
    const tasks: CoachSignals['tasks'] = new Map();
    if (coachIds.length === 0) return { certificates, tasks };
    const coaches = await this.prisma.coach.findMany({
      where: { id: { in: [...coachIds] }, organizationId: scope.organizationId },
      select: {
        id: true,
        userId: true,
        employee: {
          select: {
            id: true,
            organizationId: true,
            status: true,
            userId: true,
            assignments: { select: { branchId: true, validTo: true } },
          },
        },
      },
    });
    const visibleEmployees = new Map<string, string>(); // employeeId → coachId
    for (const c of coaches) {
      certificates.set(c.id, null);
      if (!c.employee) continue;
      const info = toScopeInfo(c.employee);
      const self = c.userId !== null && c.userId === ctx.userId;
      if (
        self ||
        ctx.canAccessAny(P.EMPLOYEES_DOCUMENTS_MEDICAL_READ, info.organizationId, info.branchIds)
      )
        visibleEmployees.set(c.employee.id, c.id);
    }
    if (visibleEmployees.size > 0) {
      const settings = await this.prisma.organizationHrSettings.findUnique({
        where: { organizationId: scope.organizationId },
        select: { documentExpiringDays: true },
      });
      const expiringDays = settings?.documentExpiringDays ?? DEFAULT_DOCUMENT_EXPIRING_DAYS;
      const docs = await this.prisma.employeeDocument.findMany({
        where: {
          employeeId: { in: [...visibleEmployees.keys()] },
          archivedAt: null,
          type: { in: [...COACH_REQUIRED_DOCUMENT_TYPES] },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { employeeId: true, type: true, validUntil: true },
      });
      const today = todayIso();
      for (const [employeeId, coachId] of visibleEmployees) {
        const rows = docs
          .filter((d) => d.employeeId === employeeId)
          .map((d) => ({ type: d.type, validUntil: d.validUntil ? dateOnly(d.validUntil) : null }));
        certificates.set(coachId, coachCertificateStatuses(rows, today, expiringDays));
      }
    }
    const userOf = new Map<string, string>();
    for (const c of coaches) {
      tasks.set(c.id, c.userId ? { open: 0, overdue: 0 } : null);
      if (c.userId) userOf.set(c.userId, c.id);
    }
    if (userOf.size > 0) {
      const now = new Date();
      const rows = await this.prisma.$queryRaw<
        { assignee_id: string; open: bigint; overdue: bigint }[]
      >`
        SELECT t.assignee_id,
          COUNT(*) AS open,
          COUNT(*) FILTER (WHERE t.status::text IN (${Prisma.join([...SLA_RUNNING_STATUSES])})
            AND t.due_at IS NOT NULL AND t.due_at < ${now}) AS overdue
        FROM tasks t
        WHERE t.organization_id = ${scope.organizationId}::uuid
          ${this.branchFilter(scope, 't.branch_id')}
          AND t.assignee_id IN (${uuidList([...userOf.keys()])})
          AND t.status::text IN (${Prisma.join([...OPEN_TASK_STATUSES])})
        GROUP BY t.assignee_id`;
      for (const r of rows) {
        const coachId = userOf.get(r.assignee_id);
        if (coachId) tasks.set(coachId, { open: Number(r.open), overdue: Number(r.overdue) });
      }
    }
    return { certificates, tasks };
  }

  private branchFilter(scope: AnalyticsScope, col: string) {
    return scope.branchIds
      ? Prisma.sql`AND ${Prisma.raw(col)} IN (${uuidList(scope.branchIds)})`
      : Prisma.empty;
  }

  async compute(
    scope: AnalyticsScope,
    from: string,
    to: string,
    onlyCoachId: string | null,
    withFinance: boolean,
    opts: {
      targetPercent: string;
      /** Ограничение набора тренеров (фильтр подразделения); null — без ограничения. */
      restrictCoachIds?: Set<string> | null;
      /** Включить `onlyCoachId` даже без данных и филиалов в области (свой дашборд тренера). */
      forceInclude?: boolean;
    },
  ): Promise<CoachMetrics[]> {
    const org = scope.organizationId;
    const dFrom = Prisma.sql`${from}::date`;
    const dTo = Prisma.sql`${to}::date`;
    const t0 = Prisma.sql`((${from}::date)::timestamp AT TIME ZONE ${TZ})`;
    const t1 = Prisma.sql`((${to}::date + 1)::timestamp AT TIME ZONE ${TZ})`;
    const svcBranch = this.branchFilter(scope, 'cs.branch_id');
    const coachAt = (d: Prisma.Sql) => serviceCoachAt('cs', 'g', d);

    const pairs = await this.prisma.$queryRaw<PairRow[]>`
      WITH pairs AS (
        SELECT DISTINCT u.coach_id, u.child_id FROM (
          SELECT ${coachAt(dFrom)} AS coach_id, cs.child_id
            FROM child_services cs LEFT JOIN groups g ON g.id = cs.group_id
            WHERE cs.organization_id = ${org}::uuid ${svcBranch} AND ${serviceActiveOn('cs', dFrom)}
          UNION ALL
          SELECT ${coachAt(dTo)}, cs.child_id
            FROM child_services cs LEFT JOIN groups g ON g.id = cs.group_id
            WHERE cs.organization_id = ${org}::uuid ${svcBranch} AND ${serviceActiveOn('cs', dTo)}
          UNION ALL
          SELECT ${coachAt(Prisma.sql`cs.planned_end_date`)}, cs.child_id
            FROM child_services cs LEFT JOIN groups g ON g.id = cs.group_id
            WHERE cs.organization_id = ${org}::uuid ${svcBranch} AND ${serviceRenewalDue('cs', from, to)}
        ) u WHERE u.coach_id IS NOT NULL
      )
      SELECT p.coach_id, p.child_id,
        ${childStatusAt('ch', t0)} AS status_start,
        ${childStatusAt('ch', t1)} AS status_end,
        EXISTS (SELECT 1 FROM child_services cs LEFT JOIN groups g ON g.id = cs.group_id
          WHERE cs.child_id = p.child_id AND cs.organization_id = ${org}::uuid ${svcBranch}
            AND ${serviceActiveOn('cs', dFrom)} AND ${coachAt(dFrom)} = p.coach_id) AS main_start,
        EXISTS (SELECT 1 FROM child_services cs LEFT JOIN groups g ON g.id = cs.group_id
          WHERE cs.child_id = p.child_id AND cs.organization_id = ${org}::uuid ${svcBranch}
            AND ${serviceActiveOn('cs', dTo)} AND ${coachAt(dTo)} = p.coach_id) AS main_end_coach,
        EXISTS (SELECT 1 FROM child_services cs WHERE cs.child_id = p.child_id
            AND ${serviceActiveOn('cs', dTo)}) AS main_end_any,
        (req.pe IS NOT NULL) AS renewal_required,
        (req.pe IS NOT NULL AND EXISTS (SELECT 1 FROM child_services cs WHERE cs.child_id = p.child_id
          AND ${serviceContinuesAfter('cs', Prisma.sql`req.pe`)})) AS renewal_continued
      FROM pairs p
      JOIN children ch ON ch.id = p.child_id
      LEFT JOIN LATERAL (
        SELECT MAX(cs.planned_end_date) AS pe
        FROM child_services cs LEFT JOIN groups g ON g.id = cs.group_id
        WHERE cs.child_id = p.child_id AND cs.organization_id = ${org}::uuid ${svcBranch}
          AND ${serviceRenewalDue('cs', from, to)} AND ${coachAt(Prisma.sql`cs.planned_end_date`)} = p.coach_id
      ) req ON true
      ${onlyCoachId ? Prisma.sql`WHERE p.coach_id = ${onlyCoachId}::uuid` : Prisma.empty}`;

    const groups = await this.prisma.$queryRaw<{ coach_id: string; n: bigint }[]>`
      SELECT COALESCE((SELECT gca.coach_id FROM group_coach_assignments gca
          WHERE gca.group_id = g.id AND gca.valid_from <= ${dTo}
            AND (gca.valid_to IS NULL OR gca.valid_to >= ${dTo})
          ORDER BY gca.valid_from DESC LIMIT 1), g.coach_id) AS coach_id, COUNT(*) AS n
      FROM groups g
      WHERE g.organization_id = ${org}::uuid ${this.branchFilter(scope, 'g.branch_id')}
        AND g.status = 'ACTIVE' AND g.created_at < ${t1}
      GROUP BY 1`;

    const attendance = await this.prisma.$queryRaw<
      { coach_id: string; total: bigint; present: bigint }[]
    >`
      SELECT l.coach_id, COUNT(*) AS total, COUNT(*) FILTER (WHERE am.status = 'PRESENT') AS present
      FROM attendance_marks am JOIN lessons l ON l.id = am.lesson_id
      WHERE l.organization_id = ${org}::uuid ${this.branchFilter(scope, 'l.branch_id')}
        AND l.date BETWEEN ${dFrom} AND ${dTo}
        AND l.status = 'SCHEDULED' AND l.kind <> 'TRIAL' AND l.starts_at <= now()
        AND NOT EXISTS (SELECT 1 FROM school_holidays h
          WHERE h.organization_id = l.organization_id AND h.date = l.date AND h.archived_at IS NULL)
      GROUP BY l.coach_id`;

    const trials = await this.prisma.$queryRaw<
      { coach_id: string; bookings: bigint; attended: bigint; no_show: bigint }[]
    >`
      SELECT tb.coach_id,
        COUNT(*) FILTER (WHERE tb.status <> 'CANCELLED') AS bookings,
        COUNT(*) FILTER (WHERE tb.status = 'ATTENDED') AS attended,
        COUNT(*) FILTER (WHERE tb.status = 'NO_SHOW') AS no_show
      FROM trial_bookings tb JOIN lessons l ON l.id = tb.lesson_id
      WHERE tb.organization_id = ${org}::uuid ${this.branchFilter(scope, 'tb.branch_id')}
        AND l.date BETWEEN ${dFrom} AND ${dTo}
      GROUP BY tb.coach_id`;

    // Задолженность детей тренера на конец периода (все непогашенные начисления ребёнка).
    const debtByChild = new Map<string, Prisma.Decimal>();
    if (withFinance) {
      const childIds = [...new Set(pairs.filter((p) => p.main_end_coach).map((p) => p.child_id))];
      for (let i = 0; i < childIds.length; i += 1000) {
        const rows = await this.prisma.$queryRaw<{ child_id: string; debt: Prisma.Decimal }[]>`
          SELECT c.child_id, SUM(GREATEST(c.amount + COALESCE(adj.s, 0) - COALESCE(al.s, 0), 0)) AS debt
          FROM charges c
          LEFT JOIN LATERAL (SELECT SUM(ca.amount) AS s FROM charge_adjustments ca WHERE ca.charge_id = c.id) adj ON true
          LEFT JOIN LATERAL (SELECT SUM(pa.amount) AS s FROM payment_allocations pa
            WHERE pa.charge_id = c.id AND pa.revoked_at IS NULL) al ON true
          WHERE c.child_id IN (${uuidList(childIds.slice(i, i + 1000))})
          GROUP BY c.child_id`;
        for (const r of rows) debtByChild.set(r.child_id, r.debt);
      }
    }

    const coachIds = new Set<string>([
      ...pairs.map((p) => p.coach_id),
      ...groups.map((g) => g.coach_id),
      ...attendance.map((a) => a.coach_id),
      ...trials.map((t) => t.coach_id),
    ]);
    if (onlyCoachId) {
      for (const id of [...coachIds]) if (id !== onlyCoachId) coachIds.delete(id);
    }
    // Сводный дашборд — по всем тренерам (ТЗ 2.3.9): действующие тренеры филиалов области входят и без
    // данных за период (показатели «Нет данных»), тренеры с данными — независимо от статуса.
    const inScopeBranches: Prisma.CoachWhereInput = scope.branchIds
      ? { branches: { some: { branchId: { in: scope.branchIds } } } }
      : {};
    const candidates: Prisma.CoachWhereInput[] = [{ id: { in: [...coachIds] } }];
    if (onlyCoachId && opts.forceInclude) candidates.push({ id: onlyCoachId });
    else if (onlyCoachId) candidates.push({ id: onlyCoachId, ...inScopeBranches });
    else candidates.push({ status: 'ACTIVE', ...inScopeBranches });
    const restrict = opts.restrictCoachIds ?? null;
    const coaches = await this.prisma.coach.findMany({
      where: {
        organizationId: org,
        OR: candidates,
        ...(onlyCoachId ? { id: onlyCoachId } : {}),
        ...(restrict
          ? { id: { in: [...restrict].filter((id) => !onlyCoachId || id === onlyCoachId) } }
          : {}),
      },
      select: { id: true, fullName: true, employeeId: true },
      orderBy: { fullName: 'asc' },
    });

    return coaches.map((c): CoachMetrics => {
      const mine = pairs.filter((p) => p.coach_id === c.id);
      const facts: ChildFact[] = mine.map((p) => ({
        childId: p.child_id,
        adminId: c.id,
        branchId: '',
        statusAtStart: p.status_start,
        mainServiceAtStart: p.main_start,
        statusAtEnd: p.status_end,
        mainServiceAtEnd: p.main_end_any,
        renewalRequired: p.renewal_required,
        renewalContinued: p.renewal_continued,
        contacted: false,
      }));
      const resolved = facts.map(resolveFact);
      const att = attendance.find((a) => a.coach_id === c.id);
      const tr = trials.find((t) => t.coach_id === c.id);
      const children = mine.filter((p) => isActiveClient(p.status_end, p.main_end_coach));
      let debt = ZERO;
      let debtors = 0;
      for (const p of children) {
        const d = D(debtByChild.get(p.child_id));
        if (d.gt(0)) {
          debt = debt.add(d);
          debtors++;
        }
      }
      return {
        coach: { id: c.id, fullName: c.fullName },
        employeeId: c.employeeId,
        children: children.length,
        groups: Number(groups.find((g) => g.coach_id === c.id)?.n ?? 0),
        attendance: att ? ratioMetric(Number(att.present), Number(att.total)) : ratioMetric(0, 0),
        renewal: renewalMetric(resolved),
        retention: retentionMetric(resolved, opts.targetPercent),
        churn: churnMetric(resolved),
        trials: {
          bookings: Number(tr?.bookings ?? 0),
          attended: Number(tr?.attended ?? 0),
          noShow: Number(tr?.no_show ?? 0),
        },
        debts: withFinance ? { children: debtors, amount: money(debt) } : null,
        // Методика оборота не утверждена (Q-DASH-01): значение не рассчитывается.
        turnover: withFinance ? { status: 'METHOD_NOT_APPROVED', amount: null } : null,
        certificatesChecked: false,
        attention: [],
      };
    });
  }
}
