import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  type ConflictCandidate,
  type Paginated,
  type ParentChildLink,
  type ParentDetail,
  type ParentListItem,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AuditService } from '../../audit/audit.service.js';
import { toContacts } from '../children/children.mapper.js';
import { ChildrenAccessPolicy, type ParentScopeInfo } from '../shared/access.policy.js';
import { ChildIntegrationsRegistry } from '../shared/child-integrations.registry.js';
import { notConnected } from '../shared/integrations.js';
import {
  buildSearchName,
  cleanName,
  cleanOptional,
  dateOnly,
  fullName,
  normalizePhone,
  normalizeSearch,
  phoneSearchDigits,
} from '../shared/normalize.js';
import type {
  CreateParentDto,
  ParentFieldsDto,
  ParentListQueryDto,
  UpdateParentDto,
} from './dto/parent.dto.js';

type Tx = Prisma.TransactionClient;

export interface NormalizedParent {
  lastName: string;
  firstName: string;
  middleName: string | null;
  phone: string;
  whatsappPhone: string | null;
  email: string | null;
  notes: string | null;
  searchName: string;
}

const PARENT_LIST_SELECT = {
  id: true,
  organizationId: true,
  homeBranchId: true,
  lastName: true,
  firstName: true,
  middleName: true,
  phone: true,
  whatsappPhone: true,
  email: true,
  archivedAt: true,
  children: {
    select: {
      child: {
        select: {
          id: true,
          code: true,
          lastName: true,
          firstName: true,
          middleName: true,
          branches: { select: { branchId: true } },
        },
      },
    },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.ParentSelect;

type ParentListRow = Prisma.ParentGetPayload<{ select: typeof PARENT_LIST_SELECT }>;

function scopeOf(row: ParentListRow): ParentScopeInfo {
  return {
    id: row.id,
    organizationId: row.organizationId,
    homeBranchId: row.homeBranchId,
    childBranchIds: row.children.flatMap((rel) => rel.child.branches.map((b) => b.branchId)),
  };
}

type ContactField = 'phone' | 'whatsappPhone' | 'email';
type ParentSnapshotSource = {
  lastName: string;
  firstName: string;
  middleName: string | null;
  phone: string;
  whatsappPhone: string | null;
  email: string | null;
  notes: string | null;
};

/**
 * Снимок родителя для аудита. Значения контактов в журнал не попадают (минимизация ПДн):
 * фиксируется только «указан» / «изменён» / отсутствует.
 */
export function parentAuditSnapshot(
  p: ParentSnapshotSource,
  changedContacts: ReadonlySet<ContactField> = new Set(),
) {
  const marker = (field: ContactField) =>
    changedContacts.has(field) ? 'изменён' : p[field] ? 'указан' : null;
  return {
    lastName: p.lastName,
    firstName: p.firstName,
    middleName: p.middleName,
    phone: marker('phone'),
    whatsappPhone: marker('whatsappPhone'),
    email: marker('email'),
    notes: p.notes,
  };
}

export function changedContactFields(
  before: ParentSnapshotSource,
  after: ParentSnapshotSource,
): Set<ContactField> {
  return new Set(
    (['phone', 'whatsappPhone', 'email'] as const).filter(
      (field) => before[field] !== after[field],
    ),
  );
}

@Injectable()
export class ParentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: ChildrenAccessPolicy,
    private readonly audit: AuditService,
    private readonly integrations: ChildIntegrationsRegistry,
  ) {}

  /** Задолженность семьи — сумма долгов видимых детей из модуля «Финансы» (ТЗ 2.1.6). */
  private async withFamilyDebt<T extends ParentListItem>(
    ctx: AccessContext,
    items: T[],
  ): Promise<T[]> {
    const finance = this.integrations.finance;
    if (!finance || items.length === 0) return items;
    const ids = [...new Set(items.flatMap((p) => p.children.map((c) => c.id)))];
    const data = await finance.forChildren(ctx, ids);
    if (!data) return items;
    return items.map((p) => {
      const debt = p.children
        .reduce(
          (acc, c) => acc.add(new Prisma.Decimal(data.get(c.id)?.debt ?? '0')),
          new Prisma.Decimal(0),
        )
        .toFixed(2);
      return { ...p, familyDebt: { status: 'AVAILABLE', data: { debt } } };
    });
  }

  normalize(dto: ParentFieldsDto): NormalizedParent {
    const phone = normalizePhone(dto.phone);
    if (!phone)
      throw AppException.validation([
        { field: 'phone', messages: ['Укажите телефон в формате +7 XXX XXX XX XX'] },
      ]);
    const whatsappRaw = cleanOptional(dto.whatsappPhone);
    const whatsappPhone = whatsappRaw ? normalizePhone(whatsappRaw) : null;
    if (whatsappRaw && !whatsappPhone) {
      throw AppException.validation([
        { field: 'whatsappPhone', messages: ['Некорректный номер WhatsApp'] },
      ]);
    }
    const lastName = cleanName(dto.lastName);
    const firstName = cleanName(dto.firstName);
    const middleName = cleanOptional(dto.middleName);
    return {
      lastName,
      firstName,
      middleName,
      phone,
      whatsappPhone,
      email: cleanOptional(dto.email)?.toLowerCase() ?? null,
      notes: cleanOptional(dto.notes),
      searchName: buildSearchName(lastName, firstName, middleName),
    };
  }

  /**
   * Возможные дубли по телефону в той же организации. Автоматическое объединение не выполняется:
   * один номер может принадлежать нескольким людям. В кандидаты попадают только записи из области
   * пользователя; ФИО показывается, контакты — нет.
   */
  async findPhoneDuplicates(
    ctx: AccessContext,
    organizationId: string,
    phones: string[],
    db: Tx | PrismaService = this.prisma,
  ) {
    const scopeWhere = this.policy.parentScopeWhere(ctx, PERMISSIONS.PARENTS_READ);
    if (!scopeWhere) return [];
    const rows = await db.parent.findMany({
      where: {
        AND: [
          scopeWhere,
          { organizationId, OR: [{ phone: { in: phones } }, { whatsappPhone: { in: phones } }] },
        ],
      },
      take: 10,
      select: {
        id: true,
        lastName: true,
        firstName: true,
        middleName: true,
        _count: { select: { children: true } },
      },
    });
    return rows.map<ConflictCandidate>((row) => ({
      id: row.id,
      label: fullName(row),
      description: `Детей: ${row._count.children}`,
    }));
  }

  async createInTx(
    tx: Tx,
    data: NormalizedParent,
    organizationId: string,
    homeBranchId: string | null,
    user: RequestUser,
    client: ClientInfo,
  ) {
    const parent = await tx.parent.create({
      data: { ...data, organizationId, homeBranchId, createdById: user.id, updatedById: user.id },
    });
    await this.audit.record(
      {
        actorUserId: user.id,
        action: 'parent.created',
        entityType: 'Parent',
        entityId: parent.id,
        organizationId,
        branchId: homeBranchId,
        before: null,
        after: parentAuditSnapshot(parent),
        client,
      },
      tx,
    );
    return parent;
  }

  async create(
    ctx: AccessContext,
    user: RequestUser,
    dto: CreateParentDto,
    client: ClientInfo,
  ): Promise<ParentDetail> {
    const branch = await this.policy.resolveBranch(ctx, dto.branchId, PERMISSIONS.PARENTS_CREATE);
    const data = this.normalize(dto);
    if (!dto.confirmDuplicate) {
      const duplicates = await this.findPhoneDuplicates(ctx, branch.organizationId, [data.phone]);
      if (duplicates.length) {
        throw AppException.possibleDuplicate(
          'Найден родитель с таким же телефоном. Откройте существующую карточку или подтвердите создание новой записи.',
          duplicates,
        );
      }
    }
    const parent = await this.prisma.$transaction((tx) =>
      this.createInTx(tx, data, branch.organizationId, branch.id, user, client),
    );
    return this.get(ctx, parent.id);
  }

  async update(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: UpdateParentDto,
    client: ClientInfo,
  ): Promise<ParentDetail> {
    const scope = await this.policy.assertParent(ctx, id, PERMISSIONS.PARENTS_UPDATE);
    const current = await this.prisma.parent.findUniqueOrThrow({ where: { id } });
    const contactsTouched =
      dto.phone !== undefined || dto.whatsappPhone !== undefined || dto.email !== undefined;
    if (
      contactsTouched &&
      !this.policy.canAccessParent(ctx, PERMISSIONS.PARENTS_CONTACTS_READ, scope)
    ) {
      throw AppException.forbidden('Изменение контактов требует права на просмотр контактов');
    }
    const merged = this.normalize({
      lastName: dto.lastName ?? current.lastName,
      firstName: dto.firstName ?? current.firstName,
      middleName:
        dto.middleName === undefined
          ? (current.middleName ?? undefined)
          : (dto.middleName ?? undefined),
      phone: dto.phone ?? current.phone,
      whatsappPhone:
        dto.whatsappPhone === undefined
          ? (current.whatsappPhone ?? undefined)
          : (dto.whatsappPhone ?? undefined),
      email: dto.email === undefined ? (current.email ?? undefined) : (dto.email ?? undefined),
      notes: dto.notes === undefined ? (current.notes ?? undefined) : (dto.notes ?? undefined),
    });

    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.parent.update({
        where: { id },
        data: { ...merged, updatedById: user.id },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'parent.updated',
          entityType: 'Parent',
          entityId: id,
          organizationId: current.organizationId,
          branchId: current.homeBranchId,
          before: parentAuditSnapshot(current),
          after: parentAuditSnapshot(updated, changedContactFields(current, updated)),
          client,
        },
        tx,
      );
    });
    return this.get(ctx, id);
  }

  async list(ctx: AccessContext, query: ParentListQueryDto): Promise<Paginated<ParentListItem>> {
    const empty = {
      items: [],
      meta: { page: query.page, pageSize: query.pageSize, total: 0, totalPages: 0 },
    };
    const scopeWhere = this.policy.parentScopeWhere(ctx, PERMISSIONS.PARENTS_READ);
    if (!scopeWhere) return empty;
    const contactsScope = this.policy.parentScopeWhere(ctx, PERMISSIONS.PARENTS_CONTACTS_READ);

    const and: Prisma.ParentWhereInput[] = [scopeWhere];
    if (!query.includeArchived) and.push({ archivedAt: null });
    if (query.branchId) {
      and.push({
        OR: [
          { homeBranchId: query.branchId },
          { children: { some: { child: { branches: { some: { branchId: query.branchId } } } } } },
        ],
      });
    }
    if (query.phone) {
      if (!contactsScope)
        throw AppException.forbidden('Поиск по телефону требует права на просмотр контактов');
      const phone = normalizePhone(query.phone);
      if (!phone) return empty;
      and.push(contactsScope, { OR: [{ phone }, { whatsappPhone: phone }] });
    }
    if (query.search) {
      for (const token of normalizeSearch(query.search).split(' ').filter(Boolean).slice(0, 5)) {
        const or: Prisma.ParentWhereInput[] = [
          { searchName: { contains: token } },
          {
            children: {
              some: {
                child: {
                  OR: [
                    { searchName: { contains: token } },
                    { code: { equals: token.toUpperCase() } },
                  ],
                },
              },
            },
          },
        ];
        const digits = phoneSearchDigits(token);
        if (digits && contactsScope) {
          or.push({
            AND: [
              contactsScope,
              { OR: [{ phone: { contains: digits } }, { whatsappPhone: { contains: digits } }] },
            ],
          });
        }
        and.push({ OR: or });
      }
    }

    const where: Prisma.ParentWhereInput = { AND: and };
    const orderBy: Prisma.ParentOrderByWithRelationInput[] =
      query.sortBy === 'createdAt'
        ? [{ createdAt: query.sortOrder }, { id: 'asc' }]
        : [{ searchName: query.sortOrder }, { id: 'asc' }];

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.parent.count({ where }),
      this.prisma.parent.findMany({
        where,
        orderBy,
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        select: PARENT_LIST_SELECT,
      }),
    ]);

    return {
      items: await this.withFamilyDebt(
        ctx,
        rows.map((row) => this.toListItem(ctx, row)),
      ),
      meta: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.ceil(total / query.pageSize),
      },
    };
  }

  private toListItem(ctx: AccessContext, row: ParentListRow): ParentListItem {
    const scope = scopeOf(row);
    const contactsVisible = this.policy.canAccessParent(
      ctx,
      PERMISSIONS.PARENTS_CONTACTS_READ,
      scope,
    );
    // Дети, которых пользователь не видит, не раскрываются (только количество видимых).
    const visibleChildren = row.children.filter((rel) =>
      this.policy.canAccessChild(ctx, PERMISSIONS.CHILDREN_READ, {
        id: rel.child.id,
        organizationId: row.organizationId,
        branchIds: rel.child.branches.map((b) => b.branchId),
      }),
    );
    return {
      id: row.id,
      lastName: row.lastName,
      firstName: row.firstName,
      middleName: row.middleName,
      fullName: fullName(row),
      contacts: contactsVisible ? toContacts(row) : null,
      childrenCount: visibleChildren.length,
      children: visibleChildren.map((rel) => ({
        id: rel.child.id,
        code: rel.child.code,
        fullName: fullName(rel.child),
      })),
      familyDebt: notConnected('finance'),
      archivedAt: row.archivedAt?.toISOString() ?? null,
    };
  }

  async get(ctx: AccessContext, id: string): Promise<ParentDetail> {
    const scope = await this.policy.assertParent(ctx, id);
    const row = await this.prisma.parent.findUniqueOrThrow({
      where: { id },
      select: {
        ...PARENT_LIST_SELECT,
        notes: true,
        portalUserId: true,
        createdAt: true,
        updatedAt: true,
        organization: { select: { id: true, name: true } },
        homeBranch: { select: { id: true, name: true } },
      },
    });
    const base = (await this.withFamilyDebt(ctx, [this.toListItem(ctx, row)]))[0]!;
    const can = (permission: Parameters<ChildrenAccessPolicy['canAccessParent']>[1]) =>
      this.policy.canAccessParent(ctx, permission, scope);
    return {
      ...base,
      organization: row.organization,
      homeBranch: row.homeBranch,
      notes: row.notes,
      children: await this.listChildren(ctx, id),
      hasPortalAccount: row.portalUserId !== null,
      integrations: {
        requests: notConnected('enrollments'),
        feedback: notConnected('enrollments'),
        payments: notConnected('finance'),
      },
      abilities: {
        update: can(PERMISSIONS.PARENTS_UPDATE),
        readContacts: can(PERMISSIONS.PARENTS_CONTACTS_READ),
        readHistory: can(PERMISSIONS.CHILDREN_HISTORY_READ),
        manageConsents: can(PERMISSIONS.PARENTS_UPDATE),
      },
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async listChildren(ctx: AccessContext, parentId: string): Promise<ParentChildLink[]> {
    await this.policy.assertParent(ctx, parentId);
    const relations = await this.prisma.childParentRelation.findMany({
      where: { parentId },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        relationshipType: true,
        isPrimaryContact: true,
        isLegalRepresentative: true,
        child: {
          select: {
            id: true,
            organizationId: true,
            code: true,
            lastName: true,
            firstName: true,
            middleName: true,
            birthDate: true,
            status: true,
            branches: { select: { branchId: true } },
          },
        },
      },
    });
    return relations
      .filter((rel) =>
        this.policy.canAccessChild(ctx, PERMISSIONS.CHILDREN_READ, {
          id: rel.child.id,
          organizationId: rel.child.organizationId,
          branchIds: rel.child.branches.map((b) => b.branchId),
        }),
      )
      .map((rel) => ({
        relationId: rel.id,
        childId: rel.child.id,
        code: rel.child.code,
        fullName: fullName(rel.child),
        birthDate: dateOnly(rel.child.birthDate),
        status: rel.child.status,
        relationshipType: rel.relationshipType,
        isPrimaryContact: rel.isPrimaryContact,
        isLegalRepresentative: rel.isLegalRepresentative,
      }));
  }
}
