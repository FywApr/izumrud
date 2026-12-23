import { Module } from '@nestjs/common';
import { StorageModule } from '../storage/storage.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { AuditsController } from './audits.controller.js';
import { AuditAssignmentsService } from './audit-assignments.service.js';
import { AuditMethodologyService } from './audit-methodology.service.js';
import { ChecklistsController } from './checklists.controller.js';
import { FindingsService } from './findings.service.js';
import { RunFilesService } from './run-files.service.js';
import { RunsService } from './runs.service.js';
import { StandardsController } from './standards.controller.js';
import { StandardsService } from './standards.service.js';
import { SummaryService } from './summary.service.js';
import { TemplatesService } from './templates.service.js';

/**
 * Конструктор чек-листов, стандарты и аудиты (этап 7, пакет J; ТЗ 2.5.8, 2.5.11, 2.5.12; ADR-070).
 * Задачи на исправление создаются в общем механизме «Задачи» (`SystemTasksService`).
 */
@Module({
  imports: [StorageModule, TasksModule],
  controllers: [ChecklistsController, AuditsController, StandardsController],
  providers: [
    TemplatesService,
    RunsService,
    RunFilesService,
    FindingsService,
    SummaryService,
    StandardsService,
    AuditMethodologyService,
    AuditAssignmentsService,
  ],
  exports: [SummaryService, AuditMethodologyService],
})
export class ChecklistsModule {}
