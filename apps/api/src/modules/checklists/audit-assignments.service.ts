import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  type AuditAssignmentStatus,
  type AuditAssignmentView,
  type Paginated,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AccessControlService } from '../access-control/access-control.service.js';
import { AuditService } from '../audit/audit.service.js';
import { dateOnly, isoDate } from '../franchise/franchise-scope.js';
import { loadBranch, scopeWhere, todayIso } from './checklist-scope.js';
import type { AuditAssignmentCreateDto, AuditAssignmentListQueryDto } from './checklists.dto.js';

const P = PERMISSIONS;

const INCLUDE = {
  template: {
    select: {
      id: true,
      versions: {
        where: { status: 'PUBLISHED' as const },
        orderBy: { version: 'desc' as const },
        take: 1,
        select: { title: true },
      },
    },
  },
  organization: { select: { name: true } },
  branch: { select: { name: true } },
  auditor: { select: { id: true, fullName: true } },
} satisfies Prisma.ChecklistAssignmentInclude;
type Row = Prisma.ChecklistAssignmentGetPayload<{ include: typeof INCLUDE }>;

/**
 * Назначение проверки (аудита) со сроком и аудитором (ТЗ 2.5.11): та же таблица назначений чек-листов
 * (`checklist_assignments`, шаблон purpose = AUDIT), дополненная сроком и аудитором. Выполнено — когда в области
 * назначения завершён аудит этого шаблона после даты назначения. Просрочка — отдельный признак, статус не подменяет.
 */
