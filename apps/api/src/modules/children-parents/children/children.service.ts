import { myChildWhere, myCoachIds } from '../../tasks/accounting-scope.js';
import { createHash, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  CHILD_ARCHIVABLE_STATUSES,
  CHILD_MANUAL_STATUS_TRANSITIONS,
  CHILD_RESTORE_STATUS,
  PERMISSIONS,
  type ChildDetail,
  type ChildListItem,
  type ChildStatus,
  type ConflictCandidate,
  type Paginated,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AuditService } from '../../audit/audit.service.js';
import { ImageProcessingService } from '../../storage/image-processing.service.js';
import { StorageService } from '../../storage/storage.service.js';
import { ParentsService } from '../parents/parents.service.js';
import { ParentChildRelationsService } from '../relations/parent-child-relations.service.js';
import { ChildrenAccessPolicy, type ChildScopeInfo } from '../shared/access.policy.js';
import {
  assertUpload,
  sanitizeFileName,
  type UploadedFileLike,
} from '../shared/file-validation.js';
import { isValidIin } from '../shared/iin.js';
import { ChildIntegrationsRegistry } from '../shared/child-integrations.registry.js';
import { medicalStatusWhere } from '../shared/medical.js';
import { childIntegrationsNotConnected } from '../shared/integrations.js';
import {
  birthDateRangeForAge,
  buildSearchName,
  cleanName,
  cleanOptional,
  dateOnly,
  fullName,
  normalizeSearch,
  parseDateOnly,
  phoneSearchDigits,
  todayIso,
} from '../shared/normalize.js';
import { PiiCryptoService } from '../shared/pii-crypto.service.js';
import { isRealDate } from '../shared/validation.js';
import { toChildListItem, toParentLink } from './children.mapper.js';
import { ChildrenRepository, type ChildListRow } from './children.repository.js';
import type {
  ArchiveChildDto,
  ChangeStatusDto,
  ChildListQueryDto,
  CreateChildDto,
  UpdateChildDto,
  MedicalFilter,
} from './dto/child.dto.js';

type Tx = Prisma.TransactionClient;

const MIN_BIRTH_DATE = '1990-01-01';
/** Предел списка id детей из совпадений по родителям (больше — исходное EXISTS-условие). */
/** Казахстанский формат телефона после нормализации (К1). */
const KZ_PHONE = /^\+7\d{10}$/;
const SEARCH_ID_LIST_LIMIT = 2000;

type Snapshot = NonNullable<Awaited<ReturnType<ChildrenRepository['findSnapshot']>>>;

/** Снимок для аудита. ИИН отражается только признаком (ключ `iin` дополнительно маскируется). */
function auditSnapshot(s: Snapshot) {
  return {
    lastName: s.lastName,
    firstName: s.firstName,
    middleName: s.middleName,
    birthDate: dateOnly(s.birthDate),
    status: s.status,
    notes: s.notes,
    iin: s.iinHash ? 'указан' : null,
  };
}

/** Дополнение создания карточки: действие в той же транзакции (интеграция Битрикс24, Б2). */
export interface CreateChildOptions {
  inTransaction?: (
    tx: Tx,
    created: { childId: string; parentId: string | null; organizationId: string; branchId: string },
  ) => Promise<void>;
}

