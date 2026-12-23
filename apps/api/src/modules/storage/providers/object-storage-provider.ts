import type { Readable } from 'node:stream';

/**
 * Порт провайдера хранилища файлов (ТЗ 2.5.14; ADR-077). Основное хранилище — S3/MinIO системы; внешний
 * провайдер (Google Drive) подключается отдельным адаптером при предоставлении заказчиком доступов (Q-INT-01a).
 * Права на файл не зависят от места хранения: они проверяются владельцем-сущностью (ADR-017), выдача —
 * только потоком через API, публичных ссылок нет.
 */
export type StorageProviderCode = 'S3' | 'GOOGLE_DRIVE';

export type StorageProviderHealth =
  | { state: 'OK' }
  | { state: 'ERROR'; message: string }
  | { state: 'NOT_AVAILABLE'; message: string };

export interface ObjectStorageProvider {
  readonly code: StorageProviderCode;
  /** Разрешена ли запись новых файлов (у отключённого провайдера — нет). */
  readonly writable: boolean;
  health(): Promise<StorageProviderHealth>;
  put(key: string, body: Buffer | Uint8Array, contentType: string): Promise<void>;
  getStream(key: string): Promise<{ stream: Readable; contentLength?: number }>;
  delete(key: string): Promise<void>;
}