@Injectable()
export class AuditAssignmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly access: AccessControlService,
  ) {}

  async create(
    ctx: AccessContext,
    user: RequestUser,
    dto: AuditAssignmentCreateDto,
    client: ClientInfo,
  ): Promise<AuditAssignmentView> {
    const scope = { organizationId: dto.organizationId, branchId: dto.branchId ?? null };
    // Чужая организация и несуществующая — одинаковый отказ (не раскрываем наличие).
    if (!ctx.canAccess(P.AUDITS_MANAGE, scope)) throw AppException.forbidden();
    const org = await this.prisma.organization.findUnique({
      where: { id: dto.organizationId },
      select: { id: true },
    });
    if (!org) throw AppException.notFound('Организация не найдена');
    if (dto.branchId) {
      const b = await loadBranch(this.prisma, dto.branchId);
      if (b.organizationId !== dto.organizationId)
        throw AppException.badRequest('Филиал другой организации');
    }
    const t = await this.prisma.checklistTemplate.findUnique({
      where: { id: dto.templateId },
      select: { id: true, purpose: true, archivedAt: true, organizationId: true },
    });
    if (!t || (t.organizationId && t.organizationId !== dto.organizationId))
      throw AppException.notFound('Шаблон не найден');
    if (t.purpose !== 'AUDIT') throw AppException.badRequest('Нужен шаблон аудита');
    if (t.archivedAt) throw AppException.conflict('Шаблон в архиве');
    const published = await this.prisma.checklistTemplateVersion.count({
      where: { templateId: t.id, status: 'PUBLISHED' },
    });
    if (published === 0) throw AppException.conflict('Сначала опубликуйте версию шаблона');
    if (dto.dueOn < todayIso())
      throw AppException.validation([{ field: 'dueOn', messages: ['Срок уже прошёл'] }]);
    if (dto.auditorUserId) {
      const auditor = await this.prisma.user.findUnique({
        where: { id: dto.auditorUserId },
        select: { status: true },
      });
      if (!auditor || auditor.status !== 'ACTIVE')
        throw AppException.validation([
          { field: 'auditorUserId', messages: ['Аудитор не найден или заблокирован'] },
        ]);
      const auditorCtx = await this.access.loadContext(dto.auditorUserId);
      if (!auditorCtx.canAccess(P.AUDITS_CONDUCT, scope))
        throw AppException.validation([
          {
            field: 'auditorUserId',
            messages: ['У аудитора нет права проводить аудиты в этой области'],
          },
        ]);
    }
    const id = await this.prisma.$transaction(async (tx) => {
      // Проверка дубля под блокировкой области назначения: параллельные запросы не создают две одинаковые записи.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`audit-assign:${t.id}:${dto.organizationId}:${dto.branchId ?? ''}`}, 0))`;
      const existing = await tx.checklistAssignment.findFirst({
        where: {
          templateId: t.id,
          organizationId: dto.organizationId,
          branchId: dto.branchId ?? null,
          revokedAt: null,
          dueOn: dateOnly(dto.dueOn),
          auditorUserId: dto.auditorUserId ?? null,
        },
        select: { id: true },
      });
      if (existing) return existing.id;
      const row = await tx.checklistAssignment.create({
        data: {
          templateId: t.id,
          targetType: dto.branchId ? 'BRANCH' : 'ORGANIZATION',
          organizationId: dto.organizationId,
          branchId: dto.branchId ?? null,
          dueOn: dateOnly(dto.dueOn),
          auditorUserId: dto.auditorUserId ?? null,
          createdById: user.id,
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'audits.assignment_created',
          entityType: 'ChecklistAssignment',
          entityId: row.id,
          organizationId: dto.organizationId,
          branchId: dto.branchId ?? null,
          data: { templateId: t.id, dueOn: dto.dueOn, auditorUserId: dto.auditorUserId ?? null },
          client,
        },
        tx,
      );
      return row.id;
    });
    const row = await this.prisma.checklistAssignment.findUniqueOrThrow({
      where: { id },
      include: INCLUDE,
    });
    return (await this.hydrate([row]))[0] as AuditAssignmentView;
  }

  async revoke(ctx: AccessContext, user: RequestUser, id: string, client: ClientInfo) {
    const a = await this.prisma.checklistAssignment.findFirst({
      where: { id, template: { purpose: 'AUDIT' } },
    });
    if (
      !a ||
      !ctx.canAccess(P.AUDITS_MANAGE, { organizationId: a.organizationId, branchId: a.branchId })
    )
      throw AppException.notFound('Назначение не найдено');
    if (a.revokedAt) return;
    await this.prisma.$transaction(async (tx) => {
      await tx.checklistAssignment.update({ where: { id }, data: { revokedAt: new Date() } });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'audits.assignment_revoked',
          entityType: 'ChecklistAssignment',
          entityId: id,
          organizationId: a.organizationId,
          branchId: a.branchId,
          client,
        },
        tx,
      );
    });
  }

  /**
   * Выполнено — первое завершённое прохождение аудита шаблона в области назначения после его создания.
   * Один запрос на все назначения (без N+1).
   */
  private async completedRuns(
    rows: Pick<
      Row,
      'id' | 'templateId' | 'organizationId' | 'branchId' | 'createdAt' | 'revokedAt'
    >[],
  ): Promise<Map<string, string>> {
    const open = rows.filter((r) => !r.revokedAt);
    const done = new Map<string, string>();
    if (open.length === 0) return done;
    const runs = await this.prisma.checklistRun.findMany({
      where: {
        purpose: 'AUDIT',
        status: 'COMPLETED',
        templateId: { in: [...new Set(open.map((r) => r.templateId))] },
        organizationId: { in: [...new Set(open.map((r) => r.organizationId))] },
        completedAt: {
          gte: open.reduce((m, r) => (r.createdAt < m ? r.createdAt : m), open[0]!.createdAt),
        },
      },
      orderBy: [{ completedAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        templateId: true,
        organizationId: true,
        branchId: true,
        completedAt: true,
      },
    });
    const byKey = new Map<string, typeof runs>();
    for (const run of runs) {
      const k = `${run.templateId}:${run.organizationId}`;
      const list = byKey.get(k);
      if (list) list.push(run);
      else byKey.set(k, [run]);
    }
    for (const r of open) {
      const hit = (byKey.get(`${r.templateId}:${r.organizationId}`) ?? []).find(
        (run) =>
          (!r.branchId || run.branchId === r.branchId) &&
          run.completedAt !== null &&
          run.completedAt >= r.createdAt,
      );
      if (hit) done.set(r.id, hit.id);
    }
    return done;
  }

  private async hydrate(rows: Row[]): Promise<AuditAssignmentView[]> {
    const today = todayIso();
    const done = await this.completedRuns(rows);
    return rows.map((r) => {
      const completedRunId = done.get(r.id) ?? null;
      const status: AuditAssignmentStatus = r.revokedAt
        ? 'REVOKED'
        : completedRunId
          ? 'COMPLETED'
          : 'PENDING';
      const due = isoDate(r.dueOn);
      return {
        id: r.id,
        templateId: r.templateId,
        templateTitle: r.template.versions[0]?.title ?? '',
        organizationId: r.organizationId,
        organizationName: r.organization.name,
        branchId: r.branchId,
        branchName: r.branch?.name ?? null,
        dueOn: due,
        auditor: r.auditor,
        createdAt: r.createdAt.toISOString(),
        status,
        overdue: status === 'PENDING' && due !== null && due < today,
        completedRunId,
      };
    });
  }

  /** Список назначений проверок в области `audits.read`; просроченные видны признаком и фильтром. */
  async list(
    ctx: AccessContext,
    q: AuditAssignmentListQueryDto,
  ): Promise<Paginated<AuditAssignmentView> & { overdueTotal: number }> {
    if (!ctx.has(P.AUDITS_READ)) throw AppException.forbidden();
    const scope = scopeWhere(ctx, P.AUDITS_READ);
    const empty = {
      items: [] as AuditAssignmentView[],
      meta: { page: q.page, pageSize: q.pageSize, total: 0, totalPages: 0 },
      overdueTotal: 0,
    };
    if (!scope) return empty;
    const and: Prisma.ChecklistAssignmentWhereInput[] = [
      { template: { purpose: 'AUDIT' } },
      { OR: scope },
    ];
    if (q.organizationId) and.push({ organizationId: q.organizationId });
    if (q.branchId) and.push({ branchId: q.branchId });
    if (q.auditorUserId) and.push({ auditorUserId: q.auditorUserId });
    if (q.status === 'REVOKED') and.push({ revokedAt: { not: null } });
    else and.push({ revokedAt: null });
    const where: Prisma.ChecklistAssignmentWhereInput = { AND: and };
    // Статус «выполнено» вычисляется по прохождениям, поэтому фильтры по статусу/просрочке применяются к лёгким
    // строкам (один запрос + один запрос прохождений); тяжёлая гидратация (include) — только для строк страницы.
    const light = await this.prisma.checklistAssignment.findMany({
      where,
      orderBy: [{ dueOn: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        templateId: true,
        organizationId: true,
        branchId: true,
        createdAt: true,
        revokedAt: true,
        dueOn: true,
      },
    });
    const done = await this.completedRuns(light);
    const today = todayIso();
    const state = light.map((r) => {
      const status: AuditAssignmentStatus = r.revokedAt
        ? 'REVOKED'
        : done.has(r.id)
          ? 'COMPLETED'
          : 'PENDING';
      const due = isoDate(r.dueOn);
      return { id: r.id, status, overdue: status === 'PENDING' && due !== null && due < today };
    });
    const overdueTotal = state.filter((v) => v.overdue).length;
    let kept = state;
    if (q.status && q.status !== 'REVOKED') kept = kept.filter((v) => v.status === q.status);
    if (q.overdue) kept = kept.filter((v) => v.overdue);
    const pageIds = kept.slice((q.page - 1) * q.pageSize, q.page * q.pageSize).map((v) => v.id);
    const pageRows = await this.prisma.checklistAssignment.findMany({
      where: { id: { in: pageIds } },
      include: INCLUDE,
    });
    const order = new Map(pageIds.map((id, i) => [id, i]));
    pageRows.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
    const views = await this.hydrate(pageRows);
    const total = kept.length;
    return {
      items: views,
      meta: {
        page: q.page,
        pageSize: q.pageSize,
        total,
        totalPages: Math.ceil(total / q.pageSize),
      },
      overdueTotal,
    };
  }
}
