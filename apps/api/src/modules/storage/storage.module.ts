import { Global, Module } from '@nestjs/common';
import { ImageProcessingService } from './image-processing.service.js';
import { StorageService } from './storage.service.js';

/** Инфраструктура файлового хранилища. Публичных endpoints нет: ссылки выдают бизнес-модули. */
@Global()
@Module({
  providers: [StorageService, ImageProcessingService],
  exports: [StorageService, ImageProcessingService],
})
export class StorageModule {}
