import { Injectable } from '@nestjs/common';
import {
  DEFAULT_TIME_ZONE,
  PERMISSIONS,
  type WorkStatusAnalytics,
  type WorkStatusDefinitionView,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AuditService } from '../../audit/audit.service.js';
import { todayIso } from '../shared/normalize.js';
import type {
  UpdateWorkStatusDefinitionDto,
  WorkStatusAnalyticsQueryDto,
  WorkStatusDefinitionDto,
} from './client-work.dto.js';

type Row = Prisma.WorkStatusDefinitionGetPayload<object>;

const toView = (r: Row): WorkStatusDefinitionView => ({
  id: r.id,
  name: r.name,
  color: r.color.toLowerCase(),
  reasonRequired: r.reasonRequired,
  commentRequired: r.commentRequired,
  countsAsRisk: r.countsAsRisk,
  active: r.active,
  sortOrder: r.sortOrder,
  legacyCode: r.legacyCode,
});

/** Название базового статуса, по которому считается «дней в статусе» по умолчанию (Замечания 30.11, 1.8). */
const NOT_ATTENDING_NAME = 'Не ходит';

/**
 * Справочник рабочих статусов ребёнка и аналитика (Замечания 30.11, 1.8). Справочник общий для
 * сети (без организации): управляется на уровне сети по client_work.configure; удаления нет —
 * только архивация (active = false), прежняя история остаётся читаемой.
 */
