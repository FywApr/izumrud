import { Injectable } from '@nestjs/common';
import { AppException } from '../../../common/errors/app.exception.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { parseAmoCrmWebhook } from './amocrm.adapter.js';
import { CrmOutboxService } from './crm-outbox.service.js';
import { inboundDigestId } from './dedupe.js';
import { payloadDigest, verifyWebhookToken } from './webhook-auth.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Приём входящих событий AmoCRM (ТЗ 2.4.4: идентификатор лида для записи на пробное).
 * Порядок: проверка секрета → запись в `integration_inbound_events` (UNIQUE внешнего ID — повтор
 * доставки без дубликата) → 2xx. Неверный секрет — 401, в БД ничего не пишется. Детей система
 * по лидам не создаёт и не объединяет (Q-CRM-03); тело запроса (ПДн) не хранится.
 */
@Injectable()
export class CrmWebhookService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: CrmOutboxService,
  ) {}

  async receive(
    connectionId: string,
    token: string | null,
    body: unknown,
  ): Promise<{ accepted: number; duplicates: number }> {
    const unauthorized = () => AppException.unauthorized('Неверная подпись webhook');
    if (!UUID_RE.test(connectionId)) throw unauthorized();
    const connection = await this.prisma.integrationConnection.findUnique({
      where: { id: connectionId },
      select: {
        id: true,
        organizationId: true,
        provider: true,
        status: true,
        webhookSecretHash: true,
      },
    });
    if (
      !connection ||
      connection.provider !== 'AMOCRM' ||
      connection.status === 'DISABLED' ||
      !verifyWebhookToken(token, connection.webhookSecretHash)
    )
      throw unauthorized();

    const digest = payloadDigest(body);
    const parsed = parseAmoCrmWebhook(body);
    const events =
      parsed.length > 0
        ? parsed
        : [
            {
              externalEventId: inboundDigestId(digest),
              eventType: 'unknown',
              leadExternalId: null,
            },
          ];

    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.integrationInboundEvent.createManyAndReturn({
        data: events.map((e) => ({
          connectionId: connection.id,
          organizationId: connection.organizationId,
          provider: connection.provider,
          externalEventId: e.externalEventId,
          eventType: e.eventType,
          leadExternalId: e.leadExternalId,
          payloadDigest: digest,
          // Лиды остаются в CRM: событие только фиксируется; неразобранное — IGNORED.
          status: e.eventType === 'unknown' ? 'IGNORED' : 'RECEIVED',
        })),
        skipDuplicates: true,
      });
      for (const row of rows)
        await this.outbox.log(tx, {
          organizationId: connection.organizationId,
          provider: connection.provider,
          action: 'WEBHOOK_RECEIVED',
          kind: row.eventType
            .slice(0, 40)
            .toUpperCase()
            .replace(/[^A-Z_]/g, '_'),
          externalId: row.leadExternalId ?? row.externalEventId,
          status: row.status,
          inboundEventId: row.id,
        });
      return { accepted: rows.length, duplicates: events.length - rows.length };
    });
  }
}
