import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  DISCOUNT_RULES,
  PERMISSIONS,
  type DiscountBasisDocumentRef,
  type DiscountBasisHistory,
  type DiscountBasisList,
  type DiscountBasisType,
  type DiscountBasisView,
  type SuggestedDiscount,
  type UnavailableDiscount,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AuditService } from '../../audit/audit.service.js';
import { ChildrenAccessPolicy } from '../../children-parents/shared/access.policy.js';
import {
  dateOnly,
  fullName,
  parseDateOnly,
  todayIso,
} from '../../children-parents/shared/normalize.js';
import { isRealDate } from '../../children-parents/shared/validation.js';
import { ServiceSupport } from '../services/service-support.js';
import type {
  ArchiveDiscountBasisDto,
  CreateDiscountBasisDto,
  UpdateDiscountBasisDto,
} from './discount-bases.dto.js';
import {
  availability,
  basisStatus,
  effectiveUntil,
  missingFields,
  pickCertificate,
  type BasisFacts,
  type DocumentFacts,
} from './discount-bases.rules.js';

type Db = Prisma.TransactionClient | PrismaService;
type Tx = Prisma.TransactionClient;
type BasisRow = Prisma.ChildDiscountBasisGetPayload<{
  include: { createdBy: { select: { id: true; fullName: true } } };
}>;

const BASIS_INCLUDE = {
  createdBy: { select: { id: true, fullName: true } },
} satisfies Prisma.ChildDiscountBasisInclude;

const PERCENT_PATTERN = /^\d{1,3}(\.\d{1,2})?$/;

interface ChildRef {
  id: string;
  organizationId: string;
  branchIds: string[];
}

interface DocRow {
  id: string;
  documentType: string;
  title: string | null;
  expiresAt: Date | null;
  status: 'ACTIVE' | 'ARCHIVED';
}

const facts = (r: BasisRow): BasisFacts => ({
  type: r.discountType as DiscountBasisType,
  percent: r.percent ? r.percent.toFixed(2) : null,
  validFrom: dateOnly(r.validFrom),
  validUntil: r.validUntil ? dateOnly(r.validUntil) : null,
  reason: r.reason,
  archived: r.archivedAt !== null,
});

const docFacts = (d: DocRow): DocumentFacts => ({
  id: d.id,
  expiresAt: d.expiresAt ? dateOnly(d.expiresAt) : null,
  active: d.status === 'ACTIVE',
});

/**
 * Основания скидок в профиле ребёнка (С1–С4; Доработки 17.12.2026). Версионируются (append-only),
 * применённая скидка фиксируется в условиях услуги — профиль существующие условия и начисления не меняет.
 * Подтверждающий документ остаётся под правами «Документов»: здесь только метаданные и только при documents.read.
 */
