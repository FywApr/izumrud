import { Module } from '@nestjs/common';
import { ChildrenParentsModule } from '../children-parents/children-parents.module.js';
import { ChildServicesIntegration } from './services/child-services.provider.js';
import { ConditionBuilder } from './services/condition-builder.js';
import { EnrollmentsService } from './services/enrollments.service.js';
import { ServiceOperationsService } from './services/service-operations.service.js';
import { ServiceSupport } from './services/service-support.js';
import { ServicesController } from './services/services.controller.js';
import { TariffsController } from './tariffs/tariffs.controller.js';
import { TariffsService } from './tariffs/tariffs.service.js';

/** Модуль «Зачисление и услуги» (ТЗ 2.1.7–2.1.13) и справочник тарифов (ТЗ 2.2.1–2.2.2). */
@Module({
  imports: [ChildrenParentsModule],
  controllers: [TariffsController, ServicesController],
  providers: [
    TariffsService,
    ConditionBuilder,
    ServiceSupport,
    EnrollmentsService,
    ServiceOperationsService,
    ChildServicesIntegration,
  ],
  exports: [EnrollmentsService],
})
export class EnrollmentsServicesModule {}
