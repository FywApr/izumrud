import { Injectable } from '@nestjs/common';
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
  ) {}

  async run(): Promise<{ queued: number; processed: number }> {
    const { created } = await this.bridge.run();
    const { processed } = await this.outbox.dispatchDue(50);
    return { queued: created, processed };
  }
}
