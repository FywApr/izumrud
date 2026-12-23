import { Module } from '@nestjs/common';
import { TimesheetController } from './timesheet.controller.js';
import { TimesheetService } from './timesheet.service.js';

/** Тайм-трекер (этап 7, пакет K; ТЗ 2.5.6; ADR-073). */
@Module({
  controllers: [TimesheetController],
  providers: [TimesheetService],
})
export class TimesheetModule {}
