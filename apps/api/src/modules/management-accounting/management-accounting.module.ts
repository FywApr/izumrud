import { Module } from '@nestjs/common';
import { ReportsModule } from '../analytics/reports/reports.module.js';
import { FinanceModule } from '../finance/finance.module.js';
import { ExpenseAllocationService } from './expenses/expense-allocation.service.js';
import { ExpenseCategoriesService } from './expenses/expense-categories.service.js';
import { ExpenseFiles } from './expenses/expense-files.js';
import { ExpensesService } from './expenses/expenses.service.js';
import { ExpensesController } from './expenses.controller.js';
import { PnlController } from './pnl.controller.js';
import { PnlDatasetProvider } from './pnl/pnl-dataset.provider.js';
import { PnlFactsRepository } from './pnl/pnl-facts.repository.js';
import { PnlFixationsService } from './pnl/pnl-fixations.service.js';
import { PnlService } from './pnl/pnl.service.js';

/**
 * Управленческий учёт: ОПиУ, реестр расходов, фиксация месяца (ТЗ 2.5.16, 2.5.8; ADR-062, ADR-067; этап 7,
 * пакет E). Источники доходов переиспользуют `FinanceCore` (журнал лицевых счетов), ФОТ — таблицы утверждённых
 * периодов зарплаты. `PnlService.figures()` — хук для каталога конструктора (analytics/catalog).
 */
@Module({
  imports: [FinanceModule, ReportsModule],
  controllers: [PnlController, ExpensesController],
  providers: [
    PnlFactsRepository,
    PnlService,
    PnlDatasetProvider,
    PnlFixationsService,
    ExpenseFiles,
    ExpenseCategoriesService,
    ExpensesService,
    ExpenseAllocationService,
  ],
  exports: [PnlService],
})
export class ManagementAccountingModule {}
