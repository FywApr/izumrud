import { Injectable } from '@nestjs/common';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ObjectStorageProvider, StorageProviderHealth } from './object-storage-provider.js';

const MESSAGE =
  'Интеграция не подключена: Google Drive будет доступен после предоставления заказчиком доступов (ТЗ 2.5.14)';

/**
 * Контракт Google Drive — ОТКЛЮЧЁН: доступов нет, сетевых вызовов нет, запись и чтение не имитируются.
 * Появление реального адаптера не меняет модель прав: файл по-прежнему отдаётся только API после проверки
 * права на сущность-владельца.
 */
@Injectable()
export class GoogleDriveStorageProvider implements ObjectStorageProvider {
  readonly code = 'GOOGLE_DRIVE' as const;
  readonly writable = false;

  health(): Promise<StorageProviderHealth> {
    return Promise.resolve({ state: 'NOT_AVAILABLE', message: MESSAGE });
  }
  put(): Promise<void> {
    return Promise.reject(AppException.conflict(MESSAGE));
  }
  getStream(): Promise<never> {
    return Promise.reject(AppException.conflict(MESSAGE));
  }
  delete(): Promise<void> {
    return Promise.reject(AppException.conflict(MESSAGE));
  }
}
