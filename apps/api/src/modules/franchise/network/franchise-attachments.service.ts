import { createHash, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { AttachmentView } from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { FranchiseAttachmentOwner } from '../../../generated/prisma/client.js';
import { AuditService } from '../../audit/audit.service.js';
import {
  assertUpload,
  sanitizeFileName,
  type UploadedFileLike,
} from '../../children-parents/shared/file-validation.js';
import { ImageProcessingService } from '../../storage/image-processing.service.js';
import { StorageService } from '../../storage/storage.service.js';

export const FRANCHISE_ATTACHMENT_CATEGORY = 'franchise-attachment';
const MAX_FILES_PER_OWNER = 20;

export interface AttachmentOwner {
  type: FranchiseAttachmentOwner;
  id: string;
  organizationId: string;
}

/**
 * Вложения рекомендаций, обращений и вкладки «Территория»: приватное хранилище, запись в реестре `files` с
 * владельцем — организация франчайзи, тип по содержимому, лимит размера общий. Право на владельца проверяет
 * вызывающий сервис; отдача — только потоком через API (публичных ссылок нет).
 */
@Injectable()
export class FranchiseAttachmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
    private readonly images: ImageProcessingService,
  ) {}

  async list(owner: AttachmentOwner): Promise<AttachmentView[]> {
    const rows = await this.prisma.franchiseAttachment.findMany({
      where: { ownerType: owner.type, ownerId: owner.id, organizationId: owner.organizationId },
      include: { file: true },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((r) => ({
      id: r.fileId,
      originalName: r.file.originalName,
      contentType: r.file.contentType,
      sizeBytes: r.file.sizeBytes,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  async upload(
    user: RequestUser,
    owner: AttachmentOwner,
    file: UploadedFileLike | undefined,
    client: ClientInfo,
  ): Promise<AttachmentView> {
    const detected = assertUpload(file);
    const f = file as UploadedFileLike;
    const processed = await this.images.process(f.buffer, detected, 'document');
    const key = this.storage.buildObjectKey({
      organizationId: owner.organizationId,
      category: FRANCHISE_ATTACHMENT_CATEGORY,
    });
    await this.storage.putObject(key, processed.buffer, processed.mime);
    try {
      return await this.prisma.$transaction(async (tx) => {
        // Лимит файлов проверяется под блокировкой владельца: параллельные загрузки не обходят его.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`fr-attach:${owner.type}:${owner.id}`}, 0))`;
        if (
          (await tx.franchiseAttachment.count({
            where: { ownerType: owner.type, ownerId: owner.id },
          })) >= MAX_FILES_PER_OWNER
        )
          throw AppException.badRequest(`Не более ${MAX_FILES_PER_OWNER} файлов`);
        const stored = await tx.storedFile.create({
          data: {
            organizationId: owner.organizationId,
            storageKey: key,
            originalName: sanitizeFileName(f.originalname, `file-${randomUUID()}`),
            contentType: processed.mime,
            sizeBytes: processed.buffer.length,
            checksumSha256: createHash('sha256').update(processed.buffer).digest('hex'),
            category: FRANCHISE_ATTACHMENT_CATEGORY,
            uploadedById: user.id,
          },
        });
        const link = await tx.franchiseAttachment.create({
          data: {
            organizationId: owner.organizationId,
            ownerType: owner.type,
            ownerId: owner.id,
            fileId: stored.id,
            addedById: user.id,
          },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'franchise.attachment.added',
            entityType: `Franchise${owner.type}`,
            entityId: owner.id,
            organizationId: owner.organizationId,
            data: { fileId: stored.id, ownerType: owner.type },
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

  async remove(user: RequestUser, owner: AttachmentOwner, fileId: string, client: ClientInfo) {
    const key = await this.prisma.$transaction(async (tx) => {
      const link = await tx.franchiseAttachment.findFirst({
        where: { ownerType: owner.type, ownerId: owner.id, fileId },
        include: { file: true },
      });
      if (!link) throw AppException.notFound('Файл не найден');
      await tx.franchiseAttachment.delete({ where: { id: link.id } });
      await tx.storedFile.delete({ where: { id: fileId } });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'franchise.attachment.removed',
          entityType: `Franchise${owner.type}`,
          entityId: owner.id,
          organizationId: owner.organizationId,
          data: { fileId },
          client,
        },
        tx,
      );
      return link.file.storageKey;
    });
    await this.storage.deleteObject(key).catch(() => undefined);
  }

  async download(user: RequestUser, owner: AttachmentOwner, fileId: string, client: ClientInfo) {
    const link = await this.prisma.franchiseAttachment.findFirst({
      where: {
        ownerType: owner.type,
        ownerId: owner.id,
        fileId,
        organizationId: owner.organizationId,
      },
      include: { file: true },
    });
    if (!link || link.file.organizationId !== owner.organizationId)
      throw AppException.notFound('Файл не найден');
    await this.audit.record({
      actorUserId: user.id,
      action: 'franchise.attachment.downloaded',
      entityType: `Franchise${owner.type}`,
      entityId: owner.id,
      organizationId: owner.organizationId,
      data: { fileId },
      client,
    });
    const { stream } = await this.storage.getObjectStream(link.file.storageKey);
    return { stream, contentType: link.file.contentType, fileName: link.file.originalName };
  }
}