@Injectable()
export class WorkStatusService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(ctx: AccessContext, includeInactive: boolean): Promise<WorkStatusDefinitionView[]> {
    if (!ctx.has(PERMISSIONS.CHILDREN_READ) && !ctx.has(PERMISSIONS.CLIENT_WORK_MANAGE))
      throw AppException.forbidden();
    // Архив видит только управляющий справочником (остальным нужны лишь действующие).
    const canSeeArchive = includeInactive && ctx.has(PERMISSIONS.CLIENT_WORK_CONFIGURE);
    const rows = await this.prisma.workStatusDefinition.findMany({
      where: canSeeArchive ? {} : { active: true },
      orderBy: [{ active: 'desc' }, { sortOrder: 'asc' }, { name: 'asc' }],
    });
    return rows.map(toView);
  }

  private assertConfigure(ctx: AccessContext) {
    if (!ctx.canAccess(PERMISSIONS.CLIENT_WORK_CONFIGURE, {}))
      throw AppException.forbidden('Справочник статусов настраивается на уровне сети');
  }

  private async assertNameFree(name: string, exceptId?: string) {
    const clash = await this.prisma.workStatusDefinition.findFirst({
      where: {
        name: { equals: name, mode: 'insensitive' },
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (clash) throw AppException.conflict('Статус с таким названием уже есть');
  }

  async create(
    ctx: AccessContext,
    user: RequestUser,
    dto: WorkStatusDefinitionDto,
    client: ClientInfo,
  ): Promise<WorkStatusDefinitionView> {
    this.assertConfigure(ctx);
    const name = dto.name.trim();
    await this.assertNameFree(name);
    const row = await this.prisma.$transaction(async (tx) => {
      const max = await tx.workStatusDefinition.aggregate({
        where: { active: true },
        _max: { sortOrder: true },
      });
      const created = await tx.workStatusDefinition.create({
        data: {
          name,
          color: dto.color.toLowerCase(),
          reasonRequired: dto.reasonRequired ?? false,
          commentRequired: dto.commentRequired ?? false,
          countsAsRisk: dto.countsAsRisk ?? false,
          sortOrder: dto.sortOrder ?? Math.min((max._max.sortOrder ?? 0) + 1, 100),
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'work_status.created',
          entityType: 'WorkStatusDefinition',
          entityId: created.id,
          after: toView(created) as unknown as Record<string, unknown>,
          client,
        },
        tx,
      );
      return created;
    });
    return toView(row);
  }

  async update(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: UpdateWorkStatusDefinitionDto,
    client: ClientInfo,
  ): Promise<WorkStatusDefinitionView> {
    this.assertConfigure(ctx);
    const current = await this.prisma.workStatusDefinition.findUnique({ where: { id } });
    if (!current) throw AppException.notFound('Статус не найден');
    const name = dto.name?.trim();
    if (name && name.toLowerCase() !== current.name.toLowerCase())
      await this.assertNameFree(name, id);
    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.workStatusDefinition.update({
        where: { id },
        data: {
          ...(name ? { name } : {}),
          ...(dto.color ? { color: dto.color.toLowerCase() } : {}),
          ...(dto.reasonRequired !== undefined ? { reasonRequired: dto.reasonRequired } : {}),
          ...(dto.commentRequired !== undefined ? { commentRequired: dto.commentRequired } : {}),
          ...(dto.countsAsRisk !== undefined ? { countsAsRisk: dto.countsAsRisk } : {}),
          ...(dto.active !== undefined ? { active: dto.active } : {}),
          ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action:
            dto.active === false && current.active ? 'work_status.archived' : 'work_status.updated',
          entityType: 'WorkStatusDefinition',
          entityId: id,
          before: toView(current) as unknown as Record<string, unknown>,
          after: toView(updated) as unknown as Record<string, unknown>,
          client,
        },
        tx,
      );
      return updated;
    });
    return toView(row);
  }

  // ---------------------------------------------------------------------------
  // Аналитика
  // ---------------------------------------------------------------------------
  /** Условие области по client_work.manage для алиаса `ch` (children). */
  private scopeSql(ctx: AccessContext, branchId?: string): Prisma.Sql {
    const scope = ctx.scopeFilter(PERMISSIONS.CLIENT_WORK_MANAGE);
    if (scope.kind === 'none') throw AppException.forbidden();
    const parts: Prisma.Sql[] = [Prisma.sql`ch.status <> 'ARCHIVED'`];
    if (scope.kind === 'scoped') {
      parts.push(
        Prisma.sql`(ch.organization_id = ANY(${scope.organizationIds}::uuid[])
          OR EXISTS (SELECT 1 FROM child_branches sb WHERE sb.child_id = ch.id AND sb.branch_id = ANY(${scope.branchIds}::uuid[])))`,
      );
    }
    if (branchId)
      parts.push(
        Prisma.sql`EXISTS (SELECT 1 FROM child_branches fb WHERE fb.child_id = ch.id AND fb.branch_id = ${branchId}::uuid)`,
      );
    return Prisma.join(parts, ' AND ');
  }

  async analytics(
    ctx: AccessContext,
    query: WorkStatusAnalyticsQueryDto,
  ): Promise<WorkStatusAnalytics> {
    if (!ctx.has(PERMISSIONS.CLIENT_WORK_MANAGE)) throw AppException.forbidden();
    if (query.branchId) {
      const branch = await this.prisma.branch.findUnique({
        where: { id: query.branchId },
        select: { organizationId: true },
      });
      if (
        !branch ||
        !ctx.canAccess(PERMISSIONS.CLIENT_WORK_MANAGE, {
          organizationId: branch.organizationId,
          branchId: query.branchId,
        })
      )
        throw AppException.notFound('Филиал не найден');
    }
    const scope = this.scopeSql(ctx, query.branchId);
    const tz = DEFAULT_TIME_ZONE;

    // Филиалы и администраторы — только из области вызывающего (ребёнок может быть в нескольких филиалах).
    const sc = ctx.scopeFilter(PERMISSIONS.CLIENT_WORK_MANAGE);
    const branchScope =
      sc.kind === 'scoped'
        ? Prisma.sql`(b.organization_id = ANY(${sc.organizationIds}::uuid[]) OR b.id = ANY(${sc.branchIds}::uuid[]))`
        : Prisma.sql`TRUE`;
    const adminScope =
      sc.kind === 'scoped'
        ? Prisma.sql`(a.organization_id = ANY(${sc.organizationIds}::uuid[]) OR a.branch_id = ANY(${sc.branchIds}::uuid[]))`
        : Prisma.sql`TRUE`;

    const latest = Prisma.sql`
      SELECT DISTINCT ON (w.child_id) w.child_id, w.status_id
      FROM child_work_statuses w JOIN children ch ON ch.id = w.child_id
      WHERE ${scope}
      ORDER BY w.child_id, w.created_at DESC, w.id DESC`;

    const [defs, byStatusRows, byBranchRows, byAdminRows, monthlyRows] = await Promise.all([
      this.prisma.workStatusDefinition.findMany({
        select: { id: true, name: true, color: true, active: true, sortOrder: true },
        orderBy: [{ active: 'desc' }, { sortOrder: 'asc' }],
      }),
      this.prisma.$queryRaw<{ status_id: string; n: number }[]>`
        SELECT l.status_id, count(*)::int AS n FROM (${latest}) l GROUP BY l.status_id`,
      this.prisma.$queryRaw<
        { branch_id: string; branch_name: string; status_id: string; n: number }[]
      >`
        SELECT b.id AS branch_id, b.name AS branch_name, l.status_id, count(*)::int AS n
        FROM (${latest}) l
        JOIN child_branches cb ON cb.child_id = l.child_id
        JOIN branches b ON b.id = cb.branch_id
        WHERE ${branchScope}
          ${query.branchId ? Prisma.sql`AND cb.branch_id = ${query.branchId}::uuid` : Prisma.empty}
        GROUP BY b.id, b.name, l.status_id ORDER BY b.name`,
      this.prisma.$queryRaw<
        { user_id: string | null; full_name: string | null; status_id: string; n: number }[]
      >`
        SELECT u.id AS user_id, u.full_name, l.status_id, count(*)::int AS n
        FROM (${latest}) l
        LEFT JOIN child_responsible_admins a ON a.child_id = l.child_id AND a.valid_to IS NULL
          AND ${adminScope}
          ${query.branchId ? Prisma.sql`AND a.branch_id = ${query.branchId}::uuid` : Prisma.empty}
        LEFT JOIN users u ON u.id = a.user_id
        GROUP BY u.id, u.full_name, l.status_id ORDER BY u.full_name NULLS LAST`,
      this.prisma.$queryRaw<{ month: string; status_id: string; n: number }[]>`
        WITH cur AS (SELECT date_trunc('month', now() AT TIME ZONE ${tz}::text) AS m),
        months AS (
          SELECT gs AS m,
                 LEAST(((gs + interval '1 month') AT TIME ZONE ${tz}::text), now()) AS cutoff
          FROM cur, generate_series(cur.m - interval '11 months', cur.m, interval '1 month') gs
        )
        SELECT to_char(mo.m, 'YYYY-MM') AS month, l.status_id, count(*)::int AS n
        FROM months mo
        JOIN LATERAL (
          SELECT DISTINCT ON (w.child_id) w.child_id, w.status_id
          FROM child_work_statuses w JOIN children ch ON ch.id = w.child_id
          WHERE w.created_at < mo.cutoff AND ${scope}
          ORDER BY w.child_id, w.created_at DESC, w.id DESC
        ) l ON true
        GROUP BY mo.m, l.status_id ORDER BY mo.m`,
    ]);

    const defById = new Map(defs.map((d) => [d.id, d]));

    const notAttendingId =
      query.notAttendingStatusId ?? defs.find((d) => d.name === NOT_ATTENDING_NAME)?.id ?? null;
    if (query.notAttendingStatusId && !defById.has(query.notAttendingStatusId))
      throw AppException.badRequest('Статус не найден в справочнике');

    const notAttending: WorkStatusAnalytics['notAttending'] = {
      statusId: notAttendingId,
      closedCases: 0,
      avgDays: null,
      maxDays: null,
      openCases: 0,
      openAvgDays: null,
      openMaxDays: null,
    };
    if (notAttendingId) {
      // Случай начинается с записи статуса (если до неё был другой статус) и заканчивается первой
      // записью другого статуса. Дни считаются по календарным датам Asia/Almaty.
      const [row] = await this.prisma.$queryRaw<
        {
          closed: number;
          avg_days: number | null;
          max_days: number | null;
          open: number;
          open_avg: number | null;
          open_max: number | null;
        }[]
      >`
        WITH seq AS (
          SELECT w.child_id, w.status_id, w.created_at,
                 lag(w.status_id) OVER (PARTITION BY w.child_id ORDER BY w.created_at, w.id) AS prev_status
          FROM child_work_statuses w JOIN children ch ON ch.id = w.child_id
          WHERE ${scope}
        ),
        cases AS (
          SELECT s.child_id, s.created_at AS started_at,
                 (SELECT min(n.created_at) FROM child_work_statuses n
                   WHERE n.child_id = s.child_id AND n.created_at > s.created_at
                     AND n.status_id <> ${notAttendingId}::uuid) AS ended_at
          FROM seq s
          WHERE s.status_id = ${notAttendingId}::uuid AND s.prev_status IS DISTINCT FROM ${notAttendingId}::uuid
        ),
        days AS (
          SELECT ended_at IS NOT NULL AS closed,
                 ((COALESCE(ended_at, now()) AT TIME ZONE ${tz}::text)::date - (started_at AT TIME ZONE ${tz}::text)::date) AS d
          FROM cases
        )
        SELECT count(*) FILTER (WHERE closed)::int AS closed,
               avg(d) FILTER (WHERE closed)::float8 AS avg_days,
               max(d) FILTER (WHERE closed)::int AS max_days,
               count(*) FILTER (WHERE NOT closed)::int AS open,
               avg(d) FILTER (WHERE NOT closed)::float8 AS open_avg,
               max(d) FILTER (WHERE NOT closed)::int AS open_max
        FROM days`;
      if (row) {
        notAttending.closedCases = row.closed;
        notAttending.avgDays = row.avg_days === null ? null : Math.round(row.avg_days * 10) / 10;
        notAttending.maxDays = row.max_days;
        notAttending.openCases = row.open;
        notAttending.openAvgDays =
          row.open_avg === null ? null : Math.round(row.open_avg * 10) / 10;
        notAttending.openMaxDays = row.open_max;
      }
    }

    const branches = new Map<string, WorkStatusAnalytics['byBranch'][number]>();
    for (const r of byBranchRows) {
      const e = branches.get(r.branch_id) ?? {
        branchId: r.branch_id,
        branchName: r.branch_name,
        statuses: [],
      };
      e.statuses.push({ statusId: r.status_id, count: r.n });
      branches.set(r.branch_id, e);
    }
    const admins = new Map<string, WorkStatusAnalytics['byAdministrator'][number]>();
    for (const r of byAdminRows) {
      const key = r.user_id ?? 'none';
      const e = admins.get(key) ?? {
        administrator: r.user_id ? { id: r.user_id, fullName: r.full_name ?? '' } : null,
        statuses: [],
      };
      e.statuses.push({ statusId: r.status_id, count: r.n });
      admins.set(key, e);
    }
    // Все 12 месяцев (по Asia/Almaty) присутствуют, даже если статусов ещё не было.
    const months = new Map<string, WorkStatusAnalytics['monthly'][number]>();
    const [year, month] = todayIso().split('-').map(Number) as [number, number];
    for (let i = 11; i >= 0; i--) {
      const d = new Date(Date.UTC(year, month - 1 - i, 1));
      const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
      months.set(key, { month: key, statuses: [] });
    }
    for (const r of monthlyRows) {
      const e = months.get(r.month) ?? { month: r.month, statuses: [] };
      e.statuses.push({ statusId: r.status_id, count: r.n });
      months.set(r.month, e);
    }
    return {
      generatedAt: new Date().toISOString(),
      byStatus: byStatusRows
        .map((r) => ({ ...defById.get(r.status_id)!, count: r.n }))
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map(({ id, name, color, count }) => ({ id, name, color, count })),
      byBranch: [...branches.values()],
      byAdministrator: [...admins.values()],
      monthly: [...months.values()],
      notAttending,
    };
  }
}
