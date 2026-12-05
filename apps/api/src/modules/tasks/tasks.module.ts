import { Module } from '@nestjs/common';
import { ChildrenParentsModule } from '../children-parents/children-parents.module.js';
import { FinanceOperationsAdapter } from '../finance/financial-operations.adapter.js';
import { FinancialOperationsPort } from './financial-operations.port.js';
import { SystemTasksService } from './system-tasks.service.js';
import { TasksController } from './tasks.controller.js';
import { TasksService } from './tasks.service.js';

/** Общий механизм задач и запросы в отдел учёта (ТЗ 2.1.29). */
@Module({
  imports: [ChildrenParentsModule],
  controllers: [TasksController],
  providers: [
    TasksService,
    SystemTasksService,
    // Реализация порта модуля «Финансы»: ссылка только на проведённую операцию (ТЗ 2.1.29).
    { provide: FinancialOperationsPort, useClass: FinanceOperationsAdapter },
  ],
  exports: [TasksService, SystemTasksService, FinancialOperationsPort],
})
export class TasksModule {}
