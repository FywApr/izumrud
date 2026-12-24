import { Injectable } from '@nestjs/common';
import type { CoachDashboard, CoachGroupLoad } from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { percent, formatPercent, ratioMetric } from './domain/client-metrics.js';
import { CoachMetricsService, type CoachesListQuery } from './coach-metrics.service.js';
import { RosterService } from '../schedule/roster.service.js';
import { P, type AnalyticsScope } from './scope.js';
import { uuidList } from './sql-fragments.js';

const TZ = 'Asia/Almaty';

/**
 * Индивидуальный дашборд тренера (ТЗ 2.3.8, фаза B13): только реальные данные модулей.
 *  - показатели (дети, группы, посещаемость, продление, удержание с целью организации, отток, пробные,
 *    долги/оборот при `coaches.analytics.finance.read`) — те же расчёты, что в сводном дашборде;
 *  - группы и загрузка — текущие группы тренера (по истории назначений на конец периода), состав —
 *    уникальные дети с действующими услугами группы (правило реестра групп, ТЗ 2.1.19);
 *  - занятия — проведённые/предстоящие/отменённые занятия тренера в периоде;
 *  - разряды — заявки тренера (ТЗ 2.3.6) и присвоенные разряды (`child_rank_records`);
 *  - справки — только статусы (себе и при `employees.documents.medical.read`);
 *  - задачи — открытые/просроченные задачи учётной записи тренера;
 *  - зарплата — только признак ссылки: суммы отдаются эндпоинтами модуля зарплаты.
 * «Пиковая загрузка» и оборот по группе не рассчитываются — методика не задана (Q-DASH-01, Q-DASH-02).
 */
