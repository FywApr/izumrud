import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { BITRIX24_INBOUND_QUEUE, Bitrix24IngestService } from './bitrix24-ingest.service.js';

/**
 * Воркер входящих событий Битрикс24. Состояние (попытки, итог, журнал) ведёт БД; воркер лишь вызывает
 * обработку и просит BullMQ повторить задание с backoff, если сервис вернул RETRY. Конечная ошибка
 * (исчерпаны попытки или постоянная) повторов не вызывает — она видна в журнале, доступен ручной повтор.
 */
@Processor(BITRIX24_INBOUND_QUEUE, { concurrency: 2 })
export class Bitrix24InboundProcessor extends WorkerHost {
  constructor(private readonly ingest: Bitrix24IngestService) {
    super();
  }

  async process(job: Job<{ inboundId: string }>): Promise<void> {
    const { state } = await this.ingest.process(job.data.inboundId);
    if (state === 'RETRY') throw new Error('Временная ошибка обработки события Битрикс24');
  }
}
