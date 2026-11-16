import { Global, Module } from '@nestjs/common';
import { StorageService } from './storage.service.js';

/** Инфраструктура файлового хранилища. Публичных endpoints нет: ссылки выдают бизнес-модули. */
@Global()
@Module({
  providers: [StorageService],
  exports: [StorageService],
})
export class StorageModule {}
