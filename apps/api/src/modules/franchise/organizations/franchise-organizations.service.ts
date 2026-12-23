import { createHash, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  FRANCHISE_NETWORK_ONLY_PROFILE_FIELDS,
  PERMISSIONS,
  type FranchiseBankDetails,
  type FranchiseContactPerson,
  type FranchiseLicense,
  type PermissionCode,
  type FranchiseProfileView,
  type FranchiseResponsibleCandidateView,
  type FranchiseStatusHistoryView,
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
import type {
  OrganizationListQueryDto,
  ProfileUpdateDto,
  StatusChangeDto,
} from '../franchise.dto.js';
import { assertNetworkScope, dateOnly, isoDate } from '../franchise-scope.js';
import { PackagesService } from '../packages/packages.service.js';

type Tx = Prisma.TransactionClient;
const P = PERMISSIONS;

/** Поля профиля, значения которых пишутся в аудит «было/стало»; остальные — только имена изменённых полей. */
const AUDIT_VALUE_FIELDS = [
  'legalForm',
  'status',
  'exclusiveZone',
  'contractNumber',
  'contractDate',
  'territory',
] as const;

const CANDIDATE_PERMISSIONS: PermissionCode[] = [
  P.FRANCHISE_PROFILE_MANAGE,
  P.FRANCHISE_LAUNCH_MANAGE,
  P.FRANCHISE_REPORTS_SUBMIT,
];

@Injectable()
export class FranchiseOrganizationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly packages: PackagesService,
    private readonly storage: StorageService,
    private readonly images: ImageProcessingService,
  ) {}

  /**
   * Чувствительные блоки (банк, руководитель, контакты) отдаются только при franchise.profile.manage
   * в области организации (CLAUDE.md п.5); иначе bank/head = null, contacts = []. В списке — всегда скрыты.
   */
  private async view(
    p: Prisma.FranchiseProfileGetPayload<{
      include: {
        organization: { select: { name: true } };
        responsibleAdmin: { select: { fullName: true } };
      };
    }>,
    includeSensitive: boolean,
  ): Promise<FranchiseProfileView> {
    const [branches, current] = await Promise.all([
      this.prisma.branch.findMany({
        where: { organizationId: p.organizationId, status: 'ACTIVE' },
        select: { id: true, _count: { select: { halls: true } } },
      }),
      this.packages.currentAssignment(p.organizationId),
    ]);
    return {
      organizationId: p.organizationId,
      organizationName: p.organization.name,
      status: p.status,
      legalForm: p.legalForm,
      legalName: p.legalName,
      bin: p.bin,
      city: p.city,
      address: p.address,
      phone: p.phone,
      workingHours: p.workingHours,
      contractNumber: p.contractNumber,
      contractDate: isoDate(p.contractDate),
      territory: p.territory,
      exclusiveZone: p.exclusiveZone,
      responsibleAdminUserId: p.responsibleAdminUserId,
      responsibleAdminName: p.responsibleAdmin?.fullName ?? null,
      bank: includeSensitive ? ((p.bankDetails ?? null) as FranchiseBankDetails | null) : null,
      licenses: (Array.isArray(p.licenseInfo)
        ? p.licenseInfo
        : []) as unknown as FranchiseLicense[],
      head: includeSensitive ? ((p.head ?? null) as FranchiseContactPerson | null) : null,
      contacts: includeSensitive
        ? ((Array.isArray(p.contacts) ? p.contacts : []) as unknown as FranchiseContactPerson[])
        : [],
      logoFileId: p.logoFileId,
      hasLogo: p.logoFileId !== null,
      hallsCount: branches.reduce((s, b) => s + b._count.halls, 0),
      branchesCount: branches.length,
      currentPackage: current,
      createdAt: p.createdAt.toISOString(),
      updatedAt: p.updatedAt.toISOString(),
    };
  }

  private readonly include = {
    organization: { select: { name: true } },
    responsibleAdmin: { select: { fullName: true } },
  } as const;

  /** Профиль в области пользователя; чужой и несуществующий — 404 (без раскрытия). */
  private async profileFor(
    ctx: AccessContext,
    organizationId: string,
    permission: PermissionCode = P.FRANCHISE_READ,
  ) {
    if (!ctx.canAccess(permission, { organizationId }))
      throw AppException.notFound('Франчайзи не найден');
    const p = await this.prisma.franchiseProfile.findUnique({
      where: { organizationId },
      include: this.include,
    });
    if (!p) throw AppException.notFound('Франчайзи не найден');
    return p;
  }

  async get(ctx: AccessContext, organizationId: string) {
    const p = await this.profileFor(ctx, organizationId);
    return this.view(
      p,
      ctx.canAccess(P.FRANCHISE_PROFILE_MANAGE, { organizationId: p.organizationId }),
    );
  }

  async list(
    ctx: AccessContext,
    q: OrganizationListQueryDto,
  ): Promise<Paginated<FranchiseProfileView>> {
    const scope = ctx.scopeFilter(P.FRANCHISE_READ);
    const empty = {
      items: [],
      meta: { page: q.page, pageSize: q.pageSize, total: 0, totalPages: 0 },
    };
    if (scope.kind === 'none') return empty;
    const where: Prisma.FranchiseProfileWhereInput = {
      ...(scope.kind === 'scoped' ? { organizationId: { in: scope.organizationIds } } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.search
        ? {
            OR: [
              { legalName: { contains: q.search, mode: 'insensitive' } },
              { bin: { contains: q.search } },
              { city: { contains: q.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.franchiseProfile.count({ where }),
      this.prisma.franchiseProfile.findMany({
        where,
        orderBy: { legalName: 'asc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: this.include,
      }),
    ]);
    return {
      items: await Promise.all(rows.map((r) => this.view(r, false))),
      meta: {
        page: q.page,
        pageSize: q.pageSize,
        total,
        totalPages: Math.ceil(total / q.pageSize),
      },
    };
  }

  async update(
    ctx: AccessContext,
    user: RequestUser,
    organizationId: string,
    dto: ProfileUpdateDto,
    client: ClientInfo,
  ) {
    const before = await this.profileFor(ctx, organizationId, P.FRANCHISE_PROFILE_MANAGE);
    // Договор, территория, эксклюзивность и БИН меняет только головной офис (область «Сеть»): владелец
    // организации не может изменить собственные условия договора. Неизменённые значения формы допускаются.
    if (ctx.scopeFilter(P.FRANCHISE_PROFILE_MANAGE).kind !== 'all') {
      const cur = before as unknown as Record<string, unknown>;
      const touched = FRANCHISE_NETWORK_ONLY_PROFILE_FIELDS.filter((f) => {
        const next = (dto as Record<string, unknown>)[f];
        if (next === undefined) return false;
        const prev = f === 'contractDate' ? isoDate(before.contractDate) : cur[f];
        return (next ?? null) !== (prev ?? null);
      });
      if (touched.length > 0)
        throw AppException.forbidden(
          'Договор, территорию, эксклюзивность и БИН может менять только головной офис',
        );
    }
    if (dto.bin && dto.bin !== before.bin) {
      const dup = await this.prisma.franchiseProfile.findFirst({
        where: {
          bin: dto.bin,
          status: { not: 'ARCHIVED' },
          organizationId: { not: organizationId },
        },
        select: { organizationId: true },
      });
      if (dup) throw AppException.conflict('Организация с таким БИН уже подключена');
    }
    if (dto.responsibleAdminUserId)
      await this.assertResponsible(organizationId, dto.responsibleAdminUserId);
    if (dto.logoFileId) {
      const file = await this.prisma.storedFile.findFirst({
        where: {
          id: dto.logoFileId,
          organizationId,
          category: 'franchise-logo',
          contentType: { startsWith: 'image/' },
        },
        select: { id: true },
      });
      if (!file)
        throw AppException.validation([
          {
            field: 'logoFileId',
            messages: ['Файл не найден в организации, не является логотипом или не изображение'],
          },
        ]);
    }
    const data: Prisma.FranchiseProfileUncheckedUpdateInput = {};
    const set = <K extends keyof ProfileUpdateDto>(k: K, v: unknown) => {
      if (dto[k] !== undefined) (data as Record<string, unknown>)[k as string] = v;
    };
    set('legalForm', dto.legalForm);
    set('legalName', dto.legalName);
    set('bin', dto.bin);
    set('city', dto.city);
    set('address', dto.address);
    set('phone', dto.phone);
    set('workingHours', dto.workingHours);
    set('contractNumber', dto.contractNumber);
    set('contractDate', dateOnly(dto.contractDate));
    set('territory', dto.territory);
    set('exclusiveZone', dto.exclusiveZone);
    set('responsibleAdminUserId', dto.responsibleAdminUserId);
    set('logoFileId', dto.logoFileId);
    const json = (v: unknown) => (v === null ? Prisma.DbNull : (v as Prisma.InputJsonValue));
    if (dto.bank !== undefined) data.bankDetails = json(dto.bank);
    if (dto.licenses !== undefined) data.licenseInfo = json(dto.licenses);
    if (dto.head !== undefined) data.head = json(dto.head);
    if (dto.contacts !== undefined)
      data.contacts = dto.contacts as unknown as Prisma.InputJsonValue;
    data.updatedById = user.id;

    try {
      await this.prisma.$transaction(async (tx: Tx) => {
        const after = await tx.franchiseProfile.update({ where: { organizationId }, data });
        if (dto.legalName && dto.legalName !== before.legalName)
          await tx.organization.update({
            where: { id: organizationId },
            data: { name: dto.legalName },
          });
        const changed = Object.keys(dto).filter(
          (k) => (dto as Record<string, unknown>)[k] !== undefined,
        );
        const pick = (r: Record<string, unknown>) =>
          Object.fromEntries(
            AUDIT_VALUE_FIELDS.filter((f) => changed.includes(f)).map((f) => [f, r[f] ?? null]),
          );
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'franchise.profile.updated',
            entityType: 'FranchiseProfile',
            entityId: organizationId,
            organizationId,
            before: { ...pick(before as unknown as Record<string, unknown>), changedFields: null },
            after: { ...pick(after as unknown as Record<string, unknown>), changedFields: changed },
            client,
          },
          tx,
        );
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw AppException.conflict('Организация с таким БИН уже подключена');
      throw e;
    }
    return this.get(ctx, organizationId);
  }

  /** Ответственный администратор — пользователь с действующим доступом в этой организации. */
  private async assertResponsible(organizationId: string, userId: string) {
    const found = await this.prisma.accessAssignment.findFirst({
      where: { userId, organizationId, ...activeAssignmentWhere(new Date()) },
      select: { id: true },
    });
    if (!found)
      throw AppException.validation([
        {
          field: 'responsibleAdminUserId',
          messages: ['У пользователя нет действующего доступа в организации'],
        },
      ]);
  }

  /**
   * Смена статуса Активен/Приостановлен/Архив (ТЗ 2.5.13) — только область «Сеть», причина обязательна,
   * история неизменяема. Влияние на вход/доступ ТЗ не определяет (Q-FR-06) — не реализовано.
   */
  async changeStatus(
    ctx: AccessContext,
    user: RequestUser,
    organizationId: string,
    dto: StatusChangeDto,
    client: ClientInfo,
  ) {
    assertNetworkScope(ctx, P.FRANCHISE_STATUS_MANAGE);
    const current = await this.prisma.franchiseProfile.findUnique({ where: { organizationId } });
    if (!current) throw AppException.notFound('Франчайзи не найден');
    if (current.status === dto.status)
      throw AppException.badRequest('Франчайзи уже в этом статусе');
    try {
      await this.prisma.$transaction(async (tx: Tx) => {
        const res = await tx.franchiseProfile.updateMany({
          where: { organizationId, status: current.status },
          data: { status: dto.status, updatedById: user.id },
        });
        if (res.count === 0) throw AppException.conflict('Статус уже изменён другим запросом');
        await tx.franchiseStatusHistory.create({
          data: {
            organizationId,
            fromStatus: current.status,
            toStatus: dto.status,
            reason: dto.reason,
            changedById: user.id,
          },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'franchise.status.changed',
            entityType: 'FranchiseProfile',
            entityId: organizationId,
            organizationId,
            before: { status: current.status },
            after: { status: dto.status, reason: dto.reason },
            client,
          },
          tx,
        );
      });
    } catch (e) {
      // Возврат из архива, когда БИН занят другим активным франчайзи (частичный уникальный индекс).
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw AppException.conflict('БИН уже используется действующим франчайзи');
      throw e;
    }
    return this.get(ctx, organizationId);
  }

  async statusHistory(
    ctx: AccessContext,
    organizationId: string,
  ): Promise<FranchiseStatusHistoryView[]> {
    await this.profileFor(ctx, organizationId);
    const rows = await this.prisma.franchiseStatusHistory.findMany({
      where: { organizationId },
      orderBy: { changedAt: 'desc' },
      include: { changedBy: { select: { fullName: true } } },
    });
    return rows.map((r) => ({
      id: r.id,
      fromStatus: r.fromStatus,
      toStatus: r.toStatus,
      reason: r.reason,
      changedById: r.changedById,
      changedByName: r.changedBy?.fullName ?? null,
      changedAt: r.changedAt.toISOString(),
    }));
  }

  // ---- логотип (ТЗ 2.5.13, шапка) -----------------------------------------------------------------

  /** Загрузка логотипа: только изображение (JPEG/PNG/WebP), приватный файл организации-владельца. */
  async uploadLogo(
    ctx: AccessContext,
    user: RequestUser,
    organizationId: string,
    file: UploadedFileLike | undefined,
    client: ClientInfo,
  ) {
    const profile = await this.profileFor(ctx, organizationId, P.FRANCHISE_PROFILE_MANAGE);
    const detected = assertUpload(file, ['image/jpeg', 'image/png', 'image/webp']);
    const f = file as UploadedFileLike;
    const processed = await this.images.process(f.buffer, detected, 'photo');
    const key = this.storage.buildObjectKey({ organizationId, category: 'franchise-logo' });
    await this.storage.putObject(key, processed.buffer, processed.mime);
    let oldKey: string | null = null;
    try {
      await this.prisma.$transaction(async (tx: Tx) => {
        const stored = await tx.storedFile.create({
          data: {
            organizationId,
            storageKey: key,
            originalName: sanitizeFileName(f.originalname, `logo-${randomUUID()}`),
            contentType: processed.mime,
            sizeBytes: processed.buffer.length,
            checksumSha256: createHash('sha256').update(processed.buffer).digest('hex'),
            category: 'franchise-logo',
            uploadedById: user.id,
          },
        });
        await tx.franchiseProfile.update({
          where: { organizationId },
          data: { logoFileId: stored.id, updatedById: user.id },
        });
        // Прежний логотип удаляется только если он загружен этим способом (чужие файлы организации не трогаем).
        if (profile.logoFileId) {
          const old = await tx.storedFile.findUnique({ where: { id: profile.logoFileId } });
          if (old && old.category === 'franchise-logo') {
            await tx.storedFile.delete({ where: { id: old.id } });
            oldKey = old.storageKey;
          }
        }
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'franchise.profile.logo_changed',
            entityType: 'FranchiseProfile',
            entityId: organizationId,
            organizationId,
            data: { fileId: stored.id },
            client,
          },
          tx,
        );
      });
    } catch (e) {
      await this.storage.deleteObject(key).catch(() => undefined);
      throw e;
    }
    if (oldKey) await this.storage.deleteObject(oldKey).catch(() => undefined);
    return this.get(ctx, organizationId);
  }

  /** Отдача логотипа: только через API при праве чтения карточки; чужая организация — 404. */
  async downloadLogo(ctx: AccessContext, organizationId: string) {
    const profile = await this.profileFor(ctx, organizationId);
    if (!profile.logoFileId) throw AppException.notFound('Логотип не загружен');
    const file = await this.prisma.storedFile.findFirst({
      where: { id: profile.logoFileId, organizationId },
    });
    if (!file) throw AppException.notFound('Логотип не загружен');
    const { stream } = await this.storage.getObjectStream(file.storageKey);
    return { stream, contentType: file.contentType, fileName: file.originalName };
  }

  /** Кандидаты на «ответственного администратора»: пользователи с действующим доступом в организации. */
  async responsibleCandidates(
    ctx: AccessContext,
    organizationId: string,
  ): Promise<FranchiseResponsibleCandidateView[]> {
    // Список нужен и карточке (profile.manage), и путям запуска/отчётности (launch.manage, reports.submit):
    // достаточно любого из прав в области именно этой организации (изоляция сохраняется, чужая — 404).
    const allowed = CANDIDATE_PERMISSIONS.some((p) => ctx.canAccess(p, { organizationId }));
    if (!allowed) throw AppException.notFound('Франчайзи не найден');
    if (
      !(await this.prisma.franchiseProfile.findUnique({
        where: { organizationId },
        select: { organizationId: true },
      }))
    )
      throw AppException.notFound('Франчайзи не найден');
    const users = await this.prisma.user.findMany({
      where: {
        status: 'ACTIVE',
        assignments: { some: { organizationId, ...activeAssignmentWhere(new Date()) } },
      },
      orderBy: { fullName: 'asc' },
      select: { id: true, fullName: true },
    });
    return users.map((u) => ({ userId: u.id, fullName: u.fullName }));
  }
}
