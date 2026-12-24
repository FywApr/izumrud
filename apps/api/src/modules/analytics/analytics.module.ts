import { Module } from '@nestjs/common';
import { ChildrenParentsModule } from '../children-parents/children-parents.module.js';
import { ScheduleModule } from '../schedule/schedule.module.js';
import { AnalyticsController } from './analytics.controller.js';
import { AnalyticsSettingsService } from './analytics-settings.service.js';
import { ClientWorkFactsRepository } from './client-work-facts.repository.js';
import { ClientWorkMetricsService } from './client-work-metrics.service.js';
import { CoachDashboardService } from './coach-dashboard.service.js';
import { CoachMetricsService } from './coach-metrics.service.js';
import { RiskEvaluatorService } from './risk-evaluator.service.js';
import { RiskSnapshotsService } from './risk-snapshots.service.js';

/**
 * Аналитика клиентской работы и риск (ТЗ 2.4.2, 2.4.3; фаза B7). Экспортирует сервисы для «Моей базы»
 * (B10: `RiskEvaluatorService`) и расчёта зарплаты (B8: `ClientWorkMetricsService`).
 */
@Module({
  imports: [ChildrenParentsModule, ScheduleModule],
  controllers: [AnalyticsController],
  providers: [
    AnalyticsSettingsService,
    ClientWorkFactsRepository,
    ClientWorkMetricsService,
    CoachMetricsService,
    CoachDashboardService,
    RiskEvaluatorService,
    RiskSnapshotsService,
  ],
  exports: [
    AnalyticsSettingsService,
    ClientWorkFactsRepository,
    ClientWorkMetricsService,
    CoachMetricsService,
    RiskEvaluatorService,
    RiskSnapshotsService,
  ],
})
export class AnalyticsModule {}
