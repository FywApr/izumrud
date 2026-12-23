import { createHash, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client.js';
import {
  assertUpload,
  sanitizeFileName,
  type UploadedFileLike,
} from '../../children-parents/shared/file-validation.js';
import { ImageProcessingService } from '../../storage/image-processing.service.js';
import { StorageService } from '../../storage/storage.service.js';

export interface PreparedExpenseFile {
  key: string;
  buffer: Buffer;
  mime: string;
  name: string;
}

export const EXPENSE_FILE_CATEGORY = 'expense-basis';

/** Файл-основание расхода — через общее защищённое хранилище (сигнатура, размер, ключ без ПДн). */
@Injectable()
export class ExpenseFiles {
  constructor(
    private readonly storage: StorageService,
    private readonly images: ImageProcessingService,
  ) {}

  async prepare(
    file: UploadedFileLike | undefined,
    scope: { organizationId: string; branchId: string | null },
  ): Promise<PreparedExpenseFile> {
    const detected = assertUpload(file);
    const f = file as UploadedFileLike;
    const processed = await this.images.process(f.buffer, detected, 'document');
    const key = this.storage.buildObjectKey({ ...scope, category: EXPENSE_FILE_CATEGORY });
    await this.storage.putObject(key, processed.buffer, processed.mime);
    return {
      key,
      buffer: processed.buffer,
      mime: processed.mime,
      name: sanitizeFileName(f.originalname, `${EXPENSE_FILE_CATEGORY}-${randomUUID()}`),
    };
  }

  async record(
    tx: Prisma.TransactionClient,
    upload: PreparedExpenseFile,
    organizationId: string,
    userId: string,
  ): Promise<string> {
    const row = await tx.storedFile.create({
      data: {
        organizationId,
        storageKey: upload.key,
        originalName: upload.name,
        contentType: upload.mime,
        sizeBytes: upload.buffer.length,
        checksumSha256: createHash('sha256').update(upload.buffer).digest('hex'),
        category: EXPENSE_FILE_CATEGORY,
        uploadedById: userId,
      },
    });
    return row.id;
  }

  async discard(upload: PreparedExpenseFile | null): Promise<void> {
    if (upload) await this.storage.deleteObject(upload.key).catch(() => undefined);
  }

  stream(storageKey: string) {
    return this.storage.getObjectStream(storageKey);
  }
}
