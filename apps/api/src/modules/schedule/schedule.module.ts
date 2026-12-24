import { Module } from '@nestjs/common';
import { ChildrenParentsModule } from '../children-parents/children-parents.module.js';
import { EnrollmentsServicesModule } from '../enrollments-services/enrollments-services.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { AttendanceService } from './attendance.service.js';
import { ChildScheduleIntegration } from './child-schedule.provider.js';
import { LessonGeneratorService } from './lesson-generator.service.js';
import { LessonsService } from './lessons.service.js';
import { NoRentalOccupancy, OccupancyService, RentalOccupancy } from './occupancy.service.js';
import { RosterService } from './roster.service.js';
import { ScheduleLookupsService } from './schedule-lookups.service.js';
import {
  AttendanceController,
  ScheduleController,
  ScheduleLookupsController,
  TrialsController,
} from './schedule.controller.js';
import { TrialBillingRegistry } from './trial-billing.registry.js';
import { SubstitutionsController } from './substitutions.controller.js';
import { SubstitutionsService } from './substitutions.service.js';
import { TransferRequestsService } from './transfer-requests.service.js';
import { TrialsService } from './trials.service.js';
import { VoucherReportService } from './voucher-report.service.js';

/**
 * Расписание, посещаемость и пробные (ТЗ 2.1.20–2.1.27). Группы и залы — существующие сущности
 * (модули «Группы и залы» и «Филиалы»); здесь — календарь занятий поверх регулярного шаблона.
 */
@Module({
  imports: [TasksModule, EnrollmentsServicesModule, ChildrenParentsModule],
  controllers: [
    ScheduleController,
    AttendanceController,
    TrialsController,
    ScheduleLookupsController,
    SubstitutionsController,
  ],
  providers: [
    // Аренда залов не подключена: модуль «Аренда» заменит источник своей реализацией.
    { provide: RentalOccupancy, useClass: NoRentalOccupancy },
    OccupancyService,
    LessonGeneratorService,
    RosterService,
    LessonsService,
    TransferRequestsService,
    SubstitutionsService,
    AttendanceService,
    VoucherReportService,
    TrialsService,
    ScheduleLookupsService,
    TrialBillingRegistry,
    ChildScheduleIntegration,
  ],
  exports: [
    OccupancyService,
    LessonGeneratorService,
    RosterService,
    AttendanceService,
    TrialsService,
    TrialBillingRegistry,
    SubstitutionsService,
  ],
})
export class ScheduleModule {}
