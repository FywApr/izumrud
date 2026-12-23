import { Module } from '@nestjs/common';
import { AcademyModule } from '../../academy/academy.module.js';
import { KpiModule } from '../../analytics/kpi/kpi.module.js';
import { ChecklistsModule } from '../../checklists/checklists.module.js';
import { StorageModule } from '../../storage/storage.module.js';
import { FranchiseModule } from '../franchise.module.js';
import { AppealsService } from './appeals.service.js';
import { FranchiseAttachmentsService } from './franchise-attachments.service.js';
import { FranchiseNetworkController } from './franchise-network.controller.js';
import { FranchiseOverviewService } from './franchise-overview.service.js';
import { NetworkOverviewService } from './network-overview.service.js';
import { ProfileDocumentsService } from './profile-documents.service.js';
import { RecommendationsService } from './recommendations.service.js';

/**
 * Контроль сети ГО, обзор карточки франчайзи, рекомендации ГО, обращения, вкладка «Территория»
 * (этап 7, пакет L; ТЗ 2.5.10–2.5.13; ADR-075, ADR-076). Отдельный модуль: зависит от панели KPI, сводок
 * аудитов/академии и роялти, которые сами зависят от FranchiseModule (цикл в FranchiseModule недопустим).
 */
@Module({
  imports: [StorageModule, FranchiseModule, KpiModule, ChecklistsModule, AcademyModule],
  controllers: [FranchiseNetworkController],
  providers: [
    NetworkOverviewService,
    FranchiseOverviewService,
    RecommendationsService,
    AppealsService,
    FranchiseAttachmentsService,
    ProfileDocumentsService,
  ],
})
export class FranchiseNetworkModule {}
