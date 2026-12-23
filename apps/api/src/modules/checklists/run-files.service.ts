import { createHash, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { CHECKLIST_LIMITS, type ChecklistPurpose } from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import {
  assertUpload,
  sanitizeFileName,
  type AllowedMime,
  type UploadedFileLike,
} from '../children-parents/shared/file-validation.js';
import { ImageProcessingService } from '../storage/image-processing.service.js';
import { StorageService } from '../storage/storage.service.js';
import type { FileUploadDto } from './checklists.dto.js';
import { RunsService } from './runs.service.js';

export const CHECKLIST_FILE_CATEGORY = 'checklist';
const IMAGES: AllowedMime[] = ['image/jpeg', 'image/png', 'image/webp'];

/**
 * Файлы прохождений и аудитов (ТЗ 2.5.8, 2.5.12, 2.5.14): приватное хранилище, владелец файла — организация
 * прохождения (проверяет и триггер БД), тип определяется по содержимому, лимит размера — общий (20 МБ),
 * отдача только через API с проверкой права чтения прохождения. Менять файлы можно, пока прохождение не завершено.
 */
@Injectable()
export class RunFilesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
    private readonly images: ImageProcessingService,
    private readonly runs: RunsService,
  ) {}

  async upload(
    ctx: AccessContext,
    user: RequestUser,
    purpose: ChecklistPurpose,
    runId: string,
    file: UploadedFileLike | undefined,
    dto: FileUploadDto,
    client: ClientInfo,
  ) {
    const run = await this.runs.loadForAct(ctx, user, runId, purpose);
    if ((dto.itemId ? 1 : 0) + (dto.findingId ? 1 : 0) !== 1)
      throw AppException.badRequest('Укажите ровно одно: пункт или замечание');
    const item = dto.itemId
      ? await this.prisma.checklistItem.findFirst({
          where: { id: dto.itemId, versionId: run.versionId },
        })
      : null;
    if (dto.itemId && !item) throw AppException.notFound('Пункт не найден');
    if (dto.findingId) {
      if (purpose !== 'AUDIT') throw AppException.badRequest('Замечания есть только в аудитах');
      if (dto.kind === 'SIGNATURE')
        throw AppException.badRequest('Подпись прикладывается к пункту');
      const f = await this.prisma.checklistFinding.findFirst({
        where: { id: dto.findingId, runId },
      });
      if (!f) throw AppException.notFound('Замечание не найдено');
    }
    if (dto.kind === 'PHOTO' && item && item.answerType !== 'PHOTO')
      throw AppException.badRequest(
        'Фото прикладывается к пункту типа «Фото»; к другим пунктам — обычное вложение',
      );
    if (dto.kind === 'SIGNATURE' && item?.answerType !== 'SIGNATURE')
      throw AppException.badRequest('Изображение подписи прикладывается к пункту типа «Подпись»');
    const allowed: AllowedMime[] =
      dto.kind === 'ATTACHMENT' ? ['application/pdf', ...IMAGES] : IMAGES;
    const detected = assertUpload(file, allowed);
    const f = file as UploadedFileLike;
    const processed = await this.images.process(f.buffer, detected, 'document');
    const key = this.storage.buildObjectKey({
      organizationId: run.organizationId,
      branchId: run.branchId,
      category: CHECKLIST_FILE_CATEGORY,
    });
    await this.storage.putObject(key, processed.buffer, processed.mime);
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.runs.lock(tx, runId);
        if ((await tx.checklistFile.count({ where: { runId } })) >= CHECKLIST_LIMITS.filesPerRun)
          throw AppException.badRequest(
            `Не более ${CHECKLIST_LIMITS.filesPerRun} файлов в прохождении`,
          );
        let answerId: string | null = null;
        if (item) {
          const answer =
            (await tx.checklistAnswer.findUnique({
              where: { runId_itemId: { runId, itemId: item.id } },
            })) ??
            (await tx.checklistAnswer.create({
              data: { runId, itemId: item.id, answeredById: user.id },
            }));
          answerId = answer.id;
          const sameKind = await tx.checklistFile.count({ where: { answerId, kind: dto.kind } });
          if (dto.kind === 'SIGNATURE' && sameKind > 0)
            throw AppException.conflict('Подпись уже приложена: сначала удалите прежнюю');
          if (dto.kind !== 'SIGNATURE' && sameKind >= CHECKLIST_LIMITS.photosPerAnswer)
            throw AppException.badRequest(
              `Не более ${CHECKLIST_LIMITS.photosPerAnswer} файлов к одному пункту`,
            );
        } else if (
          (await tx.checklistFile.count({ where: { findingId: dto.findingId } })) >=
          CHECKLIST_LIMITS.filesPerFinding
        ) {
          throw AppException.badRequest(
            `Не более ${CHECKLIST_LIMITS.filesPerFinding} файлов к замечанию`,
          );
        }
        const stored = await tx.storedFile.create({
          data: {
            organizationId: run.organizationId,
            storageKey: key,
            originalName: sanitizeFileName(f.originalname, `checklist-${randomUUID()}`),
            contentType: processed.mime,
            sizeBytes: processed.buffer.length,
            checksumSha256: createHash('sha256').update(processed.buffer).digest('hex'),
            category: CHECKLIST_FILE_CATEGORY,
            uploadedById: user.id,
          },
        });
        const link = await tx.checklistFile.create({
          data: {
            runId,
            answerId,
            findingId: dto.findingId ?? null,
            fileId: stored.id,
            kind: dto.kind,
            addedById: user.id,
          },
        });
        if (dto.kind === 'SIGNATURE' && answerId) {
          // Автор и время подписи — серверные; изображение не является ЭЦП (ADR-070).
          await tx.checklistAnswer.update({
            where: { id: answerId },
            data: { signatureKind: 'DRAWN_IMAGE', signedById: user.id, signedAt: new Date() },
          });
        }
        await this.runs.event(tx, runId, user.id, 'FILE_ADDED', {
          fileId: stored.id,
          kind: dto.kind,
          itemId: dto.itemId ?? null,
          findingId: dto.findingId ?? null,
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'checklists.file_added',
            entityType: 'ChecklistRun',
            entityId: runId,
            organizationId: run.organizationId,
            branchId: run.branchId,
            data: { fileId: stored.id, kind: dto.kind },
            client,
          },
          tx,
        );
        return {
          id: stored.id,
          kind: link.kind,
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
    purpose: ChecklistPurpose,
    runId: string,
    fileId: string,
    client: ClientInfo,
  ): Promise<void> {
    const run = await this.runs.loadForAct(ctx, user, runId, purpose);
    const key = await this.prisma.$transaction(async (tx) => {
      await this.runs.lock(tx, runId);
      const link = await tx.checklistFile.findFirst({
        where: { runId, fileId },
        include: { file: true },
      });
      if (!link) throw AppException.notFound('Файл не найден');
      if (link.kind === 'SIGNATURE' && link.answerId) {
        await tx.checklistAnswer.update({
          where: { id: link.answerId },
          data: { signatureKind: null, signedById: null, signedAt: null },
        });
      }
      await tx.checklistFile.delete({ where: { id: link.id } });
      await tx.storedFile.delete({ where: { id: fileId } });
      await this.runs.event(tx, runId, user.id, 'FILE_REMOVED', { fileId, kind: link.kind });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'checklists.file_removed',
          entityType: 'ChecklistRun',
          entityId: runId,
          organizationId: run.organizationId,
          branchId: run.branchId,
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
    purpose: ChecklistPurpose,
    runId: string,
    fileId: string,
    client: ClientInfo,
  ) {
    const run = await this.runs.loadHead(ctx, user, runId, purpose);
    const link = await this.prisma.checklistFile.findFirst({
      where: { runId, fileId },
      include: { file: true },
    });
    // Файл обязан принадлежать организации прохождения (страховка к триггеру БД).
    if (!link || link.file.organizationId !== run.organizationId)
      throw AppException.notFound('Файл не найден');
    await this.audit.record({
      actorUserId: user.id,
      action: 'checklists.file_downloaded',
      entityType: 'ChecklistRun',
      entityId: runId,
      organizationId: run.organizationId,
      branchId: run.branchId,
      data: { fileId },
      client,
    });
    const { stream } = await this.storage.getObjectStream(link.file.storageKey);
    return { stream, contentType: link.file.contentType, fileName: link.file.originalName };
  }
}
