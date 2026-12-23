import { Module } from '@nestjs/common';
import { StorageModule } from '../storage/storage.module.js';
import { LibraryController } from './library.controller.js';
import { LibraryService } from './library.service.js';

/** Единая библиотека материалов (этап 7, пакет K; ТЗ 2.5.6, 2.5.12; ADR-071). */
@Module({
  imports: [StorageModule],
  controllers: [LibraryController],
  providers: [LibraryService],
  exports: [LibraryService],
})
export class LibraryModule {}
