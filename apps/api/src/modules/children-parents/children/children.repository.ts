import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service.js';
import type { Prisma } from '../../../generated/prisma/client.js';

type Db = Prisma.TransactionClient | PrismaService;

/** Поля, нужные для строки реестра. ИИН (шифротекст) сюда не входит — только признак наличия. */
export const CHILD_LIST_SELECT = {
  id: true,
  code: true,
  organizationId: true,
  lastName: true,
  firstName: true,
  middleName: true,
  birthDate: true,
  status: true,
  iinHash: true,
  branches: {
    select: { branch: { select: { id: true, name: true } } },
    orderBy: { createdAt: 'asc' },
  },
  parents: {
    select: {
      id: true,
      relationshipType: true,
      isPrimaryContact: true,
      isLegalRepresentative: true,
      parent: {
        select: {
          id: true,
          lastName: true,
          firstName: true,
          middleName: true,
          phone: true,
          whatsappPhone: true,
          email: true,
        },
      },
    },
    orderBy: [{ isPrimaryContact: 'desc' }, { createdAt: 'asc' }],
  },
  documents: {
    where: { documentType: 'MEDICAL_CERTIFICATE', status: 'ACTIVE' },
    select: { validFrom: true, expiresAt: true, verificationStatus: true },
  },
  // Отстранения: только незавершённые (для статуса «Временно отстранён»).
  suspensions: {
    where: { liftedAt: null },
    select: { startsOn: true, endsOn: true, liftedAt: true },
  },
} satisfies Prisma.ChildSelect;

export const CHILD_DETAIL_SELECT = {
  ...CHILD_LIST_SELECT,
  notes: true,
  photoFileId: true,
  createdAt: true,
  updatedAt: true,
  archivedAt: true,
  organization: { select: { id: true, name: true } },
} satisfies Prisma.ChildSelect;

export type ChildListRow = Prisma.ChildGetPayload<{ select: typeof CHILD_LIST_SELECT }>;
export type ChildDetailRow = Prisma.ChildGetPayload<{ select: typeof CHILD_DETAIL_SELECT }>;

/** Слой доступа к данным детей (Prisma). Бизнес-правила — в ChildrenService. */
@Injectable()
export class ChildrenRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findPage(
    where: Prisma.ChildWhereInput,
    orderBy: Prisma.ChildOrderByWithRelationInput[],
    skip: number,
    take: number,
  ): Promise<{ total: number; rows: ChildListRow[] }> {
    // Чтение без транзакции: при READ COMMITTED пакетная транзакция не давала общего снимка, а лишь
    // удерживала соединение пула на оба запроса и упиралась в `maxWait` старта транзакции под нагрузкой.
    const total = await this.prisma.child.count({ where });
    const rows = await this.prisma.child.findMany({
      where,
      orderBy,
      skip,
      take,
      select: CHILD_LIST_SELECT,
    });
    return { total, rows };
  }

  /**
   * Дети, у которых есть родитель, подходящий под условие `parent`. Используется поиском: условие
   * «OR EXISTS(родитель…)» мешает планировщику применить trigram-индексы ФИО/кода ребёнка, поэтому
   * совпадения по родителям (по своему trigram-индексу) разворачиваются в список идентификаторов.
   * Возвращает null, если совпадений больше `limit` (тогда поиск использует исходное EXISTS-условие).
   */
  async childIdsByParent(parent: Prisma.ParentWhereInput, limit: number): Promise<string[] | null> {
    const rows = await this.prisma.childParentRelation.findMany({
      where: { parent },
      select: { childId: true },
      take: limit + 1,
    });
    if (rows.length > limit) return null;
    return [...new Set(rows.map((r) => r.childId))];
  }

  /** Текущий рабочий статус (последняя запись истории) для детей; ключ — childId. */
  async currentWorkStatuses(
    ids: string[],
  ): Promise<Map<string, { id: string; name: string; color: string }>> {
    if (!ids.length) return new Map();
    const rows = await this.prisma.$queryRaw<
      { child_id: string; id: string; name: string; color: string }[]
    >`
      SELECT l.child_id, d.id, d.name, d.color
      FROM (
        SELECT DISTINCT ON (child_id) child_id, status_id FROM child_work_statuses
        WHERE child_id = ANY(${ids}::uuid[])
        ORDER BY child_id, created_at DESC, id DESC
      ) l JOIN work_status_definitions d ON d.id = l.status_id`;
    return new Map(rows.map((r) => [r.child_id, { id: r.id, name: r.name, color: r.color }]));
  }

  /** Дети, у которых текущий (последний) рабочий статус — `statusId`. */
  async childIdsWithWorkStatus(statusId: string): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<{ child_id: string }[]>`
      SELECT l.child_id FROM (
        SELECT DISTINCT ON (child_id) child_id, status_id FROM child_work_statuses
        ORDER BY child_id, created_at DESC, id DESC
      ) l WHERE l.status_id = ${statusId}::uuid`;
    return rows.map((r) => r.child_id);
  }

  findMany(where: Prisma.ChildWhereInput, take: number): Promise<ChildListRow[]> {
    return this.prisma.child.findMany({
      where,
      take,
      select: CHILD_LIST_SELECT,
      orderBy: { searchName: 'asc' },
    });
  }

  findDetail(id: string, db: Db = this.prisma): Promise<ChildDetailRow | null> {
    return db.child.findUnique({ where: { id }, select: CHILD_DETAIL_SELECT });
  }

  findSensitive(id: string) {
    return this.prisma.child.findUnique({
      where: { id },
      select: { id: true, iinEncrypted: true, iinKeyVersion: true },
    });
  }

  /** Снимок полей для аудита (без ИИН — он отражается только признаком изменения). */
  findSnapshot(id: string, db: Db = this.prisma) {
    return db.child.findUnique({
      where: { id },
      select: {
        id: true,
        organizationId: true,
        lastName: true,
        firstName: true,
        middleName: true,
        birthDate: true,
        status: true,
        notes: true,
        iinHash: true,
        archivedAt: true,
        branches: { select: { branchId: true }, orderBy: { createdAt: 'asc' } },
      },
    });
  }

  findByIinHash(organizationId: string, iinHash: string, db: Db = this.prisma) {
    return db.child.findUnique({
      where: { organizationId_iinHash: { organizationId, iinHash } },
      select: {
        id: true,
        code: true,
        lastName: true,
        firstName: true,
        middleName: true,
        status: true,
        branches: { select: { branchId: true } },
      },
    });
  }

  findNameBirthMatches(
    organizationId: string,
    lastName: string,
    firstName: string,
    birthDate: Date,
    db: Db = this.prisma,
  ) {
    return db.child.findMany({
      where: {
        organizationId,
        birthDate,
        lastName: { equals: lastName, mode: 'insensitive' },
        firstName: { equals: firstName, mode: 'insensitive' },
      },
      take: 20,
      select: {
        id: true,
        code: true,
        organizationId: true,
        lastName: true,
        firstName: true,
        middleName: true,
        birthDate: true,
        branches: { select: { branchId: true } },
      },
    });
  }
}