@Injectable()
export class ChildrenService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: ChildrenRepository,
    private readonly policy: ChildrenAccessPolicy,
    private readonly crypto: PiiCryptoService,
    private readonly parents: ParentsService,
    private readonly relations: ParentChildRelationsService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
    private readonly images: ImageProcessingService,
    private readonly integrations: ChildIntegrationsRegistry,
  ) {}

  // ---------------------------------------------------------------------------
  // Реестр
  // ---------------------------------------------------------------------------

  async list(ctx: AccessContext, query: ChildListQueryDto): Promise<Paginated<ChildListItem>> {
    const empty = {
      items: [],
      meta: { page: query.page, pageSize: query.pageSize, total: 0, totalPages: 0 },
    };
    const scopeWhere = this.policy.childScopeWhere(ctx, PERMISSIONS.CHILDREN_READ);
    if (!scopeWhere) return empty;
    const today = todayIso();

    const and: Prisma.ChildWhereInput[] = [scopeWhere];
    and.push(query.status ? { status: query.status } : { status: { not: 'ARCHIVED' } });
    if (query.branchId) and.push({ branches: { some: { branchId: query.branchId } } });
    if (query.ageFrom !== undefined || query.ageTo !== undefined) {
      if (query.ageFrom !== undefined && query.ageTo !== undefined && query.ageFrom > query.ageTo) {
        throw AppException.validation([
          { field: 'ageFrom', messages: ['«Возраст от» больше «Возраст до»'] },
        ]);
      }
      and.push({ birthDate: birthDateRangeForAge(today, query.ageFrom, query.ageTo) });
    }
    if (query.medical) and.push(this.medicalWhere(query.medical, today));
    // ТЗ 2.1.25: ребёнок виден в рабочем списке с момента записи на пробное, до его проведения.
    if (query.trial)
      and.push({
        trialBookings: {
          some: {
            status: query.trial === 'UPCOMING' ? 'BOOKED' : { not: 'CANCELLED' },
            ...(query.trial === 'UPCOMING' ? { lesson: { endsAt: { gt: new Date() } } } : {}),
            ...(query.branchId ? { branchId: query.branchId } : {}),
          },
        },
      });
    // Д4: «Не записаны» — статус «Пробное», но нет действующей записи на пробное. Статусы не меняются.
    if (query.trialWithoutBooking)
      and.push({ status: 'TRIAL' }, { trialBookings: { none: { status: 'BOOKED' } } });
    // У1: «мои» — дети моих тренеров по закреплениям отдела учёта (только сужение, область прав в scopeWhere).
    if (query.mine) and.push(myChildWhere(await myCoachIds(this.prisma, ctx.userId)));
    if (query.workStatusId)
      and.push({ id: { in: await this.repository.childIdsWithWorkStatus(query.workStatusId) } });
    if (query.responsibleAdminId)
      and.push(this.responsibleAdminWhere(ctx, query.responsibleAdminId, query.branchId));
    if (query.search) and.push(...(await this.searchWhere(ctx, query.search)));
    // ТЗ 2.1.1: фильтр «Задолженность» — по реальным начислениям модуля «Финансы».
    if (query.debt) {
      const ids = await this.integrations.finance?.debtorIds(ctx);
      if (!ids) return empty;
      and.push({ id: { in: ids } });
    }

    const direction = query.sortOrder;
    const orderBy: Prisma.ChildOrderByWithRelationInput[] = [
      query.sortBy === 'name'
        ? { searchName: direction }
        : query.sortBy === 'birthDate'
          ? { birthDate: direction }
          : query.sortBy === 'code'
            ? { code: direction }
            : query.sortBy === 'status'
              ? { status: direction }
              : { createdAt: direction },
      { id: 'asc' },
    ];

    const { total, rows } = await this.repository.findPage(
      { AND: and },
      orderBy,
      (query.page - 1) * query.pageSize,
      query.pageSize,
    );
    const current = await this.repository.currentWorkStatuses(rows.map((r) => r.id));
    return {
      items: await this.integrations.enrich(
        ctx,
        rows.map((row) => ({
          ...this.toListItem(ctx, row, today),
          workStatus: current.get(row.id) ?? null,
        })),
      ),
      meta: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.ceil(total / query.pageSize),
      },
    };
  }

  private toListItem(ctx: AccessContext, row: ChildListRow, today: string): ChildListItem {
    const scope = {
      id: row.id,
      organizationId: row.organizationId,
      branchIds: row.branches.map((b) => b.branch.id),
    };
    return toChildListItem(
      row,
      today,
      this.policy.canAccessChild(ctx, PERMISSIONS.PARENTS_CONTACTS_READ, scope),
    );
  }

  /**
   * Дети с текущим (без даты окончания) закреплением за администратором (ТЗ 2.4.1). Закрепление
   * учитывается только в филиалах/организациях области `children.read`: закрепление в чужом филиале
   * не раскрывается и не расширяет выборку (область реестра задаётся `childScopeWhere`).
   */
  private responsibleAdminWhere(
    ctx: AccessContext,
    userId: string,
    branchId: string | undefined,
  ): Prisma.ChildWhereInput {
    const where: Prisma.ChildResponsibleAdminWhereInput = {
      userId,
      validTo: null,
      ...(branchId ? { branchId } : {}),
    };
    const scope = ctx.scopeFilter(PERMISSIONS.CHILDREN_READ);
    if (scope.kind === 'scoped') {
      const or: Prisma.ChildResponsibleAdminWhereInput[] = [];
      if (scope.organizationIds.length) or.push({ organizationId: { in: scope.organizationIds } });
      if (scope.branchIds.length) or.push({ branchId: { in: scope.branchIds } });
      where.OR = or;
    }
    return { responsibleAdmins: { some: where } };
  }

  /**
   * Поиск: каждое слово должно встретиться в ФИО ребёнка, коде, ФИО родителя или (при праве на
   * контакты) в телефоне родителя. ИИН через этот параметр не ищется — он не должен попадать в URL.
   */
  private async searchWhere(ctx: AccessContext, search: string): Promise<Prisma.ChildWhereInput[]> {
    const contactsScope = this.policy.childScopeWhere(ctx, PERMISSIONS.PARENTS_CONTACTS_READ);
    const tokens = normalizeSearch(search).split(' ').filter(Boolean).slice(0, 5);
    return Promise.all(
      tokens.map(async (token) => {
        // Совпадение по родителю: список id детей (индексный поиск) либо, если совпадений слишком
        // много, исходное условие «есть родитель с таким ФИО» — результат один и тот же.
        const byName: Prisma.ParentWhereInput = { searchName: { contains: token } };
        const nameIds = await this.repository.childIdsByParent(byName, SEARCH_ID_LIST_LIMIT);
        const or: Prisma.ChildWhereInput[] = [
          { searchName: { contains: token } },
          { code: { contains: token.toUpperCase() } },
          nameIds ? { id: { in: nameIds } } : { parents: { some: { parent: byName } } },
        ];
        const digits = phoneSearchDigits(token);
        if (digits && /^\d+$/.test(token.replace(/[+\-()]/g, '')) && contactsScope) {
          const byPhone: Prisma.ParentWhereInput = {
            OR: [{ phone: { contains: digits } }, { whatsappPhone: { contains: digits } }],
          };
          const phoneIds = await this.repository.childIdsByParent(byPhone, SEARCH_ID_LIST_LIMIT);
          or.push({
            AND: [
              contactsScope,
              phoneIds ? { id: { in: phoneIds } } : { parents: { some: { parent: byPhone } } },
            ],
          });
        }
        return { OR: or };
      }),
    );
  }

  private medicalWhere(medical: MedicalFilter, today: string): Prisma.ChildWhereInput {
    if (medical === 'HAS_CLEARANCE')
      return { OR: [medicalStatusWhere('CLEARED', today), medicalStatusWhere('EXPIRING', today)] };
    return medicalStatusWhere(medical, today);
  }

  // ---------------------------------------------------------------------------
  // Карточка
  // ---------------------------------------------------------------------------

  async get(ctx: AccessContext, id: string): Promise<ChildDetail> {
    const scope = await this.policy.assertChild(ctx, id);
    const row = await this.repository.findDetail(id);
    if (!row) throw AppException.notFound('Ребёнок не найден');
    const today = todayIso();
    const abilities = this.policy.childAbilities(ctx, scope);
    const base = toChildListItem(row, today, abilities.readParentContacts);
    const detail: ChildDetail = {
      id: base.id,
      code: base.code,
      lastName: base.lastName,
      firstName: base.firstName,
      middleName: base.middleName,
      fullName: base.fullName,
      birthDate: base.birthDate,
      age: base.age,
      status: base.status,
      hasIin: base.hasIin,
      branches: base.branches,
      parentsCount: base.parentsCount,
      medical: base.medical,
      workStatus: (await this.repository.currentWorkStatuses([row.id])).get(row.id) ?? null,
      organization: row.organization,
      notes: row.notes,
      hasPhoto: row.photoFileId !== null,
      parents: row.parents.map((relation) => toParentLink(relation, abilities.readParentContacts)),
      integrations: childIntegrationsNotConnected(),
      allowedStatusTransitions: abilities.changeStatus
        ? [...CHILD_MANUAL_STATUS_TRANSITIONS[row.status]]
        : [],
      abilities,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      archivedAt: row.archivedAt?.toISOString() ?? null,
    };
    const [enriched] = await this.integrations.enrich(ctx, [detail]);
    return enriched as ChildDetail;
  }

  // ---------------------------------------------------------------------------
  // Создание
  // ---------------------------------------------------------------------------

  async create(
    ctx: AccessContext,
    user: RequestUser,
    dto: CreateChildDto,
    client: ClientInfo,
    options: CreateChildOptions = {},
  ): Promise<ChildDetail> {
    if (dto.existingParent && dto.newParent) {
      throw AppException.validation([
        {
          field: 'parent',
          messages: ['Укажите либо существующего, либо нового родителя'],
        },
      ]);
    }
    const branch = await this.policy.resolveBranch(ctx, dto.branchId, PERMISSIONS.CHILDREN_CREATE);
    const organizationId = branch.organizationId;
    // Доработки 17.12.2026, К1: карточка без родителя не создаётся («добавить позже» убрано).
    if (!dto.existingParent && !dto.newParent) {
      throw AppException.validation([
        {
          field: 'parent',
          messages: ['Укажите родителя: выберите существующего или введите ФИО и телефон'],
        },
      ]);
    }
    const lastName = cleanName(dto.lastName);
    const firstName = cleanName(dto.firstName);
    const middleName = cleanOptional(dto.middleName);
    const birthDate = this.validateBirthDate(dto.birthDate);
    const iin = dto.iin
      ? this.prepareIin(ctx, dto.iin, { organizationId, branchIds: [branch.id] })
      : null;

    // Существующий родитель должен быть доступен пользователю и принадлежать той же организации.
    const existingParent = dto.existingParent
      ? await this.policy.assertParent(ctx, dto.existingParent.parentId)
      : null;
    if (existingParent && existingParent.organizationId !== organizationId) {
      throw AppException.badRequest('Родитель относится к другой организации');
    }
    if (
      dto.newParent &&
      !ctx.canAccess(PERMISSIONS.PARENTS_CREATE, { organizationId, branchId: branch.id })
    ) {
      throw AppException.forbidden('Нет права на создание родителя');
    }
    const newParentData = dto.newParent ? this.parents.normalize(dto.newParent.parent) : null;
    // К1: телефон нового родителя — только +7XXXXXXXXXX (8 701… и 701… нормализуются в +7701…).
    if (newParentData && !KZ_PHONE.test(newParentData.phone)) {
      throw AppException.validation([
        { field: 'phone', messages: ['Телефон родителя — в формате +7XXXXXXXXXX'] },
      ]);
    }

    // Дубли: ИИН — строгая уникальность в организации; ФИО + дата рождения — предупреждение.
    if (iin) await this.assertIinUnique(ctx, organizationId, iin.hash);
    if (!dto.confirmDuplicate) {
      const candidates = await this.possibleDuplicates(
        ctx,
        organizationId,
        lastName,
        firstName,
        birthDate,
      );
      if (candidates.length) {
        throw AppException.possibleDuplicate(
          'Найден ребёнок с такими же ФИО и датой рождения. Откройте существующую карточку или подтвердите создание.',
          candidates,
        );
      }
    }
    if (newParentData && !dto.newParent?.confirmDuplicate) {
      const parentDuplicates = await this.parents.findPhoneDuplicates(ctx, organizationId, [
        newParentData.phone,
      ]);
      if (parentDuplicates.length) {
        throw AppException.possibleDuplicate(
          'Родитель с таким телефоном уже есть. Выберите существующего родителя или подтвердите создание нового.',
          parentDuplicates.map((c) => ({ ...c, description: `Родитель · ${c.description ?? ''}` })),
        );
      }
    }

    const childId = await this.prisma.$transaction(async (tx) => {
      let linkedParentId: string | null = existingParent?.id ?? null;
      const child = await tx.child.create({
        data: {
          organizationId,
          lastName,
          firstName,
          middleName,
          birthDate,
          status: dto.status,
          notes: cleanOptional(dto.notes),
          searchName: buildSearchName(lastName, firstName, middleName),
          iinEncrypted: iin?.encrypted ?? null,
          iinHash: iin?.hash ?? null,
          iinKeyVersion: iin?.keyVersion ?? null,
          createdById: user.id,
          updatedById: user.id,
        },
      });
      await tx.childBranch.create({
        data: { childId: child.id, branchId: branch.id, organizationId, createdById: user.id },
      });
      await tx.childStatusHistory.create({
        data: {
          childId: child.id,
          previousStatus: null,
          newStatus: dto.status,
          reason: 'Создание карточки',
          changedById: user.id,
        },
      });
      const scope: ChildScopeInfo = { id: child.id, organizationId, branchIds: [branch.id] };
      const snapshot = await this.repository.findSnapshot(child.id, tx);
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'child.created',
          entityType: 'Child',
          entityId: child.id,
          organizationId,
          branchId: branch.id,
          before: null,
          after: { ...auditSnapshot(snapshot as Snapshot), branch: branch.name },
          client,
        },
        tx,
      );

      if (existingParent && dto.existingParent) {
        await this.relations.linkInTx(tx, {
          child: scope,
          parent: existingParent,
          attributes: dto.existingParent,
          user,
          client,
        });
      }
      if (newParentData && dto.newParent) {
        const parent = await this.parents.createInTx(
          tx,
          newParentData,
          organizationId,
          branch.id,
          user,
          client,
        );
        await this.relations.linkInTx(tx, {
          child: scope,
          parent,
          attributes: dto.newParent,
          user,
          client,
        });
        linkedParentId = parent.id;
      }
      const comment = cleanOptional(dto.comment);
      if (comment) {
        await tx.childComment.create({
          data: { childId: child.id, authorId: user.id, text: comment },
        });
      }
      // Б2: внешняя запись (связь с CRM, журнал) — в той же транзакции, что и карточка.
      await options.inTransaction?.(tx, {
        childId: child.id,
        parentId: linkedParentId,
        organizationId,
        branchId: branch.id,
      });
      return child.id;
    });

    return this.get(ctx, childId);
  }

  private validateBirthDate(value: string): Date {
    if (!isRealDate(value))
      throw AppException.validation([{ field: 'birthDate', messages: ['Некорректная дата'] }]);
    if (value > todayIso()) {
      throw AppException.validation([
        { field: 'birthDate', messages: ['Дата рождения не может быть в будущем'] },
      ]);
    }
    if (value < MIN_BIRTH_DATE) {
      throw AppException.validation([
        { field: 'birthDate', messages: ['Дата рождения слишком ранняя'] },
      ]);
    }
    return parseDateOnly(value);
  }

  /** Установка ИИН требует children.iin.read (иначе уникальность ИИН становится оракулом поиска). */
  private prepareIin(
    ctx: AccessContext,
    iin: string,
    scope: { organizationId: string; branchIds: string[] },
  ) {
    if (!ctx.canAccessAny(PERMISSIONS.CHILDREN_IIN_READ, scope.organizationId, scope.branchIds)) {
      throw AppException.forbidden('Указание ИИН требует права children.iin.read');
    }
    if (!isValidIin(iin)) {
      throw AppException.validation([
        { field: 'iin', messages: ['Некорректный ИИН (не совпадает контрольная цифра)'] },
      ]);
    }
    const encrypted = this.crypto.encryptIin(iin);
    return {
      encrypted: encrypted.ciphertext,
      keyVersion: encrypted.keyVersion,
      hash: this.crypto.hashIin(iin),
    };
  }

  private async assertIinUnique(
    ctx: AccessContext,
    organizationId: string,
    hash: string,
    exceptChildId?: string,
  ) {
    const existing = await this.repository.findByIinHash(organizationId, hash);
    if (!existing || existing.id === exceptChildId) return;
    const visible = this.policy.canAccessChild(ctx, PERMISSIONS.CHILDREN_READ, {
      id: existing.id,
      organizationId,
      branchIds: existing.branches.map((b) => b.branchId),
    });
    // К2: дубль ИИН (в том числе архивной карточки — hash сохраняется) — второй карточки не создаём;
    // видимому пользователю возвращается ссылка на существующую карточку (id).
    const archived = existing.status === 'ARCHIVED';
    throw AppException.conflict(
      visible
        ? `Ребёнок с таким ИИН уже зарегистрирован${archived ? ' (карточка в архиве — восстановите её)' : ''}`
        : 'Ребёнок с таким ИИН уже зарегистрирован в организации. Обратитесь к администратору.',
      visible
        ? [
            {
              id: existing.id,
              label: fullName(existing),
              description: `${existing.code}${archived ? ' · в архиве' : ''}`,
            },
          ]
        : undefined,
    );
  }

  /** Кандидаты-дубли только из области пользователя: чужие карточки не раскрываются. */
  private async possibleDuplicates(
    ctx: AccessContext,
    organizationId: string,
    lastName: string,
    firstName: string,
    birthDate: Date,
    exceptChildId?: string,
  ): Promise<ConflictCandidate[]> {
    const rows = await this.repository.findNameBirthMatches(
      organizationId,
      lastName,
      firstName,
      birthDate,
    );
    return rows
      .filter((row) => row.id !== exceptChildId)
      .filter((row) =>
        this.policy.canAccessChild(ctx, PERMISSIONS.CHILDREN_READ, {
          id: row.id,
          organizationId: row.organizationId,
          branchIds: row.branches.map((b) => b.branchId),
        }),
      )
      .map((row) => ({
        id: row.id,
        label: fullName(row),
        description: `${row.code} · ${dateOnly(row.birthDate)}`,
      }));
  }

  // ---------------------------------------------------------------------------
  // Изменение
  // ---------------------------------------------------------------------------

  async update(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: UpdateChildDto,
    client: ClientInfo,
  ): Promise<ChildDetail> {
    const scope = await this.policy.assertChild(ctx, id, PERMISSIONS.CHILDREN_UPDATE);
    const before = await this.repository.findSnapshot(id);
    if (!before) throw AppException.notFound('Ребёнок не найден');
    if (before.status === 'ARCHIVED')
      throw AppException.badRequest('Архивную карточку нельзя изменить. Сначала восстановите её.');

    const data: Prisma.ChildUpdateInput = { updatedBy: { connect: { id: user.id } } };
    const lastName = dto.lastName !== undefined ? cleanName(dto.lastName) : before.lastName;
    const firstName = dto.firstName !== undefined ? cleanName(dto.firstName) : before.firstName;
    const middleName =
      dto.middleName !== undefined ? cleanOptional(dto.middleName) : before.middleName;
    if (dto.lastName !== undefined) data.lastName = lastName;
    if (dto.firstName !== undefined) data.firstName = firstName;
    if (dto.middleName !== undefined) data.middleName = middleName;
    data.searchName = buildSearchName(lastName, firstName, middleName);
    if (dto.birthDate !== undefined) data.birthDate = this.validateBirthDate(dto.birthDate);
    if (dto.notes !== undefined) data.notes = cleanOptional(dto.notes);

    if (dto.iin && dto.clearIin)
      throw AppException.badRequest('Нельзя одновременно задать и удалить ИИН');
    if (dto.iin) {
      const iin = this.prepareIin(ctx, dto.iin, scope);
      await this.assertIinUnique(ctx, scope.organizationId, iin.hash, id);
      Object.assign(data, {
        iinEncrypted: iin.encrypted,
        iinHash: iin.hash,
        iinKeyVersion: iin.keyVersion,
      });
    } else if (dto.clearIin) {
      if (!this.policy.canAccessChild(ctx, PERMISSIONS.CHILDREN_IIN_READ, scope)) {
        throw AppException.forbidden('Удаление ИИН требует права children.iin.read');
      }
      Object.assign(data, { iinEncrypted: null, iinHash: null, iinKeyVersion: null });
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.child.update({ where: { id }, data });
      const after = await this.repository.findSnapshot(id, tx);
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'child.updated',
          entityType: 'Child',
          entityId: id,
          organizationId: scope.organizationId,
          branchId: scope.branchIds[0] ?? null,
          before: auditSnapshot(before),
          after: {
            ...auditSnapshot(after as Snapshot),
            ...(dto.iin && before.iinHash ? { iin: 'изменён' } : {}),
          },
          client,
        },
        tx,
      );
    });
    return this.get(ctx, id);
  }

  // ---------------------------------------------------------------------------
  // Статусы (ТЗ 2.1.9). Автоматические переходы — в модуле «Зачисление и услуги».
  // ---------------------------------------------------------------------------

  async changeStatus(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: ChangeStatusDto,
    client: ClientInfo,
  ): Promise<ChildDetail> {
    const scope = await this.policy.assertChild(ctx, id, PERMISSIONS.CHILDREN_UPDATE);
    const current = await this.repository.findSnapshot(id);
    if (!current) throw AppException.notFound('Ребёнок не найден');
    const allowed = CHILD_MANUAL_STATUS_TRANSITIONS[current.status];
    if (!allowed.includes(dto.status)) {
      throw AppException.badRequest(
        dto.status === 'ARCHIVED' || current.status === 'ARCHIVED'
          ? 'Для архивации и восстановления используйте отдельные действия'
          : 'Такой переход статуса выполняется только операциями зачисления/отчисления (модуль «Зачисление и услуги»)',
      );
    }
    await this.applyStatus(
      scope,
      current.status,
      dto.status,
      dto.reason.trim(),
      user,
      client,
      'child.status_changed',
    );
    return this.get(ctx, id);
  }

  async archive(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: ArchiveChildDto,
    client: ClientInfo,
  ): Promise<ChildDetail> {
    const scope = await this.policy.assertChild(ctx, id, PERMISSIONS.CHILDREN_ARCHIVE);
    const current = await this.repository.findSnapshot(id);
    if (!current) throw AppException.notFound('Ребёнок не найден');
    if (current.status === 'ARCHIVED') throw AppException.conflict('Карточка уже в архиве');
    if (!CHILD_ARCHIVABLE_STATUSES.includes(current.status)) {
      throw AppException.badRequest(
        'Действующего клиента нельзя перевести в архив: сначала выполните отчисление (модуль «Зачисление и услуги»)',
      );
    }
    await this.applyStatus(
      scope,
      current.status,
      'ARCHIVED',
      dto.reason.trim(),
      user,
      client,
      'child.archived',
    );
    return this.get(ctx, id);
  }

  async restore(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: ArchiveChildDto,
    client: ClientInfo,
  ): Promise<ChildDetail> {
    const scope = await this.policy.assertChild(ctx, id, PERMISSIONS.CHILDREN_ARCHIVE);
    const current = await this.repository.findSnapshot(id);
    if (!current) throw AppException.notFound('Ребёнок не найден');
    if (current.status !== 'ARCHIVED')
      throw AppException.conflict('Карточка не находится в архиве');
    await this.applyStatus(
      scope,
      current.status,
      CHILD_RESTORE_STATUS,
      dto.reason.trim(),
      user,
      client,
      'child.restored',
    );
    return this.get(ctx, id);
  }

  /** Единственная точка изменения статуса: запись, история статусов и аудит в одной транзакции. */
  private async applyStatus(
    scope: ChildScopeInfo,
    from: ChildStatus,
    to: ChildStatus,
    reason: string,
    user: RequestUser,
    client: ClientInfo,
    action: string,
  ) {
    await this.prisma.$transaction(async (tx: Tx) => {
      const updated = await tx.child.updateMany({
        where: { id: scope.id, status: from },
        data: {
          status: to,
          archivedAt: to === 'ARCHIVED' ? new Date() : null,
          updatedById: user.id,
        },
      });
      // Защита от гонки: статус изменился параллельно.
      if (updated.count !== 1)
        throw AppException.conflict('Статус ребёнка изменился. Обновите карточку.');
      await tx.childStatusHistory.create({
        data: {
          childId: scope.id,
          previousStatus: from,
          newStatus: to,
          reason,
          changedById: user.id,
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action,
          entityType: 'Child',
          entityId: scope.id,
          organizationId: scope.organizationId,
          branchId: scope.branchIds[0] ?? null,
          data: { status: { from, to }, reason },
          client,
        },
        tx,
      );
    });
  }

  async statusHistory(ctx: AccessContext, id: string) {
    await this.policy.assertChild(ctx, id, PERMISSIONS.CHILDREN_HISTORY_READ);
    const rows = await this.prisma.childStatusHistory.findMany({
      where: { childId: id },
      orderBy: { changedAt: 'desc' },
      select: {
        id: true,
        previousStatus: true,
        newStatus: true,
        reason: true,
        changedAt: true,
        changedBy: { select: { id: true, fullName: true } },
      },
    });
    return rows.map((row) => ({ ...row, changedAt: row.changedAt.toISOString() }));
  }

  // ---------------------------------------------------------------------------
  // ИИН (ТЗ 2.1.3): только по праву, каждое обращение журналируется
  // ---------------------------------------------------------------------------

  async revealIin(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    client: ClientInfo,
  ): Promise<{ iin: string | null }> {
    const scope = await this.policy.assertChild(ctx, id, PERMISSIONS.CHILDREN_IIN_READ);
    const row = await this.repository.findSensitive(id);
    const iin =
      row?.iinEncrypted && row.iinKeyVersion
        ? this.crypto.decryptIin(row.iinEncrypted, row.iinKeyVersion)
        : null;
    await this.audit.record({
      actorUserId: user.id,
      action: 'child.iin_viewed',
      entityType: 'Child',
      entityId: id,
      organizationId: scope.organizationId,
      branchId: scope.branchIds[0] ?? null,
      data: { present: iin !== null },
      client,
    });
    return { iin };
  }

  async searchByIin(
    ctx: AccessContext,
    user: RequestUser,
    iin: string,
    client: ClientInfo,
  ): Promise<ChildListItem[]> {
    const searchScope = this.policy.childScopeWhere(ctx, PERMISSIONS.CHILDREN_IIN_SEARCH);
    const readScope = this.policy.childScopeWhere(ctx, PERMISSIONS.CHILDREN_READ);
    if (!searchScope || !readScope)
      throw AppException.forbidden('Поиск по ИИН требует права children.iin.search');
    const rows = isValidIin(iin)
      ? await this.repository.findMany(
          { AND: [searchScope, readScope, { iinHash: this.crypto.hashIin(iin) }] },
          10,
        )
      : [];
    await this.audit.record({
      actorUserId: user.id,
      action: 'child.iin_searched',
      entityType: 'Child',
      entityId: rows.length === 1 ? (rows[0]?.id ?? null) : null,
      data: { resultCount: rows.length },
      client,
    });
    const today = todayIso();
    return rows.map((row) => this.toListItem(ctx, row, today));
  }

  // ---------------------------------------------------------------------------
  // Фото (отдаётся через API, без публичных ссылок)
  // ---------------------------------------------------------------------------

  async uploadPhoto(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    file: UploadedFileLike | undefined,
    client: ClientInfo,
  ) {
    const scope = await this.policy.assertChild(ctx, id, PERMISSIONS.CHILDREN_UPDATE);
    const detected = assertUpload(file, ['image/jpeg', 'image/png', 'image/webp']);
    const original = file as UploadedFileLike;
    // ТЗ, раздел 3: поворот по EXIF, уменьшение до 2000 px, сжатие до 2 МБ — на сервере.
    const processed = await this.images.process(original.buffer, detected, 'photo');
    const mime = processed.mime;
    const upload = { ...original, buffer: processed.buffer, size: processed.buffer.length };
    const key = this.storage.buildObjectKey({
      organizationId: scope.organizationId,
      category: 'child-photos',
    });
    await this.storage.putObject(key, upload.buffer, mime);
    try {
      await this.prisma.$transaction(async (tx) => {
        const stored = await tx.storedFile.create({
          data: {
            organizationId: scope.organizationId,
            storageKey: key,
            originalName: sanitizeFileName(upload.originalname, `photo-${randomUUID()}`),
            contentType: mime,
            sizeBytes: upload.size,
            checksumSha256: createHash('sha256').update(upload.buffer).digest('hex'),
            category: 'child-photo',
            uploadedById: user.id,
          },
        });
        await tx.child.update({
          where: { id },
          data: { photoFileId: stored.id, updatedById: user.id },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'child.photo_updated',
            entityType: 'Child',
            entityId: id,
            organizationId: scope.organizationId,
            branchId: scope.branchIds[0] ?? null,
            data: {
              fileId: stored.id,
              sizeBytes: upload.size,
              originalBytes: processed.originalBytes,
            },
            client,
          },
          tx,
        );
      });
    } catch (error) {
      await this.storage.deleteObject(key).catch(() => undefined);
      throw error;
    }
    return { ok: true as const };
  }

  async getPhoto(ctx: AccessContext, id: string) {
    await this.policy.assertChild(ctx, id);
    const child = await this.prisma.child.findUnique({
      where: { id },
      select: { photo: { select: { storageKey: true, contentType: true } } },
    });
    if (!child?.photo) throw AppException.notFound('Фото не загружено');
    const object = await this.storage.getObjectStream(child.photo.storageKey);
    return { ...object, contentType: child.photo.contentType };
  }
}
