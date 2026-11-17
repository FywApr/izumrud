import { createHash, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  MEDICAL_DOCUMENT_TYPES,
  PERMISSIONS,
  type ChildDocumentType,
  type ChildDocumentView,
  type ChildDocumentsResponse,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AuditService } from '../../audit/audit.service.js';
import { StorageService } from '../../storage/storage.service.js';
import { ChildrenAccessPolicy, type ChildScopeInfo } from '../shared/access.policy.js';
import {
  assertUpload,
  sanitizeFileName,
  type UploadedFileLike,
} from '../shared/file-validation.js';
import { dateOnly, parseDateOnly, todayIso } from '../shared/normalize.js';
import { isRealDate } from '../shared/validation.js';
import type { UpdateDocumentDto, UploadDocumentDto } from './dto/document.dto.js';

const DOCUMENT_SELECT = {
  id: true,
  documentType: true,
  title: true,
  issuedAt: true,
  expiresAt: true,
  status: true,
  createdAt: true,
  file: { select: { originalName: true, contentType: true, sizeBytes: true, storageKey: true } },
  uploadedBy: { select: { id: true, fullName: true } },
} as const;

export const isMedicalType = (type: ChildDocumentType) => MEDICAL_DOCUMENT_TYPES.includes(type);

/**
 * Документы ребёнка (ТЗ 2.1.2). Файлы — в приватном объектном хранилище, отдаются только через
 * API после проверки прав. Медицинские документы требуют documents.medical.read (ТЗ 2.1.11).
 */
@Injectable()
export class ChildDocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: ChildrenAccessPolicy,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
  ) {}

  private canReadType(ctx: AccessContext, scope: ChildScopeInfo, type: ChildDocumentType): boolean {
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

  private toView(
    row: {
      id: string;
      documentType: ChildDocumentType;
      title: string | null;
      issuedAt: Date | null;
      expiresAt: Date | null;
      status: 'ACTIVE' | 'ARCHIVED';
      createdAt: Date;
      file: { originalName: string; contentType: string; sizeBytes: number };
      uploadedBy: { id: string; fullName: string } | null;
    },
    today: string,
  ): ChildDocumentView {
    const expiresAt = row.expiresAt ? dateOnly(row.expiresAt) : null;
    return {
      id: row.id,
      documentType: row.documentType,
      isMedical: isMedicalType(row.documentType),
      title: row.title,
      fileName: row.file.originalName,
      contentType: row.file.contentType,
      sizeBytes: row.file.sizeBytes,
      issuedAt: row.issuedAt ? dateOnly(row.issuedAt) : null,
      expiresAt,
      status: row.status,
      isExpired: expiresAt !== null && expiresAt < today,
      uploadedBy: row.uploadedBy,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private validateDates(issuedAt?: string | null, expiresAt?: string | null) {
    for (const [field, value] of [
      ['issuedAt', issuedAt],
      ['expiresAt', expiresAt],
    ] as const) {
      if (value && !isRealDate(value))
        throw AppException.validation([{ field, messages: ['Некорректная дата'] }]);
    }
    if (issuedAt && issuedAt > todayIso()) {
      throw AppException.validation([
        { field: 'issuedAt', messages: ['Дата выдачи не может быть в будущем'] },
      ]);
    }
    if (issuedAt && expiresAt && expiresAt < issuedAt) {
      throw AppException.validation([
        { field: 'expiresAt', messages: ['Срок действия раньше даты выдачи'] },
      ]);
    }
  }

  async upload(
    ctx: AccessContext,
    user: RequestUser,
    childId: string,
    dto: UploadDocumentDto,
    file: UploadedFileLike | undefined,
    client: ClientInfo,
  ): Promise<ChildDocumentView> {
    const scope = await this.policy.assertChild(ctx, childId, PERMISSIONS.DOCUMENTS_UPLOAD);
    if (isMedicalType(dto.documentType) && !this.canReadType(ctx, scope, dto.documentType)) {
      throw AppException.forbidden(
        'Загрузка медицинских документов требует права documents.medical.read',
      );
    }
    this.validateDates(dto.issuedAt, dto.expiresAt);
    const mime = assertUpload(file);
    const upload = file as UploadedFileLike;

    const key = this.storage.buildObjectKey({
      organizationId: scope.organizationId,
      category: 'child-documents',
    });
    await this.storage.putObject(key, upload.buffer, mime);
    try {
      const documentId = await this.prisma.$transaction(async (tx) => {
        const stored = await tx.storedFile.create({
          data: {
            organizationId: scope.organizationId,
            storageKey: key,
            originalName: sanitizeFileName(upload.originalname, `document-${randomUUID()}`),
            contentType: mime,
            sizeBytes: upload.size,
            checksumSha256: createHash('sha256').update(upload.buffer).digest('hex'),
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
            uploadedById: user.id,
          },
        });
        // Название файла и содержимое в аудит не пишутся (могут содержать ПДн/диагноз).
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
              sizeBytes: upload.size,
            },
            client,
          },
          tx,
        );
        return document.id;
      });
      const row = await this.prisma.childDocument.findUniqueOrThrow({
        where: { id: documentId },
        select: DOCUMENT_SELECT,
      });
      return this.toView(row, todayIso());
    } catch (error) {
      await this.storage.deleteObject(key).catch(() => undefined);
      throw error;
    }
  }

  private async findDocument(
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
    const issuedAt =
      dto.issuedAt === undefined
        ? current.issuedAt
          ? dateOnly(current.issuedAt)
          : null
        : dto.issuedAt;
    const expiresAt =
      dto.expiresAt === undefined
        ? current.expiresAt
          ? dateOnly(current.expiresAt)
          : null
        : dto.expiresAt;
    this.validateDates(issuedAt, expiresAt);

    await this.prisma.$transaction(async (tx) => {
      await tx.childDocument.update({
        where: { id: documentId },
        data: {
          ...(dto.title !== undefined ? { title: dto.title?.trim() || null } : {}),
          ...(dto.issuedAt !== undefined
            ? { issuedAt: dto.issuedAt ? parseDateOnly(dto.issuedAt) : null }
            : {}),
          ...(dto.expiresAt !== undefined
            ? { expiresAt: dto.expiresAt ? parseDateOnly(dto.expiresAt) : null }
            : {}),
          ...(dto.status ? { status: dto.status } : {}),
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
          before: {
            documentId,
            issuedAt: current.issuedAt ? dateOnly(current.issuedAt) : null,
            expiresAt: current.expiresAt ? dateOnly(current.expiresAt) : null,
            status: current.status,
          },
          after: { documentId, issuedAt, expiresAt, status: dto.status ?? current.status },
          client,
        },
        tx,
      );
    });
    const row = await this.prisma.childDocument.findUniqueOrThrow({
      where: { id: documentId },
      select: DOCUMENT_SELECT,
    });
    return this.toView(row, todayIso());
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
