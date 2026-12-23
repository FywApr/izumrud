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
import { ApiClientsController } from './api-clients/api-clients.controller.js';
import { ApiClientsService } from './api-clients/api-clients.service.js';
import { ApiKeyGuard, ApiKeyThrottlerGuard } from './api-clients/api-key.guard.js';
import { ExternalApiController } from './api-clients/external-api.controller.js';
import { ExternalApiService } from './api-clients/external-api.service.js';
import { QueueMonitorService } from './registry/queue-monitor.service.js';
import { RegistryController } from './registry/registry.controller.js';
import { RegistryService } from './registry/registry.service.js';

/**
 * Интеграции с внешними системами. CRM (ТЗ 2.4.4, 2.4.5; фаза B12): AmoCRM-адаптер (каркас, не проверен с
 * реальным аккаунтом) и NotConnected по умолчанию; Bitrix24 — следующий этап. Пакет L (этап 7): единый реестр
 * интеграций и мониторинг очередей (ТЗ 2.5.15, ADR-074), внешний API для CRM франчайзи (ТЗ 2.5.10, ADR-078).
 */
@Module({
  imports: [ChildrenParentsModule],
  controllers: [
    CrmIntegrationController,
    ChildCrmController,
    CrmWebhookController,
    RegistryController,
    ApiClientsController,
    ExternalApiController,
  ],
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
    RegistryService,
    QueueMonitorService,
    ApiClientsService,
    ApiKeyGuard,
    ApiKeyThrottlerGuard,
    ExternalApiService,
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
