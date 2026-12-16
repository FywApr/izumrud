import { Module } from '@nestjs/common';
import { AnalyticsModule } from '../analytics/analytics.module.js';
import { DocumentTemplatesModule } from '../document-templates/document-templates.module.js';
import { ScheduleModule } from '../schedule/schedule.module.js';
import { AttributionController } from './attribution/attribution.controller.js';
import { CalculatorService } from './calculator.service.js';
import { PayrollController } from './payroll.controller.js';
import { PayoutsService } from './payouts.service.js';
import { PayslipsService } from './payslips.service.js';
import { PayrollReportsService } from './reports.service.js';
import { PeriodsService } from './periods.service.js';
import { RunsService } from './runs.service.js';
import { StatementsService } from './statements.service.js';
import { AttributionService } from './attribution/attribution.service.js';
import { DictionariesService } from './settings/dictionaries.service.js';
import { MotivationService } from './settings/motivation.service.js';
import { PayTermsService } from './settings/pay-terms.service.js';
import { PayrollSettingsController } from './settings/payroll-settings.controller.js';
import { PayrollPeriodGuard } from './settings/period-guard.service.js';
import { RatesService } from './settings/rates.service.js';

/** Модуль зарплаты. B5: настройки (условия оплаты, ставки, справочники, шаблоны мотивации, KPI-планы). */
@Module({
  imports: [AnalyticsModule, ScheduleModule, DocumentTemplatesModule],
  controllers: [PayrollSettingsController, AttributionController, PayrollController],
  providers: [
    PayrollPeriodGuard,
    PayTermsService,
    RatesService,
    DictionariesService,
    MotivationService,
    AttributionService,
    CalculatorService,
    PeriodsService,
    RunsService,
    StatementsService,
    PayoutsService,
    PayslipsService,
    PayrollReportsService,
  ],
  exports: [PayrollPeriodGuard, RatesService, MotivationService, AttributionService],
})
export class PayrollModule {}
