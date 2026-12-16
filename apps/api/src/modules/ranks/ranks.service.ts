import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  RANK_APPLICATION_STATUS_LABELS,
  RANK_OVERRIDE_KEYS,
  type Paginated,
  type RankApplicationActions,
  type RankApplicationDetail,
  type RankApplicationStatus,
  type RankApplicationView,
  type RankChildOption,
  type RankDocumentRef,
  type RankEventView,
  type RankItemView,
  type RankOverrideKey,
  type RankOverrides,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import {
  dateOnly,
  fullName,
  normalizeSearch,
  parseDateOnly,
  todayIso,
} from '../children-parents/shared/normalize.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { usersWithPermission } from '../schedule/schedule-support.js';
import type {
  CreateRankApplicationDto,
  RankApplicationListQueryDto,
  RankChildSearchQueryDto,
  RankDecisionDto,
  RankItemInputDto,
  ReturnRankApplicationDto,
  UpdateRankApplicationDto,
} from './ranks.dto.js';

type Tx = Prisma.TransactionClient;
const P = PERMISSIONS;
const OVERRIDE_KEYS = new Set<string>(RANK_OVERRIDE_KEYS);
const MAX_OVERRIDE_LENGTH = 500;

const DOC_SELECT = {
  id: true,
  templateVersion: true,
  generatedAt: true,
  template: { select: { name: true, isOfficial: true } },
  file: { select: { originalName: true } },
} satisfies Prisma.GeneratedDocumentSelect;
type DocRow = Prisma.GeneratedDocumentGetPayload<{ select: typeof DOC_SELECT }>;

const ITEM_INCLUDE = {
  child: {
    select: {
      id: true,
      code: true,
      lastName: true,
      firstName: true,
      middleName: true,
      birthDate: true,
    },
  },
  applicationDocument: { select: DOC_SELECT },
  petitionDocument: { select: DOC_SELECT },
} satisfies Prisma.RankApplicationItemInclude;
type ItemRow = Prisma.RankApplicationItemGetPayload<{ include: typeof ITEM_INCLUDE }>;

const APP_INCLUDE = {
  branch: { select: { name: true } },
  coach: { select: { id: true, fullName: true, userId: true } },
  items: { include: ITEM_INCLUDE, orderBy: { createdAt: 'asc' } },
} satisfies Prisma.RankApplicationInclude;
type AppRow = Prisma.RankApplicationGetPayload<{ include: typeof APP_INCLUDE }>;

export interface AppScope {
  organizationId: string;
  branchId: string;
}

/** Нормализует ручные значения: только белый список ключей, строка до 500 символов, пустая — снять. */
export function parseOverrides(raw: unknown, field = 'fields'): Record<string, string | null> {
  const result: Record<string, string | null> = {};
  if (raw === undefined || raw === null) return result;
  if (typeof raw !== 'object' || Array.isArray(raw))
    throw AppException.validation([{ field, messages: ['Ожидается объект «ключ — значение»'] }]);
  for (const [key, value] of Object.entries(raw)) {
    if (!OVERRIDE_KEYS.has(key))
      throw AppException.validation([
        { field: `${field}.${key}`, messages: ['Неизвестное поле документа'] },
      ]);
    if (value === null) {
      result[key] = null;
      continue;
    }
    if (typeof value !== 'string')
      throw AppException.validation([{ field: `${field}.${key}`, messages: ['Ожидается строка'] }]);
    const text = value.trim();
    if (text.length > MAX_OVERRIDE_LENGTH)
      throw AppException.validation([
        { field: `${field}.${key}`, messages: [`Не более ${MAX_OVERRIDE_LENGTH} символов`] },
      ]);
    result[key] = text === '' ? null : text;
  }
  return result;
}

/** Применяет изменения к сохранённым значениям (null — снять). */
export function mergeOverrides(
  current: unknown,
  patch: Record<string, string | null>,
): Record<string, string> {
  const base: Record<string, string> =
    current && typeof current === 'object' && !Array.isArray(current)
      ? { ...(current as Record<string, string>) }
      : {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete base[key];
    else base[key] = value;
  }
  return base;
}

/**
 * Заявки тренера на разряды (ТЗ 2.3.6) и рабочий процесс менеджера по разрядам.
 *
 * Статусы: DRAFT → SUBMITTED → IN_REVIEW → FILED → CLOSED; возврат в DRAFT (с причиной) — только
 * пользователем с `ranks.applications.process`. Подача заявки «Присвоен разряд» не ставит: решение
 * по каждому ребёнку принимает менеджер после подачи (FILED); только оно создаёт запись
 * `child_rank_records`. Все переходы — под блокировкой строки заявки, с записью в историю и
 * `audit_logs` в той же транзакции; защита от правок после отправки продублирована триггерами БД.
 */
