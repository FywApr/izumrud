import { Module } from '@nestjs/common';
import { ChildrenController } from './children/children.controller.js';
import { ClientWorkController } from './client-work/client-work.controller.js';
import { ClientWorkService } from './client-work/client-work.service.js';
import { WorkStatusService } from './client-work/work-status.service.js';
import { WorkStatusesController } from './client-work/work-statuses.controller.js';
import { MedicalController } from './medical/medical.controller.js';
import { MedicalService } from './medical/medical.service.js';
import { ChildrenRepository } from './children/children.repository.js';
import { ChildrenService } from './children/children.service.js';
import { ChildCommentsController } from './comments/child-comments.controller.js';
import { ChildCommentsService } from './comments/child-comments.service.js';
import { CommunicationsController } from './communications/communications.controller.js';
import { CommunicationsService } from './communications/communications.service.js';
import { ParentConsentsService } from './consents/parent-consents.service.js';
import { ChildDocumentsController } from './documents/child-documents.controller.js';
import { ChildDocumentsService } from './documents/child-documents.service.js';
import { EntityHistoryService } from './history/entity-history.service.js';
import { LeaveReasonsService } from './lifecycle/leave-reasons.service.js';
import { LifecycleController } from './lifecycle/lifecycle.controller.js';
import { LifecycleService } from './lifecycle/lifecycle.service.js';
import { ParentsController } from './parents/parents.controller.js';
import { ParentsService } from './parents/parents.service.js';
import { ParentChildRelationsService } from './relations/parent-child-relations.service.js';
import { ChildrenAccessPolicy } from './shared/access.policy.js';
import { ChildIntegrationsRegistry } from './shared/child-integrations.registry.js';
import { PiiCryptoService } from './shared/pii-crypto.service.js';

/** Модуль «Дети и родители» (ТЗ 2.1.1–2.1.6). Описание: docs/modules/children-parents.md */
@Module({
  controllers: [
    ChildrenController,
    ChildDocumentsController,
    ChildCommentsController,
    ParentsController,
    CommunicationsController,
    MedicalController,
    ClientWorkController,
    WorkStatusesController,
    LifecycleController,
  ],
  providers: [
    ChildrenAccessPolicy,
    ChildIntegrationsRegistry,
    PiiCryptoService,
    ChildrenRepository,
    ChildrenService,
    ParentsService,
    ParentChildRelationsService,
    ChildDocumentsService,
    ChildCommentsService,
    EntityHistoryService,
    ParentConsentsService,
    CommunicationsService,
    MedicalService,
    ClientWorkService,
    WorkStatusService,
    LifecycleService,
    LeaveReasonsService,
  ],
  exports: [
    ChildrenAccessPolicy,
    ChildIntegrationsRegistry,
    ChildrenService,
    ParentsService,
    ChildDocumentsService,
    MedicalService,
    PiiCryptoService,
    ClientWorkService,
  ],
})
export class ChildrenParentsModule {}
