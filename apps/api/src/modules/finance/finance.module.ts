import { Module } from '@nestjs/common';
import { BranchesModule } from '../branches/branches.module.js';
import { ChildrenParentsModule } from '../children-parents/children-parents.module.js';
import { EnrollmentsServicesModule } from '../enrollments-services/enrollments-services.module.js';
import { ScheduleModule } from '../schedule/schedule.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { AccountsService } from './accounts.service.js';
import { BANK_ADAPTERS } from './bank/bank-adapter.js';
import { BankPaymentsService } from './bank/bank-payments.service.js';
import { AwaitingPaymentService } from './awaiting-payment.service.js';
import { ChargesService } from './charges.service.js';
import { DebtorsService } from './debtors.service.js';
import { FinanceController, TariffMassRecalcController } from './finance.controller.js';
import { FinanceCore } from './finance-core.js';
import { FinanceFiles } from './finance-files.js';
import { FinanceIntegrations } from './finance-integrations.js';
import { FinanceOps } from './finance-ops.js';
import { FinanceSettingsService } from './finance-settings.service.js';
import { InvoicesService } from './invoices.service.js';
import { MassRecalcService } from './mass-recalc.service.js';
import { PartialFirstMonthService } from './partial-first-month.service.js';
import { PaymentMethodsService } from './payment-methods.service.js';
import { PaymentsService } from './payments.service.js';
import { SalePaymentService } from './sale-payment.service.js';
import { RecalculationsService } from './recalculations.service.js';
import { ReconciliationService } from './reconciliation.service.js';
import { RefundsService } from './refunds.service.js';
import { ReportsService } from './reports.service.js';
import { TransferPreviewController, TransferPreviewService } from './transfer-preview.service.js';
import { TrialBillingService } from './trial-billing.service.js';

/**
 * «Тарифы, финансы и клиентский сервис» (ТЗ 2.2.1–2.2.21). Журнальная модель денег, интеграции
 * с «Дети и родители», «Зачисление», «Филиалы», «Группы и залы», «Задачи».
 */
@Module({
  imports: [
    ChildrenParentsModule,
    TasksModule,
    BranchesModule,
    ScheduleModule,
    EnrollmentsServicesModule,
  ],
  controllers: [FinanceController, TariffMassRecalcController, TransferPreviewController],
  providers: [
    FinanceCore,
    FinanceOps,
    FinanceFiles,
    FinanceSettingsService,
    ChargesService,
    PaymentMethodsService,
    PaymentsService,
    AccountsService,
    InvoicesService,
    RefundsService,
    RecalculationsService,
    TransferPreviewService,
    DebtorsService,
    ReconciliationService,
    ReportsService,
    MassRecalcService,
    TrialBillingService,
    PartialFirstMonthService,
    SalePaymentService,
    AwaitingPaymentService,
    BankPaymentsService,
    // Банковские адаптеры (Kaspi/Halyk) не подключены: ожидают доступов заказчика (Q-FIN-07).
    { provide: BANK_ADAPTERS, useValue: [] },
    FinanceIntegrations,
  ],
  exports: [
    ChargesService,
    DebtorsService,
    AccountsService,
    BankPaymentsService,
    PaymentsService,
    AwaitingPaymentService,
    PartialFirstMonthService,
    // Область и журнал лицевых счетов для движка аналитики (ADR-064): одна реализация формул.
    FinanceCore,
  ],
})
export class FinanceModule {}
