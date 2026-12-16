import { Injectable } from '@nestjs/common';
import {
  CLIENT_WORK_RECOMMENDED_ACTIONS,
  PERMISSIONS,
  RISK_REASON_LABELS,
  type ClientWorkEventCategory,
  type ContactType,
  type MyBaseCounters,
  type MyBaseEventList,
  type MyBaseEventView,
  type MyBaseList,
  type MyBaseRow,
  type MyBaseScopeView,
  type RiskReason,
  type RiskReasonView,
  type TaskStatus,
} from '@izumrud/shared';
import { AppException } from '../../../../common/errors/app.exception.js';
import { PrismaService } from '../../../../database/prisma.service.js';
import { Prisma } from '../../../../generated/prisma/client.js';
import type { AccessContext } from '../../../access-control/access-context.js';
import { AnalyticsSettingsService } from '../../../analytics/analytics-settings.service.js';
import { formatPercent, percent } from '../../../analytics/domain/client-metrics.js';
import { RiskEvaluatorService } from '../../../analytics/risk-evaluator.service.js';
import { resolveScope } from '../../../analytics/scope.js';
import { uuidList } from '../../../analytics/sql-fragments.js';
import { money } from '../../../finance/domain/money.js';
import { today as todayAlmaty } from '../../../finance/finance-core.js';
import { ClientWorkService } from '../client-work.service.js';
import { computeMedicalStatus } from '../../shared/medical.js';
import {
  ClientWorkEventsService,
  EVENT_INCLUDE,
  eventStatusWhere,
} from './client-work-events.service.js';
import { iso } from './domain/care-schedule.js';
import type { MyBaseEventsQueryDto, MyBaseQueryDto, MyBaseScopeQueryDto } from './my-base.dto.js';

const P = PERMISSIONS;
const DAY_MS = 86_400_000;

interface ResolvedScope extends MyBaseScopeView {
  branchIds: string[] | null;
}

interface BaseRow {
  childId: string;
  lastName: string;
  firstName: string;
  middleName: string | null;
  code: string;
  status: MyBaseRow['child']['status'];
  branchIds: string[];
  userIds: string[];
}

interface ChildState {
  workStatus: MyBaseRow['workStatus'];
  lastContact: {
    at: Date;
    type: ContactType;
    result: string;
    adminUserId: string | null;
    nextAction: string | null;
    nextActionAt: string | null;
  } | null;
  nextAction: MyBaseRow['nextAction'];
  openEvents: MyBaseRow['openEvents'];
}

const fullName = (c: { lastName: string; firstName: string; middleName: string | null }) =>
  [c.lastName, c.firstName, c.middleName].filter(Boolean).join(' ');

const normalizeSearch = (q: string) =>
  q.trim().toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ');

/**
 * «Моя база» (ТЗ 2.4.2, фаза B10): закреплённые за администратором дети с долгом, посещаемостью,
 * допуском, последней коммуникацией, следующим действием, причинами риска и рабочим статусом.
 * Все выборки set-based (число запросов не зависит от числа детей). Область: администратор с
 * `client_work.manage` — только свои закрепления в филиалах своей области; с
 * `client_work.analytics.read` — любой администратор или все (`adminId=all`) в области чтения.
 */
