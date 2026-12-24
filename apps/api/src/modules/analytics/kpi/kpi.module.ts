import { Module } from '@nestjs/common';
import { BranchesModule } from '../../branches/branches.module.js';
import { FinanceModule } from '../../finance/finance.module.js';
import { AnalyticsModule } from '../analytics.module.js';
import { ScheduleModule } from '../../schedule/schedule.module.js';
import { ReportsModule } from '../reports/reports.module.js';
import { CapacityRankingService } from './capacity-ranking.service.js';
import { KpiChildDrillService } from './child-drill.service.js';
import { KpiDatasetProvider } from './kpi-dataset.provider.js';
import { KpiDashboardService } from './dashboard.service.js';
import { EmployeesAnalyticsService } from './employees-analytics.service.js';
import { KpiFinanceBlockService } from './finance-block.service.js';
import { KpiController } from './kpi.controller.js';
import { KpiSnapshotsController } from './kpi-snapshots.controller.js';
import { KpiSnapshotsService } from './kpi-snapshots.service.js';
import { TrialsAnalyticsService } from './trials-analytics.service.js';

/**
 * Управленческая панель KPI и drill-down (ТЗ 2.5.2–2.5.7; этап 7, пакет D). Только чтение; переиспользует
 * `ReportEngineService` (каталог), `ClientWorkMetricsService`, `CoachMetricsService`, `CapacityService`.
 */
@Module({
  imports: [AnalyticsModule, ReportsModule, BranchesModule, FinanceModule, ScheduleModule],
  controllers: [KpiController, KpiSnapshotsController],
  exports: [KpiDashboardService, KpiFinanceBlockService, TrialsAnalyticsService],
  providers: [
    KpiDashboardService,
    KpiFinanceBlockService,
    KpiSnapshotsService,
    KpiDatasetProvider,
    KpiChildDrillService,
    CapacityRankingService,
    EmployeesAnalyticsService,
    TrialsAnalyticsService,
  ],
})
export class KpiModule {}
