import { createHash, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  MEDICAL_DOCUMENT_TYPES,
  PERMISSIONS,
  type ChildDocumentType,
  type ChildDocumentView,
  type ChildDocumentsResponse,
  type HistoryEntry,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AuditService } from '../../audit/audit.service.js';
import { ImageProcessingService } from '../../storage/image-processing.service.js';
import { StorageService } from '../../storage/storage.service.js';
import { ChildrenAccessPolicy, type ChildScopeInfo } from '../shared/access.policy.js';
import {
  assertUpload,
  sanitizeFileName,
  type UploadedFileLike,
} from '../shared/file-validation.js';
import { historyTitle } from '../history/history-labels.js';
import { dateOnly, parseDateOnly, todayIso } from '../shared/normalize.js';
import { isRealDate } from '../shared/validation.js';
import type {
  UpdateDocumentDto,
  UploadDocumentDto,
  VerifyDocumentDto,
} from './dto/document.dto.js';

const DOCUMENT_SELECT = {
  id: true,
  documentType: true,
  title: true,
  issuedAt: true,
  expiresAt: true,
  validFrom: true,
  exemptionFrom: true,
  exemptionTo: true,
  verificationStatus: true,
  verifiedAt: true,
  verificationComment: true,
  comment: true,
  status: true,
  createdAt: true,
  file: { select: { originalName: true, contentType: true, sizeBytes: true, storageKey: true } },
  uploadedBy: { select: { id: true, fullName: true } },
  verifiedBy: { select: { id: true, fullName: true } },
} as const satisfies Prisma.ChildDocumentSelect;

type DocumentRow = Prisma.ChildDocumentGetPayload<{ select: typeof DOCUMENT_SELECT }>;

export const isMedicalType = (type: ChildDocumentType) => MEDICAL_DOCUMENT_TYPES.includes(type);
/** Период освобождения указывается в справке о болезни и ином медицинском документе. */
const EXEMPTION_TYPES: readonly ChildDocumentType[] = ['SICK_NOTE', 'MEDICAL_OTHER'];
const d = (value: Date | null) => (value ? dateOnly(value) : null);

/**
 * Документы ребёнка (ТЗ 2.1.2, 2.1.28). Файлы — в приватном хранилище, отдаются только через API
 * после проверки прав. Медицинские документы (допуск, справка о болезни, иные) — по
 * documents.medical.read; проверку документа выполняет сотрудник с medical.manage.
 * Содержимое, комментарии и названия медицинских документов в аудит не пишутся.
 */
