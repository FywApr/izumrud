import { createHash, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import {
  assertUpload,
  sanitizeFileName,
  type UploadedFileLike,
} from '../children-parents/shared/file-validation.js';
import { ImageProcessingService } from '../storage/image-processing.service.js';
import { StorageService } from '../storage/storage.service.js';

export interface PreparedUpload {
  key: string;
  buffer: Buffer;
  mime: string;
  name: string;
}

/**
 * Чеки оплат и заявления на возврат — через существующий защищённый файловый сервис (ADR-017,
 * ADR-018, ADR-024): проверка сигнатуры, обработка изображений, ключ без ПДн, выдача через API.
 */
@Injectable()
export class FinanceFiles {
  constructor(
    private readonly storage: StorageService,
    private readonly images: ImageProcessingService,
  ) {}

  /** Загружает объект до транзакции; при ошибке транзакции вызывающий удаляет его (`discard`). */
  async prepare(
    file: UploadedFileLike | undefined,
    scope: { organizationId: string; branchId: string | null },
    category: 'payment-receipts' | 'refund-applications' | 'recalc-basis',
  ): Promise<PreparedUpload | null> {
    if (!file) return null;
    const detected = assertUpload(file);
    const processed = await this.images.process(file.buffer, detected, 'document');
    const key = this.storage.buildObjectKey({ ...scope, category });
    await this.storage.putObject(key, processed.buffer, processed.mime);
    return {
      key,
      buffer: processed.buffer,
      mime: processed.mime,
      name: sanitizeFileName(file.originalname, `${category}-${randomUUID()}`),
    };
  }

  async record(
    tx: Prisma.TransactionClient,
    upload: PreparedUpload,
    organizationId: string,
    category: string,
    userId: string,
  ) {
    const row = await tx.storedFile.create({
      data: {
        organizationId,
        storageKey: upload.key,
        originalName: upload.name,
        contentType: upload.mime,
        sizeBytes: upload.buffer.length,
        checksumSha256: createHash('sha256').update(upload.buffer).digest('hex'),
        category,
        uploadedById: userId,
      },
    });
    return row.id;
  }

  async discard(upload: PreparedUpload | null) {
    if (upload) await this.storage.deleteObject(upload.key).catch(() => undefined);
  }

  stream(storageKey: string) {
    return this.storage.getObjectStream(storageKey);
  }
}
