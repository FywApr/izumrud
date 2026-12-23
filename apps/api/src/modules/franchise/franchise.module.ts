import { Module } from '@nestjs/common';
import { StorageModule } from '../storage/storage.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { FranchiseController } from './franchise.controller.js';
import { ActTemplateService } from './fulfillment/act-template.service.js';
import { FulfillmentController } from './fulfillment/fulfillment.controller.js';
import { FulfillmentService } from './fulfillment/fulfillment.service.js';
import { TransferActService } from './fulfillment/transfer-act.service.js';
import { LaunchController } from './launch/launch.controller.js';
import { LaunchService } from './launch/launch.service.js';
import { FranchiseOrganizationsService } from './organizations/franchise-organizations.service.js';
import { PackagesService } from './packages/packages.service.js';
import { RegistrationDocumentsService } from './registrations/registration-documents.service.js';
import { RegistrationsService } from './registrations/registrations.service.js';
import { RoyaltyBaseRepository } from './royalty/royalty-base.repository.js';
import { RoyaltyController } from './royalty/royalty.controller.js';
import { ReportFilesService } from './reporting/report-files.service.js';
import { ReportTypesService } from './reporting/report-types.service.js';
import { ReportingController } from './reporting/reporting.controller.js';
import { ReportingJobsService } from './reporting/reporting-jobs.service.js';
import { ReportingService } from './reporting/reporting.service.js';
import { FranchiseRestrictionsModule } from './restrictions/franchise-restrictions.module.js';
import { RoyaltyService } from './royalty/royalty.service.js';

/**
 * Ядро франчайзинга (этап 7, пакет F; ТЗ 2.5.9, 2.5.13; ADR-061): регистрация с подтверждением ГО, карточка,
 * пакеты и версии, назначение пакета; реестр роялти (пакет G, ADR-065); отчётность, сроки, ограниченный режим
 * и SLA головного офиса (пакет H, ADR-066, ADR-068). Гейтинг функций — в `AccessControlService.loadContext`.
 */
@Module({
  imports: [StorageModule, TasksModule, FranchiseRestrictionsModule],
  controllers: [
    FranchiseController,
    RoyaltyController,
    ReportingController,
    LaunchController,
    FulfillmentController,
  ],
  providers: [
    RegistrationsService,
    RegistrationDocumentsService,
    FranchiseOrganizationsService,
    PackagesService,
    RoyaltyBaseRepository,
    RoyaltyService,
    ReportingService,
    ReportTypesService,
    ReportFilesService,
    ReportingJobsService,
    LaunchService,
    FulfillmentService,
    TransferActService,
    ActTemplateService,
  ],
  exports: [
    PackagesService,
    RoyaltyService,
    ReportingService,
    ReportingJobsService,
    FranchiseRestrictionsModule,
  ],
})
export class FranchiseModule {}
