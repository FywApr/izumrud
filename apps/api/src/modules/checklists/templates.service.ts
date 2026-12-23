import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  type ChecklistAnswerType,
  type ChecklistEmployeeCandidateView,
  type ChecklistSectionInput,
  type ChecklistVersionView,
  type Paginated,
  type PermissionCode,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { normalizeSearch } from '../children-parents/shared/normalize.js';
import { validateStructure } from './checklist-domain.js';
import { loadBranch, organizationsFor, todayIso } from './checklist-scope.js';
import type {
  AssignmentCreateDto,
  DraftUpdateDto,
  EmployeeCandidatesQueryDto,
  TemplateCreateDto,
  TemplateListQueryDto,
} from './checklists.dto.js';

const P = PERMISSIONS;
const MANAGE = P.CHECKLISTS_TEMPLATES_MANAGE;
const VIEW_GENERAL: PermissionCode[] = [P.CHECKLISTS_READ, P.CHECKLISTS_EXECUTE, MANAGE];
const VIEW_AUDIT: PermissionCode[] = [...VIEW_GENERAL, P.AUDITS_READ, P.AUDITS_CONDUCT];

const VERSION_INCLUDE = {
  sections: {
    orderBy: { position: 'asc' as const },
    include: { items: { orderBy: { position: 'asc' as const } } },
  },
} satisfies Prisma.ChecklistTemplateVersionInclude;

type VersionRow = Prisma.ChecklistTemplateVersionGetPayload<{ include: typeof VERSION_INCLUDE }>;

export function versionView(v: VersionRow): ChecklistVersionView {
  return {
    id: v.id,
    version: v.version,
    status: v.status,
    title: v.title,
    description: v.description,
    publishedAt: v.publishedAt?.toISOString() ?? null,
    sections: v.sections.map((s) => ({
      id: s.id,
      position: s.position,
      title: s.title,
      items: s.items.map((i) => ({
        id: i.id,
        position: i.position,
        title: i.title,
        description: i.description,
        answerType: i.answerType,
        required: i.required,
        options: Array.isArray(i.options) ? (i.options as string[]) : [],
        weight: i.weight?.toString() ?? null,
      })),
    })),
  };
}

export function itemOptions(options: Prisma.JsonValue | null): string[] {
  return Array.isArray(options) ? (options as string[]) : [];
}

