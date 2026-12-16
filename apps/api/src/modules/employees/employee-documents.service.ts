import { createHash, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  COACH_REQUIRED_DOCUMENT_TYPES,
  PERMISSIONS,
  isSensitiveEmployeeDocumentType,
  type CoachCertificateStatusView,
  type EmployeeDocumentType,
  type EmployeeDocumentView,
  type EmployeeDocumentsResponse,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import {
  assertUpload,
  sanitizeFileName,
  type UploadedFileLike,
} from '../children-parents/shared/file-validation.js';
import { dateOnly, parseDateOnly, todayIso } from '../children-parents/shared/normalize.js';
import { isRealDate } from '../children-parents/shared/validation.js';
import { ImageProcessingService } from '../storage/image-processing.service.js';
import { StorageService } from '../storage/storage.service.js';
import { DirectoriesService } from './directories.service.js';
import { computeDocumentStatus } from './document-status.js';
import { EmployeeAccess, type EmployeeScopeInfo } from './employee-access.js';
import type {
  UpdateEmployeeDocumentDto,
  UploadEmployeeDocumentDto,
  VerifyEmployeeDocumentDto,
} from './employees.dto.js';

const DOCUMENT_SELECT = {
  id: true,
  type: true,
  title: true,
  issuedOn: true,
  validUntil: true,
  verificationStatus: true,
  verifiedAt: true,
  archivedAt: true,
  createdAt: true,
  file: { select: { originalName: true, contentType: true, sizeBytes: true, storageKey: true } },
  uploadedBy: { select: { id: true, fullName: true } },
  verifiedBy: { select: { id: true, fullName: true } },
} as const satisfies Prisma.EmployeeDocumentSelect;

type DocumentRow = Prisma.EmployeeDocumentGetPayload<{ select: typeof DOCUMENT_SELECT }>;

const d = (value: Date | null) => (value ? dateOnly(value) : null);

/**
 * Документы сотрудников (ТЗ 2.3.2–2.3.3), в т.ч. 4 справки тренера. Файлы — в приватном хранилище,
 * отдаются только через API. Справки и медкнижка — «чувствительные»: право
 * employees.documents.medical.read, без него — 403, в списки не попадают. Просмотр карточки и
 * скачивание чувствительного документа — события аудита (содержимое и названия в аудит не пишутся).
 * Статус «действует/истекает/истёк/отсутствует» вычисляется; блокировок и штрафов нет.
 */
@Injectable()
export class EmployeeDocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: EmployeeAccess,
    private readonly directories: DirectoriesService,
    private readonly storage: StorageService,
    private readonly images: ImageProcessingService,
    private readonly audit: AuditService,
  ) {}

  private canRead(
    ctx: AccessContext,
    info: EmployeeScopeInfo,
    type: EmployeeDocumentType,
  ): boolean {
    return this.access.can(
      ctx,
      isSensitiveEmployeeDocumentType(type)
        ? PERMISSIONS.EMPLOYEES_DOCUMENTS_MEDICAL_READ
        : PERMISSIONS.EMPLOYEES_DOCUMENTS_READ,
      info,
    );
  }

  private assertCanRead(ctx: AccessContext, info: EmployeeScopeInfo, type: EmployeeDocumentType) {
    if (!this.canRead(ctx, info, type)) {
      throw AppException.forbidden(
        isSensitiveEmployeeDocumentType(type)
          ? 'Нет права на просмотр медицинских документов и справок сотрудников'
          : 'Нет права на просмотр документов сотрудников',
      );
    }
  }

  /** Загрузка и изменение: управление документами + (для чувствительных) право на их просмотр. */
  private assertCanManage(ctx: AccessContext, info: EmployeeScopeInfo, type: EmployeeDocumentType) {
    if (!this.access.can(ctx, PERMISSIONS.EMPLOYEES_DOCUMENTS_MANAGE, info)) {
      throw AppException.forbidden();
    }
    this.assertCanRead(ctx, info, type);
  }

  private toView(row: DocumentRow, today: string, expiringDays: number): EmployeeDocumentView {
    const validUntil = d(row.validUntil);
    return {
      id: row.id,
      type: row.type,
      isSensitive: isSensitiveEmployeeDocumentType(row.type),
      title: row.title,
      issuedOn: d(row.issuedOn),
      validUntil,
      status: computeDocumentStatus(validUntil, today, expiringDays),
      fileName: row.file.originalName,
      contentType: row.file.contentType,
      sizeBytes: row.file.sizeBytes,
      verificationStatus: row.verificationStatus,
      verifiedAt: row.verifiedAt?.toISOString() ?? null,
      verifiedBy: row.verifiedBy ? { id: row.verifiedBy.id, name: row.verifiedBy.fullName } : null,
      archivedAt: row.archivedAt?.toISOString() ?? null,
      uploadedBy: row.uploadedBy ? { id: row.uploadedBy.id, name: row.uploadedBy.fullName } : null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async list(
    ctx: AccessContext,
    employeeId: string,
    includeArchived = false,
  ): Promise<EmployeeDocumentsResponse> {
    const info = await this.access.assert(ctx, employeeId);
    const canGeneral = this.access.can(ctx, PERMISSIONS.EMPLOYEES_DOCUMENTS_READ, info);
    const canMedical = this.access.can(ctx, PERMISSIONS.EMPLOYEES_DOCUMENTS_MEDICAL_READ, info);
    if (!canGeneral && !canMedical)
      throw AppException.forbidden('Нет права на просмотр документов');

    const [rows, expiringDays, coach] = await Promise.all([
      this.prisma.employeeDocument.findMany({
        where: { employeeId, ...(includeArchived ? {} : { archivedAt: null }) },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: DOCUMENT_SELECT,
      }),
      this.directories.expiringDays(info.organizationId),
      this.prisma.coach.findUnique({ where: { employeeId }, select: { id: true } }),
    ]);
    const today = todayIso();
    const visible = rows.filter((row) => this.canRead(ctx, info, row.type));
    let coachCertificates: CoachCertificateStatusView[] | null = null;
    if (coach && canMedical) {
      const active = rows.filter((row) => row.archivedAt === null);
      coachCertificates = COACH_REQUIRED_DOCUMENT_TYPES.map((type) => {
        const doc = active.find((row) => row.type === type);
        return doc
          ? {
              type,
              status: computeDocumentStatus(d(doc.validUntil), today, expiringDays),
              documentId: doc.id,
              issuedOn: d(doc.issuedOn),
              validUntil: d(doc.validUntil),
            }
          : {
              type,
              status: 'MISSING' as const,
              documentId: null,
              issuedOn: null,
              validUntil: null,
            };
      });
    }
    return {
      items: visible.map((row) => this.toView(row, today, expiringDays)),
      coachCertificates,
      expiringDays,
    };
  }

  private validateDates(issuedOn?: string | null, validUntil?: string | null) {
    for (const [field, value] of Object.entries({ issuedOn, validUntil })) {
      if (value && !isRealDate(value)) {
        throw AppException.validation([{ field, messages: ['Некорректная дата'] }]);
      }
    }
    if (issuedOn && issuedOn > todayIso()) {
      throw AppException.validation([
        { field: 'issuedOn', messages: ['Дата выдачи не может быть в будущем'] },
      ]);
    }
    if (issuedOn && validUntil && validUntil < issuedOn) {
      throw AppException.validation([
        { field: 'validUntil', messages: ['Срок действия раньше даты выдачи'] },
      ]);
    }
  }

  async upload(
    ctx: AccessContext,
    user: RequestUser,
    employeeId: string,
    dto: UploadEmployeeDocumentDto,
    file: UploadedFileLike | undefined,
    client: ClientInfo,
  ): Promise<EmployeeDocumentView> {
    const info = await this.access.assert(ctx, employeeId, PERMISSIONS.EMPLOYEES_DOCUMENTS_MANAGE);
    this.assertCanManage(ctx, info, dto.type);
    this.validateDates(dto.issuedOn, dto.validUntil);
    const detected = assertUpload(file);
    const original = file as UploadedFileLike;
    const processed = await this.images.process(original.buffer, detected, 'document');
    const key = this.storage.buildObjectKey({
      organizationId: info.organizationId,
      category: 'employee-documents',
    });
    await this.storage.putObject(key, processed.buffer, processed.mime);

    try {
      const documentId = await this.prisma.$transaction(async (tx) => {
        // Сериализация загрузок по сотруднику: «заменить действующую справку» не гоняется с параллельной.
        await tx.$queryRaw`SELECT id FROM employees WHERE id = ${employeeId}::uuid FOR UPDATE`;
        // Новая справка заменяет действующую того же типа: прежняя уходит в архив (история сохраняется).
        let archivedId: string | null = null;
        if (isSensitiveEmployeeDocumentType(dto.type)) {
          const previous = await tx.employeeDocument.findFirst({
            where: { employeeId, type: dto.type, archivedAt: null },
            select: { id: true },
          });
          if (previous) {
            await tx.employeeDocument.update({
              where: { id: previous.id },
              data: { archivedAt: new Date() },
            });
            archivedId = previous.id;
          }
        }
        const stored = await tx.storedFile.create({
          data: {
            organizationId: info.organizationId,
            storageKey: key,
            originalName: sanitizeFileName(original.originalname, `document-${randomUUID()}`),
            contentType: processed.mime,
            sizeBytes: processed.buffer.length,
            checksumSha256: createHash('sha256').update(processed.buffer).digest('hex'),
            category: 'employee-document',
            uploadedById: user.id,
          },
        });
        const created = await tx.employeeDocument.create({
          data: {
            organizationId: info.organizationId,
            employeeId,
            type: dto.type,
            title: dto.title?.trim() || null,
            issuedOn: dto.issuedOn ? parseDateOnly(dto.issuedOn) : null,
            validUntil: dto.validUntil ? parseDateOnly(dto.validUntil) : null,
            fileId: stored.id,
            uploadedById: user.id,
          },
          select: { id: true },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'employee.document_uploaded',
            entityType: 'Employee',
            entityId: employeeId,
            organizationId: info.organizationId,
            branchId: info.branchIds[0] ?? null,
            // Без названия и содержимого: только тип, сроки и размер.
            data: {
              documentId: created.id,
              documentType: dto.type,
              issuedOn: dto.issuedOn ?? null,
              validUntil: dto.validUntil ?? null,
              sizeBytes: processed.buffer.length,
              archivedDocumentId: archivedId,
            },
            client,
          },
          tx,
        );
        return created.id;
      });
      return await this.viewOne(documentId, info.organizationId);
    } catch (error) {
      await this.storage.deleteObject(key).catch(() => undefined);
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw AppException.conflict('Документ уже загружен или обновляется: повторите попытку');
      }
      throw error;
    }
  }

  private async viewOne(documentId: string, organizationId: string): Promise<EmployeeDocumentView> {
    const row = await this.prisma.employeeDocument.findUniqueOrThrow({
      where: { id: documentId },
      select: DOCUMENT_SELECT,
    });
    return this.toView(row, todayIso(), await this.directories.expiringDays(organizationId));
  }

  private async find(employeeId: string, documentId: string) {
    const row = await this.prisma.employeeDocument.findFirst({
      where: { id: documentId, employeeId },
      select: DOCUMENT_SELECT,
    });
    if (!row) throw AppException.notFound('Документ не найден');
    return row;
  }

  /** Карточка одного документа. Просмотр чувствительного документа журналируется. */
  async get(
    ctx: AccessContext,
    user: RequestUser,
    employeeId: string,
    documentId: string,
    client: ClientInfo,
  ): Promise<EmployeeDocumentView> {
    const info = await this.access.assert(ctx, employeeId);
    const row = await this.find(employeeId, documentId);
    this.assertCanRead(ctx, info, row.type);
    if (isSensitiveEmployeeDocumentType(row.type)) {
      await this.audit.record({
        actorUserId: user.id,
        action: 'employee.document_viewed',
        entityType: 'Employee',
        entityId: employeeId,
        organizationId: info.organizationId,
        branchId: info.branchIds[0] ?? null,
        data: { documentId, documentType: row.type },
        client,
      });
    }
    return this.toView(row, todayIso(), await this.directories.expiringDays(info.organizationId));
  }

  async update(
    ctx: AccessContext,
    user: RequestUser,
    employeeId: string,
    documentId: string,
    dto: UpdateEmployeeDocumentDto,
    client: ClientInfo,
  ): Promise<EmployeeDocumentView> {
    const info = await this.access.assert(ctx, employeeId, PERMISSIONS.EMPLOYEES_DOCUMENTS_MANAGE);
    const current = await this.find(employeeId, documentId);
    this.assertCanManage(ctx, info, current.type);
    if (current.archivedAt) throw AppException.conflict('Архивный документ не редактируется');
    const issuedOn = dto.issuedOn === undefined ? d(current.issuedOn) : dto.issuedOn;
    const validUntil = dto.validUntil === undefined ? d(current.validUntil) : dto.validUntil;
    this.validateDates(issuedOn, validUntil);
    const datesChanged = issuedOn !== d(current.issuedOn) || validUntil !== d(current.validUntil);
    await this.prisma.$transaction(async (tx) => {
      await tx.employeeDocument.update({
        where: { id: documentId },
        data: {
          ...(dto.title !== undefined ? { title: dto.title?.trim() || null } : {}),
          issuedOn: issuedOn ? parseDateOnly(issuedOn) : null,
          validUntil: validUntil ? parseDateOnly(validUntil) : null,
          // Изменение сроков требует повторной проверки.
          ...(datesChanged
            ? { verificationStatus: 'PENDING', verifiedAt: null, verifiedById: null }
            : {}),
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'employee.document_updated',
          entityType: 'Employee',
          entityId: employeeId,
          organizationId: info.organizationId,
          branchId: info.branchIds[0] ?? null,
          data: {
            documentId,
            documentType: current.type,
            before: { issuedOn: d(current.issuedOn), validUntil: d(current.validUntil) },
            after: { issuedOn, validUntil },
            reverification: datesChanged,
          },
          client,
        },
        tx,
      );
    });
    return this.viewOne(documentId, info.organizationId);
  }

  async verify(
    ctx: AccessContext,
    user: RequestUser,
    employeeId: string,
    documentId: string,
    dto: VerifyEmployeeDocumentDto,
    client: ClientInfo,
  ): Promise<EmployeeDocumentView> {
    const info = await this.access.assert(ctx, employeeId, PERMISSIONS.EMPLOYEES_DOCUMENTS_MANAGE);
    const current = await this.find(employeeId, documentId);
    this.assertCanManage(ctx, info, current.type);
    if (current.archivedAt) throw AppException.conflict('Архивный документ не проверяется');
    await this.prisma.$transaction(async (tx) => {
      await tx.employeeDocument.update({
        where: { id: documentId },
        data: { verificationStatus: dto.status, verifiedAt: new Date(), verifiedById: user.id },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'employee.document_verified',
          entityType: 'Employee',
          entityId: employeeId,
          organizationId: info.organizationId,
          branchId: info.branchIds[0] ?? null,
          data: {
            documentId,
            documentType: current.type,
            verification: { from: current.verificationStatus, to: dto.status },
          },
          client,
        },
        tx,
      );
    });
    return this.viewOne(documentId, info.organizationId);
  }

  async archive(
    ctx: AccessContext,
    user: RequestUser,
    employeeId: string,
    documentId: string,
    client: ClientInfo,
  ): Promise<EmployeeDocumentView> {
    const info = await this.access.assert(ctx, employeeId, PERMISSIONS.EMPLOYEES_DOCUMENTS_MANAGE);
    const current = await this.find(employeeId, documentId);
    this.assertCanManage(ctx, info, current.type);
    if (current.archivedAt) throw AppException.conflict('Документ уже в архиве');
    await this.prisma.$transaction(async (tx) => {
      await tx.employeeDocument.update({
        where: { id: documentId },
        data: { archivedAt: new Date() },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'employee.document_archived',
          entityType: 'Employee',
          entityId: employeeId,
          organizationId: info.organizationId,
          branchId: info.branchIds[0] ?? null,
          data: { documentId, documentType: current.type },
          client,
        },
        tx,
      );
    });
    return this.viewOne(documentId, info.organizationId);
  }

  /** Скачивание файла: проверка права на вид документа, затем событие аудита, затем поток. */
  async download(
    ctx: AccessContext,
    user: RequestUser,
    employeeId: string,
    documentId: string,
    client: ClientInfo,
  ) {
    const info = await this.access.assert(ctx, employeeId);
    const row = await this.find(employeeId, documentId);
    this.assertCanRead(ctx, info, row.type);
    // Аудит скачивания пишется до открытия потока: нет записи — нет выдачи файла.
    await this.audit.record({
      actorUserId: user.id,
      action: 'employee.document_downloaded',
      entityType: 'Employee',
      entityId: employeeId,
      organizationId: info.organizationId,
      branchId: info.branchIds[0] ?? null,
      data: {
        documentId,
        documentType: row.type,
        sensitive: isSensitiveEmployeeDocumentType(row.type),
      },
      client,
    });
    const object = await this.storage.getObjectStream(row.file.storageKey);
    return { ...object, contentType: row.file.contentType, fileName: row.file.originalName };
  }
}
