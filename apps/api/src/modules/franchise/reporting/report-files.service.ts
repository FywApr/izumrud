import { createHash, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { FranchiseReportFileView } from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AuditService } from '../../audit/audit.service.js';
import {
  assertUpload,
  sanitizeFileName,
  type UploadedFileLike,
} from '../../children-parents/shared/file-validation.js';
import { ImageProcessingService } from '../../storage/image-processing.service.js';
import { StorageService } from '../../storage/storage.service.js';
import { ReportingService } from './reporting.service.js';
import { OPEN_STATUSES } from './reporting-support.js';

export const REPORT_FILE_CATEGORY = 'franchise-report';
const MAX_FILES = 30;

/**
 * Файлы отчёта: приватное хранилище, запись в общем реестре `files` с владельцем — организация франчайзи
 * (ТЗ 2.5.14), ключ без ПДн. Менять вложения можно только в «Черновике» и «На доработке». Отдача — только через
 * API с проверкой права чтения отчёта (чужая организация — 404); публичных ссылок нет.
 */
@Injectable()
export class ReportFilesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
    private readonly images: ImageProcessingService,
    private readonly reporting: ReportingService,
  ) {}

  async upload(
    ctx: AccessContext,
    user: RequestUser,
    reportId: string,
    file: UploadedFileLike | undefined,
    client: ClientInfo,
  ): Promise<FranchiseReportFileView> {
    const report = await this.reporting.loadForSubmit(ctx, reportId);
    if (!(OPEN_STATUSES as readonly string[]).includes(report.status))
      throw AppException.conflict('Файлы можно менять только в черновике и при доработке');
    const detected = assertUpload(file);
    const f = file as UploadedFileLike;
    const processed = await this.images.process(f.buffer, detected, 'document');
    const key = this.storage.buildObjectKey({
      organizationId: report.organizationId,
      category: REPORT_FILE_CATEGORY,
    });
    await this.storage.putObject(key, processed.buffer, processed.mime);
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.reporting.lock(tx, reportId);
        const fresh = await tx.franchiseReport.findUniqueOrThrow({ where: { id: reportId } });
        if (!(OPEN_STATUSES as readonly string[]).includes(fresh.status))
          throw AppException.conflict('Файлы можно менять только в черновике и при доработке');
        if ((await tx.franchiseReportFile.count({ where: { reportId } })) >= MAX_FILES)
          throw AppException.badRequest(`Не более ${MAX_FILES} файлов в отчёте`);
        const stored = await tx.storedFile.create({
          data: {
            organizationId: report.organizationId,
            storageKey: key,
            originalName: sanitizeFileName(f.originalname, `report-${randomUUID()}`),
            contentType: processed.mime,
            sizeBytes: processed.buffer.length,
            checksumSha256: createHash('sha256').update(processed.buffer).digest('hex'),
            category: REPORT_FILE_CATEGORY,
            uploadedById: user.id,
          },
        });
        const link = await tx.franchiseReportFile.create({
          data: { reportId, fileId: stored.id, addedById: user.id },
        });
        await tx.franchiseReportEvent.create({
          data: {
            reportId,
            kind: 'FILE_ADDED',
            actorUserId: user.id,
            data: { fileId: stored.id, name: stored.originalName },
          },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'franchise.report.file_added',
            entityType: 'FranchiseReport',
            entityId: reportId,
            organizationId: report.organizationId,
            data: { fileId: stored.id },
            client,
          },
          tx,
        );
        return {
          id: stored.id,
          originalName: stored.originalName,
          contentType: stored.contentType,
          sizeBytes: stored.sizeBytes,
          createdAt: link.createdAt.toISOString(),
        };
      });
    } catch (e) {
      await this.storage.deleteObject(key).catch(() => undefined);
      throw e;
    }
  }

  async remove(
    ctx: AccessContext,
    user: RequestUser,
    reportId: string,
    fileId: string,
    client: ClientInfo,
  ): Promise<void> {
    const report = await this.reporting.loadForSubmit(ctx, reportId);
    const key = await this.prisma.$transaction(async (tx) => {
      await this.reporting.lock(tx, reportId);
      const fresh = await tx.franchiseReport.findUniqueOrThrow({ where: { id: reportId } });
      if (!(OPEN_STATUSES as readonly string[]).includes(fresh.status))
        throw AppException.conflict('Файлы можно менять только в черновике и при доработке');
      const link = await tx.franchiseReportFile.findFirst({
        where: { reportId, fileId },
        include: { file: true },
      });
      if (!link) throw AppException.notFound('Файл не найден');
      await tx.franchiseReportFile.delete({ where: { id: link.id } });
      await tx.storedFile.delete({ where: { id: fileId } });
      await tx.franchiseReportEvent.create({
        data: {
          reportId,
          kind: 'FILE_REMOVED',
          actorUserId: user.id,
          data: { fileId, name: link.file.originalName },
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'franchise.report.file_removed',
          entityType: 'FranchiseReport',
          entityId: reportId,
          organizationId: report.organizationId,
          data: { fileId },
          client,
        },
        tx,
      );
      return link.file.storageKey;
    });
    await this.storage.deleteObject(key).catch(() => undefined);
  }

  async download(
    ctx: AccessContext,
    user: RequestUser,
    reportId: string,
    fileId: string,
    client: ClientInfo,
  ) {
    const report = await this.reporting.loadForRead(ctx, reportId);
    const link = await this.prisma.franchiseReportFile.findFirst({
      where: { reportId, fileId },
      include: { file: true },
    });
    // Файл обязан принадлежать организации отчёта (страховка к триггеру БД).
    if (!link || link.file.organizationId !== report.organizationId)
      throw AppException.notFound('Файл не найден');
    await this.audit.record({
      actorUserId: user.id,
      action: 'franchise.report.file_downloaded',
      entityType: 'FranchiseReport',
      entityId: reportId,
      organizationId: report.organizationId,
      data: { fileId },
      client,
    });
    const { stream } = await this.storage.getObjectStream(link.file.storageKey);
    return { stream, contentType: link.file.contentType, fileName: link.file.originalName };
  }
}
