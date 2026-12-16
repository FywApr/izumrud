import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  type ChildLeaveReasonRecordView,
  type ExpulsionLeaveReasonsView,
  type LeaveReasonView,
  type LeaveReport,
  type LeaveReportReasonCount,
  type LeaveReportRow,
  type PermissionCode,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AuditService } from '../../audit/audit.service.js';
import { ChildrenAccessPolicy } from '../shared/access.policy.js';
import { dateOnly, fullName, parseDateOnly } from '../shared/normalize.js';
import { isRealDate } from '../shared/validation.js';
import { compareLeaveReasons } from './lifecycle-assembly.js';
import type {
  CreateLeaveReasonDto,
  LeaveReportQueryDto,
  RecordLeaveReasonDto,
  UpdateLeaveReasonDto,
} from './lifecycle.dto.js';

type Tx = Prisma.TransactionClient;

const reasonView = (r: {
  id: string;
  organizationId: string;
  name: string;
  active: boolean;
  sortOrder: number;
}): LeaveReasonView => ({
  id: r.id,
  organizationId: r.organizationId,
  name: r.name,
  active: r.active,
  sortOrder: r.sortOrder,
});

const recordSelect = {
  id: true,
  expulsionId: true,
  source: true,
  channel: true,
  comment: true,
  contactId: true,
  previousId: true,
  recordedById: true,
  recordedAt: true,
  supersededAt: true,
  supersededById: true,
  reasonId: true,
  reason: { select: { id: true, name: true } },
} as const;
type RecordRow = Prisma.ChildLeaveReasonGetPayload<{ select: typeof recordSelect }>;

/** Права, при которых сотрудник может видеть справочник причин организации (для выбора/отчёта). */
const DICTIONARY_READERS: PermissionCode[] = [
  PERMISSIONS.CLIENT_WORK_MANAGE,
  PERMISSIONS.CLIENT_WORK_CONFIGURE,
  PERMISSIONS.CLIENT_WORK_ANALYTICS_READ,
  PERMISSIONS.CHILDREN_LIFECYCLE_READ,
];

/**
 * Причины ухода (ТЗ 2.4.1, 2.5.3):
 *  - справочник причин организации (без значений по умолчанию — в ТЗ список не задан, Q-LR-01);
 *  - две раздельные причины по отчислению: ADMIN (мнение ответственного администратора, по справочнику,
 *    по факту разговора) и PARENT (со слов родителя). Одна не заменяет другую; замена своей —
 *    новая версия с закрытием прежней (история сохраняется, триггер БД запрещает правку/удаление);
 *  - отчёт «оба поля рядом» с признаком расхождения для руководителя.
 * Свободный текст отчисления (`child_expulsions.reason`) не меняется.
 */
