import { Module } from '@nestjs/common';
import { ChildrenParentsModule } from '../children-parents/children-parents.module.js';
import { CrmActionsService } from './crm/crm-actions.service.js';
import { CrmAdapterRegistry } from './crm/crm-adapter.registry.js';
import { CrmBridgeService } from './crm/crm-bridge.service.js';
import { CrmDispatcherService } from './crm/crm-dispatcher.service.js';
import { CrmConnectionsService } from './crm/crm-connections.service.js';
import { CrmEventsService } from './crm/crm-events.service.js';
import { CrmOutboxService } from './crm/crm-outbox.service.js';
import { CrmWebhookService } from './crm/crm-webhook.service.js';
import {
  ChildCrmController,
  CrmIntegrationController,
  CrmWebhookController,
} from './crm/crm.controller.js';
import { SecretBoxService } from './crm/secret-box.service.js';

/**
 * Интеграции с внешними системами. Сейчас — CRM (ТЗ 2.4.4, 2.4.5; фаза B12): AmoCRM-адаптер
 * (каркас, не проверен с реальным аккаунтом) и NotConnected по умолчанию; Bitrix24 — следующий этап.
 */
@Module({
  imports: [ChildrenParentsModule],
  controllers: [CrmIntegrationController, ChildCrmController, CrmWebhookController],
  providers: [
    SecretBoxService,
    CrmAdapterRegistry,
    CrmOutboxService,
    CrmBridgeService,
    CrmDispatcherService,
    CrmConnectionsService,
    CrmEventsService,
    CrmActionsService,
    CrmWebhookService,
  ],
  exports: [
    CrmOutboxService,
    CrmBridgeService,
    CrmDispatcherService,
    CrmAdapterRegistry,
    CrmActionsService,
  ],
})
export class IntegrationsModule {}
