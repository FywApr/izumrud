import { Injectable } from '@nestjs/common';
import type { ObjectStorageProvider, StorageProviderCode } from './object-storage-provider.js';
import { GoogleDriveStorageProvider } from './google-drive-storage.provider.js';
import { S3StorageProvider } from './s3-storage.provider.js';

/** Реестр провайдеров хранилища. Запись новых файлов — всегда в основной (S3/MinIO) провайдер. */
@Injectable()
export class StorageProvidersService {
  constructor(
    private readonly s3: S3StorageProvider,
    private readonly drive: GoogleDriveStorageProvider,
  ) {}

  /** Провайдер для записи новых файлов: основное хранилище системы (ТЗ 2.5.14). */
  primary(): ObjectStorageProvider {
    return this.s3;
  }

  get(code: StorageProviderCode): ObjectStorageProvider {
    return code === 'GOOGLE_DRIVE' ? this.drive : this.s3;
  }

  async healthAll() {
    return Promise.all(
      [this.s3, this.drive].map(async (p) => ({
        provider: p.code,
        writable: p.writable,
        ...(await p.health()),
      })),
    );
  }
}
