import { Injectable } from '@nestjs/common';
import { Bitrix24IngestService } from '../bitrix24/bitrix24-ingest.service.js';
import { CrmBridgeService } from './crm-bridge.service.js';
import { CrmOutboxService } from './crm-outbox.service.js';

/**
 * Задание планировщика INTEGRATIONS_DISPATCH (ADR B12): перенос фактов учёта в outbox CRM и
 * отправка готовых событий с повтором по политике backoff. Без подключения адаптер не вызывается.
 */
@Injectable()
export class CrmDispatcherService {
  constructor(
    private readonly bridge: CrmBridgeService,
    private readonly outbox: CrmOutboxService,
    private readonly bitrix24: Bitrix24IngestService,
  ) {}

  async run(): Promise<{ queued: number; processed: number }> {
    const { created } = await this.bridge.run();
    const { processed } = await this.outbox.dispatchDue(50);
    // Б2: подбор зависших входящих событий Битрикс24 (потерянное задание очереди).
    await this.bitrix24.requeueStale().catch(() => 0);
    return { queued: created, processed };
  }
}