@Injectable()
export class ChildDocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: ChildrenAccessPolicy,
    private readonly storage: StorageService,
    private readonly images: ImageProcessingService,
    private readonly audit: AuditService,
  ) {}

  canReadType(ctx: AccessContext, scope: ChildScopeInfo, type: ChildDocumentType): boolean {
    return this.policy.canAccessChild(
      ctx,
      isMedicalType(type) ? PERMISSIONS.DOCUMENTS_MEDICAL_READ : PERMISSIONS.DOCUMENTS_READ,
      scope,
    );
  }

  async list(ctx: AccessContext, childId: string): Promise<ChildDocumentsResponse> {
    const scope = await this.policy.assertChild(ctx, childId);
    const canGeneral = this.policy.canAccessChild(ctx, PERMISSIONS.DOCUMENTS_READ, scope);
    const canMedical = this.policy.canAccessChild(ctx, PERMISSIONS.DOCUMENTS_MEDICAL_READ, scope);
    if (!canGeneral && !canMedical)
      throw AppException.forbidden('Нет права на просмотр документов');

    const rows = await this.prisma.childDocument.findMany({
      where: { childId },
      orderBy: { createdAt: 'desc' },
      select: DOCUMENT_SELECT,
    });
    const today = todayIso();
    const visible = rows.filter((row) =>
      isMedicalType(row.documentType) ? canMedical : canGeneral,
    );
    return {
      items: visible.map((row) => this.toView(row, today)),
      hiddenMedicalCount: canMedical
        ? 0
        : rows.filter((row) => isMedicalType(row.documentType)).length,
    };
  }

  private toView(row: DocumentRow, today: string): ChildDocumentView {
    const expiresAt = d(row.expiresAt);
    return {
      id: row.id,
      documentType: row.documentType,
      isMedical: isMedicalType(row.documentType),
      title: row.title,
      fileName: row.file.originalName,
      contentType: row.file.contentType,
      sizeBytes: row.file.sizeBytes,
      issuedAt: d(row.issuedAt),
      expiresAt,
      validFrom: d(row.validFrom),
      exemptionFrom: d(row.exemptionFrom),
      exemptionTo: d(row.exemptionTo),
      verificationStatus: row.verificationStatus,
      verifiedAt: row.verifiedAt?.toISOString() ?? null,
      verifiedBy: row.verifiedBy,
      verificationComment: row.verificationComment,
      comment: row.comment,
      status: row.status,
      isExpired: expiresAt !== null && expiresAt < today,
      uploadedBy: row.uploadedBy,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private validateDates(
    type: ChildDocumentType,
    dates: {
      issuedAt?: string | null;
      expiresAt?: string | null;
      validFrom?: string | null;
      exemptionFrom?: string | null;
      exemptionTo?: string | null;
    },
  ) {
    for (const [field, value] of Object.entries(dates)) {
      if (value && !isRealDate(value))
        throw AppException.validation([{ field, messages: ['Некорректная дата'] }]);
    }
    const { issuedAt, expiresAt, validFrom, exemptionFrom, exemptionTo } = dates;
    // С3 (Доработки 17.12.2026): срок действия удостоверения многодетной семьи обязателен — от него зависят
    // применение скидки и напоминание (С4).
    if (type === 'LARGE_FAMILY_CERTIFICATE' && !expiresAt)
      throw AppException.validation([
        { field: 'expiresAt', messages: ['Укажите срок действия удостоверения многодетной семьи'] },
      ]);
    if (issuedAt && issuedAt > todayIso())
      throw AppException.validation([
        { field: 'issuedAt', messages: ['Дата выдачи не может быть в будущем'] },
      ]);
    if (issuedAt && expiresAt && expiresAt < issuedAt)
      throw AppException.validation([
        { field: 'expiresAt', messages: ['Срок действия раньше даты выдачи'] },
      ]);
    if (validFrom && expiresAt && expiresAt < validFrom)
      throw AppException.validation([
        { field: 'expiresAt', messages: ['Срок действия раньше даты начала'] },
      ]);
    if ((exemptionFrom || exemptionTo) && !EXEMPTION_TYPES.includes(type))
      throw AppException.validation([
        {
          field: 'exemptionFrom',
          messages: ['Период освобождения указывается в медицинской справке'],
        },
      ]);
    if ((exemptionFrom && !exemptionTo) || (!exemptionFrom && exemptionTo))
      throw AppException.validation([
        { field: 'exemptionTo', messages: ['Укажите начало и окончание периода освобождения'] },
      ]);
    if (exemptionFrom && exemptionTo && exemptionTo < exemptionFrom)
      throw AppException.validation([
        { field: 'exemptionTo', messages: ['Окончание освобождения раньше начала'] },
      ]);
  }

  async upload(
    ctx: AccessContext,
    user: RequestUser,
    childId: string,
    dto: UploadDocumentDto,
    file: UploadedFileLike | undefined,
    client: ClientInfo,
  ): Promise<ChildDocumentView> {
    const prepared = await this.prepareUpload(ctx, childId, dto, file);
    try {
      const documentId = await this.prisma.$transaction((tx) =>
        this.persistUpload(tx, prepared, user, client),
      );
      return this.toView(await this.load(documentId), todayIso());
    } catch (error) {
      await this.storage.deleteObject(prepared.key).catch(() => undefined);
      throw error;
    }
  }

  /**
   * Первая фаза загрузки: права, валидация, обработка и запись объекта в хранилище. Вторая фаза —
   * `persistUpload` в транзакции вызывающего (например, создание запроса с новой справкой).
   * При ошибке транзакции вызывающий обязан удалить объект `key`.
   */
  async prepareUpload(
    ctx: AccessContext,
    childId: string,
    dto: UploadDocumentDto,
    file: UploadedFileLike | undefined,
  ) {
    const scope = await this.policy.assertChild(ctx, childId, PERMISSIONS.DOCUMENTS_UPLOAD);
    const medical = isMedicalType(dto.documentType);
    if (medical && !this.canReadType(ctx, scope, dto.documentType)) {
      throw AppException.forbidden(
        'Загрузка медицинских документов требует права documents.medical.read',
      );
    }
    this.validateDates(dto.documentType, {
      issuedAt: dto.issuedAt,
      expiresAt: dto.expiresAt,
      validFrom: dto.validFrom,
      exemptionFrom: dto.exemptionFrom,
      exemptionTo: dto.exemptionTo,
    });
    const detected = assertUpload(file);
    const original = file as UploadedFileLike;
    // ТЗ, раздел 3: фото и сканы обрабатываются на сервере; PDF сохраняется без перекодирования.
    const processed = await this.images.process(original.buffer, detected, 'document');
    const key = this.storage.buildObjectKey({
      organizationId: scope.organizationId,
      category: 'child-documents',
    });
    await this.storage.putObject(key, processed.buffer, processed.mime);
    return { scope, dto, medical, original, processed, key, childId };
  }

  async persistUpload(
    tx: Prisma.TransactionClient,
    prepared: Awaited<ReturnType<ChildDocumentsService['prepareUpload']>>,
    user: RequestUser,
    client: ClientInfo,
    extraAudit: Record<string, unknown> = {},
  ): Promise<string> {
    const { scope, dto, medical, original, processed, key, childId } = prepared;
    const buffer = processed.buffer;
    const stored = await tx.storedFile.create({
      data: {
        organizationId: scope.organizationId,
        storageKey: key,
        originalName: sanitizeFileName(original.originalname, `document-${randomUUID()}`),
        contentType: processed.mime,
        sizeBytes: buffer.length,
        checksumSha256: createHash('sha256').update(buffer).digest('hex'),
        category: 'child-document',
        uploadedById: user.id,
      },
    });
    const document = await tx.childDocument.create({
      data: {
        childId,
        documentType: dto.documentType,
        fileId: stored.id,
        title: dto.title?.trim() || null,
        issuedAt: dto.issuedAt ? parseDateOnly(dto.issuedAt) : null,
        expiresAt: dto.expiresAt ? parseDateOnly(dto.expiresAt) : null,
        validFrom: dto.validFrom ? parseDateOnly(dto.validFrom) : null,
        exemptionFrom: dto.exemptionFrom ? parseDateOnly(dto.exemptionFrom) : null,
        exemptionTo: dto.exemptionTo ? parseDateOnly(dto.exemptionTo) : null,
        comment: dto.comment?.trim() || null,
        // Медицинский документ ожидает проверки уполномоченным сотрудником (ТЗ 2.1.28).
        verificationStatus: medical ? 'PENDING' : null,
        uploadedById: user.id,
      },
    });
    await this.audit.record(
      {
        actorUserId: user.id,
        action: 'child.document_uploaded',
        entityType: 'Child',
        entityId: childId,
        organizationId: scope.organizationId,
        branchId: scope.branchIds[0] ?? null,
        data: {
          documentId: document.id,
          documentType: dto.documentType,
          issuedAt: dto.issuedAt ?? null,
          expiresAt: dto.expiresAt ?? null,
          validFrom: dto.validFrom ?? null,
          exemption: dto.exemptionFrom ? `${dto.exemptionFrom}…${dto.exemptionTo}` : null,
          sizeBytes: buffer.length,
          originalBytes: processed.originalBytes,
          imageProcessed: processed.processed,
          ...extraAudit,
        },
        client,
      },
      tx,
    );
    return document.id;
  }

  private load(documentId: string) {
    return this.prisma.childDocument.findUniqueOrThrow({
      where: { id: documentId },
      select: DOCUMENT_SELECT,
    });
  }

  /** Документ ребёнка с проверкой права на его вид (медицинский / общий). */
  async findDocument(
    ctx: AccessContext,
    childId: string,
    documentId: string,
    scope: ChildScopeInfo,
  ) {
    const document = await this.prisma.childDocument.findFirst({
      where: { id: documentId, childId },
      select: DOCUMENT_SELECT,
    });
    if (!document) throw AppException.notFound('Документ не найден');
    if (!this.canReadType(ctx, scope, document.documentType)) {
      throw AppException.forbidden(
        isMedicalType(document.documentType)
          ? 'Нет права на просмотр медицинских документов'
          : 'Нет права на просмотр документов',
      );
    }
    return document;
  }

  async update(
    ctx: AccessContext,
    user: RequestUser,
    childId: string,
    documentId: string,
    dto: UpdateDocumentDto,
    client: ClientInfo,
  ): Promise<ChildDocumentView> {
    const scope = await this.policy.assertChild(ctx, childId, PERMISSIONS.DOCUMENTS_UPLOAD);
    const current = await this.findDocument(ctx, childId, documentId, scope);
    const pick = (key: 'issuedAt' | 'expiresAt' | 'validFrom' | 'exemptionFrom' | 'exemptionTo') =>
      dto[key] === undefined ? d(current[key]) : dto[key];
    const next = {
      issuedAt: pick('issuedAt'),
      expiresAt: pick('expiresAt'),
      validFrom: pick('validFrom'),
      exemptionFrom: pick('exemptionFrom'),
      exemptionTo: pick('exemptionTo'),
    };
    this.validateDates(current.documentType, next);
    const before = {
      issuedAt: d(current.issuedAt),
      expiresAt: d(current.expiresAt),
      validFrom: d(current.validFrom),
      exemptionFrom: d(current.exemptionFrom),
      exemptionTo: d(current.exemptionTo),
      status: current.status,
    };
    const after = { ...next, status: dto.status ?? current.status };
    const datesChanged =
      before.expiresAt !== after.expiresAt ||
      before.validFrom !== after.validFrom ||
      before.issuedAt !== after.issuedAt;

    await this.prisma.$transaction(async (tx) => {
      await tx.childDocument.update({
        where: { id: documentId },
        data: {
          ...(dto.title !== undefined ? { title: dto.title?.trim() || null } : {}),
          ...(dto.comment !== undefined ? { comment: dto.comment?.trim() || null } : {}),
          issuedAt: next.issuedAt ? parseDateOnly(next.issuedAt) : null,
          expiresAt: next.expiresAt ? parseDateOnly(next.expiresAt) : null,
          validFrom: next.validFrom ? parseDateOnly(next.validFrom) : null,
          exemptionFrom: next.exemptionFrom ? parseDateOnly(next.exemptionFrom) : null,
          exemptionTo: next.exemptionTo ? parseDateOnly(next.exemptionTo) : null,
          ...(dto.status ? { status: dto.status } : {}),
          // Изменение сроков медицинского документа требует повторной проверки.
          ...(datesChanged && isMedicalType(current.documentType)
            ? { verificationStatus: 'PENDING', verifiedAt: null, verifiedById: null }
            : {}),
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'child.document_updated',
          entityType: 'Child',
          entityId: childId,
          organizationId: scope.organizationId,
          branchId: scope.branchIds[0] ?? null,
          data: {
            documentId,
            documentType: current.documentType,
            before,
            after,
            reverification: datesChanged && isMedicalType(current.documentType),
          },
          client,
        },
        tx,
      );
    });
    return this.toView(await this.load(documentId), todayIso());
  }

  /** Отметка проверки медицинского документа уполномоченным сотрудником (ТЗ 2.1.28). */
  async verify(
    ctx: AccessContext,
    user: RequestUser,
    childId: string,
    documentId: string,
    dto: VerifyDocumentDto,
    client: ClientInfo,
  ): Promise<ChildDocumentView> {
    const scope = await this.policy.assertChild(ctx, childId, PERMISSIONS.MEDICAL_MANAGE);
    const current = await this.findDocument(ctx, childId, documentId, scope);
    if (!isMedicalType(current.documentType))
      throw AppException.badRequest('Проверка выполняется для медицинских документов');
    if (dto.status === 'REJECTED' && !dto.comment?.trim())
      throw AppException.validation([
        { field: 'comment', messages: ['Укажите причину отклонения'] },
      ]);
    await this.prisma.$transaction(async (tx) => {
      await tx.childDocument.update({
        where: { id: documentId },
        data: {
          verificationStatus: dto.status,
          verifiedAt: new Date(),
          verifiedById: user.id,
          verificationComment: dto.comment?.trim() || null,
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'child.document_verified',
          entityType: 'Child',
          entityId: childId,
          organizationId: scope.organizationId,
          branchId: scope.branchIds[0] ?? null,
          data: {
            documentId,
            documentType: current.documentType,
            verification: { from: current.verificationStatus, to: dto.status },
          },
          client,
        },
        tx,
      );
    });
    return this.toView(await this.load(documentId), todayIso());
  }

  /** История конкретного документа — события общего журнала аудита ребёнка. */
  async history(ctx: AccessContext, childId: string, documentId: string): Promise<HistoryEntry[]> {
    const scope = await this.policy.assertChild(ctx, childId);
    await this.findDocument(ctx, childId, documentId, scope);
    const rows = await this.prisma.auditLog.findMany({
      where: {
        entityType: 'Child',
        entityId: childId,
        action: { startsWith: 'child.document_' },
        diff: { path: ['documentId'], equals: documentId },
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        action: true,
        diff: true,
        createdAt: true,
        actor: { select: { id: true, fullName: true } },
      },
    });
    return rows.map((r) => ({
      id: r.id,
      action: r.action,
      title: historyTitle(r.action),
      actor: r.actor,
      changes: r.diff,
      // Документы (в том числе медицинские) читаемых полей не раскрывают.
      fields: [],
      createdAt: r.createdAt.toISOString(),
    }));
  }

  async download(
    ctx: AccessContext,
    user: RequestUser,
    childId: string,
    documentId: string,
    client: ClientInfo,
  ) {
    const scope = await this.policy.assertChild(ctx, childId);
    const document = await this.findDocument(ctx, childId, documentId, scope);
    const object = await this.storage.getObjectStream(document.file.storageKey);
    await this.audit.record({
      actorUserId: user.id,
      action: 'child.document_downloaded',
      entityType: 'Child',
      entityId: childId,
      organizationId: scope.organizationId,
      branchId: scope.branchIds[0] ?? null,
      data: { documentId, documentType: document.documentType },
      client,
    });
    return {
      ...object,
      contentType: document.file.contentType,
      fileName: document.file.originalName,
    };
  }
}