@Injectable()
export class DiscountBasesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly policy: ChildrenAccessPolicy,
    private readonly support: ServiceSupport,
  ) {}

  // ---------------------------------------------------------------------------
  // Документы ребёнка
  // ---------------------------------------------------------------------------
  private async documentsOf(db: Db, childId: string, ids: readonly string[]): Promise<DocRow[]> {
    return db.childDocument.findMany({
      where: {
        childId,
        OR: [{ id: { in: [...ids] } }, { documentType: 'LARGE_FAMILY_CERTIFICATE' }],
      },
      select: { id: true, documentType: true, title: true, expiresAt: true, status: true },
    });
  }

  /** Удостоверения ребёнка (для проверки «Многодетной» при оформлении). */
  async certificateFacts(db: Db, childId: string): Promise<DocumentFacts[]> {
    const rows = await db.childDocument.findMany({
      where: { childId, documentType: 'LARGE_FAMILY_CERTIFICATE' },
      select: { id: true, documentType: true, title: true, expiresAt: true, status: true },
    });
    return rows.map(docFacts);
  }

  /**
   * Документ основания: для «Многодетной» — действующее удостоверение с наибольшим сроком (продление —
   * новое удостоверение без правки основания); для прочих — привязанный документ.
   */
  private effectiveDoc(row: BasisRow, docs: readonly DocRow[]): DocRow | null {
    if (row.discountType === 'LARGE_FAMILY') {
      const best = pickCertificate(
        docs.filter((d) => d.documentType === 'LARGE_FAMILY_CERTIFICATE').map(docFacts),
      );
      return best ? (docs.find((d) => d.id === best.id) ?? null) : null;
    }
    return row.documentId ? (docs.find((d) => d.id === row.documentId) ?? null) : null;
  }

  // ---------------------------------------------------------------------------
  // Представление
  // ---------------------------------------------------------------------------
  private view(
    row: BasisRow,
    docs: readonly DocRow[],
    canReadDocs: boolean,
    today: string,
  ): DiscountBasisView {
    const doc = this.effectiveDoc(row, docs);
    const f = facts(row);
    const df = doc ? docFacts(doc) : null;
    const ref: DiscountBasisDocumentRef | null =
      doc && canReadDocs
        ? {
            id: doc.id,
            documentType: doc.documentType,
            title: doc.title,
            expiresAt: doc.expiresAt ? dateOnly(doc.expiresAt) : null,
            active: doc.status === 'ACTIVE',
          }
        : null;
    return {
      id: row.id,
      rootId: row.rootId,
      version: row.version,
      childId: row.childId,
      type: row.discountType as DiscountBasisType,
      percent: f.percent,
      validFrom: f.validFrom,
      validUntil: f.validUntil,
      effectiveUntil: effectiveUntil(f, df),
      documentId: canReadDocs ? row.documentId : null,
      document: ref,
      reason: row.reason,
      comment: row.comment,
      status: basisStatus(f, df, today),
      archivedAt: row.archivedAt?.toISOString() ?? null,
      changeReason: row.changeReason,
      createdAt: row.createdAt.toISOString(),
      createdBy: row.createdBy,
    };
  }

  /** Последние версии всех оснований ребёнка (новые сверху). */
  private async latestVersions(db: Db, childId: string): Promise<BasisRow[]> {
    const rows = await db.childDiscountBasis.findMany({
      where: { childId },
      orderBy: [{ rootId: 'asc' }, { version: 'desc' }],
      include: BASIS_INCLUDE,
    });
    const seen = new Set<string>();
    const latest: BasisRow[] = [];
    for (const r of rows) {
      if (seen.has(r.rootId)) continue;
      seen.add(r.rootId);
      latest.push(r);
    }
    return latest.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  private canReadDocs(ctx: AccessContext, child: ChildRef) {
    return this.policy.canAccessChild(ctx, PERMISSIONS.DOCUMENTS_READ, child);
  }

  async list(
    ctx: AccessContext,
    childId: string,
    includeArchived: boolean,
  ): Promise<DiscountBasisList> {
    const child = await this.policy.assertChild(ctx, childId, PERMISSIONS.SERVICES_READ);
    const rows = (await this.latestVersions(this.prisma, childId)).filter(
      (r) => includeArchived || r.archivedAt === null,
    );
    const docs = await this.documentsOf(
      this.prisma,
      childId,
      rows.flatMap((r) => (r.documentId ? [r.documentId] : [])),
    );
    const readDocs = this.canReadDocs(ctx, child);
    const today = todayIso();
    return {
      items: rows.map((r) => this.view(r, docs, readDocs, today)),
      abilities: {
        manage: this.policy.canAccessChild(ctx, PERMISSIONS.SERVICES_ENROLL, child),
      },
    };
  }

  async history(
    ctx: AccessContext,
    childId: string,
    rootId: string,
  ): Promise<DiscountBasisHistory> {
    const child = await this.policy.assertChild(ctx, childId, PERMISSIONS.SERVICES_READ);
    const rows = await this.prisma.childDiscountBasis.findMany({
      where: { childId, rootId },
      orderBy: { version: 'desc' },
      include: BASIS_INCLUDE,
    });
    if (rows.length === 0) throw AppException.notFound('Основание скидки не найдено');
    const docs = await this.documentsOf(
      this.prisma,
      childId,
      rows.flatMap((r) => (r.documentId ? [r.documentId] : [])),
    );
    const readDocs = this.canReadDocs(ctx, child);
    const today = todayIso();
    return { rootId, versions: rows.map((r) => this.view(r, docs, readDocs, today)) };
  }

  // ---------------------------------------------------------------------------
  // Запись (append-only)
  // ---------------------------------------------------------------------------
  private async validate(
    db: Db,
    ctx: AccessContext,
    child: ChildRef,
    next: {
      type: DiscountBasisType;
      percent: string | null;
      validFrom: string;
      validUntil: string | null;
      documentId: string | null;
      reason: string | null;
    },
    previous: { type: DiscountBasisType; documentId: string | null } | null,
  ) {
    const issues: { field: string; messages: string[] }[] = [];
    const bad = (field: string, message: string) => issues.push({ field, messages: [message] });
    if (!isRealDate(next.validFrom)) bad('validFrom', 'Некорректная дата начала');
    if (next.validUntil && !isRealDate(next.validUntil)) bad('validUntil', 'Некорректная дата');
    if (next.validUntil && next.validUntil < next.validFrom)
      bad('validUntil', 'Срок окончания раньше даты начала');
    if (next.percent !== null) {
      if (!PERCENT_PATTERN.test(next.percent)) bad('percent', 'Процент, до 2 знаков');
      else if (Number(next.percent) <= 0 || Number(next.percent) > 100)
        bad('percent', 'Процент скидки — от 0,01 до 100');
    }
    const rule = DISCOUNT_RULES[next.type];
    if (rule.requiresReason && !next.reason?.trim()) bad('reason', 'Укажите причину скидки');
    // Индивидуальное спецусловие — только руководство (как при оформлении, ТЗ 2.1.11).
    // Касается и изменения уже существующего SPECIAL-основания (текущий тип), не только перехода в него.
    if (next.type === 'SPECIAL' || previous?.type === 'SPECIAL') this.assertSpecial(ctx, child);
    if (next.documentId && next.documentId !== previous?.documentId) {
      if (!this.canReadDocs(ctx, child))
        throw AppException.forbidden('Нет права на просмотр документов ребёнка');
      const doc = await db.childDocument.findFirst({
        where: { id: next.documentId, childId: child.id },
        select: { id: true, documentType: true, status: true },
      });
      if (!doc) bad('documentId', 'Документ не найден у этого ребёнка');
      else if (doc.status !== 'ACTIVE') bad('documentId', 'Документ в архиве');
      else if (['MEDICAL_CERTIFICATE', 'SICK_NOTE', 'MEDICAL_OTHER'].includes(doc.documentType))
        bad('documentId', 'Медицинские документы не привязываются к скидке');
      else if (next.type === 'LARGE_FAMILY' && doc.documentType !== 'LARGE_FAMILY_CERTIFICATE')
        bad('documentId', 'Для «Многодетной» привяжите «Удостоверение многодетной семьи»');
    }
    if (issues.length) throw AppException.validation(issues);
  }

  private assertSpecial(ctx: AccessContext, child: ChildRef) {
    if (
      !ctx.canAccessAny(
        PERMISSIONS.SERVICES_DISCOUNT_SPECIAL,
        child.organizationId,
        child.branchIds,
      )
    )
      throw AppException.forbidden('Спецусловие доступно только руководству');
  }

  private auditData(row: BasisRow, extra: Record<string, unknown> = {}) {
    // Без комментариев и причины (могут содержать личные сведения), только параметры.
    return {
      rootId: row.rootId,
      version: row.version,
      childId: row.childId,
      type: row.discountType,
      percent: row.percent ? row.percent.toFixed(2) : null,
      validFrom: dateOnly(row.validFrom),
      validUntil: row.validUntil ? dateOnly(row.validUntil) : null,
      documentId: row.documentId,
      archived: row.archivedAt !== null,
      ...extra,
    };
  }

  private async record(
    tx: Tx,
    user: RequestUser,
    child: ChildRef,
    action: string,
    row: BasisRow,
    client: ClientInfo,
    extra: Record<string, unknown> = {},
  ) {
    await this.audit.record(
      {
        actorUserId: user.id,
        action,
        entityType: 'Child',
        entityId: child.id,
        organizationId: child.organizationId,
        branchId: child.branchIds[0] ?? null,
        data: this.auditData(row, extra),
        client,
      },
      tx,
    );
  }

  async create(
    ctx: AccessContext,
    user: RequestUser,
    childId: string,
    dto: CreateDiscountBasisDto,
    client: ClientInfo,
  ): Promise<DiscountBasisView> {
    const child = await this.policy.assertChild(ctx, childId, PERMISSIONS.SERVICES_ENROLL);
    const next = {
      type: dto.type,
      percent: dto.percent ?? null,
      validFrom: dto.validFrom,
      validUntil: dto.validUntil ?? null,
      documentId: dto.documentId ?? null,
      reason: dto.reason ?? null,
    };
    await this.validate(this.prisma, ctx, child, next, null);
    const id = randomUUID();
    const row = await this.prisma.$transaction(async (tx: Tx) => {
      await this.support.lockChild(tx, childId);
      const created = await tx.childDiscountBasis.create({
        data: {
          id,
          rootId: id,
          version: 1,
          childId,
          organizationId: child.organizationId,
          discountType: next.type,
          percent: next.percent,
          validFrom: parseDateOnly(next.validFrom),
          validUntil: next.validUntil ? parseDateOnly(next.validUntil) : null,
          documentId: next.documentId,
          reason: next.reason,
          comment: dto.comment ?? null,
          createdById: user.id,
        },
        include: BASIS_INCLUDE,
      });
      await this.record(tx, user, child, 'child.discount_basis.created', created, client);
      return created;
    });
    const docs = await this.documentsOf(
      this.prisma,
      childId,
      row.documentId ? [row.documentId] : [],
    );
    return this.view(row, docs, this.canReadDocs(ctx, child), todayIso());
  }

  private async latestOf(tx: Db, childId: string, rootId: string) {
    const row = await tx.childDiscountBasis.findFirst({
      where: { childId, rootId },
      orderBy: { version: 'desc' },
      include: BASIS_INCLUDE,
    });
    if (!row) throw AppException.notFound('Основание скидки не найдено');
    return row;
  }

  async update(
    ctx: AccessContext,
    user: RequestUser,
    childId: string,
    rootId: string,
    dto: UpdateDiscountBasisDto,
    client: ClientInfo,
  ): Promise<DiscountBasisView> {
    const child = await this.policy.assertChild(ctx, childId, PERMISSIONS.SERVICES_ENROLL);
    const row = await this.prisma.$transaction(async (tx: Tx) => {
      await this.support.lockChild(tx, childId);
      const current = await this.latestOf(tx, childId, rootId);
      if (current.archivedAt) throw AppException.conflict('Основание в архиве и не редактируется');
      const has = <K extends keyof UpdateDiscountBasisDto>(k: K) => dto[k] !== undefined;
      const next = {
        type: (dto.type ?? current.discountType) as DiscountBasisType,
        percent: has('percent') ? (dto.percent ?? null) : (current.percent?.toFixed(2) ?? null),
        validFrom: dto.validFrom ?? dateOnly(current.validFrom),
        validUntil: has('validUntil')
          ? (dto.validUntil ?? null)
          : current.validUntil
            ? dateOnly(current.validUntil)
            : null,
        documentId: has('documentId') ? (dto.documentId ?? null) : current.documentId,
        reason: has('reason') ? (dto.reason ?? null) : current.reason,
      };
      const comment = has('comment') ? (dto.comment ?? null) : current.comment;
      await this.validate(tx, ctx, child, next, {
        type: current.discountType as DiscountBasisType,
        documentId: current.documentId,
      });
      const created = await tx.childDiscountBasis.create({
        data: {
          rootId,
          version: current.version + 1,
          childId,
          organizationId: child.organizationId,
          discountType: next.type,
          percent: next.percent,
          validFrom: parseDateOnly(next.validFrom),
          validUntil: next.validUntil ? parseDateOnly(next.validUntil) : null,
          documentId: next.documentId,
          reason: next.reason,
          comment,
          changeReason: dto.changeReason ?? null,
          createdById: user.id,
        },
        include: BASIS_INCLUDE,
      });
      await this.record(tx, user, child, 'child.discount_basis.updated', created, client, {
        previousVersion: current.version,
      });
      return created;
    });
    const docs = await this.documentsOf(
      this.prisma,
      childId,
      row.documentId ? [row.documentId] : [],
    );
    return this.view(row, docs, this.canReadDocs(ctx, child), todayIso());
  }

  async archive(
    ctx: AccessContext,
    user: RequestUser,
    childId: string,
    rootId: string,
    dto: ArchiveDiscountBasisDto,
    client: ClientInfo,
  ): Promise<DiscountBasisView> {
    const child = await this.policy.assertChild(ctx, childId, PERMISSIONS.SERVICES_ENROLL);
    const row = await this.prisma.$transaction(async (tx: Tx) => {
      await this.support.lockChild(tx, childId);
      const current = await this.latestOf(tx, childId, rootId);
      if (current.discountType === 'SPECIAL') this.assertSpecial(ctx, child);
      if (current.archivedAt) throw AppException.conflict('Основание уже в архиве');
      const created = await tx.childDiscountBasis.create({
        data: {
          rootId,
          version: current.version + 1,
          childId,
          organizationId: current.organizationId,
          discountType: current.discountType,
          percent: current.percent,
          validFrom: current.validFrom,
          validUntil: current.validUntil,
          documentId: current.documentId,
          reason: current.reason,
          comment: current.comment,
          archivedAt: new Date(),
          changeReason: dto.changeReason ?? null,
          createdById: user.id,
        },
        include: BASIS_INCLUDE,
      });
      await this.record(tx, user, child, 'child.discount_basis.archived', created, client, {
        previousVersion: current.version,
      });
      return created;
    });
    const docs = await this.documentsOf(
      this.prisma,
      childId,
      row.documentId ? [row.documentId] : [],
    );
    return this.view(row, docs, this.canReadDocs(ctx, child), todayIso());
  }

  /** Основание для проверки `discount.basisId` при оформлении: действующая версия этого ребёнка. */
  async currentBasis(db: Db, childId: string, rootId: string) {
    const row = await db.childDiscountBasis.findFirst({
      where: { childId, rootId },
      orderBy: { version: 'desc' },
    });
    return row && !row.archivedAt ? row : null;
  }

  // ---------------------------------------------------------------------------
  // Предложения при оформлении (С1–С3)
  // ---------------------------------------------------------------------------
  /**
   * Действующие основания на дату начала + «Семейная» (брат/сестра с действующей услугой). Ничего не
   * складывается и не выбирается автоматически (Q-FB17-21): клиент получает все предложения.
   */
  async suggest(
    ctx: AccessContext,
    child: ChildRef,
    opts: { startDate: string; canGrantSpecial: boolean },
  ): Promise<{ suggested: SuggestedDiscount[]; unavailable: UnavailableDiscount[] }> {
    const suggested: SuggestedDiscount[] = [];
    const unavailable: UnavailableDiscount[] = [];
    const readDocs = this.canReadDocs(ctx, child);

    const rows = (await this.latestVersions(this.prisma, child.id)).filter(
      (r) => r.archivedAt === null,
    );
    const docs = rows.length ? await this.documentsOf(this.prisma, child.id, []) : [];
    for (const r of rows) {
      const type = r.discountType as DiscountBasisType;
      if (type === 'SPECIAL' && !opts.canGrantSpecial) {
        unavailable.push({
          basisId: r.rootId,
          type,
          code: 'SPECIAL_FORBIDDEN',
          message: 'Спецусловие доступно только руководству',
        });
        continue;
      }
      const doc = this.effectiveDoc(r, docs);
      const a = availability(facts(r), doc ? docFacts(doc) : null, opts.startDate);
      if (!a.ok) {
        unavailable.push({ basisId: r.rootId, type, code: a.code, message: a.message });
        continue;
      }
      const percent = r.percent ? r.percent.toFixed(2) : null;
      suggested.push({
        source: 'PROFILE_BASIS',
        basisId: r.rootId,
        type,
        percent,
        validUntil: a.validUntil,
        relativeChild: null,
        reason: r.reason,
        document:
          doc && readDocs
            ? { id: doc.id, expiresAt: doc.expiresAt ? dateOnly(doc.expiresAt) : null }
            : null,
        missingFields: missingFields({
          type,
          percent,
          validUntil: a.validUntil,
          relativeChildId: null,
          reason: r.reason,
        }),
      });
    }

    // С2: «Семейная» — у родителя ребёнка есть другой ребёнок с действующей услугой.
    const siblings = await this.activeSiblings(ctx, child);
    if (siblings.length > 0) {
      const first = siblings[0]!;
      suggested.push({
        source: 'FAMILY_AUTO',
        basisId: null,
        type: 'FAMILY',
        percent: null,
        validUntil: null,
        relativeChild: first,
        relativeCandidates: siblings,
        reason: null,
        document: null,
        missingFields: missingFields({
          type: 'FAMILY',
          percent: null,
          validUntil: null,
          relativeChildId: first.id,
          reason: null,
        }),
      });
    }
    return { suggested, unavailable };
  }

  /** Дети общих родителей с действующей услугой, видимые сотруднику (раньше начавшие — первыми). */
  async activeSiblings(ctx: AccessContext, child: ChildRef) {
    const parentIds = (
      await this.prisma.childParentRelation.findMany({
        where: { childId: child.id },
        select: { parentId: true },
      })
    ).map((p) => p.parentId);
    if (parentIds.length === 0) return [];
    const rows = await this.prisma.child.findMany({
      where: {
        id: { not: child.id },
        organizationId: child.organizationId,
        status: { not: 'ARCHIVED' },
        parents: { some: { parentId: { in: parentIds } } },
        services: { some: { status: 'ACTIVE' } },
      },
      select: {
        id: true,
        organizationId: true,
        lastName: true,
        firstName: true,
        middleName: true,
        branches: { select: { branchId: true } },
        services: {
          where: { status: 'ACTIVE' },
          orderBy: { startDate: 'asc' },
          take: 1,
          select: { startDate: true },
        },
      },
    });
    return rows
      .filter((r) =>
        this.policy.canAccessChild(ctx, PERMISSIONS.CHILDREN_READ, {
          id: r.id,
          organizationId: r.organizationId,
          branchIds: r.branches.map((b) => b.branchId),
        }),
      )
      .sort(
        (a, b) =>
          (a.services[0]?.startDate.getTime() ?? 0) - (b.services[0]?.startDate.getTime() ?? 0) ||
          a.id.localeCompare(b.id),
      )
      .map((r) => ({ id: r.id, fullName: fullName(r) }));
  }
}
