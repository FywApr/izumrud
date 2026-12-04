import { Module } from '@nestjs/common';
import { TasksModule } from '../tasks/tasks.module.js';
import { AttendanceService } from './attendance.service.js';
import { LessonGeneratorService } from './lesson-generator.service.js';
import { LessonsService } from './lessons.service.js';
import { NoRentalOccupancy, OccupancyService, RentalOccupancy } from './occupancy.service.js';
import { RosterService } from './roster.service.js';
import {
  AttendanceController,
  ScheduleController,
  TrialsController,
} from './schedule.controller.js';
import { TransferRequestsService } from './transfer-requests.service.js';
import { TrialsService } from './trials.service.js';

/**
 * Расписание, посещаемость и пробные (ТЗ 2.1.20–2.1.27). Группы и залы — существующие сущности
 * (модули «Группы и залы» и «Филиалы»); здесь — календарь занятий поверх регулярного шаблона.
 */
@Module({
  imports: [TasksModule],
  controllers: [ScheduleController, AttendanceController, TrialsController],
  providers: [
    // Аренда залов не подключена: модуль «Аренда» заменит источник своей реализацией.
    { provide: RentalOccupancy, useClass: NoRentalOccupancy },
    OccupancyService,
    LessonGeneratorService,
    RosterService,
    LessonsService,
    TransferRequestsService,
    AttendanceService,
    TrialsService,
  ],
  exports: [
    OccupancyService,
    LessonGeneratorService,
    RosterService,
    AttendanceService,
    TrialsService,
  ],
})
export class ScheduleModule {}
