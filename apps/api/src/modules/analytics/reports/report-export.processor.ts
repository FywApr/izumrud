import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { ANALYTICS_EXPORT_QUEUE, ReportExportsService } from './report-exports.service.js';

/** Воркер фоновых выгрузок отчётов: повтор с backoff только для технических сбоев. */
@Processor(ANALYTICS_EXPORT_QUEUE, { concurrency: 2 })
export class ReportExportProcessor extends WorkerHost {
  constructor(private readonly exports: ReportExportsService) {
    super();
  }

  async process(job: Job<{ exportId: string }>): Promise<void> {
    try {
      await this.exports.process(job.data.exportId);
    } catch (error) {
      const attempts = job.opts.attempts ?? 1;
      if (job.attemptsMade + 1 >= attempts)
        await this.exports.markFailed(
          job.data.exportId,
          'Не удалось сформировать файл, повторите выгрузку',
        );
      throw error;
    }
  }
}
