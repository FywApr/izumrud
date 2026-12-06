import { Module } from '@nestjs/common';
import { ChildrenParentsModule } from '../children-parents/children-parents.module.js';
import { DocumentTemplatesModule } from '../document-templates/document-templates.module.js';
import { ChildServicesIntegration } from './services/child-services.provider.js';
import { ConditionBuilder } from './services/condition-builder.js';
import { EnrollmentsService } from './services/enrollments.service.js';
import { ExpulsionsService } from './services/expulsions.service.js';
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
  imports: [ChildrenParentsModule, DocumentTemplatesModule],
  controllers: [
    TariffsController,
    CoachCategoriesController,
    VoucherSurchargeOptionsController,
    ServicesController,
  ],
  providers: [
    TariffsService,
    ConditionBuilder,
    ServiceSupport,
    EnrollmentsService,
    ServiceOperationsService,
    ExpulsionsService,
    ChildServicesIntegration,
  ],
  exports: [EnrollmentsService, TariffsService, ServiceSupport, ConditionBuilder],
})
export class EnrollmentsServicesModule {}
