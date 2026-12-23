import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { BranchesModule } from '../../branches/branches.module.js';
import { FinanceModule } from '../../finance/finance.module.js';
import { FranchiseModule } from '../../franchise/franchise.module.js';
import { AnalyticsModule } from '../analytics.module.js';
import { ComputedDatasetRegistry } from '../catalog/computed.js';
import { BaseReportsService } from './base-reports.service.js';
import { ReportExportProcessor } from './report-export.processor.js';
import { ReportEngineService } from './report-engine.service.js';
import { ANALYTICS_EXPORT_QUEUE, ReportExportsService } from './report-exports.service.js';
import { ReportTemplatesService } from './report-templates.service.js';
import { ReportsController } from './reports.controller.js';

/**
 * Движок аналитики и базовые отчёты (ТЗ 2.5.1, 2.5.8; ADR-064; этап 7, пакет C). Переиспользует
 * `FinanceCore` (область и журнал лицевых счетов), `ClientWorkMetricsService` и `CapacityService`.
 * Очередь `analytics-export` — фоновые Excel-выгрузки.
 */
@Module({
  imports: [
    FinanceModule,
    BranchesModule,
    FranchiseModule,
    AnalyticsModule,
    BullModule.registerQueue({ name: ANALYTICS_EXPORT_QUEUE }),
  ],
  controllers: [ReportsController],
  providers: [
    ComputedDatasetRegistry,
    ReportEngineService,
    BaseReportsService,
    ReportTemplatesService,
    ReportExportsService,
    ReportExportProcessor,
  ],
  exports: [ReportEngineService, BaseReportsService, ComputedDatasetRegistry],
})
export class ReportsModule {}
