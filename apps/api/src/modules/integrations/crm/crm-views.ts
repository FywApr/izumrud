import {
  CRM_CONNECTION_STATUS_LABELS,
  CRM_EVENT_KIND_LABELS,
  CRM_EVENT_STATUS_LABELS,
  type CrmConnectionView,
  type CrmEventKind,
  type CrmEventView,
  type CrmLogEntryView,
  type CrmProvider,
} from '@izumrud/shared';
import type {
  IntegrationConnection,
  IntegrationLog,
  IntegrationOutboxEvent,
} from '../../../generated/prisma/client.js';

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

export function webhookPathOf(connectionId: string): string {
  return `/api/v1/integrations/amocrm/webhook/${connectionId}`;
}

/** Представление подключения. Шифротекст и хэш секрета наружу не выходят — только признаки. */
export function toConnectionView(
  organizationId: string,
  row: IntegrationConnection | null,
  secretStorageAvailable: boolean,
): CrmConnectionView {
  const status = row?.status ?? 'NOT_CONNECTED';
  return {
    organizationId,
    provider: (row?.provider ?? 'AMOCRM') as CrmProvider,
    status,
    statusLabel: CRM_CONNECTION_STATUS_LABELS[status],
    baseUrl: row?.baseUrl ?? null,
    hasCredentials: !!row?.credentialsEncrypted,
    hasWebhookSecret: !!row?.webhookSecretHash,
    webhookPath: row ? webhookPathOf(row.id) : null,
    lastCheckedAt: iso(row?.lastCheckedAt),
    lastSuccessAt: iso(row?.lastSuccessAt),
    lastErrorAt: iso(row?.lastErrorAt),
    lastError: row?.lastError ?? null,
    updatedAt: iso(row?.updatedAt),
    secretStorageAvailable,
  };
}

export function toEventView(e: IntegrationOutboxEvent): CrmEventView {
  return {
    id: e.id,
    organizationId: e.organizationId,
    branchId: e.branchId,
    provider: e.provider as CrmProvider,
    kind: e.kind,
    kindLabel: CRM_EVENT_KIND_LABELS[e.kind as CrmEventKind] ?? e.kind,
    entityType: e.entityType,
    entityId: e.entityId,
    childId: e.childId,
    status: e.status,
    statusLabel: CRM_EVENT_STATUS_LABELS[e.status],
    attempts: e.attempts,
    nextAttemptAt: iso(e.nextAttemptAt),
    externalId: e.externalId,
    lastError: e.lastError,
    requestedById: e.requestedById,
    sentAt: iso(e.sentAt),
    createdAt: e.createdAt.toISOString(),
    updatedAt: e.updatedAt.toISOString(),
  };
}

export function toLogView(l: IntegrationLog): CrmLogEntryView {
  return {
    id: l.id,
    organizationId: l.organizationId,
    branchId: l.branchId,
    provider: l.provider as CrmProvider | null,
    action: l.action,
    kind: l.kind,
    externalId: l.externalId,
    status: l.status,
    error: l.error,
    actorId: l.actorId,
    outboxEventId: l.outboxEventId,
    inboundEventId: l.inboundEventId,
    createdAt: l.createdAt.toISOString(),
  };
}
