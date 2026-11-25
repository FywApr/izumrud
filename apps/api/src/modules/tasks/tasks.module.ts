import { Module } from '@nestjs/common';
import { ChildrenParentsModule } from '../children-parents/children-parents.module.js';
import {
  FinanceNotConnectedAdapter,
  FinancialOperationsPort,
} from './financial-operations.port.js';
import { TasksController } from './tasks.controller.js';
import { TasksService } from './tasks.service.js';

/** Общий механизм задач и запросы в отдел учёта (ТЗ 2.1.29). */
@Module({
  imports: [ChildrenParentsModule],
  controllers: [TasksController],
  providers: [
    TasksService,
    // Модуль «Финансы» заменит адаптер своей реализацией порта.
    { provide: FinancialOperationsPort, useClass: FinanceNotConnectedAdapter },
  ],
  exports: [TasksService, FinancialOperationsPort],
})
export class TasksModule {}
