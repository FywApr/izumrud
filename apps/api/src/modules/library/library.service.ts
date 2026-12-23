import { createHash, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  LIBRARY_LIMITS,
  MAX_UPLOAD_BYTES,
  PERMISSIONS,
  type LibraryAudience,
  type LibraryCategoryView,
  type LibraryMaterialDetailView,
  type LibraryMaterialView,
  type LibraryVersionView,
  type Paginated,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { activeAssignmentWhere } from '../access-control/access-control.service.js';
import { AuditService } from '../audit/audit.service.js';
import {
  assertUpload,
  sanitizeFileName,
  type UploadedFileLike,
} from '../children-parents/shared/file-validation.js';
import { assertNetworkScope } from '../franchise/franchise-scope.js';
import { headOrganizationId } from '../franchise/reporting/reporting-support.js';
import { ImageProcessingService } from '../storage/image-processing.service.js';
import { StorageService } from '../storage/storage.service.js';
import { organizationsFor } from '../checklists/checklist-scope.js';
import type {
  CategoryCreateDto,
  CategoryListQueryDto,
  CategoryUpdateDto,
  MaterialCreateDto,
  MaterialListQueryDto,
  MaterialUpdateDto,
  VersionCreateDto,
} from './library.dto.js';
import {
  audiencesOfAssignments,
  isMp4,
  mimeAllowedForKind,
  validateExternalUrl,
} from './library-domain.js';

const P = PERMISSIONS;
export const LIBRARY_FILE_CATEGORY = 'library';
const READ = [P.LIBRARY_READ, P.LIBRARY_MANAGE] as const;

type MaterialRow = Prisma.LibraryMaterialGetPayload<{
  include: {
    category: { select: { id: true; title: true } };
    versions: { include: { file: true } };
  };
}>;
type VersionRow = MaterialRow['versions'][number];

function versionView(v: VersionRow): LibraryVersionView {
  return {
    id: v.id,
    version: v.version,
    contentType: v.fileId ? 'FILE' : 'LINK',
    externalUrl: v.externalUrl,
    file: v.file
      ? {
          originalName: v.file.originalName,
          contentType: v.file.contentType,
          sizeBytes: v.file.sizeBytes,
        }
      : null,
    changeNote: v.changeNote,
    publishedAt: v.publishedAt.toISOString(),
  };
}

/**
 * Единая библиотека (ТЗ 2.5.6, 2.5.12; ADR-071). Сетевой материал (`organization_id = NULL`) читают все области
 * с `library.read` (ADR-063), ведёт только «Сеть»; материал организации — её область. Аудитория материала
 * ограничивает видимость для пользователей без `library.manage`. Версии неизменяемы (триггер БД).
 */
@Injectable()
export class LibraryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
    private readonly images: ImageProcessingService,
  ) {}

  // ------------------------------------------------------------------ область

  /** Организации, в которых у пользователя есть управление библиотекой (`'all'` — область «Сеть»). */
  private managedOrgs(ctx: AccessContext): Promise<string[] | 'all'> {
    return organizationsFor(this.prisma, ctx, [P.LIBRARY_MANAGE]);
  }

  private manageAll(ctx: AccessContext): boolean {
    return ctx.scopeFilter(P.LIBRARY_MANAGE).kind === 'all';
  }

  /** Условие видимости материала/раздела по организации (сетевые — всем с правом чтения). */
  private async readableOrgWhere(ctx: AccessContext) {
    const orgs = await organizationsFor(this.prisma, ctx, READ);
    if (orgs === 'all') return {} as Prisma.LibraryMaterialWhereInput;
    return {
      OR: [{ organizationId: null }, { organizationId: { in: orgs } }],
    } as Prisma.LibraryMaterialWhereInput;
  }

  async audiencesOf(userId: string): Promise<Set<LibraryAudience>> {
    const rows = await this.prisma.accessAssignment.findMany({
      where: { userId, ...activeAssignmentWhere(new Date()) },
      select: { role: { select: { code: true } }, organization: { select: { type: true } } },
    });
    return audiencesOfAssignments(
      rows.map((r) => ({ roleCode: r.role.code, organizationType: r.organization?.type ?? null })),
    );
  }

  /** Может ли пользователь управлять ресурсом: сетевой — только «Сеть», организации — её область. */
  private assertCanManage(ctx: AccessContext, organizationId: string | null): void {
    if (organizationId === null) {
      assertNetworkScope(ctx, P.LIBRARY_MANAGE);
      return;
    }
    if (!ctx.canAccess(P.LIBRARY_MANAGE, { organizationId })) throw AppException.forbidden();
  }

  // ------------------------------------------------------------------ разделы

  async listCategories(
    ctx: AccessContext,
    q: CategoryListQueryDto,
  ): Promise<LibraryCategoryView[]> {
    const orgs = await organizationsFor(this.prisma, ctx, READ);
    const managed = await this.managedOrgs(ctx);
    // Архивные разделы видит только управляющий той организации, которой раздел принадлежит
    // (сетевые — управляющий в области «Сеть»).
    const archivedVisible: Prisma.LibraryCategoryWhereInput =
      managed === 'all' ? {} : { OR: [{ archivedAt: null }, { organizationId: { in: managed } }] };
    const where: Prisma.LibraryCategoryWhereInput = {
      AND: [
        orgs === 'all' ? {} : { OR: [{ organizationId: null }, { organizationId: { in: orgs } }] },
        q.organizationId ? { organizationId: q.organizationId } : {},
        q.archived ? archivedVisible : { archivedAt: null },
      ],
    };
    const rows = await this.prisma.libraryCategory.findMany({
      where,
      orderBy: [{ sortOrder: 'asc' }, { title: 'asc' }],
      include: { _count: { select: { materials: true } } },
    });
    return rows.map((r) => ({
      id: r.id,
      organizationId: r.organizationId,
      title: r.title,
      sortOrder: r.sortOrder,
      archived: r.archivedAt !== null,
      materialsCount: r._count.materials,
    }));
  }

  private async categoryView(id: string): Promise<LibraryCategoryView> {
    const r = await this.prisma.libraryCategory.findUniqueOrThrow({
      where: { id },
      include: { _count: { select: { materials: true } } },
    });
    return {
      id: r.id,
      organizationId: r.organizationId,
      title: r.title,
      sortOrder: r.sortOrder,
      archived: r.archivedAt !== null,
      materialsCount: r._count.materials,
    };
  }

  async createCategory(
    ctx: AccessContext,
    user: RequestUser,
    dto: CategoryCreateDto,
    client: ClientInfo,
  ) {
    const organizationId = dto.organizationId ?? null;
    this.assertCanManage(ctx, organizationId);
    try {
      const id = await this.prisma.$transaction(async (tx) => {
        const c = await tx.libraryCategory.create({
          data: {
            organizationId,
            title: dto.title,
            sortOrder: dto.sortOrder ?? 0,
            createdById: user.id,
          },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'library.category_created',
            entityType: 'LibraryCategory',
            entityId: c.id,
            organizationId,
            data: { title: c.title },
            client,
          },
          tx,
        );
        return c.id;
      });
      return await this.categoryView(id);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw AppException.conflict('Раздел с таким названием уже существует');
      throw e;
    }
  }

  async updateCategory(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: CategoryUpdateDto,
    client: ClientInfo,
  ) {
    const cat = await this.loadCategoryForManage(ctx, id);
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.libraryCategory.update({
          where: { id },
          data: {
            ...(dto.title !== undefined ? { title: dto.title } : {}),
            ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
          },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'library.category_updated',
            entityType: 'LibraryCategory',
            entityId: id,
            organizationId: cat.organizationId,
            before: { title: cat.title, sortOrder: cat.sortOrder },
            after: { title: dto.title ?? cat.title, sortOrder: dto.sortOrder ?? cat.sortOrder },
            client,
          },
          tx,
        );
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw AppException.conflict('Раздел с таким названием уже существует');
      throw e;
    }
    return this.categoryView(id);
  }

  async setCategoryArchived(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    archived: boolean,
    client: ClientInfo,
  ) {
    const cat = await this.loadCategoryForManage(ctx, id);
    await this.prisma.$transaction(async (tx) => {
      await tx.libraryCategory.update({
        where: { id },
        data: { archivedAt: archived ? new Date() : null },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: archived ? 'library.category_archived' : 'library.category_restored',
          entityType: 'LibraryCategory',
          entityId: id,
          organizationId: cat.organizationId,
          client,
        },
        tx,
      );
    });
    return this.categoryView(id);
  }

  private async loadCategoryForManage(ctx: AccessContext, id: string) {
    const cat = await this.prisma.libraryCategory.findUnique({ where: { id } });
    if (!cat) throw AppException.notFound('Раздел не найден');
    // Чужой раздел не раскрываем: нет права управления — 404.
    if (
      cat.organizationId === null
        ? ctx.scopeFilter(P.LIBRARY_MANAGE).kind !== 'all'
        : !ctx.canAccess(P.LIBRARY_MANAGE, { organizationId: cat.organizationId })
    )
      throw AppException.notFound('Раздел не найден');
    return cat;
  }

  // ------------------------------------------------------------------ материалы

  private materialInclude = {
    category: { select: { id: true, title: true } },
    versions: { orderBy: { version: 'desc' as const }, take: 1, include: { file: true } },
    _count: { select: { versions: true } },
  } satisfies Prisma.LibraryMaterialInclude;

  private view(m: MaterialRow & { _count?: { versions: number } }): LibraryMaterialView {
    const current = m.versions[0];
    return {
      id: m.id,
      organizationId: m.organizationId,
      scope: m.organizationId === null ? 'NETWORK' : 'ORGANIZATION',
      category: m.category,
      kind: m.kind,
      title: m.title,
      description: m.description,
      audiences: m.audiences,
      archived: m.archivedAt !== null,
      createdAt: m.createdAt.toISOString(),
      updatedAt: m.updatedAt.toISOString(),
      currentVersion: current ? versionView(current) : null,
      versionsCount: m._count?.versions ?? m.versions.length,
    };
  }

  async list(
    ctx: AccessContext,
    user: RequestUser,
    q: MaterialListQueryDto,
  ): Promise<Paginated<LibraryMaterialView>> {
    const and: Prisma.LibraryMaterialWhereInput[] = [await this.readableOrgWhere(ctx)];
    const audiences = await this.audiencesOf(user.id);
    const readerRule: Prisma.LibraryMaterialWhereInput = {
      archivedAt: null,
      versions: { some: {} },
      OR: [{ audiences: { isEmpty: true } }, { audiences: { hasSome: [...audiences] } }],
    };
    const managed = await this.managedOrgs(ctx);
    if (this.manageAll(ctx)) {
      if (!q.archived) and.push({ archivedAt: null });
    } else if (Array.isArray(managed) && managed.length > 0) {
      // Управляющий видит все материалы СВОИХ организаций (в т.ч. архив/вне аудитории); сетевые и материалы
      // других организаций — как обычный читатель.
      and.push({
        OR: [
          { organizationId: { in: managed }, ...(q.archived ? {} : { archivedAt: null }) },
          { organizationId: null, ...readerRule },
          { organizationId: { notIn: managed }, ...readerRule },
        ],
      });
    } else {
      and.push(readerRule);
    }
    if (q.kind) and.push({ kind: q.kind });
    if (q.categoryId) and.push({ categoryId: q.categoryId });
    if (q.audience) and.push({ audiences: { has: q.audience } });
    if (q.scope === 'NETWORK') and.push({ organizationId: null });
    if (q.scope === 'ORGANIZATION') and.push({ organizationId: { not: null } });
    if (q.organizationId) and.push({ organizationId: q.organizationId });
    if (q.q)
      and.push({
        OR: [
          { title: { contains: q.q, mode: 'insensitive' } },
          { description: { contains: q.q, mode: 'insensitive' } },
        ],
      });
    const where: Prisma.LibraryMaterialWhereInput = { AND: and };
    const [total, rows] = await Promise.all([
      this.prisma.libraryMaterial.count({ where }),
      this.prisma.libraryMaterial.findMany({
        where,
        orderBy: [{ updatedAt: 'desc' }, { title: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: this.materialInclude,
      }),
    ]);
    return {
      items: rows.map((r) => this.view(r)),
      meta: {
        page: q.page,
        pageSize: q.pageSize,
        total,
        totalPages: Math.ceil(total / q.pageSize),
      },
    };
  }

  /** Материал, видимый пользователю; недоступный/чужой/скрытый аудиторией — 404. */
  private async loadVisible(ctx: AccessContext, user: RequestUser, id: string) {
    const m = await this.prisma.libraryMaterial.findUnique({
      where: { id },
      include: this.materialInclude,
    });
    if (!m) throw AppException.notFound('Материал не найден');
    if (m.organizationId !== null) {
      const orgs = await organizationsFor(this.prisma, ctx, READ);
      if (orgs !== 'all' && !orgs.includes(m.organizationId))
        throw AppException.notFound('Материал не найден');
    }
    const managed = await this.managedOrgs(ctx);
    const privileged =
      m.organizationId === null
        ? this.manageAll(ctx)
        : managed === 'all' || managed.includes(m.organizationId);
    if (!privileged) {
      if (m.archivedAt || m.versions.length === 0)
        throw AppException.notFound('Материал не найден');
      if (m.audiences.length > 0) {
        const mine = await this.audiencesOf(user.id);
        if (!m.audiences.some((a) => mine.has(a)))
          throw AppException.notFound('Материал не найден');
      }
    }
    return m;
  }

  async get(ctx: AccessContext, user: RequestUser, id: string): Promise<LibraryMaterialDetailView> {
    const m = await this.loadVisible(ctx, user, id);
    const versions = await this.prisma.libraryMaterialVersion.findMany({
      where: { materialId: id },
      orderBy: { version: 'desc' },
      include: { file: true },
    });
    return { ...this.view(m), versions: versions.map(versionView) };
  }

  private async loadForManage(ctx: AccessContext, id: string) {
    const m = await this.prisma.libraryMaterial.findUnique({ where: { id } });
    if (!m) throw AppException.notFound('Материал не найден');
    const allowed =
      m.organizationId === null
        ? ctx.scopeFilter(P.LIBRARY_MANAGE).kind === 'all'
        : ctx.canAccess(P.LIBRARY_MANAGE, { organizationId: m.organizationId });
    if (!allowed) throw AppException.notFound('Материал не найден');
    return m;
  }

  private async assertCategoryFits(
    categoryId: string | null | undefined,
    organizationId: string | null,
  ) {
    if (!categoryId) return;
    const cat = await this.prisma.libraryCategory.findUnique({ where: { id: categoryId } });
    if (
      !cat ||
      cat.archivedAt ||
      (cat.organizationId !== null && cat.organizationId !== organizationId)
    )
      throw AppException.validation([
        { field: 'categoryId', messages: ['Раздел не найден или недоступен для этого материала'] },
      ]);
  }

  async create(ctx: AccessContext, user: RequestUser, dto: MaterialCreateDto, client: ClientInfo) {
    const organizationId = dto.organizationId ?? null;
    this.assertCanManage(ctx, organizationId);
    if (organizationId) {
      const org = await this.prisma.organization.findUnique({
        where: { id: organizationId },
        select: { id: true },
      });
      if (!org) throw AppException.notFound('Организация не найдена');
    }
    await this.assertCategoryFits(dto.categoryId, organizationId);
    const id = await this.prisma.$transaction(async (tx) => {
      const m = await tx.libraryMaterial.create({
        data: {
          organizationId,
          categoryId: dto.categoryId ?? null,
          kind: dto.kind,
          title: dto.title,
          description: dto.description ?? null,
          audiences: [...new Set(dto.audiences ?? [])],
          createdById: user.id,
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'library.material_created',
          entityType: 'LibraryMaterial',
          entityId: m.id,
          organizationId,
          data: { title: m.title, kind: m.kind },
          client,
        },
        tx,
      );
      return m.id;
    });
    return this.get(ctx, user, id);
  }

  async update(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: MaterialUpdateDto,
    client: ClientInfo,
  ) {
    const m = await this.loadForManage(ctx, id);
    if (dto.categoryId !== undefined)
      await this.assertCategoryFits(dto.categoryId, m.organizationId);
    const audiences = dto.audiences ? [...new Set(dto.audiences)] : undefined;
    await this.prisma.$transaction(async (tx) => {
      await tx.libraryMaterial.update({
        where: { id },
        data: {
          ...(dto.title !== undefined ? { title: dto.title } : {}),
          ...(dto.kind !== undefined ? { kind: dto.kind } : {}),
          ...(dto.categoryId !== undefined ? { categoryId: dto.categoryId } : {}),
          ...(dto.description !== undefined ? { description: dto.description } : {}),
          ...(audiences ? { audiences } : {}),
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'library.material_updated',
          entityType: 'LibraryMaterial',
          entityId: id,
          organizationId: m.organizationId,
          before: {
            title: m.title,
            kind: m.kind,
            categoryId: m.categoryId,
            description: m.description,
            audiences: m.audiences,
          },
          after: {
            title: dto.title ?? m.title,
            kind: dto.kind ?? m.kind,
            categoryId: dto.categoryId === undefined ? m.categoryId : dto.categoryId,
            description: dto.description === undefined ? m.description : dto.description,
            audiences: audiences ?? m.audiences,
          },
          client,
        },
        tx,
      );
    });
    return this.get(ctx, user, id);
  }

  async setArchived(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    archived: boolean,
    client: ClientInfo,
  ) {
    const m = await this.loadForManage(ctx, id);
    await this.prisma.$transaction(async (tx) => {
      await tx.libraryMaterial.update({
        where: { id },
        data: { archivedAt: archived ? new Date() : null },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: archived ? 'library.material_archived' : 'library.material_restored',
          entityType: 'LibraryMaterial',
          entityId: id,
          organizationId: m.organizationId,
          client,
        },
        tx,
      );
    });
    return this.get(ctx, user, id);
  }

  // ------------------------------------------------------------------ версии

  /** Публикация новой версии: файл (приватное хранилище) либо внешняя https-ссылка. Предыдущие версии неизменяемы. */
  async publishVersion(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    file: UploadedFileLike | undefined,
    dto: VersionCreateDto,
    client: ClientInfo,
  ) {
    const m = await this.loadForManage(ctx, id);
    if (m.archivedAt) throw AppException.conflict('Материал в архиве');
    const hasUrl = Boolean(dto.externalUrl);
    if (hasUrl === Boolean(file))
      throw AppException.badRequest('Передайте ровно одно: файл или внешнюю ссылку');
    if (dto.externalUrl) {
      const reason = validateExternalUrl(dto.externalUrl);
      if (reason) throw AppException.validation([{ field: 'externalUrl', messages: [reason] }]);
    }

    let key: string | null = null;
    let stored: { organizationId: string; mime: string; buffer: Buffer } | null = null;
    if (file) {
      let mime: string;
      let buffer = file.buffer;
      if (isMp4(file.buffer) && file.size > 0 && file.size <= MAX_UPLOAD_BYTES) {
        mime = 'video/mp4';
      } else {
        const detected = assertUpload(file, [
          'application/pdf',
          'image/jpeg',
          'image/png',
          'image/webp',
        ]);
        mime = detected;
        buffer = (await this.images.process(file.buffer, detected, 'document')).buffer;
      }
      if (!mimeAllowedForKind(m.kind, mime))
        throw AppException.badRequest(
          'Видеофайл допустим только для материала вида «Видео» или «Сценарий»; для крупных видео используйте ссылку',
        );
      // Владелец файла: организация материала; сетевой — организация головного офиса (тип OWN).
      const fileOrg = m.organizationId ?? (await headOrganizationId(this.prisma));
      if (!fileOrg)
        throw AppException.conflict(
          'Не найдена организация головного офиса для хранения сетевого файла',
        );
      key = this.storage.buildObjectKey({
        organizationId: fileOrg,
        category: LIBRARY_FILE_CATEGORY,
      });
      await this.storage.putObject(key, buffer, mime);
      stored = { organizationId: fileOrg, mime, buffer };
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<
          { id: string }[]
        >`SELECT id FROM library_materials WHERE id = ${id}::uuid FOR UPDATE`;
        if (rows.length === 0) throw AppException.notFound('Материал не найден');
        const last = await tx.libraryMaterialVersion.findFirst({
          where: { materialId: id },
          orderBy: { version: 'desc' },
          select: { version: true },
        });
        const version = (last?.version ?? 0) + 1;
        if (version > LIBRARY_LIMITS.versionsPerMaterial)
          throw AppException.badRequest(
            `Не более ${LIBRARY_LIMITS.versionsPerMaterial} версий материала`,
          );
        let fileId: string | null = null;
        if (stored && key) {
          const sf = await tx.storedFile.create({
            data: {
              organizationId: stored.organizationId,
              storageKey: key,
              originalName: sanitizeFileName(file?.originalname, `library-${randomUUID()}`),
              contentType: stored.mime,
              sizeBytes: stored.buffer.length,
              checksumSha256: createHash('sha256').update(stored.buffer).digest('hex'),
              category: LIBRARY_FILE_CATEGORY,
              uploadedById: user.id,
            },
          });
          fileId = sf.id;
        }
        await tx.libraryMaterialVersion.create({
          data: {
            materialId: id,
            version,
            fileId,
            externalUrl: dto.externalUrl ?? null,
            changeNote: dto.changeNote || null,
            publishedById: user.id,
          },
        });
        await tx.libraryMaterial.update({ where: { id }, data: { updatedAt: new Date() } });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'library.version_published',
            entityType: 'LibraryMaterial',
            entityId: id,
            organizationId: m.organizationId,
            data: { version, source: fileId ? 'FILE' : 'LINK' },
            client,
          },
          tx,
        );
      });
    } catch (e) {
      if (key) await this.storage.deleteObject(key).catch(() => undefined);
      throw e;
    }
    return this.get(ctx, user, id);
  }

  /** Поток файла версии для читателя библиотеки (после проверки видимости). `version` не указана — текущая. */
  async download(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    version: number | undefined,
    client: ClientInfo,
  ) {
    const m = await this.loadVisible(ctx, user, id);
    const v = await this.prisma.libraryMaterialVersion.findFirst({
      where: { materialId: id, ...(version ? { version } : {}) },
      orderBy: { version: 'desc' },
      include: { file: true },
    });
    if (!v) throw AppException.notFound('Версия не найдена');
    await this.audit.record({
      actorUserId: user.id,
      action: 'library.material_downloaded',
      entityType: 'LibraryMaterial',
      entityId: id,
      organizationId: m.organizationId,
      data: { version: v.version },
      client,
    });
    return this.openVersion(v);
  }

  /** Открыть файл версии (без проверки области — вызывающий обязан проверить доступ сам, например по назначению курса). */
  async openVersion(v: {
    id: string;
    file: { storageKey: string; contentType: string; originalName: string } | null;
  }) {
    if (!v.file) throw AppException.badRequest('Версия материала — внешняя ссылка, файла нет');
    const { stream } = await this.storage.getObjectStream(v.file.storageKey);
    return { stream, contentType: v.file.contentType, fileName: v.file.originalName };
  }
}