@Injectable()
export class TemplatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Видимость шаблонов (ADR-063): сетевые + шаблоны организаций области; набор прав зависит от назначения шаблона. */
  private async visibleWhere(ctx: AccessContext): Promise<Prisma.ChecklistTemplateWhereInput> {
    const ors: Prisma.ChecklistTemplateWhereInput[] = [];
    for (const [purpose, perms] of [
      ['GENERAL', VIEW_GENERAL],
      ['AUDIT', VIEW_AUDIT],
    ] as const) {
      if (!perms.some((p) => ctx.has(p))) continue;
      const orgs = await organizationsFor(this.prisma, ctx, perms);
      ors.push(
        orgs === 'all'
          ? { purpose }
          : { purpose, OR: [{ organizationId: null }, { organizationId: { in: orgs } }] },
      );
    }
    if (ors.length === 0) throw AppException.forbidden();
    return { OR: ors };
  }

  canManage(ctx: AccessContext, organizationId: string | null): boolean {
    return ctx.canAccess(MANAGE, organizationId ? { organizationId } : {});
  }

  async load(ctx: AccessContext, id: string) {
    const t = await this.prisma.checklistTemplate.findFirst({
      where: { AND: [{ id }, await this.visibleWhere(ctx)] },
      include: { standard: { select: { id: true, code: true, title: true } } },
    });
    if (!t) throw AppException.notFound('Шаблон не найден');
    return t;
  }

  async list(ctx: AccessContext, q: TemplateListQueryDto) {
    const and: Prisma.ChecklistTemplateWhereInput[] = [await this.visibleWhere(ctx)];
    and.push(q.archived ? { archivedAt: { not: null } } : { archivedAt: null });
    if (q.purpose) and.push({ purpose: q.purpose });
    if (q.organizationId) and.push({ organizationId: q.organizationId });
    if (q.q) and.push({ versions: { some: { title: { contains: q.q, mode: 'insensitive' } } } });
    const where: Prisma.ChecklistTemplateWhereInput = { AND: and };
    const [total, rows] = await Promise.all([
      this.prisma.checklistTemplate.count({ where }),
      this.prisma.checklistTemplate.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: {
          standard: { select: { id: true, code: true, title: true } },
          versions: {
            orderBy: { version: 'desc' },
            select: { id: true, version: true, status: true, title: true },
          },
          _count: { select: { assignments: { where: { revokedAt: null } } } },
        },
      }),
    ]);
    const items = rows.map((t) => {
      const published = t.versions.find((v) => v.status === 'PUBLISHED');
      const draft = t.versions.find((v) => v.status === 'DRAFT');
      return {
        id: t.id,
        organizationId: t.organizationId,
        purpose: t.purpose,
        title: (published ?? draft)?.title ?? '',
        standard: t.standard,
        archived: t.archivedAt !== null,
        publishedVersion: published?.version ?? null,
        hasDraft: !!draft && this.canManage(ctx, t.organizationId),
        activeAssignments: t._count.assignments,
        canManage: this.canManage(ctx, t.organizationId),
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
    } satisfies Paginated<(typeof items)[number]>;
  }

  async get(ctx: AccessContext, id: string) {
    const t = await this.load(ctx, id);
    const canManage = this.canManage(ctx, t.organizationId);
    const versions = await this.prisma.checklistTemplateVersion.findMany({
      where: { templateId: id, ...(canManage ? {} : { status: 'PUBLISHED' }) },
      orderBy: { version: 'desc' },
      include: VERSION_INCLUDE,
    });
    const published = versions.find((v) => v.status === 'PUBLISHED');
    const draft = versions.find((v) => v.status === 'DRAFT');
    return {
      id: t.id,
      organizationId: t.organizationId,
      purpose: t.purpose,
      standard: t.standard,
      archived: t.archivedAt !== null,
      canManage,
      versions: versions.map((v) => ({
        id: v.id,
        version: v.version,
        status: v.status,
        publishedAt: v.publishedAt?.toISOString() ?? null,
      })),
      published: published ? versionView(published) : null,
      draft: draft ? versionView(draft) : null,
    };
  }

  async getVersion(ctx: AccessContext, id: string, version: number) {
    const t = await this.load(ctx, id);
    const v = await this.prisma.checklistTemplateVersion.findUnique({
      where: { templateId_version: { templateId: id, version } },
      include: VERSION_INCLUDE,
    });
    if (!v || (v.status === 'DRAFT' && !this.canManage(ctx, t.organizationId)))
      throw AppException.notFound('Версия не найдена');
    return versionView(v);
  }

  private async writeStructure(
    tx: Prisma.TransactionClient,
    versionId: string,
    sections: readonly ChecklistSectionInput[],
  ) {
    await tx.checklistItem.deleteMany({ where: { versionId } });
    await tx.checklistSection.deleteMany({ where: { versionId } });
    for (const [si, section] of sections.entries()) {
      const s = await tx.checklistSection.create({
        data: { versionId, position: si, title: section.title.trim() },
      });
      for (const [ii, item] of section.items.entries()) {
        await tx.checklistItem.create({
          data: {
            versionId,
            sectionId: s.id,
            position: ii,
            title: item.title.trim(),
            description: item.description?.trim() || null,
            answerType: item.answerType,
            required: item.required,
            options:
              item.answerType === 'SELECT'
                ? (item.options ?? []).map((o) => o.trim())
                : Prisma.DbNull,
            weight: item.weight ? new Prisma.Decimal(item.weight) : null,
          },
        });
      }
    }
  }

  private assertValid(sections: readonly ChecklistSectionInput[], requireContent: boolean) {
    const issues = validateStructure(sections, requireContent);
    if (issues.length) throw AppException.validation(issues);
  }

  async create(ctx: AccessContext, user: RequestUser, dto: TemplateCreateDto, client: ClientInfo) {
    const organizationId = dto.organizationId ?? null;
    if (!this.canManage(ctx, organizationId)) throw AppException.forbidden();
    if (organizationId) {
      const org = await this.prisma.organization.findUnique({
        where: { id: organizationId },
        select: { id: true },
      });
      if (!org) throw AppException.notFound('Организация не найдена');
    }
    if (dto.standardId && dto.purpose !== 'AUDIT')
      throw AppException.badRequest('Стандарт можно указать только у шаблона аудита');
    if (dto.standardId) await this.assertStandard(dto.standardId);
    this.assertValid(dto.sections, false);
    const id = await this.prisma.$transaction(async (tx) => {
      const t = await tx.checklistTemplate.create({
        data: {
          organizationId,
          purpose: dto.purpose,
          standardId: dto.standardId ?? null,
          createdById: user.id,
        },
      });
      const v = await tx.checklistTemplateVersion.create({
        data: {
          templateId: t.id,
          version: 1,
          title: dto.title,
          description: dto.description ?? null,
          createdById: user.id,
        },
      });
      await this.writeStructure(tx, v.id, dto.sections);
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'checklists.template_created',
          entityType: 'ChecklistTemplate',
          entityId: t.id,
          organizationId,
          data: { purpose: dto.purpose, title: dto.title },
          client,
        },
        tx,
      );
      return t.id;
    });
    return this.get(ctx, id);
  }

  private async assertStandard(standardId: string) {
    const s = await this.prisma.standard.findUnique({
      where: { id: standardId },
      select: { archivedAt: true },
    });
    if (!s || s.archivedAt) throw AppException.badRequest('Стандарт не найден или в архиве');
  }

  /**
   * Сохранение черновика. Если черновика нет, создаётся новая версия (n+1) — опубликованная версия не меняется
   * никогда (ТЗ 2.5.8; триггер БД). Блокировка строки шаблона исключает два одновременных черновика.
   */
  async saveDraft(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: DraftUpdateDto,
    client: ClientInfo,
  ) {
    const t = await this.load(ctx, id);
    if (!this.canManage(ctx, t.organizationId)) throw AppException.forbidden();
    this.assertValid(dto.sections, false);
    await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ archived_at: Date | null }[]>`
        SELECT archived_at FROM checklist_templates WHERE id = ${id}::uuid FOR UPDATE`;
      if (locked[0]?.archived_at) throw AppException.conflict('Шаблон в архиве');
      let draft = await tx.checklistTemplateVersion.findFirst({
        where: { templateId: id, status: 'DRAFT' },
      });
      let created = false;
      if (!draft) {
        const last = await tx.checklistTemplateVersion.findFirst({
          where: { templateId: id },
          orderBy: { version: 'desc' },
          select: { version: true },
        });
        draft = await tx.checklistTemplateVersion.create({
          data: {
            templateId: id,
            version: (last?.version ?? 0) + 1,
            title: dto.title,
            description: dto.description ?? null,
            createdById: user.id,
          },
        });
        created = true;
      } else {
        await tx.checklistTemplateVersion.update({
          where: { id: draft.id },
          data: { title: dto.title, description: dto.description ?? null },
        });
      }
      await this.writeStructure(tx, draft.id, dto.sections);
      await this.audit.record(
        {
          actorUserId: user.id,
          action: created ? 'checklists.draft_created' : 'checklists.draft_saved',
          entityType: 'ChecklistTemplate',
          entityId: id,
          organizationId: t.organizationId,
          data: { version: draft.version },
          client,
        },
        tx,
      );
    });
    return this.get(ctx, id);
  }

  async discardDraft(ctx: AccessContext, user: RequestUser, id: string, client: ClientInfo) {
    const t = await this.load(ctx, id);
    if (!this.canManage(ctx, t.organizationId)) throw AppException.forbidden();
    await this.prisma.$transaction(async (tx) => {
      const draft = await tx.checklistTemplateVersion.findFirst({
        where: { templateId: id, status: 'DRAFT' },
      });
      if (!draft) throw AppException.notFound('Черновика нет');
      const published = await tx.checklistTemplateVersion.count({
        where: { templateId: id, status: 'PUBLISHED' },
      });
      if (published === 0)
        throw AppException.conflict(
          'Единственную версию шаблона удалить нельзя — архивируйте шаблон',
        );
      await tx.checklistItem.deleteMany({ where: { versionId: draft.id } });
      await tx.checklistSection.deleteMany({ where: { versionId: draft.id } });
      await tx.checklistTemplateVersion.delete({ where: { id: draft.id } });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'checklists.draft_discarded',
          entityType: 'ChecklistTemplate',
          entityId: id,
          organizationId: t.organizationId,
          data: { version: draft.version },
          client,
        },
        tx,
      );
    });
    return this.get(ctx, id);
  }

  async publish(ctx: AccessContext, user: RequestUser, id: string, client: ClientInfo) {
    const t = await this.load(ctx, id);
    if (!this.canManage(ctx, t.organizationId)) throw AppException.forbidden();
    await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ archived_at: Date | null }[]>`
        SELECT archived_at FROM checklist_templates WHERE id = ${id}::uuid FOR UPDATE`;
      if (locked[0]?.archived_at) throw AppException.conflict('Шаблон в архиве');
      const draft = await tx.checklistTemplateVersion.findFirst({
        where: { templateId: id, status: 'DRAFT' },
        include: VERSION_INCLUDE,
      });
      if (!draft) throw AppException.conflict('Нет черновика для публикации');
      const sections: ChecklistSectionInput[] = draft.sections.map((s) => ({
        title: s.title,
        items: s.items.map((i) => ({
          title: i.title,
          answerType: i.answerType as ChecklistAnswerType,
          required: i.required,
          options: itemOptions(i.options),
          weight: i.weight?.toString() ?? null,
        })),
      }));
      this.assertValid(sections, true);
      await tx.checklistTemplateVersion.update({
        where: { id: draft.id },
        data: { status: 'PUBLISHED', publishedAt: new Date(), publishedById: user.id },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'checklists.version_published',
          entityType: 'ChecklistTemplate',
          entityId: id,
          organizationId: t.organizationId,
          data: { version: draft.version },
          client,
        },
        tx,
      );
    });
    return this.get(ctx, id);
  }

  async setArchived(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    archived: boolean,
    client: ClientInfo,
  ) {
    const t = await this.load(ctx, id);
    if (!this.canManage(ctx, t.organizationId)) throw AppException.forbidden();
    await this.prisma.$transaction(async (tx) => {
      await tx.checklistTemplate.update({
        where: { id },
        data: { archivedAt: archived ? new Date() : null },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: archived ? 'checklists.template_archived' : 'checklists.template_restored',
          entityType: 'ChecklistTemplate',
          entityId: id,
          organizationId: t.organizationId,
          client,
        },
        tx,
      );
    });
    return this.get(ctx, id);
  }

  // ------------------------------------------------------------------ назначения

  async listAssignments(ctx: AccessContext, id: string) {
    await this.load(ctx, id);
    const rows = await this.prisma.checklistAssignment.findMany({
      where: { templateId: id, revokedAt: null },
      orderBy: { createdAt: 'asc' },
      include: {
        role: { select: { code: true, name: true } },
        user: { select: { id: true, fullName: true } },
        branch: { select: { name: true } },
      },
    });
    // Видны только назначения в области пользователя (чужие организации не раскрываются).
    const visible = rows.filter(
      (a) =>
        ctx.canAccess(MANAGE, { organizationId: a.organizationId, branchId: a.branchId }) ||
        ctx.canAccess(P.CHECKLISTS_READ, {
          organizationId: a.organizationId,
          branchId: a.branchId,
        }),
    );
    return visible.map((a) => ({
      id: a.id,
      targetType: a.targetType,
      organizationId: a.organizationId,
      branchId: a.branchId,
      branchName: a.branch?.name ?? null,
      role: a.role ? { code: a.role.code, name: a.role.name } : null,
      user: a.user ? { id: a.user.id, fullName: a.user.fullName } : null,
      createdAt: a.createdAt.toISOString(),
    }));
  }

  /**
   * Кандидаты в исполнители назначения (targetType EMPLOYEE): действующие сотрудники с учётной записью в области
   * назначающего. Нужно право управления шаблонами в области организации/филиала; поля — id, ФИО, должность.
   */
  async employeeCandidates(
    ctx: AccessContext,
    q: EmployeeCandidatesQueryDto,
  ): Promise<ChecklistEmployeeCandidateView[]> {
    if (!ctx.canAccess(MANAGE, { organizationId: q.organizationId, branchId: q.branchId ?? null }))
      throw AppException.forbidden();
    if (q.branchId) {
      const b = await loadBranch(this.prisma, q.branchId);
      if (b.organizationId !== q.organizationId)
        throw AppException.badRequest('Филиал другой организации');
    }
    const today = new Date(`${todayIso()}T00:00:00.000Z`);
    const rows = await this.prisma.employee.findMany({
      where: {
        organizationId: q.organizationId,
        status: 'ACTIVE',
        userId: { not: null },
        user: { status: 'ACTIVE' },
        ...(q.q ? { searchName: { contains: normalizeSearch(q.q) } } : {}),
        assignments: {
          some: {
            validFrom: { lte: today },
            OR: [{ validTo: null }, { validTo: { gte: today } }],
            ...(q.branchId ? { branchId: q.branchId } : {}),
          },
        },
      },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      take: 200,
      select: {
        userId: true,
        lastName: true,
        firstName: true,
        middleName: true,
        assignments: {
          where: {
            validFrom: { lte: today },
            OR: [{ validTo: null }, { validTo: { gte: today } }],
          },
          orderBy: [{ isPrimary: 'desc' }, { validFrom: 'desc' }],
          take: 1,
          select: { position: { select: { name: true } } },
        },
      },
    });
    return rows.map((r) => ({
      userId: r.userId!,
      name: [r.lastName, r.firstName, r.middleName].filter(Boolean).join(' '),
      position: r.assignments[0]?.position.name ?? null,
    }));
  }

  async createAssignment(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: AssignmentCreateDto,
    client: ClientInfo,
  ) {
    const t = await this.load(ctx, id);
    if (t.purpose !== 'GENERAL')
      throw AppException.badRequest('Назначения только у шаблонов общего назначения');
    if (t.archivedAt) throw AppException.conflict('Шаблон в архиве');
    if (t.organizationId && t.organizationId !== dto.organizationId)
      throw AppException.badRequest(
        'Шаблон организации назначается только внутри этой организации',
      );
    // Назначать сетевой шаблон в своей организации может её администратор; в чужой — нет.
    if (
      !ctx.canAccess(MANAGE, { organizationId: dto.organizationId, branchId: dto.branchId ?? null })
    )
      throw AppException.forbidden();
    const published = await this.prisma.checklistTemplateVersion.count({
      where: { templateId: id, status: 'PUBLISHED' },
    });
    if (published === 0) throw AppException.conflict('Сначала опубликуйте версию шаблона');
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
    const data = this.assignmentTarget(dto);
    if (dto.roleId) {
      const role = await this.prisma.role.findUnique({
        where: { id: dto.roleId },
        select: { id: true },
      });
      if (!role) throw AppException.badRequest('Роль не найдена');
    }
    if (dto.userId) {
      const u = await this.prisma.user.findUnique({
        where: { id: dto.userId },
        select: { status: true },
      });
      if (!u || u.status !== 'ACTIVE')
        throw AppException.badRequest('Сотрудник не найден или заблокирован');
    }
    const existing = await this.prisma.checklistAssignment.findFirst({
      where: { templateId: id, revokedAt: null, ...data, organizationId: dto.organizationId },
    });
    if (existing) return { id: existing.id };
    const created = await this.prisma.$transaction(async (tx) => {
      const a = await tx.checklistAssignment.create({
        data: { templateId: id, ...data, organizationId: dto.organizationId, createdById: user.id },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'checklists.assignment_created',
          entityType: 'ChecklistTemplate',
          entityId: id,
          organizationId: dto.organizationId,
          branchId: dto.branchId ?? null,
          data: { targetType: dto.targetType },
          client,
        },
        tx,
      );
      return a;
    });
    return { id: created.id };
  }

  private assignmentTarget(dto: AssignmentCreateDto) {
    const base = {
      targetType: dto.targetType,
      branchId: null as string | null,
      roleId: null as string | null,
      userId: null as string | null,
    };
    switch (dto.targetType) {
      case 'ORGANIZATION':
        return base;
      case 'BRANCH':
        if (!dto.branchId) throw AppException.badRequest('Укажите филиал');
        return { ...base, branchId: dto.branchId };
      case 'ROLE':
        if (!dto.roleId) throw AppException.badRequest('Укажите роль');
        return { ...base, roleId: dto.roleId, branchId: dto.branchId ?? null };
      case 'EMPLOYEE':
        if (!dto.userId) throw AppException.badRequest('Укажите сотрудника');
        return { ...base, userId: dto.userId };
    }
  }

  async revokeAssignment(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    assignmentId: string,
    client: ClientInfo,
  ) {
    await this.load(ctx, id);
    const a = await this.prisma.checklistAssignment.findFirst({
      where: { id: assignmentId, templateId: id },
    });
    if (!a || !ctx.canAccess(MANAGE, { organizationId: a.organizationId, branchId: a.branchId }))
      throw AppException.notFound('Назначение не найдено');
    if (a.revokedAt) return;
    await this.prisma.$transaction(async (tx) => {
      await tx.checklistAssignment.update({
        where: { id: assignmentId },
        data: { revokedAt: new Date() },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'checklists.assignment_revoked',
          entityType: 'ChecklistTemplate',
          entityId: id,
          organizationId: a.organizationId,
          client,
        },
        tx,
      );
    });
  }
}