@Injectable()
export class MyBaseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly risk: RiskEvaluatorService,
    private readonly analyticsSettings: AnalyticsSettingsService,
    private readonly clientWork: ClientWorkService,
    private readonly events: ClientWorkEventsService,
  ) {}

  async resolve(ctx: AccessContext, q: MyBaseScopeQueryDto): Promise<ResolvedScope> {
    const wide = ctx.has(P.CLIENT_WORK_ANALYTICS_READ);
    const other = q.adminId !== undefined && q.adminId.toLowerCase() !== ctx.userId;
    if (other) {
      if (!wide) throw AppException.forbidden('Чужая база доступна только руководителю');
      const s = await resolveScope(
        this.prisma,
        ctx,
        P.CLIENT_WORK_ANALYTICS_READ,
        q.organizationId,
        q.branchId,
      );
      return {
        ...s,
        adminId: q.adminId!.toLowerCase() === 'all' ? null : q.adminId!.toLowerCase(),
        canChooseAdmin: true,
      };
    }
    const perm = ctx.has(P.CLIENT_WORK_MANAGE)
      ? P.CLIENT_WORK_MANAGE
      : wide
        ? P.CLIENT_WORK_ANALYTICS_READ
        : null;
    if (!perm) throw AppException.forbidden();
    const s = await resolveScope(this.prisma, ctx, perm, q.organizationId, q.branchId);
    return { ...s, adminId: ctx.userId, canChooseAdmin: wide };
  }

  private publicScope(s: ResolvedScope): MyBaseScopeView {
    return {
      organizationId: s.organizationId,
      adminId: s.adminId,
      canChooseAdmin: s.canChooseAdmin,
    };
  }

  /** Закреплённые дети области (одним запросом). */
  private async base(
    s: ResolvedScope,
    f: { groupId?: string; childStatus?: string; q?: string } = {},
  ): Promise<BaseRow[]> {
    const conds: Prisma.Sql[] = [
      Prisma.sql`cra.organization_id = ${s.organizationId}::uuid`,
      Prisma.sql`cra.valid_to IS NULL`,
    ];
    if (s.adminId) conds.push(Prisma.sql`cra.user_id = ${s.adminId}::uuid`);
    if (s.branchIds) conds.push(Prisma.sql`cra.branch_id IN (${uuidList(s.branchIds)})`);
    if (f.childStatus) conds.push(Prisma.sql`c.status = ${f.childStatus}::child_status`);
    else conds.push(Prisma.sql`c.archived_at IS NULL`);
    if (f.q)
      conds.push(
        Prisma.sql`c.search_name LIKE ${`%${normalizeSearch(f.q).replace(/[\\%_]/g, (m) => `\\${m}`)}%`}`,
      );
    if (f.groupId)
      conds.push(Prisma.sql`EXISTS (SELECT 1 FROM child_services cs WHERE cs.child_id = c.id
        AND cs.group_id = ${f.groupId}::uuid AND cs.status = 'ACTIVE')`);
    const rows = await this.prisma.$queryRaw<
      {
        child_id: string;
        last_name: string;
        first_name: string;
        middle_name: string | null;
        code: string;
        status: BaseRow['status'];
        branch_ids: string[];
        user_ids: string[];
      }[]
    >`
      SELECT c.id AS child_id, c.last_name, c.first_name, c.middle_name, c.code, c.status::text AS status,
             array_agg(DISTINCT cra.branch_id::text) AS branch_ids,
             array_agg(DISTINCT cra.user_id::text) AS user_ids
        FROM child_responsible_admins cra
        JOIN children c ON c.id = cra.child_id
       WHERE ${Prisma.join(conds, ' AND ')}
       GROUP BY c.id
       ORDER BY c.last_name, c.first_name, c.id`;
    return rows.map((r) => ({
      childId: r.child_id,
      lastName: r.last_name,
      firstName: r.first_name,
      middleName: r.middle_name,
      code: r.code,
      status: r.status,
      branchIds: r.branch_ids,
      userIds: r.user_ids,
    }));
  }

  /** Рабочий статус, последний контакт, следующее действие и открытые события — для всех детей базы. */
  private async states(ids: string[], today: string): Promise<Map<string, ChildState>> {
    const out = new Map<string, ChildState>();
    if (ids.length === 0) return out;
    const [statuses, contacts, nextEvents, counts] = await Promise.all([
      this.prisma.childWorkStatus.findMany({
        where: { childId: { in: ids } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        distinct: ['childId'],
        select: {
          childId: true,
          createdAt: true,
          definition: { select: { id: true, name: true, color: true } },
          task: { select: { id: true, number: true, status: true } },
        },
      }),
      this.prisma.childContact.findMany({
        where: { childId: { in: ids } },
        orderBy: [{ contactedAt: 'desc' }, { id: 'desc' }],
        distinct: ['childId'],
        select: {
          childId: true,
          contactedAt: true,
          type: true,
          result: true,
          adminUserId: true,
          nextAction: true,
          nextActionAt: true,
        },
      }),
      this.prisma.$queryRaw<{ child_id: string; id: string; type: string; due_on: Date }[]>`
        SELECT DISTINCT ON (e.child_id) e.child_id, e.id, e.type::text AS type, e.due_on
          FROM client_work_events e LEFT JOIN tasks t ON t.id = e.task_id
         WHERE e.child_id IN (${uuidList(ids)}) AND e.close_kind IS NULL AND e.due_on IS NOT NULL
           AND (e.task_id IS NULL OR t.status NOT IN ('DONE', 'CANCELLED', 'REJECTED'))
         ORDER BY e.child_id, e.due_on ASC, e.created_at ASC`,
      this.prisma.$queryRaw<{ child_id: string; category: ClientWorkEventCategory; n: bigint }[]>`
        SELECT e.child_id, e.category::text AS category, COUNT(*) AS n
          FROM client_work_events e LEFT JOIN tasks t ON t.id = e.task_id
         WHERE e.child_id IN (${uuidList(ids)}) AND e.close_kind IS NULL
           AND (e.task_id IS NULL OR t.status NOT IN ('DONE', 'CANCELLED', 'REJECTED'))
         GROUP BY e.child_id, e.category`,
    ]);
    const statusBy = new Map(statuses.map((s) => [s.childId, s]));
    const contactBy = new Map(contacts.map((c) => [c.childId, c]));
    const eventBy = new Map(nextEvents.map((e) => [e.child_id, e]));
    const countBy = new Map<string, MyBaseRow['openEvents']>();
    for (const c of counts) {
      const v = countBy.get(c.child_id) ?? { care: 0, positive: 0, followUp: 0 };
      if (c.category === 'CARE') v.care = Number(c.n);
      else if (c.category === 'POSITIVE') v.positive = Number(c.n);
      else v.followUp = Number(c.n);
      countBy.set(c.child_id, v);
    }
    for (const id of ids) {
      const s = statusBy.get(id);
      const c = contactBy.get(id);
      const e = eventBy.get(id);
      const contactNext = c?.nextActionAt ? iso(c.nextActionAt) : null;
      const eventDue = e ? iso(e.due_on) : null;
      let nextAction: MyBaseRow['nextAction'] = null;
      if (contactNext && (!eventDue || contactNext <= eventDue))
        nextAction = {
          title: c?.nextAction ?? 'Следующий контакт',
          dueOn: contactNext,
          source: 'CONTACT',
          eventId: null,
          overdue: contactNext < today,
        };
      else if (e && eventDue)
        nextAction = {
          title:
            CLIENT_WORK_RECOMMENDED_ACTIONS[e.type as keyof typeof CLIENT_WORK_RECOMMENDED_ACTIONS],
          dueOn: eventDue,
          source: 'EVENT',
          eventId: e.id,
          overdue: eventDue < today,
        };
      else if (c?.nextAction)
        nextAction = {
          title: c.nextAction,
          dueOn: null,
          source: 'CONTACT',
          eventId: null,
          overdue: false,
        };
      out.set(id, {
        workStatus: s
          ? {
              ...s.definition,
              setAt: s.createdAt.toISOString(),
              task: s.task ? { ...s.task, status: s.task.status as TaskStatus } : null,
            }
          : null,
        lastContact: c
          ? {
              at: c.contactedAt,
              type: c.type,
              result: c.result,
              adminUserId: c.adminUserId,
              nextAction: c.nextAction,
              nextActionAt: contactNext,
            }
          : null,
        nextAction,
        openEvents: countBy.get(id) ?? { care: 0, positive: 0, followUp: 0 },
      });
    }
    return out;
  }

  private async disabledRules(organizationId: string) {
    const [rs, flags] = await Promise.all([
      this.clientWork.riskSettings(organizationId),
      this.analyticsSettings.get(organizationId),
    ]);
    const out: { reason: RiskReason; message: string }[] = [];
    if (rs.consecutiveAbsences === null)
      out.push({ reason: 'CONSECUTIVE_ABSENCES', message: 'Порог не задан — правило выключено' });
    if (rs.noAttendanceDays === null)
      out.push({ reason: 'NO_ATTENDANCE_DAYS', message: 'Порог не задан — правило выключено' });
    if (!flags.lowAttendanceRiskEnabled)
      out.push({
        reason: 'LOW_ATTENDANCE',
        message: 'Правило выключено настройкой организации',
      });
    if (!flags.noMedicalClearanceRiskEnabled)
      out.push({
        reason: 'NO_MEDICAL_CLEARANCE',
        message: 'Правило выключено настройкой организации',
      });
    return { out, riskSettings: rs };
  }

  private filterRisk(
    rows: BaseRow[],
    risks: Map<string, RiskReasonView[]>,
    reason: RiskReason | 'ANY',
  ): BaseRow[] {
    return rows.filter((r) => {
      const list = risks.get(r.childId) ?? [];
      return reason === 'ANY' ? list.length > 0 : list.some((x) => x.reason === reason);
    });
  }

  async list(ctx: AccessContext, q: MyBaseQueryDto, now = new Date()): Promise<MyBaseList> {
    const s = await this.resolve(ctx, q);
    const today = todayAlmaty(now);
    let rows = await this.base(s, q);
    const states = await this.states(
      rows.map((r) => r.childId),
      today,
    );
    if (q.workStatusId)
      rows = rows.filter((r) => states.get(r.childId)?.workStatus?.id === q.workStatusId);
    if (q.overdueAction) rows = rows.filter((r) => states.get(r.childId)?.nextAction?.overdue);
    let risks: Map<string, RiskReasonView[]> | null = null;
    if (q.riskReason) {
      risks = await this.risk.evaluate(
        s.organizationId,
        rows.map((r) => r.childId),
        { now },
      );
      rows = this.filterRisk(rows, risks, q.riskReason);
    }
    const total = rows.length;
    const page = rows.slice((q.page - 1) * q.pageSize, q.page * q.pageSize);
    const pageIds = page.map((r) => r.childId);
    if (!risks) risks = await this.risk.evaluate(s.organizationId, pageIds, { now });
    const { out: disabledRiskRules, riskSettings } = await this.disabledRules(s.organizationId);
    const contactAuthors = page
      .map((r) => states.get(r.childId)?.lastContact?.adminUserId)
      .filter((x): x is string => !!x);
    const details = await this.details(
      page,
      today,
      riskSettings.attendanceWindowDays,
      riskSettings.clearanceExpiringDays,
      now,
      contactAuthors,
    );
    const items: MyBaseRow[] = page.map((r) => {
      const st = states.get(r.childId)!;
      const d = details.get(r.childId)!;
      return {
        child: { id: r.childId, fullName: fullName(r), code: r.code, status: r.status },
        branches: d.branches,
        responsible: d.responsible,
        groups: d.groups,
        services: d.services,
        debt: d.debt,
        attendance: d.attendance,
        medical: d.medical,
        lastContact: st.lastContact
          ? {
              at: st.lastContact.at.toISOString(),
              type: st.lastContact.type,
              result: st.lastContact.result,
              admin: st.lastContact.adminUserId
                ? (d.users.get(st.lastContact.adminUserId) ?? null)
                : null,
            }
          : null,
        nextAction: st.nextAction,
        riskReasons: risks!.get(r.childId) ?? [],
        workStatus: st.workStatus,
        openEvents: st.openEvents,
      };
    });
    return {
      items,
      meta: {
        page: q.page,
        pageSize: q.pageSize,
        total,
        totalPages: Math.ceil(total / q.pageSize),
      },
      scope: this.publicScope(s),
      disabledRiskRules,
    };
  }

  /** Подробности только для страницы: услуги/группы, долг, посещаемость, допуск, имена. */
  private async details(
    page: BaseRow[],
    today: string,
    windowDays: number,
    expiringDays: number,
    now: Date,
    extraUserIds: string[],
  ) {
    const ids = page.map((r) => r.childId);
    const userIds = [...new Set([...page.flatMap((r) => r.userIds), ...extraUserIds])];
    const branchIds = [...new Set(page.flatMap((r) => r.branchIds))];
    const out = new Map<
      string,
      Pick<
        MyBaseRow,
        'branches' | 'responsible' | 'groups' | 'services' | 'debt' | 'attendance' | 'medical'
      > & {
        users: Map<string, { id: string; fullName: string }>;
      }
    >();
    if (ids.length === 0) return out;
    const since = new Date(now.getTime() - windowDays * DAY_MS);
    const [services, debts, attendance, docs, suspensions, branches] = await Promise.all([
      this.prisma.childService.findMany({
        where: { childId: { in: ids }, status: 'ACTIVE' },
        orderBy: { startDate: 'asc' },
        select: {
          id: true,
          childId: true,
          category: true,
          tariff: { select: { name: true } },
          group: { select: { id: true, name: true } },
        },
      }),
      this.prisma.$queryRaw<{ child_id: string; debt: Prisma.Decimal }[]>`
        SELECT c.child_id, SUM(GREATEST(c.amount + COALESCE(adj.s, 0) - COALESCE(al.s, 0), 0)) AS debt
          FROM charges c
          LEFT JOIN LATERAL (SELECT SUM(ca.amount) AS s FROM charge_adjustments ca WHERE ca.charge_id = c.id) adj ON true
          LEFT JOIN LATERAL (SELECT SUM(pa.amount) AS s FROM payment_allocations pa
            WHERE pa.charge_id = c.id AND pa.revoked_at IS NULL) al ON true
         WHERE c.child_id IN (${uuidList(ids)})
         GROUP BY c.child_id`,
      this.prisma.$queryRaw<{ child_id: string; total: bigint; present: bigint }[]>`
        SELECT am.child_id, COUNT(*) AS total, COUNT(*) FILTER (WHERE am.status = 'PRESENT') AS present
          FROM attendance_marks am JOIN lessons l ON l.id = am.lesson_id
         WHERE am.child_id IN (${uuidList(ids)})
           AND l.status = 'SCHEDULED' AND l.kind <> 'TRIAL'
           AND l.starts_at > ${since} AND l.starts_at <= ${now}
           AND NOT EXISTS (SELECT 1 FROM school_holidays h
             WHERE h.organization_id = l.organization_id AND h.date = l.date AND h.archived_at IS NULL)
         GROUP BY am.child_id`,
      this.prisma.childDocument.findMany({
        where: { childId: { in: ids }, documentType: 'MEDICAL_CERTIFICATE', status: 'ACTIVE' },
        select: { childId: true, validFrom: true, expiresAt: true, verificationStatus: true },
      }),
      this.prisma.childMedicalSuspension.findMany({
        where: { childId: { in: ids }, liftedAt: null },
        select: { childId: true, startsOn: true, endsOn: true, liftedAt: true },
      }),
      this.prisma.branch.findMany({
        where: { id: { in: branchIds } },
        select: { id: true, name: true },
      }),
    ]);
    const users = new Map(
      (
        await this.prisma.user.findMany({
          where: { id: { in: userIds } },
          select: { id: true, fullName: true },
        })
      ).map((u) => [u.id, u]),
    );
    const branchBy = new Map(branches.map((b) => [b.id, b]));
    const debtBy = new Map(debts.map((d) => [d.child_id, d.debt]));
    const attBy = new Map(attendance.map((a) => [a.child_id, a]));
    for (const r of page) {
      const svc = services.filter((x) => x.childId === r.childId);
      const groups = [
        ...new Map(svc.filter((x) => x.group).map((x) => [x.group!.id, x.group!])).values(),
      ];
      const a = attBy.get(r.childId);
      const counts = { present: Number(a?.present ?? 0), total: Number(a?.total ?? 0) };
      const med = computeMedicalStatus(
        docs.filter((d) => d.childId === r.childId),
        suspensions.filter((x) => x.childId === r.childId),
        today,
        expiringDays,
      );
      out.set(r.childId, {
        branches: r.branchIds
          .map((id) => branchBy.get(id))
          .filter((b): b is { id: string; name: string } => !!b),
        responsible: r.userIds
          .map((id) => users.get(id))
          .filter((u): u is { id: string; fullName: string } => !!u),
        groups,
        services: svc.map((x) => ({
          id: x.id,
          name: x.tariff.name,
          category: x.category,
          groupName: x.group?.name ?? null,
        })),
        debt: money(debtBy.get(r.childId) ?? new Prisma.Decimal(0)),
        attendance: {
          ...counts,
          percent: formatPercent(percent(counts.present, counts.total)),
          windowDays,
        },
        medical: { status: med.status, validUntil: med.validUntil },
        users,
      });
    }
    return out;
  }

  async counters(
    ctx: AccessContext,
    q: MyBaseScopeQueryDto,
    now = new Date(),
  ): Promise<MyBaseCounters> {
    const s = await this.resolve(ctx, q);
    const today = todayAlmaty(now);
    const rows = await this.base(s);
    const ids = rows.map((r) => r.childId);
    const [states, risks] = await Promise.all([
      this.states(ids, today),
      this.risk.evaluate(s.organizationId, ids, { now }),
    ]);
    const byRiskReason: Partial<Record<RiskReason, number>> = {};
    let withRisk = 0;
    let care = 0;
    let positive = 0;
    let followUp = 0;
    let overdue = 0;
    for (const id of ids) {
      const list = risks.get(id) ?? [];
      if (list.length) withRisk++;
      for (const r of list) byRiskReason[r.reason] = (byRiskReason[r.reason] ?? 0) + 1;
      const st = states.get(id)!;
      care += st.openEvents.care;
      positive += st.openEvents.positive;
      followUp += st.openEvents.followUp;
      if (st.nextAction?.overdue) overdue++;
    }
    return {
      scope: this.publicScope(s),
      total: ids.length,
      risks: withRisk,
      care,
      positive,
      followUp,
      overdueActions: overdue,
      byRiskReason,
    };
  }

  async eventList(
    ctx: AccessContext,
    q: MyBaseEventsQueryDto,
    now = new Date(),
  ): Promise<MyBaseEventList> {
    const s = await this.resolve(ctx, q);
    const today = todayAlmaty(now);
    const rows = await this.base(s);
    const ids = rows.map((r) => r.childId);
    const meta = (total: number) => ({
      page: q.page,
      pageSize: q.pageSize,
      total,
      totalPages: Math.ceil(total / q.pageSize),
    });
    if (q.section === 'RISK') {
      const risks = await this.risk.evaluate(s.organizationId, ids, { now });
      const risky = rows.filter((r) => (risks.get(r.childId)?.length ?? 0) > 0);
      const page = risky.slice((q.page - 1) * q.pageSize, q.page * q.pageSize);
      const pageIds = page.map((r) => r.childId);
      const [states, users, branches] = await Promise.all([
        this.states(pageIds, today),
        this.prisma.user.findMany({
          where: { id: { in: [...new Set(page.flatMap((r) => r.userIds))] } },
          select: { id: true, fullName: true },
        }),
        this.prisma.branch.findMany({
          where: { id: { in: [...new Set(page.flatMap((r) => r.branchIds))] } },
          select: { id: true, name: true },
        }),
      ]);
      const userBy = new Map(users.map((u) => [u.id, u]));
      const branchBy = new Map(branches.map((b) => [b.id, b]));
      const items: MyBaseEventView[] = page.map((r) => {
        const reasons = risks.get(r.childId)!;
        const st = states.get(r.childId)!;
        return {
          id: `risk:${r.childId}`,
          section: 'RISK',
          type: 'RISK',
          typeLabel: 'Зона риска',
          child: { id: r.childId, fullName: fullName(r) },
          branch: branchBy.get(r.branchIds[0]!) ?? null,
          responsible: userBy.get(r.userIds[0]!) ?? null,
          reason: reasons.map((x) => RISK_REASON_LABELS[x.reason]).join('; '),
          riskReasons: reasons,
          occasionOn: null,
          dueOn: st.nextAction?.dueOn ?? null,
          overdue: st.nextAction?.overdue ?? false,
          priority: 'HIGH',
          lastContact: st.lastContact
            ? { at: st.lastContact.at.toISOString(), type: st.lastContact.type }
            : null,
          recommendedAction: CLIENT_WORK_RECOMMENDED_ACTIONS.RISK,
          status: 'OPEN',
          task: null,
          crmEvent: null,
          sourceNote: null,
        };
      });
      return { items, meta: meta(risky.length), scope: this.publicScope(s) };
    }
    const status = q.status ?? 'OPEN';
    const where: Prisma.ClientWorkEventWhereInput = {
      organizationId: s.organizationId,
      childId: { in: ids },
      category: q.section,
      ...(status === 'ALL' ? {} : eventStatusWhere(status)),
    };
    const [total, list] = await Promise.all([
      this.prisma.clientWorkEvent.count({ where }),
      this.prisma.clientWorkEvent.findMany({
        where,
        orderBy: [{ dueOn: { sort: 'asc', nulls: 'last' } }, { occasionOn: 'desc' }, { id: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: EVENT_INCLUDE,
      }),
    ]);
    return {
      items: await this.events.views(list, today),
      meta: meta(total),
      scope: this.publicScope(s),
    };
  }
}
