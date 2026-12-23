import { Global, Module } from '@nestjs/common';
import { ImageProcessingService } from './image-processing.service.js';
import { GoogleDriveStorageProvider } from './providers/google-drive-storage.provider.js';
import { S3StorageProvider } from './providers/s3-storage.provider.js';
import { StorageProvidersService } from './providers/storage-providers.service.js';
import { StorageService } from './storage.service.js';

/** Инфраструктура файлового хранилища. Публичных endpoints нет: ссылки выдают бизнес-модули. */
@Global()
@Module({
  providers: [
    StorageService,
    ImageProcessingService,
    S3StorageProvider,
    GoogleDriveStorageProvider,
    StorageProvidersService,
  ],
  exports: [StorageService, ImageProcessingService, StorageProvidersService],
})
export class StorageModule {}