@Injectable()
export class CoachDashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly metrics: CoachMetricsService,
    private readonly roster: RosterService,
  ) {}

  async dashboard(
    ctx: AccessContext,
    q: CoachesListQuery,
    target: { self: true } | { coachId: string },
  ): Promise<CoachDashboard> {
    const query: CoachesListQuery = {
      from: q.from,
      to: q.to,
      organizationId: q.organizationId,
      branchId: q.branchId,
    };
    const r =
      'self' in target
        ? await this.metrics.build(ctx, query, { self: true })
        : await this.metrics.build(ctx, query, { only: target.coachId });
    const m = r.items[0];
    if (!m) throw AppException.notFound('Тренер не найден');
    const coachId = m.coach.id;
    const scope = r.scope;

    const signals = r.signals;
    const [branches, groups, lessons, ranks] = await Promise.all([
      this.prisma.coachBranch.findMany({
        where: {
          coachId,
          organizationId: scope.organizationId,
          ...(scope.branchIds ? { branchId: { in: scope.branchIds } } : {}),
        },
        select: { branch: { select: { id: true, name: true } } },
        orderBy: { branch: { name: 'asc' } },
      }),
      this.groups(scope, coachId, q.from, q.to),
      this.lessons(scope, coachId, q.from, q.to),
      this.ranks(scope, coachId, q.from, q.to),
    ]);
    const isSelf = r.ownCoachId === coachId;
    const certificates = signals.certificates.get(coachId) ?? null;
    const totalChildren = groups.reduce((a, g) => a + g.children, 0);
    const totalCapacity = groups.reduce((a, g) => a + g.capacity, 0);
    const payrollLink =
      isSelf && ctx.has(P.PAYROLL_READ_OWN)
        ? ('OWN' as const)
        : ctx.canAccess(P.PAYROLL_READ, { organizationId: scope.organizationId })
          ? ('MANAGE' as const)
          : null;

    return {
      organizationId: scope.organizationId,
      period: { from: q.from, to: q.to },
      retentionTargetPercent: r.targetPercent,
      financeVisible: r.withFinance,
      coach: {
        id: coachId,
        fullName: m.coach.fullName,
        employeeId: m.employeeId,
        branches: branches.map((b) => b.branch),
      },
      metrics: m,
      groups,
      load: ratioMetric(totalChildren, totalCapacity),
      lessons,
      ranks,
      certificates: { visible: certificates !== null, items: certificates },
      tasks: signals.tasks.get(coachId) ?? null,
      payroll: { link: payrollLink },
    };
  }

  private branchFilter(scope: AnalyticsScope, col: string) {
    return scope.branchIds
      ? Prisma.sql`AND ${Prisma.raw(col)} IN (${uuidList(scope.branchIds)})`
      : Prisma.empty;
  }

  /** Активные группы, где тренер — тренер группы на конец периода (история назначений, иначе текущий). */
  private async groups(
    scope: AnalyticsScope,
    coachId: string,
    from: string,
    to: string,
  ): Promise<CoachGroupLoad[]> {
    const dTo = Prisma.sql`${to}::date`;
    const rows = await this.prisma.$queryRaw<
      { id: string; name: string; capacity: number; branch_id: string; branch_name: string }[]
    >`
      SELECT g.id, g.name, g.capacity, b.id AS branch_id, b.name AS branch_name
      FROM groups g JOIN branches b ON b.id = g.branch_id
      WHERE g.organization_id = ${scope.organizationId}::uuid ${this.branchFilter(scope, 'g.branch_id')}
        AND g.status = 'ACTIVE'
        AND COALESCE((SELECT gca.coach_id FROM group_coach_assignments gca
          WHERE gca.group_id = g.id AND gca.valid_from <= ${dTo}
            AND (gca.valid_to IS NULL OR gca.valid_to >= ${dTo})
          ORDER BY gca.valid_from DESC LIMIT 1), g.coach_id) = ${coachId}::uuid
      ORDER BY g.name, g.id`;
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    // Состав группы — уникальные дети с действующими услугами (как реестр групп, ТЗ 2.1.19).
    const members = await this.prisma.childService.groupBy({
      by: ['groupId', 'childId'],
      where: { groupId: { in: ids }, status: 'ACTIVE' },
    });
    const children = new Map<string, number>();
    for (const r of members)
      if (r.groupId) children.set(r.groupId, (children.get(r.groupId) ?? 0) + 1);
    // Посещаемость группы на проведённых занятиях этого тренера в периоде (то же правило, что у тренера).
    const att = await this.prisma.$queryRaw<{ group_id: string; total: bigint; present: bigint }[]>`
      SELECT l.group_id, COUNT(*) AS total, COUNT(*) FILTER (WHERE am.status = 'PRESENT') AS present
      FROM attendance_marks am JOIN lessons l ON l.id = am.lesson_id
      WHERE l.group_id IN (${uuidList(ids)}) AND l.coach_id = ${coachId}::uuid
        AND l.date BETWEEN ${from}::date AND ${dTo}
        AND l.status = 'SCHEDULED' AND l.kind <> 'TRIAL' AND l.starts_at <= now()
        AND NOT EXISTS (SELECT 1 FROM school_holidays h
          WHERE h.organization_id = l.organization_id AND h.date = l.date AND h.archived_at IS NULL)
      GROUP BY l.group_id`;
    return rows.map((g) => {
      const n = children.get(g.id) ?? 0;
      const a = att.find((x) => x.group_id === g.id);
      return {
        id: g.id,
        name: g.name,
        branch: { id: g.branch_id, name: g.branch_name },
        children: n,
        capacity: g.capacity,
        freePlaces: Math.max(0, g.capacity - n),
        fillPercent: formatPercent(percent(n, g.capacity)),
        attendance: a ? ratioMetric(Number(a.present), Number(a.total)) : ratioMetric(0, 0),
      };
    });
  }

  /**
   * Занятия тренера в периоде (даты — в зоне филиала): проведённые, предстоящие, отменённые.
   * ПО1 (ADR-088): «проведено» — занятие прошло, состав не пуст и отмечены все дети (`RosterService.heldLessonIds`),
   * а не просто прошло по времени. Показатель меняется «вперёд»: сохранённые снимки не переписываются.
   */
  private async lessons(scope: AnalyticsScope, coachId: string, from: string, to: string) {
    const [row] = await this.prisma.$queryRaw<{ upcoming: bigint; cancelled: bigint }[]>`
      SELECT
        COUNT(*) FILTER (WHERE l.status = 'SCHEDULED' AND l.starts_at > now()) AS upcoming,
        COUNT(*) FILTER (WHERE l.status = 'CANCELLED') AS cancelled
      FROM lessons l
      WHERE l.organization_id = ${scope.organizationId}::uuid ${this.branchFilter(scope, 'l.branch_id')}
        AND l.coach_id = ${coachId}::uuid
        AND l.date BETWEEN ${from}::date AND ${to}::date`;
    const past = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT l.id FROM lessons l
      WHERE l.organization_id = ${scope.organizationId}::uuid ${this.branchFilter(scope, 'l.branch_id')}
        AND l.coach_id = ${coachId}::uuid
        AND l.date BETWEEN ${from}::date AND ${to}::date
        AND l.status = 'SCHEDULED' AND l.ends_at <= now()
        AND NOT EXISTS (SELECT 1 FROM school_holidays h WHERE h.organization_id = l.organization_id
          AND h.date = l.date AND h.archived_at IS NULL)`;
    const held = await this.roster.heldLessonIds(
      this.prisma,
      past.map((r) => r.id),
    );
    return {
      held: held.size,
      upcoming: Number(row?.upcoming ?? 0),
      cancelled: Number(row?.cancelled ?? 0),
    };
  }

  /**
   * Разряды (ТЗ 2.3.6): детей в заявках тренера, отправленных в периоде (момент отправки — граница
   * суток Asia/Almaty); присвоенных разрядов с датой решения в периоде; ожидающих решения сейчас.
   */
  private async ranks(scope: AnalyticsScope, coachId: string, from: string, to: string) {
    const t0 = Prisma.sql`((${from}::date)::timestamp AT TIME ZONE ${TZ})`;
    const t1 = Prisma.sql`((${to}::date + 1)::timestamp AT TIME ZONE ${TZ})`;
    const [row] = await this.prisma.$queryRaw<
      { submitted: bigint; assigned: bigint; pending: bigint }[]
    >`
      SELECT
        COUNT(*) FILTER (WHERE ra.submitted_at >= ${t0} AND ra.submitted_at < ${t1}) AS submitted,
        COUNT(*) FILTER (WHERE crr.assigned_on BETWEEN ${from}::date AND ${to}::date) AS assigned,
        COUNT(*) FILTER (WHERE ri.outcome = 'PENDING'
          AND ra.status IN ('SUBMITTED', 'IN_REVIEW', 'FILED')) AS pending
      FROM rank_application_items ri
      JOIN rank_applications ra ON ra.id = ri.application_id
      LEFT JOIN child_rank_records crr ON crr.item_id = ri.id
      WHERE ra.organization_id = ${scope.organizationId}::uuid ${this.branchFilter(scope, 'ra.branch_id')}
        AND ra.coach_id = ${coachId}::uuid`;
    return {
      submitted: Number(row?.submitted ?? 0),
      assigned: Number(row?.assigned ?? 0),
      pending: Number(row?.pending ?? 0),
    };
  }
}
