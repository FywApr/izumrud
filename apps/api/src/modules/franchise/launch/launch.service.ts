import { createHash, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  LAUNCH_STAGE_CODES,
  LAUNCH_STAGE_LABELS,
  PERMISSIONS,
  type LaunchPathView,
  type LaunchSettingsView,
  type LaunchStageAction,
  type LaunchStageCode,
  type LaunchStageDetailView,
  type LaunchStageFileView,
  type LaunchStageStatus,
  type LaunchStageView,
  type Paginated,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { activeAssignmentWhere } from '../../access-control/access-control.service.js';
import { AuditService } from '../../audit/audit.service.js';
import {
  assertUpload,
  sanitizeFileName,
  type UploadedFileLike,
} from '../../children-parents/shared/file-validation.js';
import { ImageProcessingService } from '../../storage/image-processing.service.js';
import { StorageService } from '../../storage/storage.service.js';
import { SystemTasksService } from '../../tasks/system-tasks.service.js';
import { dateOnly, isoDate } from '../franchise-scope.js';
import { dueAtOfDate } from '../reporting/report-deadlines.js';
import { RestrictedModeService } from '../restrictions/restricted-mode.service.js';
import type {
  LaunchSettingsUpdateDto,
  LaunchStageUpdateDto,
  LaunchTaskCreateDto,
  LaunchTransitionDto,
} from './launch.dto.js';

type Tx = Prisma.TransactionClient;
const P = PERMISSIONS;

export const LAUNCH_FILE_CATEGORY = 'franchise-launch';
const MAX_FILES_PER_STAGE = 50;

const STAGE_INCLUDE = {
  responsibleUser: { select: { fullName: true } },
  _count: { select: { tasks: true, files: true } },
} satisfies Prisma.FranchiseLaunchStageInclude;
type StageRow = Prisma.FranchiseLaunchStageGetPayload<{ include: typeof STAGE_INCLUDE }>;

/**
 * Переходы статусов этапа (ТЗ 2.5.17). «Согласован» и «Завершён» — разные статусы; завершение подтверждает
 * только головной офис (область «Сеть»), франчайзи может передать этап на проверку.
 */
export const STAGE_TRANSITIONS: Record<
  LaunchStageAction,
  { from: readonly LaunchStageStatus[]; to: LaunchStageStatus; hq: boolean }
> = {
  start: { from: ['NOT_STARTED'], to: 'IN_PROGRESS', hq: false },
  submit_review: { from: ['IN_PROGRESS'], to: 'IN_REVIEW', hq: false },
  agree: { from: ['IN_REVIEW'], to: 'AGREED', hq: true },
  complete: { from: ['AGREED'], to: 'COMPLETED', hq: true },
  return: { from: ['IN_REVIEW', 'AGREED'], to: 'IN_PROGRESS', hq: true },
};

const EVENT_KIND: Record<LaunchStageAction, string> = {
  start: 'STARTED',
  submit_review: 'REVIEW_REQUESTED',
  agree: 'AGREED',
  complete: 'COMPLETED',
  return: 'RETURNED',
};

/**
 * Путь запуска франчайзи (ТЗ 2.5.17; ADR-069): семь этапов, ответственный, плановая дата, задачи общего механизма
 * «Задачи» (kind FRANCHISE, уровень организации), подтверждающие файлы (приватное хранилище), неизменяемая история
 * решений. Все права проверяются здесь по области организации; «Сеть» — для решений головного офиса.
 */
@Injectable()
export class LaunchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly restricted: RestrictedModeService,
    private readonly systemTasks: SystemTasksService,
    private readonly storage: StorageService,
    private readonly images: ImageProcessingService,
  ) {}

  // ---- доступ -----------------------------------------------------------------------------------

  private isHq(ctx: AccessContext): boolean {
    return ctx.scopeFilter(P.FRANCHISE_LAUNCH_APPROVE).kind === 'all';
  }

  /** Организация-франчайзи в области чтения; чужая и несуществующая — одинаковый 404. */
  private async loadOrg(ctx: AccessContext, organizationId: string) {
    const org = ctx.canAccess(P.FRANCHISE_LAUNCH_READ, { organizationId })
      ? await this.prisma.organization.findUnique({
          where: { id: organizationId },
          select: { id: true, name: true, type: true },
        })
      : null;
    if (!org || org.type !== 'FRANCHISE') throw AppException.notFound('Организация не найдена');
    return org;
  }

  private assertManage(ctx: AccessContext, organizationId: string): void {
    if (!ctx.canAccess(P.FRANCHISE_LAUNCH_MANAGE, { organizationId }))
      throw AppException.forbidden();
  }

  private async loadStage(ctx: AccessContext, stageId: string): Promise<StageRow> {
    const row = await this.prisma.franchiseLaunchStage.findUnique({
      where: { id: stageId },
      include: STAGE_INCLUDE,
    });
    if (!row || !ctx.canAccess(P.FRANCHISE_LAUNCH_READ, { organizationId: row.organizationId }))
      throw AppException.notFound('Этап не найден');
    return row;
  }

  /** Ответственный/исполнитель: активный пользователь с доступом в организации франчайзи или в области «Сеть». */
  private async assertUser(organizationId: string, userId: string, field: string): Promise<void> {
    const found = await this.prisma.accessAssignment.findFirst({
      where: {
        userId,
        user: { status: 'ACTIVE' },
        AND: [
          { OR: [{ organizationId }, { scopeType: 'NETWORK' }] },
          activeAssignmentWhere(new Date()),
        ],
      },
      select: { id: true },
    });
    if (!found)
      throw AppException.validation([
        { field, messages: ['У пользователя нет действующего доступа к этой организации'] },
      ]);
  }

  private async lockPath(tx: Tx, organizationId: string): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'launch:' + organizationId}, 0))`;
  }

  // ---- представления ----------------------------------------------------------------------------

  private blockedBy(all: Array<{ code: string; mandatory: boolean; status: string }>) {
    return all
      .filter((s) => s.code !== 'LAUNCH' && s.mandatory && s.status !== 'COMPLETED')
      .map((s) => s.code as LaunchStageCode);
  }

  private actionsOf(
    ctx: AccessContext,
    s: { organizationId: string; code: string; status: string },
    blocked: LaunchStageCode[],
  ): LaunchStageAction[] {
    const out: LaunchStageAction[] = [];
    const canManage = ctx.canAccess(P.FRANCHISE_LAUNCH_MANAGE, {
      organizationId: s.organizationId,
    });
    const hq = this.isHq(ctx);
    for (const [action, rule] of Object.entries(STAGE_TRANSITIONS) as Array<
      [LaunchStageAction, (typeof STAGE_TRANSITIONS)[LaunchStageAction]]
    >) {
      if (!rule.from.includes(s.status as LaunchStageStatus)) continue;
      if (rule.hq ? !hq : !canManage) continue;
      if (s.code === 'LAUNCH' && (action === 'start' || action === 'complete') && blocked.length)
        continue;
      out.push(action);
    }
    return out;
  }

  private stageView(
    ctx: AccessContext,
    r: StageRow,
    all: Array<{ code: string; mandatory: boolean; status: string }>,
  ): LaunchStageView {
    const blocked = r.code === 'LAUNCH' ? this.blockedBy(all) : [];
    return {
      id: r.id,
      code: r.code,
      name: LAUNCH_STAGE_LABELS[r.code],
      position: r.position,
      mandatory: r.mandatory,
      status: r.status,
      responsibleUserId: r.responsibleUserId,
      responsibleName: r.responsibleUser?.fullName ?? null,
      plannedDate: isoDate(r.plannedDate),
      startedAt: r.startedAt?.toISOString() ?? null,
      reviewRequestedAt: r.reviewRequestedAt?.toISOString() ?? null,
      agreedAt: r.agreedAt?.toISOString() ?? null,
      completedAt: r.completedAt?.toISOString() ?? null,
      tasksCount: r._count.tasks,
      filesCount: r._count.files,
      actions: this.actionsOf(ctx, r, blocked),
      blockedBy: blocked,
    };
  }

  private async pathView(
    ctx: AccessContext,
    org: { id: string; name: string },
  ): Promise<LaunchPathView> {
    const rows = await this.prisma.franchiseLaunchStage.findMany({
      where: { organizationId: org.id },
      orderBy: { position: 'asc' },
      include: STAGE_INCLUDE,
    });
    const launch = rows.find((r) => r.code === 'LAUNCH');
    return {
      organizationId: org.id,
      organizationName: org.name,
      started: rows.length > 0,
      launched: launch?.status === 'COMPLETED',
      launchedAt: launch?.completedAt?.toISOString() ?? null,
      stages: rows.map((r) => this.stageView(ctx, r, rows)),
    };
  }

  // ---- чтение -----------------------------------------------------------------------------------

  async getPath(ctx: AccessContext, organizationId: string): Promise<LaunchPathView> {
    return this.pathView(ctx, await this.loadOrg(ctx, organizationId));
  }

  /** Сводка по организациям в области пользователя: прогресс пути запуска. */
  async overview(
    ctx: AccessContext,
    page: number,
    pageSize: number,
  ): Promise<
    Paginated<{
      organizationId: string;
      organizationName: string;
      started: boolean;
      launched: boolean;
      completedStages: number;
      totalStages: number;
    }>
  > {
    const scope = ctx.scopeFilter(P.FRANCHISE_LAUNCH_READ);
    const meta = (total: number) => ({
      page,
      pageSize,
      total,
      totalPages: Math.ceil(total / pageSize),
    });
    if (scope.kind === 'none' || (scope.kind === 'scoped' && scope.organizationIds.length === 0))
      return { items: [], meta: meta(0) };
    const where: Prisma.OrganizationWhereInput = {
      type: 'FRANCHISE',
      ...(scope.kind === 'scoped' ? { id: { in: scope.organizationIds } } : {}),
    };
    const [total, orgs] = await Promise.all([
      this.prisma.organization.count({ where }),
      this.prisma.organization.findMany({
        where,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          name: true,
          franchiseLaunchStages: { select: { code: true, status: true } },
        },
      }),
    ]);
    return {
      items: orgs.map((o) => ({
        organizationId: o.id,
        organizationName: o.name,
        started: o.franchiseLaunchStages.length > 0,
        launched: o.franchiseLaunchStages.some(
          (s) => s.code === 'LAUNCH' && s.status === 'COMPLETED',
        ),
        completedStages: o.franchiseLaunchStages.filter((s) => s.status === 'COMPLETED').length,
        totalStages: o.franchiseLaunchStages.length,
      })),
      meta: meta(total),
    };
  }

  async getStage(ctx: AccessContext, stageId: string): Promise<LaunchStageDetailView> {
    const row = await this.loadStage(ctx, stageId);
    const [all, tasks, files, events] = await Promise.all([
      this.prisma.franchiseLaunchStage.findMany({
        where: { organizationId: row.organizationId },
        select: { code: true, mandatory: true, status: true },
      }),
      this.prisma.task.findMany({
        where: { launchStageId: stageId, organizationId: row.organizationId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          number: true,
          title: true,
          status: true,
          dueAt: true,
          assignee: { select: { fullName: true } },
        },
      }),
      this.prisma.franchiseLaunchStageFile.findMany({
        where: { stageId },
        orderBy: { createdAt: 'asc' },
        include: { file: true },
      }),
      this.prisma.franchiseLaunchStageEvent.findMany({
        where: { stageId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        include: { actor: { select: { fullName: true } } },
      }),
    ]);
    return {
      ...this.stageView(ctx, row, all),
      tasks: tasks.map((t) => ({
        id: t.id,
        number: t.number,
        title: t.title,
        status: t.status,
        dueAt: t.dueAt?.toISOString() ?? null,
        assigneeName: t.assignee?.fullName ?? null,
      })),
      files: files.map((f): LaunchStageFileView => ({
        id: f.file.id,
        originalName: f.file.originalName,
        contentType: f.file.contentType,
        sizeBytes: f.file.sizeBytes,
        createdAt: f.createdAt.toISOString(),
      })),
      events: events.map((e) => ({
        id: e.id,
        kind: e.kind,
        fromStatus: e.fromStatus,
        toStatus: e.toStatus,
        comment: e.comment,
        actorName: e.actor?.fullName ?? null,
        createdAt: e.createdAt.toISOString(),
      })),
    };
  }

  // ---- запуск пути ------------------------------------------------------------------------------

  /**
   * Старт пути запуска: создаёт семь этапов (по умолчанию все обязательные; Q-FR-10). Новый процесс по пакету:
   * в ограниченном режиме блокируется. Повторный вызов возвращает существующий путь без дублей.
   */
  async start(
    ctx: AccessContext,
    user: RequestUser,
    organizationId: string,
    client: ClientInfo,
  ): Promise<LaunchPathView> {
    const org = await this.loadOrg(ctx, organizationId);
    this.assertManage(ctx, organizationId);
    await this.prisma.$transaction(async (tx) => {
      await this.lockPath(tx, organizationId);
      if ((await tx.franchiseLaunchStage.count({ where: { organizationId } })) > 0) return;
      await this.restricted.assertNotRestricted(organizationId, 'PACKAGE_PROCESS_START', tx);
      // Обязательность по умолчанию — сетевые настройки (нет строки — обязательный; LAUNCH всегда обязательный).
      const defaults = new Map(
        (await tx.franchiseLaunchStageDefault.findMany()).map((d) => [d.code, d.mandatory]),
      );
      for (const [index, code] of LAUNCH_STAGE_CODES.entries()) {
        const mandatory = code === 'LAUNCH' ? true : (defaults.get(code) ?? true);
        const stage = await tx.franchiseLaunchStage.create({
          data: { organizationId, code, position: index + 1, mandatory },
        });
        await tx.franchiseLaunchStageEvent.create({
          data: {
            stageId: stage.id,
            kind: 'CREATED',
            toStatus: 'NOT_STARTED',
            actorUserId: user.id,
          },
        });
      }
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'franchise.launch.started',
          entityType: 'Organization',
          entityId: organizationId,
          organizationId,
          data: { stages: LAUNCH_STAGE_CODES.length },
          client,
        },
        tx,
      );
    });
    return this.pathView(ctx, org);
  }

  // ---- сетевые настройки обязательности по умолчанию (ТЗ 2.5.17) ---------------------------------

  private assertNetworkManage(ctx: AccessContext): void {
    if (ctx.scopeFilter(P.FRANCHISE_LAUNCH_MANAGE).kind !== 'all') throw AppException.forbidden();
  }

  async getSettings(ctx: AccessContext): Promise<LaunchSettingsView> {
    this.assertNetworkManage(ctx);
    return this.settingsView();
  }

  private async settingsView(db: Tx | PrismaService = this.prisma): Promise<LaunchSettingsView> {
    const rows = await db.franchiseLaunchStageDefault.findMany({
      include: { updatedBy: { select: { fullName: true } } },
    });
    const byCode = new Map(rows.map((r) => [r.code, r]));
    return {
      stages: LAUNCH_STAGE_CODES.map((code) => {
        const r = byCode.get(code);
        return {
          code,
          label: LAUNCH_STAGE_LABELS[code],
          mandatory: code === 'LAUNCH' ? true : (r?.mandatory ?? true),
          explicit: r !== undefined,
          updatedAt: r?.updatedAt.toISOString() ?? null,
          updatedByName: r?.updatedBy?.fullName ?? null,
        };
      }),
    };
  }

  /** Изменение настроек действует на пути, запускаемые после изменения; уже созданные этапы не меняются. */
  async updateSettings(
    ctx: AccessContext,
    user: RequestUser,
    dto: LaunchSettingsUpdateDto,
    client: ClientInfo,
  ): Promise<LaunchSettingsView> {
    this.assertNetworkManage(ctx);
    const codes = dto.stages.map((s) => s.code);
    if (new Set(codes).size !== codes.length)
      throw AppException.validation([
        { field: 'stages', messages: ['Этапы не должны повторяться'] },
      ]);
    if (dto.stages.some((s) => s.code === 'LAUNCH' && !s.mandatory))
      throw AppException.validation([
        { field: 'stages', messages: ['Этап «Запуск» всегда обязательный'] },
      ]);
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('launch:settings', 0))`;
      const before = await this.settingsView(tx);
      const prev = new Map(before.stages.map((s) => [s.code, s.mandatory]));
      const changed: Record<string, { from: boolean; to: boolean }> = {};
      for (const s of dto.stages) {
        await tx.franchiseLaunchStageDefault.upsert({
          where: { code: s.code },
          create: { code: s.code, mandatory: s.mandatory, updatedById: user.id },
          update: { mandatory: s.mandatory, updatedById: user.id, updatedAt: new Date() },
        });
        if (prev.get(s.code) !== s.mandatory)
          changed[s.code] = { from: prev.get(s.code) ?? true, to: s.mandatory };
      }
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'franchise.launch.settings_updated',
          entityType: 'FranchiseLaunchStageDefault',
          before: Object.fromEntries(Object.entries(changed).map(([k, v]) => [k, v.from])),
          after: Object.fromEntries(Object.entries(changed).map(([k, v]) => [k, v.to])),
          client,
        },
        tx,
      );
      return this.settingsView(tx);
    });
  }

  // ---- изменение этапа --------------------------------------------------------------------------

  async update(
    ctx: AccessContext,
    user: RequestUser,
    stageId: string,
    dto: LaunchStageUpdateDto,
    client: ClientInfo,
  ): Promise<LaunchStageDetailView> {
    const stage = await this.loadStage(ctx, stageId);
    this.assertManage(ctx, stage.organizationId);
    if (dto.mandatory !== undefined && !this.isHq(ctx))
      throw AppException.forbidden('Признак обязательности меняет только головной офис');
    if (dto.responsibleUserId)
      await this.assertUser(stage.organizationId, dto.responsibleUserId, 'responsibleUserId');
    await this.prisma.$transaction(async (tx) => {
      await this.lockPath(tx, stage.organizationId);
      const fresh = await tx.franchiseLaunchStage.findUniqueOrThrow({ where: { id: stageId } });
      if (fresh.status === 'COMPLETED')
        throw AppException.conflict('Этап завершён и не изменяется');
      const data: Prisma.FranchiseLaunchStageUncheckedUpdateInput = {};
      const events: Array<{ kind: string; data: Prisma.InputJsonValue }> = [];
      if (
        dto.responsibleUserId !== undefined &&
        dto.responsibleUserId !== fresh.responsibleUserId
      ) {
        data.responsibleUserId = dto.responsibleUserId;
        events.push({
          kind: 'RESPONSIBLE_CHANGED',
          data: { from: fresh.responsibleUserId, to: dto.responsibleUserId },
        });
      }
      if (dto.plannedDate !== undefined && dto.plannedDate !== isoDate(fresh.plannedDate)) {
        data.plannedDate = dateOnly(dto.plannedDate);
        events.push({
          kind: 'PLANNED_DATE_CHANGED',
          data: { from: isoDate(fresh.plannedDate), to: dto.plannedDate },
        });
      }
      if (dto.mandatory !== undefined && dto.mandatory !== fresh.mandatory) {
        if (fresh.code === 'LAUNCH' && !dto.mandatory)
          throw AppException.conflict('Этап «Запуск» всегда обязательный');
        data.mandatory = dto.mandatory;
        events.push({
          kind: 'MANDATORY_CHANGED',
          data: { from: fresh.mandatory, to: dto.mandatory },
        });
      }
      if (events.length === 0) return;
      await tx.franchiseLaunchStage.update({ where: { id: stageId }, data });
      for (const e of events)
        await tx.franchiseLaunchStageEvent.create({
          data: { stageId, kind: e.kind, data: e.data, actorUserId: user.id },
        });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'franchise.launch.stage_updated',
          entityType: 'FranchiseLaunchStage',
          entityId: stageId,
          organizationId: stage.organizationId,
          data: { changes: events.map((e) => e.kind), stage: stage.code },
          client,
        },
        tx,
      );
    });
    return this.getStage(ctx, stageId);
  }

  async transition(
    ctx: AccessContext,
    user: RequestUser,
    stageId: string,
    dto: LaunchTransitionDto,
    client: ClientInfo,
  ): Promise<LaunchStageDetailView> {
    const stage = await this.loadStage(ctx, stageId);
    const rule = STAGE_TRANSITIONS[dto.action];
    if (
      rule.hq
        ? !this.isHq(ctx)
        : !ctx.canAccess(P.FRANCHISE_LAUNCH_MANAGE, { organizationId: stage.organizationId })
    )
      throw AppException.forbidden(
        rule.hq ? 'Это решение принимает только головной офис' : undefined,
      );
    if (dto.action === 'return' && !dto.comment?.trim())
      throw AppException.validation([
        { field: 'comment', messages: ['Укажите причину возврата в работу'] },
      ]);
    await this.prisma.$transaction(async (tx) => {
      await this.lockPath(tx, stage.organizationId);
      const all = await tx.franchiseLaunchStage.findMany({
        where: { organizationId: stage.organizationId },
      });
      const fresh = all.find((s) => s.id === stageId);
      if (!fresh) throw AppException.notFound('Этап не найден');
      if (!rule.from.includes(fresh.status))
        throw AppException.conflict(
          `Действие недоступно для статуса «${fresh.status}»; обновите страницу`,
        );
      if (fresh.code === 'LAUNCH' && (dto.action === 'start' || dto.action === 'complete')) {
        const blocked = this.blockedBy(all);
        if (blocked.length)
          throw AppException.conflict(
            `Запуск недоступен: не завершены обязательные этапы — ${blocked
              .map((c) => LAUNCH_STAGE_LABELS[c])
              .join(', ')}`,
          );
      }
      // Начало этапа — запуск нового процесса по пакету (ТЗ 2.5.18): блокируется ограниченным режимом.
      if (dto.action === 'start')
        await this.restricted.assertNotRestricted(
          stage.organizationId,
          'PACKAGE_PROCESS_START',
          tx,
        );
      const now = new Date();
      const data: Prisma.FranchiseLaunchStageUncheckedUpdateInput = { status: rule.to };
      if (dto.action === 'start') data.startedAt = now;
      if (dto.action === 'submit_review') data.reviewRequestedAt = now;
      if (dto.action === 'agree') {
        data.agreedAt = now;
        data.agreedById = user.id;
      }
      if (dto.action === 'complete') {
        data.completedAt = now;
        data.completedById = user.id;
      }
      if (dto.action === 'return') {
        data.reviewRequestedAt = null;
        data.agreedAt = null;
        data.agreedById = null;
      }
      await tx.franchiseLaunchStage.update({ where: { id: stageId }, data });
      await tx.franchiseLaunchStageEvent.create({
        data: {
          stageId,
          kind: EVENT_KIND[dto.action],
          fromStatus: fresh.status,
          toStatus: rule.to,
          comment: dto.comment?.trim() || null,
          actorUserId: user.id,
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: `franchise.launch.${EVENT_KIND[dto.action].toLowerCase()}`,
          entityType: 'FranchiseLaunchStage',
          entityId: stageId,
          organizationId: stage.organizationId,
          data: { stage: fresh.code, from: fresh.status, to: rule.to },
          client,
        },
        tx,
      );
    });
    return this.getStage(ctx, stageId);
  }

  // ---- задачи этапа (общий механизм «Задачи») ---------------------------------------------------

  async createTask(
    ctx: AccessContext,
    user: RequestUser,
    stageId: string,
    dto: LaunchTaskCreateDto,
    client: ClientInfo,
  ) {
    const stage = await this.loadStage(ctx, stageId);
    this.assertManage(ctx, stage.organizationId);
    await this.assertUser(stage.organizationId, dto.assigneeId, 'assigneeId');
    const taskId = await this.prisma.$transaction(async (tx) => {
      await this.lockPath(tx, stage.organizationId);
      const fresh = await tx.franchiseLaunchStage.findUniqueOrThrow({ where: { id: stageId } });
      if (fresh.status === 'COMPLETED') throw AppException.conflict('Этап завершён');
      const { id } = await this.systemTasks.ensure(
        {
          sourceKey: `launch:${stageId}:${randomUUID()}`,
          organizationId: stage.organizationId,
          branchId: null,
          kind: 'FRANCHISE',
          launchStageId: stageId,
          title: dto.title,
          basis: `Этап пути запуска «${LAUNCH_STAGE_LABELS[stage.code]}»`,
          description: dto.description,
          assigneeId: dto.assigneeId,
          authorId: user.id,
          dueAt: dueAtOfDate(dto.dueDate),
        },
        tx,
      );
      await tx.franchiseLaunchStageEvent.create({
        data: { stageId, kind: 'TASK_ADDED', data: { taskId: id }, actorUserId: user.id },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'franchise.launch.task_created',
          entityType: 'FranchiseLaunchStage',
          entityId: stageId,
          organizationId: stage.organizationId,
          data: { taskId: id, assigneeId: dto.assigneeId },
          client,
        },
        tx,
      );
      return id;
    });
    return { id: taskId };
  }

  // ---- файлы этапа ------------------------------------------------------------------------------

  async uploadFile(
    ctx: AccessContext,
    user: RequestUser,
    stageId: string,
    file: UploadedFileLike | undefined,
    client: ClientInfo,
  ): Promise<LaunchStageFileView> {
    const stage = await this.loadStage(ctx, stageId);
    this.assertManage(ctx, stage.organizationId);
    if (stage.status === 'COMPLETED') throw AppException.conflict('Этап завершён');
    const detected = assertUpload(file);
    const f = file as UploadedFileLike;
    const processed = await this.images.process(f.buffer, detected, 'document');
    const key = this.storage.buildObjectKey({
      organizationId: stage.organizationId,
      category: LAUNCH_FILE_CATEGORY,
    });
    await this.storage.putObject(key, processed.buffer, processed.mime);
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.lockPath(tx, stage.organizationId);
        const fresh = await tx.franchiseLaunchStage.findUniqueOrThrow({ where: { id: stageId } });
        if (fresh.status === 'COMPLETED') throw AppException.conflict('Этап завершён');
        if (
          (await tx.franchiseLaunchStageFile.count({ where: { stageId } })) >= MAX_FILES_PER_STAGE
        )
          throw AppException.badRequest(`Не более ${MAX_FILES_PER_STAGE} файлов на этап`);
        const stored = await tx.storedFile.create({
          data: {
            organizationId: stage.organizationId,
            storageKey: key,
            originalName: sanitizeFileName(f.originalname, `launch-${randomUUID()}`),
            contentType: processed.mime,
            sizeBytes: processed.buffer.length,
            checksumSha256: createHash('sha256').update(processed.buffer).digest('hex'),
            category: LAUNCH_FILE_CATEGORY,
            uploadedById: user.id,
          },
        });
        const link = await tx.franchiseLaunchStageFile.create({
          data: { stageId, fileId: stored.id, addedById: user.id },
        });
        await tx.franchiseLaunchStageEvent.create({
          data: {
            stageId,
            kind: 'FILE_ADDED',
            data: { fileId: stored.id, name: stored.originalName },
            actorUserId: user.id,
          },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'franchise.launch.file_added',
            entityType: 'FranchiseLaunchStage',
            entityId: stageId,
            organizationId: stage.organizationId,
            data: { fileId: stored.id },
            client,
          },
          tx,
        );
        return {
          id: stored.id,
          originalName: stored.originalName,
          contentType: stored.contentType,
          sizeBytes: stored.sizeBytes,
          createdAt: link.createdAt.toISOString(),
        };
      });
    } catch (e) {
      await this.storage.deleteObject(key).catch(() => undefined);
      throw e;
    }
  }

  async downloadFile(
    ctx: AccessContext,
    user: RequestUser,
    stageId: string,
    fileId: string,
    client: ClientInfo,
  ) {
    const stage = await this.loadStage(ctx, stageId);
    const link = await this.prisma.franchiseLaunchStageFile.findFirst({
      where: { stageId, fileId },
      include: { file: true },
    });
    if (!link || link.file.organizationId !== stage.organizationId)
      throw AppException.notFound('Файл не найден');
    await this.audit.record({
      actorUserId: user.id,
      action: 'franchise.launch.file_downloaded',
      entityType: 'FranchiseLaunchStage',
      entityId: stageId,
      organizationId: stage.organizationId,
      data: { fileId },
      client,
    });
    const { stream } = await this.storage.getObjectStream(link.file.storageKey);
    return { stream, contentType: link.file.contentType, fileName: link.file.originalName };
  }
}
