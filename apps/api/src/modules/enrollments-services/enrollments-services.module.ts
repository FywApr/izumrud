import { Module } from '@nestjs/common';
import { ChildrenParentsModule } from '../children-parents/children-parents.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { DocumentTemplatesModule } from '../document-templates/document-templates.module.js';
import { DiscountBasesController } from './discounts/discount-bases.controller.js';
import { DiscountBasesService } from './discounts/discount-bases.service.js';
import { DiscountRemindersService } from './discounts/discount-reminders.service.js';
import { FamilyDiscountService } from './discounts/family-discount.service.js';
import { ChildServicesIntegration } from './services/child-services.provider.js';
import { ConditionBuilder } from './services/condition-builder.js';
import { EnrollmentsService } from './services/enrollments.service.js';
import { ExpulsionsService } from './services/expulsions.service.js';
import { SalePaymentRegistry } from './services/sale-payment.registry.js';
import { ServiceOperationsService } from './services/service-operations.service.js';
import { ServiceSupport } from './services/service-support.js';
import { ServicesController } from './services/services.controller.js';
import {
  CoachCategoriesController,
  TariffsController,
  VoucherSurchargeOptionsController,
} from './tariffs/tariffs.controller.js';
import { TariffsService } from './tariffs/tariffs.service.js';

/** Модуль «Зачисление и услуги» (ТЗ 2.1.7–2.1.13) и справочник тарифов (ТЗ 2.2.1–2.2.2). */
@Module({
  imports: [ChildrenParentsModule, DocumentTemplatesModule, TasksModule],
  controllers: [
    TariffsController,
    CoachCategoriesController,
    VoucherSurchargeOptionsController,
    ServicesController,
    DiscountBasesController,
  ],
  providers: [
    TariffsService,
    ConditionBuilder,
    ServiceSupport,
    EnrollmentsService,
    ServiceOperationsService,
    ExpulsionsService,
    ChildServicesIntegration,
    SalePaymentRegistry,
    DiscountBasesService,
    FamilyDiscountService,
    DiscountRemindersService,
  ],
  exports: [
    SalePaymentRegistry,
    DiscountBasesService,
    FamilyDiscountService,
    DiscountRemindersService,
    EnrollmentsService,
    ServiceOperationsService,
    TariffsService,
    ServiceSupport,
    ConditionBuilder,
  ],
})
export class EnrollmentsServicesModule {}