@Injectable()
export class RanksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  // ---------------------------------------------------------------------------
  // Доступ
  // ---------------------------------------------------------------------------
  /** Профиль тренера текущего пользователя (привязка Coach.userId). */
  private async ownCoach(userId: string) {
    return this.prisma.coach.findUnique({
      where: { userId },
      select: {
        id: true,
        fullName: true,
        organizationId: true,
        status: true,
        branches: { select: { branchId: true } },
      },
    });
  }

  private isOwner(ctx: AccessContext, row: { coach: { userId: string | null } } & AppScope) {
    return (
      row.coach.userId !== null &&
      row.coach.userId === ctx.userId &&
      ctx.canAccess(P.RANKS_APPLICATIONS_CREATE, row)
    );
  }

  private canProcess(ctx: AccessContext, scope: AppScope) {
    return ctx.canAccess(P.RANKS_APPLICATIONS_PROCESS, scope);
  }

  private canView(ctx: AccessContext, row: { coach: { userId: string | null } } & AppScope) {
    return (
      this.isOwner(ctx, row) ||
      ctx.canAccess(P.RANKS_APPLICATIONS_READ, row) ||
      this.canProcess(ctx, row)
    );
  }

  /** Заявка, видимая пользователю; чужая/вне области неотличима от несуществующей (404). */
  private async loadVisible(ctx: AccessContext, id: string, db: Tx | PrismaService = this.prisma) {
    const row = await db.rankApplication.findUnique({ where: { id }, include: APP_INCLUDE });
    if (!row || !this.canView(ctx, row)) throw AppException.notFound('Заявка не найдена');
    return row;
  }

  /** Блокировка строки заявки на время транзакции (сериализует переходы и правки). */
  async lock(tx: Tx, id: string) {
    await tx.$queryRaw`SELECT id FROM rank_applications WHERE id = ${id}::uuid FOR UPDATE`;
  }

  // ---------------------------------------------------------------------------
  // Представление
  // ---------------------------------------------------------------------------
  private docRef(d: DocRow | null): RankDocumentRef | null {
    return d
      ? {
          id: d.id,
          fileName: d.file.originalName,
          generatedAt: d.generatedAt.toISOString(),
          templateName: d.template.name,
          templateVersion: d.templateVersion,
          isOfficialTemplate: d.template.isOfficial,
        }
      : null;
  }

  private itemView(i: ItemRow): RankItemView {
    return {
      id: i.id,
      childId: i.childId,
      childCode: i.child.code,
      childFullName: fullName(i.child),
      birthDate: dateOnly(i.child.birthDate),
      competitionName: i.competitionName,
      competitionDate: i.competitionDate ? dateOnly(i.competitionDate) : null,
      result: i.result,
      requestedRank: i.requestedRank,
      notes: i.notes,
      overrides: (i.overrides ?? {}) as RankOverrides,
      applicationDocument: this.docRef(i.applicationDocument),
      petitionDocument: this.docRef(i.petitionDocument),
      outcome: i.outcome,
      assignedRank: i.assignedRank,
      decidedOn: i.decidedOn ? dateOnly(i.decidedOn) : null,
      decidedAt: i.decidedAt?.toISOString() ?? null,
      decisionComment: i.decisionComment,
    };
  }

  private actions(ctx: AccessContext, row: AppRow): RankApplicationActions {
    const owner = this.isOwner(ctx, row);
    const process = this.canProcess(ctx, row);
    const s = row.status;
    const anyDecided = row.items.some((i) => i.outcome !== 'PENDING');
    return {
      edit: owner && s === 'DRAFT',
      submit: owner && s === 'DRAFT' && row.items.length > 0,
      startReview: process && s === 'SUBMITTED',
      returnToDraft: process && ['SUBMITTED', 'IN_REVIEW', 'FILED'].includes(s) && !anyDecided,
      editOverrides: process && s === 'IN_REVIEW',
      generateDocuments: process && s === 'IN_REVIEW',
      file:
        process &&
        s === 'IN_REVIEW' &&
        row.items.length > 0 &&
        row.items.every((i) => i.applicationDocumentId && i.petitionDocumentId),
      decide: process && s === 'FILED',
    };
  }

  private view(ctx: AccessContext, row: AppRow): RankApplicationView {
    return {
      id: row.id,
      organizationId: row.organizationId,
      branchId: row.branchId,
      branchName: row.branch.name,
      coach: { id: row.coach.id, fullName: row.coach.fullName },
      status: row.status,
      statusLabel: RANK_APPLICATION_STATUS_LABELS[row.status],
      note: row.note,
      overrides: (row.overrides ?? {}) as RankOverrides,
      itemCount: row.items.length,
      decidedCount: row.items.filter((i) => i.outcome !== 'PENDING').length,
      submittedAt: row.submittedAt?.toISOString() ?? null,
      reviewStartedAt: row.reviewStartedAt?.toISOString() ?? null,
      filedAt: row.filedAt?.toISOString() ?? null,
      closedAt: row.closedAt?.toISOString() ?? null,
      returnCount: row.returnCount,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      actions: this.actions(ctx, row),
    };
  }

  async detail(ctx: AccessContext, id: string): Promise<RankApplicationDetail> {
    const row = await this.loadVisible(ctx, id);
    const events = await this.prisma.rankApplicationEvent.findMany({
      where: { applicationId: id },
      orderBy: { createdAt: 'asc' },
      include: { actor: { select: { id: true, fullName: true } } },
    });
    return {
      ...this.view(ctx, row),
      items: row.items.map((i) => this.itemView(i)),
      events: events.map((e): RankEventView => ({
        id: e.id,
        action: e.action,
        fromStatus: e.fromStatus,
        toStatus: e.toStatus,
        reason: e.reason,
        actor: e.actor,
        createdAt: e.createdAt.toISOString(),
      })),
    };
  }

  // ---------------------------------------------------------------------------
  // Список и поиск детей
  // ---------------------------------------------------------------------------
  async list(
    ctx: AccessContext,
    q: RankApplicationListQueryDto,
  ): Promise<Paginated<RankApplicationView>> {
    const or: Prisma.RankApplicationWhereInput[] = [];
    if (ctx.has(P.RANKS_APPLICATIONS_CREATE)) {
      const own = this.scopeWhere(ctx, P.RANKS_APPLICATIONS_CREATE);
      if (own) or.push({ AND: [own, { coach: { userId: ctx.userId } }] });
    }
    // Область «вся сеть» — пустой фильтр `{}`. Внутри OR Prisma отбрасывает пустые условия
    // (остался бы только фильтр «мои заявки»), поэтому неограниченную область учитываем явно.
    let unrestricted = false;
    for (const permission of [P.RANKS_APPLICATIONS_READ, P.RANKS_APPLICATIONS_PROCESS] as const) {
      const w = this.scopeWhere(ctx, permission);
      if (!w) continue;
      if (Object.keys(w).length === 0) unrestricted = true;
      else or.push(w);
    }
    if (!unrestricted && or.length === 0) throw AppException.forbidden();
    const and: Prisma.RankApplicationWhereInput[] = unrestricted ? [] : [{ OR: or }];
    if (q.status) and.push({ status: q.status });
    if (q.branchId) and.push({ branchId: q.branchId });
    if (q.coachId) and.push({ coachId: q.coachId });
    if (q.mine) and.push({ coach: { userId: ctx.userId } });
    const where: Prisma.RankApplicationWhereInput = { AND: and };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.rankApplication.count({ where }),
      this.prisma.rankApplication.findMany({
        where,
        include: APP_INCLUDE,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return {
      items: rows.map((r) => this.view(ctx, r)),
      meta: {
        page: q.page,
        pageSize: q.pageSize,
        total,
        totalPages: Math.ceil(total / q.pageSize),
      },
    };
  }

  private scopeWhere(
    ctx: AccessContext,
    permission: (typeof P)[keyof typeof P],
  ): Prisma.RankApplicationWhereInput | null {
    const scope = ctx.scopeFilter(permission);
    if (scope.kind === 'none') return null;
    if (scope.kind === 'all') return {};
    const or: Prisma.RankApplicationWhereInput[] = [];
    if (scope.organizationIds.length) or.push({ organizationId: { in: scope.organizationIds } });
    if (scope.branchIds.length) or.push({ branchId: { in: scope.branchIds } });
    return { OR: or };
  }

  /**
   * Поиск детей для заявки (ТЗ 2.3.6). `own` — дети из групп тренера (активные услуги); `all` —
   * вся область разрешения `ranks.applications.create` в организации тренера. Область
   * определяется сервером; в ответе нет ИИН и контактов.
   */
  async searchChildren(
    ctx: AccessContext,
    userId: string,
    q: RankChildSearchQueryDto,
  ): Promise<RankChildOption[]> {
    if (!ctx.has(P.RANKS_APPLICATIONS_CREATE)) throw AppException.forbidden();
    const coach = await this.ownCoach(userId);
    if (!coach || coach.status !== 'ACTIVE')
      throw AppException.forbidden('Учётная запись не связана с тренером');
    const own: Prisma.ChildWhereInput = {
      services: {
        some: {
          status: 'ACTIVE',
          OR: [{ coachId: coach.id }, { group: { coachId: coach.id, status: 'ACTIVE' } }],
        },
      },
    };
    const and: Prisma.ChildWhereInput[] = [
      { organizationId: coach.organizationId, status: { not: 'ARCHIVED' }, archivedAt: null },
    ];
    if ((q.scope ?? 'own') === 'own') {
      and.push(own);
    } else {
      const scope = ctx.scopeFilter(P.RANKS_APPLICATIONS_CREATE);
      if (scope.kind === 'none') return [];
      if (scope.kind === 'scoped') {
        const or: Prisma.ChildWhereInput[] = [];
        if (scope.organizationIds.includes(coach.organizationId)) or.push({});
        if (scope.branchIds.length)
          or.push({ branches: { some: { branchId: { in: scope.branchIds } } } });
        if (or.length === 0) return [];
        and.push({ OR: or });
      }
    }
    const text = q.q ? normalizeSearch(q.q) : '';
    for (const token of text.split(' ').filter(Boolean)) {
      and.push({
        OR: [
          { searchName: { contains: token } },
          { code: { contains: token, mode: 'insensitive' } },
        ],
      });
    }
    const rows = await this.prisma.child.findMany({
      where: { AND: and },
      orderBy: { searchName: 'asc' },
      take: q.limit ?? 50,
      select: {
        id: true,
        code: true,
        lastName: true,
        firstName: true,
        middleName: true,
        birthDate: true,
        branches: { select: { branch: { select: { name: true } } } },
      },
    });
    const ownIds = new Set(
      (
        await this.prisma.child.findMany({
          where: { AND: [{ id: { in: rows.map((r) => r.id) } }, own] },
          select: { id: true },
        })
      ).map((r) => r.id),
    );
    return rows.map((r) => ({
      id: r.id,
      code: r.code,
      fullName: fullName(r),
      birthDate: dateOnly(r.birthDate),
      branchNames: r.branches.map((b) => b.branch.name),
      inOwnGroup: ownIds.has(r.id),
    }));
  }

  // ---------------------------------------------------------------------------
  // Черновик тренера
  // ---------------------------------------------------------------------------
  private async assertChildren(
    ctx: AccessContext,
    organizationId: string,
    items: readonly RankItemInputDto[],
    db: Tx | PrismaService,
  ) {
    const ids = items.map((i) => i.childId);
    if (new Set(ids).size !== ids.length)
      throw AppException.validation([
        { field: 'items', messages: ['Ребёнок указан в заявке дважды'] },
      ]);
    if (ids.length === 0) return;
    const children = await db.child.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        organizationId: true,
        status: true,
        branches: { select: { branchId: true } },
      },
    });
    const byId = new Map(children.map((c) => [c.id, c]));
    for (const id of ids) {
      const c = byId.get(id);
      const ok =
        c &&
        c.organizationId === organizationId &&
        c.status !== 'ARCHIVED' &&
        ctx.canAccessAny(
          P.RANKS_APPLICATIONS_CREATE,
          c.organizationId,
          c.branches.map((b) => b.branchId),
        );
      // Ребёнок вне области неотличим от несуществующего.
      if (!ok) throw AppException.notFound('Ребёнок не найден');
    }
  }

  private itemData(i: RankItemInputDto) {
    return {
      competitionName: i.competitionName ?? null,
      competitionDate: i.competitionDate ? parseDateOnly(i.competitionDate) : null,
      result: i.result ?? null,
      requestedRank: i.requestedRank ?? null,
      notes: i.notes ?? null,
    };
  }

  private async event(
    tx: Tx,
    applicationId: string,
    actorId: string,
    e: {
      action: string;
      from?: RankApplicationStatus | null;
      to?: RankApplicationStatus | null;
      reason?: string | null;
      data?: Record<string, unknown>;
    },
  ) {
    await tx.rankApplicationEvent.create({
      data: {
        applicationId,
        action: e.action,
        fromStatus: e.from ?? null,
        toStatus: e.to ?? null,
        reason: e.reason ?? null,
        data: e.data as Prisma.InputJsonValue | undefined,
        actorId,
      },
    });
  }

  async create(
    ctx: AccessContext,
    user: RequestUser,
    dto: CreateRankApplicationDto,
    client: ClientInfo,
  ): Promise<RankApplicationDetail> {
    if (!ctx.has(P.RANKS_APPLICATIONS_CREATE)) throw AppException.forbidden();
    const coach = await this.ownCoach(user.id);
    if (!coach || coach.status !== 'ACTIVE')
      throw AppException.forbidden('Учётная запись не связана с тренером');
    if (dto.requestKey) {
      const existing = await this.prisma.rankApplication.findUnique({
        where: { requestKey: dto.requestKey },
        select: { id: true, coachId: true },
      });
      if (existing) {
        if (existing.coachId !== coach.id)
          throw AppException.conflict('Ключ запроса уже использован');
        return this.detail(ctx, existing.id);
      }
    }
    const branchIds = coach.branches.map((b) => b.branchId);
    const branchId = dto.branchId ?? (branchIds.length === 1 ? branchIds[0] : undefined);
    if (!branchId)
      throw AppException.validation([{ field: 'branchId', messages: ['Укажите филиал заявки'] }]);
    if (
      !branchIds.includes(branchId) ||
      !ctx.canAccess(P.RANKS_APPLICATIONS_CREATE, {
        organizationId: coach.organizationId,
        branchId,
      })
    )
      throw AppException.forbidden('Нет прав на подачу заявок по выбранному филиалу');
    const items = dto.items ?? [];
    await this.assertChildren(ctx, coach.organizationId, items, this.prisma);
    let id: string;
    try {
      id = await this.prisma.$transaction(async (tx) => {
        const created = await tx.rankApplication.create({
          data: {
            organizationId: coach.organizationId,
            branchId,
            coachId: coach.id,
            note: dto.note ?? null,
            requestKey: dto.requestKey ?? null,
            createdById: user.id,
            items: {
              create: items.map((i) => ({
                childId: i.childId,
                ...this.itemData(i),
              })),
            },
          },
        });
        await this.event(tx, created.id, user.id, {
          action: 'created',
          to: 'DRAFT',
          data: { itemCount: items.length },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'rank_application.created',
            entityType: 'RankApplication',
            entityId: created.id,
            organizationId: coach.organizationId,
            branchId,
            data: { coachId: coach.id, childIds: items.map((i) => i.childId) },
            client,
          },
          tx,
        );
        return created.id;
      });
    } catch (error) {
      if (
        dto.requestKey &&
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const existing = await this.prisma.rankApplication.findUnique({
          where: { requestKey: dto.requestKey },
          select: { id: true, coachId: true },
        });
        if (existing && existing.coachId === coach.id) return this.detail(ctx, existing.id);
        throw AppException.conflict('Ключ запроса уже использован');
      }
      throw error;
    }
    return this.detail(ctx, id);
  }

  /** Правка черновика (только владелец-тренер, только DRAFT). */
  async update(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: UpdateRankApplicationDto,
    client: ClientInfo,
  ): Promise<RankApplicationDetail> {
    const pre = await this.loadVisible(ctx, id);
    if (!this.isOwner(ctx, pre)) throw AppException.forbidden('Заявку редактирует только её автор');
    if (dto.items) await this.assertChildren(ctx, pre.organizationId, dto.items, this.prisma);
    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, id);
      const row = await tx.rankApplication.findUniqueOrThrow({ where: { id } });
      if (row.status !== 'DRAFT')
        throw AppException.conflict(
          'После отправки заявка не редактируется. Изменения возможны по запросу администратора.',
        );
      const data: Prisma.RankApplicationUpdateInput = {};
      if (dto.note !== undefined) data.note = dto.note.trim() === '' ? null : dto.note.trim();
      const changes: Record<string, unknown> = {};
      if (dto.note !== undefined) changes.note = true;
      if (dto.items) {
        const existing = await tx.rankApplicationItem.findMany({ where: { applicationId: id } });
        const wanted = new Map(dto.items.map((i) => [i.childId, i]));
        const removed = existing.filter((e) => !wanted.has(e.childId));
        for (const r of removed) {
          if (r.applicationDocumentId || r.petitionDocumentId)
            throw AppException.conflict(
              'Нельзя удалить ребёнка, по которому сформированы документы. Сначала верните заявку менеджеру по разрядам.',
            );
        }
        if (removed.length)
          await tx.rankApplicationItem.deleteMany({
            where: { id: { in: removed.map((r) => r.id) } },
          });
        const known = new Map(existing.map((e) => [e.childId, e]));
        for (const item of dto.items) {
          const current = known.get(item.childId);
          if (current)
            await tx.rankApplicationItem.update({
              where: { id: current.id },
              data: this.itemData(item),
            });
          else
            await tx.rankApplicationItem.create({
              data: {
                applicationId: id,
                organizationId: row.organizationId,
                childId: item.childId,
                ...this.itemData(item),
              },
            });
        }
        changes.childIds = dto.items.map((i) => i.childId);
      }
      await tx.rankApplication.update({ where: { id }, data });
      await this.event(tx, id, user.id, { action: 'updated', from: 'DRAFT', to: 'DRAFT' });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'rank_application.updated',
          entityType: 'RankApplication',
          entityId: id,
          organizationId: row.organizationId,
          branchId: row.branchId,
          data: changes,
          client,
        },
        tx,
      );
    });
    return this.detail(ctx, id);
  }

  // ---------------------------------------------------------------------------
  // Переходы
  // ---------------------------------------------------------------------------
  /** DRAFT → SUBMITTED: направляется менеджерам по разрядам; после этого тренер не правит заявку. */
  async submit(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    client: ClientInfo,
  ): Promise<RankApplicationDetail> {
    const pre = await this.loadVisible(ctx, id);
    if (!this.isOwner(ctx, pre)) throw AppException.forbidden('Отправляет заявку только её автор');
    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, id);
      const row = await tx.rankApplication.findUniqueOrThrow({
        where: { id },
        include: { items: { include: { child: { select: { code: true } } } } },
      });
      if (row.status !== 'DRAFT') throw AppException.conflict('Заявка уже отправлена');
      if (row.items.length === 0)
        throw AppException.validation([
          { field: 'items', messages: ['Выберите хотя бы одного ребёнка'] },
        ]);
      const issues = row.items
        .filter((i) => !i.competitionName?.trim() || !i.result?.trim() || !i.requestedRank?.trim())
        .map((i) => ({
          field: `items.${i.childId}`,
          messages: [`${i.child.code}: заполните соревнование, результат и запрашиваемый разряд`],
        }));
      if (issues.length) throw AppException.validation(issues);
      const now = new Date();
      const done = await tx.rankApplication.updateMany({
        where: { id, status: 'DRAFT' },
        data: { status: 'SUBMITTED', submittedAt: now, submittedById: user.id },
      });
      if (done.count !== 1) throw AppException.conflict('Заявка уже отправлена');
      await this.event(tx, id, user.id, {
        action: 'submitted',
        from: 'DRAFT',
        to: 'SUBMITTED',
        data: { itemCount: row.items.length },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'rank_application.submitted',
          entityType: 'RankApplication',
          entityId: id,
          organizationId: row.organizationId,
          branchId: row.branchId,
          data: { itemCount: row.items.length },
          client,
        },
        tx,
      );
      const managers = await usersWithPermission(tx, P.RANKS_APPLICATIONS_PROCESS, {
        id: row.branchId,
        organizationId: row.organizationId,
      });
      await this.notifications.notifyUsers(
        managers.filter((u) => u !== user.id),
        {
          organizationId: row.organizationId,
          kind: 'ranks.application_submitted',
          title: 'Новая заявка на разряды',
          body: `Детей в заявке: ${row.items.length}`,
          entityType: 'RankApplication',
          entityId: id,
          link: `/ranks/applications/${id}`,
          dedupeKey: `rank-application:${id}:submitted:${row.returnCount}`,
        },
        tx,
      );
    });
    return this.detail(ctx, id);
  }

  private async processTransition(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    client: ClientInfo,
    spec: {
      from: RankApplicationStatus[];
      to: RankApplicationStatus;
      action: string;
      conflict: string;
      data: (now: Date) => Prisma.RankApplicationUpdateManyMutationInput;
      precheck?: (row: Prisma.RankApplicationGetPayload<{ include: { items: true } }>) => void;
      reason?: string;
      reset?: boolean;
      after?: (
        tx: Tx,
        row: { organizationId: string; branchId: string; coachUserId: string | null },
      ) => Promise<void>;
    },
  ): Promise<RankApplicationDetail> {
    const pre = await this.loadVisible(ctx, id);
    if (!this.canProcess(ctx, pre)) throw AppException.forbidden();
    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, id);
      const row = await tx.rankApplication.findUniqueOrThrow({
        where: { id },
        include: { items: true, coach: { select: { userId: true } } },
      });
      if (!spec.from.includes(row.status)) throw AppException.conflict(spec.conflict);
      spec.precheck?.(row);
      const now = new Date();
      const done = await tx.rankApplication.updateMany({
        where: { id, status: row.status },
        data: { status: spec.to, ...spec.data(now) },
      });
      if (done.count !== 1) throw AppException.conflict('Заявка изменилась. Обновите страницу.');
      await this.event(tx, id, user.id, {
        action: spec.action,
        from: row.status,
        to: spec.to,
        reason: spec.reason ?? null,
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: `rank_application.${spec.action}`,
          entityType: 'RankApplication',
          entityId: id,
          organizationId: row.organizationId,
          branchId: row.branchId,
          data: {
            from: row.status,
            to: spec.to,
            ...(spec.reason ? { reason: spec.reason } : {}),
          },
          client,
        },
        tx,
      );
      await spec.after?.(tx, {
        organizationId: row.organizationId,
        branchId: row.branchId,
        coachUserId: row.coach.userId,
      });
    });
    return this.detail(ctx, id);
  }

  startReview(ctx: AccessContext, user: RequestUser, id: string, client: ClientInfo) {
    return this.processTransition(ctx, user, id, client, {
      from: ['SUBMITTED'],
      to: 'IN_REVIEW',
      action: 'review_started',
      conflict: 'Заявка не ожидает рассмотрения',
      data: (now) => ({ reviewStartedAt: now, reviewedById: user.id }),
    });
  }

  /** Подача документов в комиссию: требует сформированных документов по каждому ребёнку. */
  file(ctx: AccessContext, user: RequestUser, id: string, client: ClientInfo) {
    return this.processTransition(ctx, user, id, client, {
      from: ['IN_REVIEW'],
      to: 'FILED',
      action: 'filed',
      conflict: 'Заявка должна быть на рассмотрении',
      precheck: (row) => {
        if (row.items.some((i) => !i.applicationDocumentId || !i.petitionDocumentId))
          throw AppException.conflict(
            'Сформируйте заявление и ходатайство по каждому ребёнку перед подачей',
          );
      },
      data: (now) => ({ filedAt: now, filedById: user.id }),
    });
  }

  /**
   * Запрос изменений: возврат в черновик с причиной (история сохраняется). Недоступен после
   * решения по любому ребёнку. Ссылки на сформированные документы снимаются (сами документы
   * остаются в журнале ребёнка).
   */
  returnToDraft(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: ReturnRankApplicationDto,
    client: ClientInfo,
  ) {
    return this.processTransition(ctx, user, id, client, {
      from: ['SUBMITTED', 'IN_REVIEW', 'FILED'],
      to: 'DRAFT',
      action: 'returned',
      conflict: 'Вернуть в черновик можно только отправленную заявку',
      reason: dto.reason,
      precheck: (row) => {
        if (row.items.some((i) => i.outcome !== 'PENDING'))
          throw AppException.conflict('По части детей уже принято решение: возврат невозможен');
      },
      data: () => ({
        reviewStartedAt: null,
        reviewedById: null,
        filedAt: null,
        filedById: null,
        returnCount: { increment: 1 },
      }),
      after: async (tx, row) => {
        await tx.rankApplicationItem.updateMany({
          where: { applicationId: id },
          data: {
            applicationDocumentId: null,
            petitionDocumentId: null,
            documentsGeneratedAt: null,
          },
        });
        await this.notifications.notifyUsers(
          [row.coachUserId].filter((u): u is string => Boolean(u) && u !== user.id),
          {
            organizationId: row.organizationId,
            kind: 'ranks.application_returned',
            title: 'Заявка на разряды возвращена в черновик',
            body: dto.reason,
            entityType: 'RankApplication',
            entityId: id,
            link: `/ranks/applications/${id}`,
            dedupeKey: `rank-application:${id}:returned:${Date.now()}`,
          },
          tx,
        );
      },
    });
  }

  /** Решение по ребёнку (только FILED). «Разряд присвоен» создаёт запись для сценариев 2.4.2. */
  async decide(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    itemId: string,
    dto: RankDecisionDto,
    client: ClientInfo,
  ): Promise<RankApplicationDetail> {
    const pre = await this.loadVisible(ctx, id);
    if (!this.canProcess(ctx, pre)) throw AppException.forbidden();
    if (dto.outcome === 'REJECTED' && !dto.comment?.trim())
      throw AppException.validation([{ field: 'comment', messages: ['Укажите причину отказа'] }]);
    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, id);
      const row = await tx.rankApplication.findUniqueOrThrow({
        where: { id },
        include: { items: true, coach: { select: { userId: true } } },
      });
      if (row.status !== 'FILED')
        throw AppException.conflict('Решение принимается по заявке, поданной в комиссию');
      const item = row.items.find((i) => i.id === itemId);
      if (!item) throw AppException.notFound('Позиция заявки не найдена');
      if (item.outcome !== 'PENDING') throw AppException.conflict('По ребёнку решение уже принято');
      const now = new Date();
      const decidedOn = dto.decidedOn ?? todayIso();
      const rank = dto.assignedRank?.trim() || item.requestedRank?.trim() || '';
      if (dto.outcome === 'RANK_ASSIGNED' && !rank)
        throw AppException.validation([{ field: 'assignedRank', messages: ['Укажите разряд'] }]);
      const done = await tx.rankApplicationItem.updateMany({
        where: { id: itemId, outcome: 'PENDING' },
        data:
          dto.outcome === 'RANK_ASSIGNED'
            ? {
                outcome: 'RANK_ASSIGNED',
                assignedRank: rank,
                decidedOn: parseDateOnly(decidedOn),
                decidedAt: now,
                decidedById: user.id,
                decisionComment: dto.comment?.trim() || null,
              }
            : {
                outcome: 'REJECTED',
                decidedOn: parseDateOnly(decidedOn),
                decidedAt: now,
                decidedById: user.id,
                decisionComment: dto.comment?.trim() as string,
              },
      });
      if (done.count !== 1) throw AppException.conflict('По ребёнку решение уже принято');
      if (dto.outcome === 'RANK_ASSIGNED') {
        await tx.childRankRecord.create({
          data: {
            organizationId: row.organizationId,
            childId: item.childId,
            rank,
            assignedOn: parseDateOnly(decidedOn),
            itemId,
            recordedById: user.id,
          },
        });
      }
      await this.event(tx, id, user.id, {
        action: 'decided',
        from: 'FILED',
        to: 'FILED',
        reason: dto.comment?.trim() || null,
        data: {
          itemId,
          childId: item.childId,
          outcome: dto.outcome,
          rank: dto.outcome === 'RANK_ASSIGNED' ? rank : null,
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'rank_application.decided',
          entityType: 'RankApplication',
          entityId: id,
          organizationId: row.organizationId,
          branchId: row.branchId,
          data: {
            itemId,
            childId: item.childId,
            outcome: dto.outcome,
            ...(dto.outcome === 'RANK_ASSIGNED' ? { rank, assignedOn: decidedOn } : {}),
          },
          client,
        },
        tx,
      );
      const remaining = row.items.filter((i) => i.id !== itemId && i.outcome === 'PENDING').length;
      if (remaining === 0) {
        await tx.rankApplication.updateMany({
          where: { id, status: 'FILED' },
          data: { status: 'CLOSED', closedAt: now },
        });
        await this.event(tx, id, user.id, { action: 'closed', from: 'FILED', to: 'CLOSED' });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'rank_application.closed',
            entityType: 'RankApplication',
            entityId: id,
            organizationId: row.organizationId,
            branchId: row.branchId,
            data: { from: 'FILED', to: 'CLOSED' },
            client,
          },
          tx,
        );
      }
      await this.notifications.notifyUsers(
        [row.coach.userId].filter((u): u is string => Boolean(u) && u !== user.id),
        {
          organizationId: row.organizationId,
          kind: 'ranks.decision',
          title: dto.outcome === 'RANK_ASSIGNED' ? 'Разряд присвоен' : 'Отказ по заявке на разряд',
          body: dto.outcome === 'RANK_ASSIGNED' ? rank : (dto.comment?.trim() ?? ''),
          entityType: 'RankApplication',
          entityId: id,
          childId: item.childId,
          link: `/ranks/applications/${id}`,
          dedupeKey: `rank-application:${id}:decision:${itemId}`,
        },
        tx,
      );
    });
    return this.detail(ctx, id);
  }

  // ---------------------------------------------------------------------------
  // Для RanksDocumentsService
  // ---------------------------------------------------------------------------
  async loadForProcess(ctx: AccessContext, id: string) {
    const row = await this.loadVisible(ctx, id);
    if (!this.canProcess(ctx, row)) throw AppException.forbidden();
    return row;
  }

  /** Чтение документов заявки: read/process в области либо автор заявки (тренер-владелец). */
  async loadForRead(ctx: AccessContext, id: string) {
    const row = await this.loadVisible(ctx, id);
    if (!(
      this.isOwner(ctx, row) ||
      ctx.canAccess(P.RANKS_APPLICATIONS_READ, row) ||
      this.canProcess(ctx, row)
    ))
      throw AppException.forbidden();
    return row;
  }

  async record(
    tx: Tx,
    applicationId: string,
    actorId: string,
    e: Parameters<RanksService['event']>[3],
  ) {
    await this.event(tx, applicationId, actorId, e);
  }

  overrideKeyList(): readonly RankOverrideKey[] {
    return RANK_OVERRIDE_KEYS;
  }
}
