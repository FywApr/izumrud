import { Module } from '@nestjs/common';
import { RestrictedModeService } from './restricted-mode.service.js';

/**
 * Ограниченный режим франчайзи (ADR-066): отдельный лёгкий модуль без зависимостей от отчётности,
 * чтобы любой модуль мог вызвать `RestrictedModeService.assertNotRestricted` без циклических импортов.
 */
@Module({
  providers: [RestrictedModeService],
  exports: [RestrictedModeService],
})
export class FranchiseRestrictionsModule {}
