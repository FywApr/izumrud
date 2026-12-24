import { Module } from '@nestjs/common';
import { ChildrenParentsModule } from '../children-parents/children-parents.module.js';
import { FinanceModule } from '../finance/finance.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { HomeController } from './home.controller.js';
import { HomeService } from './home.service.js';

/** Главная под роль (Д5, Доработки 17.12.2026). Только чтение. */
@Module({
  imports: [ChildrenParentsModule, FinanceModule, TasksModule],
  controllers: [HomeController],
  providers: [HomeService],
})
export class HomeModule {}
