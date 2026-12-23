import { Injectable } from '@nestjs/common';
import type { ObjectStorageProvider, StorageProviderHealth } from './object-storage-provider.js';
import { StorageService } from '../storage.service.js';

/** Основной провайдер: делегирует существующему `StorageService` (логика MinIO/S3 не дублируется). */
@Injectable()
export class S3StorageProvider implements ObjectStorageProvider {
  readonly code = 'S3' as const;
  readonly writable = true;

  constructor(private readonly storage: StorageService) {}

  async health(): Promise<StorageProviderHealth> {
    try {
      await this.storage.checkHealth();
      return { state: 'OK' };
    } catch {
      return { state: 'ERROR', message: 'Хранилище недоступно' };
    }
  }
  put(key: string, body: Buffer | Uint8Array, contentType: string) {
    return this.storage.putObject(key, body, contentType);
  }
  getStream(key: string) {
    return this.storage.getObjectStream(key);
  }
  delete(key: string) {
    return this.storage.deleteObject(key);
  }
}