@Injectable()
export class LeaveReasonsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: ChildrenAccessPolicy,
    private readonly audit: AuditService,
  ) {}

  // ---------------------------------------------------------------------------
  // Справочник
  // ---------------------------------------------------------------------------

  /** Область покрывает организацию целиком или хотя бы один её филиал. */
  private async coversOrganization(
    ctx: AccessContext,
    permission: PermissionCode,
    organizationId: string,
  ): Promise<boolean> {
    if (ctx.canAccess(permission, { organizationId })) return true;
    const scope = ctx.scopeFilter(permission);
    if (scope.kind !== 'scoped' || scope.branchIds.length === 0) return false;
    const n = await this.prisma.branch.count({
      where: { organizationId, id: { in: scope.branchIds } },
    });
    return n > 0;
  }

  async list(
    ctx: AccessContext,
    organizationId: string,
    includeInactive: boolean,
  ): Promise<LeaveReasonView[]> {
    let visible = false;
    for (const p of DICTIONARY_READERS)
      if (await this.coversOrganization(ctx, p, organizationId)) {
        visible = true;
        break;
      }
    if (!visible) throw AppException.forbidden();
    const withArchive =
      includeInactive && ctx.canAccess(PERMISSIONS.CLIENT_WORK_CONFIGURE, { organizationId });
    const rows = await this.prisma.leaveReason.findMany({
      where: { organizationId, ...(withArchive ? {} : { active: true }) },
      orderBy: [{ active: 'desc' }, { sortOrder: 'asc' }, { name: 'asc' }],
    });
    return rows.map(reasonView);
  }

  private assertConfigure(ctx: AccessContext, organizationId: string) {
    // Справочник организации настраивается на уровне организации (или сети), не филиала.
    if (!ctx.canAccess(PERMISSIONS.CLIENT_WORK_CONFIGURE, { organizationId }))
      throw AppException.forbidden('Справочник причин ухода настраивается на уровне организации');
  }

  private async assertNameFree(organizationId: string, name: string, exceptId?: string) {
    const clash = await this.prisma.leaveReason.findFirst({
      where: {
        organizationId,
        name: { equals: name, mode: 'insensitive' },
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (clash) throw AppException.conflict('Причина с таким названием уже есть');
  }

  async create(
    ctx: AccessContext,
    user: RequestUser,
    dto: CreateLeaveReasonDto,
    client: ClientInfo,
  ): Promise<LeaveReasonView> {
    const org = await this.prisma.organization.findUnique({
      where: { id: dto.organizationId },
      select: { id: true },
    });
    if (!org) throw AppException.forbidden();
    this.assertConfigure(ctx, dto.organizationId);
    const name = dto.name.trim();
    await this.assertNameFree(dto.organizationId, name);
    const row = await this.uniqueGuard(() =>
      this.prisma.$transaction(async (tx) => {
        const max = await tx.leaveReason.aggregate({
          where: { organizationId: dto.organizationId },
          _max: { sortOrder: true },
        });
        const created = await tx.leaveReason.create({
          data: {
            organizationId: dto.organizationId,
            name,
            sortOrder: dto.sortOrder ?? Math.min((max._max.sortOrder ?? 0) + 1, 1000),
            createdById: user.id,
            updatedById: user.id,
          },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'leave_reason.created',
            entityType: 'LeaveReason',
            entityId: created.id,
            organizationId: created.organizationId,
            after: reasonView(created) as unknown as Record<string, unknown>,
            client,
          },
          tx,
        );
        return created;
      }),
    );
    return reasonView(row);
  }

  async update(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: UpdateLeaveReasonDto,
    client: ClientInfo,
  ): Promise<LeaveReasonView> {
    const current = await this.prisma.leaveReason.findUnique({ where: { id } });
    if (!current) throw AppException.notFound('Причина не найдена');
    this.assertConfigure(ctx, current.organizationId);
    const name = dto.name?.trim();
    if (name && name.toLowerCase() !== current.name.toLowerCase())
      await this.assertNameFree(current.organizationId, name, id);
    const row = await this.uniqueGuard(() =>
      this.prisma.$transaction(async (tx) => {
        const updated = await tx.leaveReason.update({
          where: { id },
          data: {
            ...(name ? { name } : {}),
            ...(dto.active !== undefined ? { active: dto.active } : {}),
            ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
            updatedById: user.id,
          },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action:
              dto.active === false && current.active
                ? 'leave_reason.archived'
                : 'leave_reason.updated',
            entityType: 'LeaveReason',
            entityId: id,
            organizationId: current.organizationId,
            before: reasonView(current) as unknown as Record<string, unknown>,
            after: reasonView(updated) as unknown as Record<string, unknown>,
            client,
          },
          tx,
        );
        return updated;
      }),
    );
    return reasonView(row);
  }

  private async uniqueGuard<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
        throw AppException.conflict('Причина с таким названием уже есть');
      throw error;
    }
  }

  // ---------------------------------------------------------------------------
  // Причины по отчислению
  // ---------------------------------------------------------------------------

  async record(
    ctx: AccessContext,
    user: RequestUser,
    childId: string,
    dto: RecordLeaveReasonDto,
    client: ClientInfo,
  ): Promise<ExpulsionLeaveReasonsView> {
    const scope = await this.policy.assertChild(ctx, childId, PERMISSIONS.CLIENT_WORK_MANAGE);
    const expulsion = await this.prisma.childExpulsion.findFirst({
      where: { id: dto.expulsionId, childId },
      select: { id: true, organizationId: true, branchId: true },
    });
    if (!expulsion) throw AppException.notFound('Отчисление не найдено');
    if (
      !ctx.canAccess(PERMISSIONS.CLIENT_WORK_MANAGE, {
        organizationId: expulsion.organizationId,
        branchId: expulsion.branchId,
      })
    )
      throw AppException.forbidden('Нет прав на работу с филиалом отчисления');

    const comment = dto.comment?.trim() || null;
    if (dto.source === 'ADMIN' && !dto.reasonId)
      throw AppException.badRequest(
        'Причина по мнению администратора выбирается из справочника (ТЗ 2.4.1)',
      );
    if (!dto.reasonId && !comment)
      throw AppException.badRequest('Укажите причину из справочника или комментарий');
    if (dto.reasonId) {
      const reason = await this.prisma.leaveReason.findUnique({
        where: { id: dto.reasonId },
        select: { organizationId: true, active: true },
      });
      if (!reason || reason.organizationId !== scope.organizationId)
        throw AppException.badRequest('Причина не найдена в справочнике организации');
      if (!reason.active) throw AppException.badRequest('Причина находится в архиве');
    }
    if (dto.contactId) {
      const contact = await this.prisma.childContact.findUnique({
        where: { id: dto.contactId },
        select: { childId: true },
      });
      if (!contact || contact.childId !== childId)
        throw AppException.badRequest('Контакт не относится к ребёнку');
    }

    if (dto.requestKey) {
      const done = await this.prisma.childLeaveReason.findUnique({
        where: { requestKey: dto.requestKey },
        select: { childId: true, expulsionId: true, source: true, reasonId: true, comment: true },
      });
      if (done) {
        const same =
          done.childId === childId &&
          done.expulsionId === dto.expulsionId &&
          done.source === dto.source &&
          (done.reasonId ?? null) === (dto.reasonId ?? null) &&
          (done.comment ?? null) === comment;
        if (!same)
          throw AppException.conflictCode(
            'IDEMPOTENCY_KEY_REUSED',
            'Ключ запроса уже использован для другой записи',
          );
        return this.expulsionView(expulsion.id);
      }
    }

    try {
      await this.prisma.$transaction(async (tx: Tx) => {
        // Сериализация записей по отчислению: одна актуальная версия на источник.
        await tx.$queryRaw`SELECT id FROM child_expulsions WHERE id = ${expulsion.id}::uuid FOR UPDATE`;
        const current = await tx.childLeaveReason.findFirst({
          where: { expulsionId: expulsion.id, source: dto.source, supersededAt: null },
          select: { id: true, reasonId: true, comment: true, contactId: true },
        });
        if (
          current &&
          current.reasonId === (dto.reasonId ?? null) &&
          current.comment === comment &&
          current.contactId === (dto.contactId ?? null)
        )
          return; // Ничего не изменилось — новая версия не создаётся.
        const now = new Date();
        if (current)
          await tx.childLeaveReason.update({
            where: { id: current.id },
            data: { supersededAt: now, supersededById: user.id },
          });
        const created = await tx.childLeaveReason.create({
          data: {
            organizationId: scope.organizationId,
            childId,
            expulsionId: expulsion.id,
            source: dto.source,
            channel: 'STAFF',
            reasonId: dto.reasonId ?? null,
            comment,
            contactId: dto.contactId ?? null,
            previousId: current?.id ?? null,
            requestKey: dto.requestKey ?? null,
            recordedById: user.id,
            recordedAt: now,
          },
        });
        // Текст комментария (слова родителя) в журнал аудита не пишется.
        await this.audit.record(
          {
            actorUserId: user.id,
            action: current ? 'child.leave_reason_replaced' : 'child.leave_reason_recorded',
            entityType: 'Child',
            entityId: childId,
            organizationId: scope.organizationId,
            branchId: expulsion.branchId,
            data: {
              recordId: created.id,
              expulsionId: expulsion.id,
              source: dto.source,
              reasonId: dto.reasonId ?? null,
              previousId: current?.id ?? null,
              hasComment: comment !== null,
            },
            client,
          },
          tx,
        );
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
        throw AppException.conflict('Причина уже изменена другим запросом — обновите данные');
      throw error;
    }
    return this.expulsionView(expulsion.id);
  }

  /** Причины по всем отчислениям ребёнка (обе стороны + история версий). */
  async forChild(ctx: AccessContext, childId: string): Promise<ExpulsionLeaveReasonsView[]> {
    const scope = await this.policy.assertChild(ctx, childId);
    if (
      !this.policy.canAccessChild(ctx, PERMISSIONS.CHILDREN_LIFECYCLE_READ, scope) &&
      !this.policy.canAccessChild(ctx, PERMISSIONS.CLIENT_WORK_MANAGE, scope)
    )
      throw AppException.forbidden();
    const expulsions = await this.prisma.childExpulsion.findMany({
      where: { childId },
      orderBy: { expelledOn: 'desc' },
      select: { id: true },
    });
    return Promise.all(expulsions.map((e) => this.expulsionView(e.id)));
  }

  private async expulsionView(expulsionId: string): Promise<ExpulsionLeaveReasonsView> {
    const e = await this.prisma.childExpulsion.findUniqueOrThrow({
      where: { id: expulsionId },
      select: {
        id: true,
        expelledOn: true,
        reason: true,
        branch: { select: { id: true, name: true } },
        leaveReasons: {
          orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
          select: recordSelect,
        },
      },
    });
    const ids = new Set<string>();
    for (const r of e.leaveReasons) {
      if (r.recordedById) ids.add(r.recordedById);
      if (r.supersededById) ids.add(r.supersededById);
    }
    const users = ids.size
      ? await this.prisma.user.findMany({
          where: { id: { in: [...ids] } },
          select: { id: true, fullName: true },
        })
      : [];
    const byId = new Map(users.map((u) => [u.id, u]));
    const view = (r: RecordRow): ChildLeaveReasonRecordView => ({
      id: r.id,
      expulsionId: r.expulsionId,
      source: r.source,
      channel: r.channel,
      reason: r.reason,
      comment: r.comment,
      contactId: r.contactId,
      recordedBy: r.recordedById ? (byId.get(r.recordedById) ?? null) : null,
      recordedAt: r.recordedAt.toISOString(),
      supersededAt: r.supersededAt?.toISOString() ?? null,
      supersededBy: r.supersededById ? (byId.get(r.supersededById) ?? null) : null,
      previousId: r.previousId,
    });
    const admin = e.leaveReasons.find((r) => r.source === 'ADMIN' && !r.supersededAt) ?? null;
    const parent = e.leaveReasons.find((r) => r.source === 'PARENT' && !r.supersededAt) ?? null;
    return {
      expulsion: {
        id: e.id,
        expelledOn: dateOnly(e.expelledOn),
        branch: e.branch,
        reason: e.reason,
      },
      admin: admin ? view(admin) : null,
      parent: parent ? view(parent) : null,
      mismatch: compareLeaveReasons(admin?.reasonId, parent?.reasonId),
      history: e.leaveReasons.map(view),
    };
  }

  // ---------------------------------------------------------------------------
  // Отчёт: уходы за период, обе причины рядом, расхождения (ТЗ 2.4.1, 2.5.3)
  // ---------------------------------------------------------------------------

  async report(ctx: AccessContext, q: LeaveReportQueryDto): Promise<LeaveReport> {
    if (!isRealDate(q.from) || !isRealDate(q.to) || q.from > q.to)
      throw AppException.badRequest('Некорректный период');
    const scope = ctx.scopeFilter(PERMISSIONS.CLIENT_WORK_ANALYTICS_READ);
    if (scope.kind === 'none') throw AppException.forbidden();
    // Фильтры не расширяют доступ: пересекаются с областью пользователя.
    const where: Prisma.Sql[] = [
      Prisma.sql`e.expelled_on BETWEEN ${parseDateOnly(q.from)}::date AND ${parseDateOnly(q.to)}::date`,
    ];
    if (scope.kind === 'scoped')
      where.push(
        Prisma.sql`(e.organization_id = ANY(${scope.organizationIds}::uuid[]) OR e.branch_id = ANY(${scope.branchIds}::uuid[]))`,
      );
    if (q.organizationId) where.push(Prisma.sql`e.organization_id = ${q.organizationId}::uuid`);
    if (q.branchId) where.push(Prisma.sql`e.branch_id = ${q.branchId}::uuid`);
    if (q.adminId) where.push(Prisma.sql`ra.user_id = ${q.adminId}::uuid`);
    if (q.reasonId)
      where.push(
        Prisma.sql`(a.reason_id = ${q.reasonId}::uuid OR p.reason_id = ${q.reasonId}::uuid)`,
      );

    const rows = await this.prisma.$queryRaw<
      {
        expulsion_id: string;
        expelled_on: Date;
        branch_id: string;
        branch_name: string;
        child_id: string;
        code: string;
        last_name: string;
        first_name: string;
        middle_name: string | null;
        admin_id: string | null;
        admin_name: string | null;
        a_reason_id: string | null;
        a_reason_name: string | null;
        a_comment: string | null;
        a_at: Date | null;
        p_reason_id: string | null;
        p_reason_name: string | null;
        p_comment: string | null;
        p_channel: 'STAFF' | 'CRM' | null;
        p_at: Date | null;
      }[]
    >`
      SELECT e.id AS expulsion_id, e.expelled_on, e.branch_id, b.name AS branch_name,
        c.id AS child_id, c.code, c.last_name, c.first_name, c.middle_name,
        ra.user_id AS admin_id, u.full_name AS admin_name,
        a.reason_id AS a_reason_id, la.name AS a_reason_name, a.comment AS a_comment, a.recorded_at AS a_at,
        p.reason_id AS p_reason_id, lp.name AS p_reason_name, p.comment AS p_comment,
        p.channel::text AS p_channel, p.recorded_at AS p_at
      FROM child_expulsions e
      JOIN children c ON c.id = e.child_id
      JOIN branches b ON b.id = e.branch_id
      LEFT JOIN LATERAL (
        SELECT r.user_id FROM child_responsible_admins r
        WHERE r.child_id = e.child_id AND r.branch_id = e.branch_id
          AND r.valid_from <= e.created_at AND (r.valid_to IS NULL OR r.valid_to >= e.created_at)
        ORDER BY r.valid_from DESC LIMIT 1
      ) ra ON true
      LEFT JOIN users u ON u.id = ra.user_id
      LEFT JOIN child_leave_reasons a
        ON a.expulsion_id = e.id AND a.source = 'ADMIN' AND a.superseded_at IS NULL
      LEFT JOIN leave_reasons la ON la.id = a.reason_id
      LEFT JOIN child_leave_reasons p
        ON p.expulsion_id = e.id AND p.source = 'PARENT' AND p.superseded_at IS NULL
      LEFT JOIN leave_reasons lp ON lp.id = p.reason_id
      WHERE ${Prisma.join(where, ' AND ')}
      ORDER BY e.expelled_on DESC, e.id DESC`;

    let all: LeaveReportRow[] = rows.map((r) => ({
      expulsionId: r.expulsion_id,
      child: {
        id: r.child_id,
        code: r.code,
        fullName: fullName({
          lastName: r.last_name,
          firstName: r.first_name,
          middleName: r.middle_name,
        }),
      },
      branch: { id: r.branch_id, name: r.branch_name },
      expelledOn: dateOnly(r.expelled_on),
      responsibleAdmin:
        r.admin_id && r.admin_name ? { id: r.admin_id, fullName: r.admin_name } : null,
      admin: r.a_at
        ? {
            reason:
              r.a_reason_id && r.a_reason_name
                ? { id: r.a_reason_id, name: r.a_reason_name }
                : null,
            comment: r.a_comment,
            recordedAt: r.a_at.toISOString(),
          }
        : null,
      parent: r.p_at
        ? {
            reason:
              r.p_reason_id && r.p_reason_name
                ? { id: r.p_reason_id, name: r.p_reason_name }
                : null,
            comment: r.p_comment,
            channel: r.p_channel ?? 'STAFF',
            recordedAt: r.p_at.toISOString(),
          }
        : null,
      mismatch: compareLeaveReasons(r.a_reason_id, r.p_reason_id),
    }));
    if (q.mismatchOnly) all = all.filter((r) => r.mismatch === true);

    const counts = new Map<string, LeaveReportReasonCount>();
    const bucket = (ref: { id: string; name: string } | null) => {
      const key = ref?.id ?? '';
      let c = counts.get(key);
      if (!c) {
        c = { reason: ref, admin: 0, parent: 0 };
        counts.set(key, c);
      }
      return c;
    };
    for (const r of all) {
      bucket(r.admin?.reason ?? null).admin += 1;
      bucket(r.parent?.reason ?? null).parent += 1;
    }
    const byReason = [...counts.values()].sort(
      (x, y) =>
        Number(x.reason === null) - Number(y.reason === null) ||
        y.admin + y.parent - (x.admin + x.parent) ||
        (x.reason?.name ?? '').localeCompare(y.reason?.name ?? '', 'ru'),
    );
    const total = all.length;
    return {
      items: all.slice((q.page - 1) * q.pageSize, q.page * q.pageSize),
      meta: {
        page: q.page,
        pageSize: q.pageSize,
        total,
        totalPages: Math.ceil(total / q.pageSize),
      },
      summary: {
        departures: total,
        withAdminReason: all.filter((r) => r.admin).length,
        withParentReason: all.filter((r) => r.parent).length,
        withBoth: all.filter((r) => r.admin && r.parent).length,
        mismatches: all.filter((r) => r.mismatch === true).length,
        byReason,
      },
    };
  }
}
