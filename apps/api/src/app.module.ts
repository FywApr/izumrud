import { AcademyModule } from './modules/academy/academy.module.js';
import { ChecklistsModule } from './modules/checklists/checklists.module.js';
import { LibraryModule } from './modules/library/library.module.js';
import { TimesheetModule } from './modules/timesheet/timesheet.module.js';
import { FranchiseModule } from './modules/franchise/franchise.module.js';
import { FranchiseNetworkModule } from './modules/franchise/network/franchise-network.module.js';
import { Module } from '@nestjs/common';
import { APP_FILTER, APP_PIPE } from '@nestjs/core';
import { LoggerModule } from 'nestjs-pino';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter.js';
import { buildLoggerParams } from './common/logging/logger.config.js';
import { createValidationPipe } from './common/http/validation.js';
import { AppConfig } from './config/app-config.service.js';
import { AppConfigModule } from './config/config.module.js';
import { DatabaseModule } from './database/database.module.js';
import { AccessControlModule } from './modules/access-control/access-control.module.js';
import { AuditModule } from './modules/audit/audit.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { ChildrenParentsModule } from './modules/children-parents/children-parents.module.js';
import { EnrollmentsServicesModule } from './modules/enrollments-services/enrollments-services.module.js';
import { GroupsHallsModule } from './modules/groups-halls/groups-halls.module.js';
import { BranchesModule } from './modules/branches/branches.module.js';
import { EmployeesModule } from './modules/employees/employees.module.js';
import { PayrollModule } from './modules/payroll/payroll.module.js';
import { AnalyticsModule } from './modules/analytics/analytics.module.js';
import { KpiModule } from './modules/analytics/kpi/kpi.module.js';
import { ReportsModule } from './modules/analytics/reports/reports.module.js';
import { ManagementAccountingModule } from './modules/management-accounting/management-accounting.module.js';
import { IntegrationsModule } from './modules/integrations/integrations.module.js';
import { MyBaseModule } from './modules/children-parents/client-work/my-base/my-base.module.js';
import { RanksModule } from './modules/ranks/ranks.controller.js';
import { FinanceModule } from './modules/finance/finance.module.js';
import { HomeModule } from './modules/home/home.module.js';
import { DocumentTemplatesModule } from './modules/document-templates/document-templates.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { ScheduleModule } from './modules/schedule/schedule.module.js';
import { SchedulerModule } from './modules/scheduler/scheduler.module.js';
import { TasksModule } from './modules/tasks/tasks.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { QueuesModule } from './modules/queues/queues.module.js';
import { StorageModule } from './modules/storage/storage.module.js';
import { UsersModule } from './modules/users/users.module.js';

/**
 * Корневой модуль. Бизнес-модули: children-parents (реализован);
 * enrollments-services, branches, groups-halls — см. src/modules/<module>/README.md.
 */
@Module({
  imports: [
    AppConfigModule,
    LoggerModule.forRootAsync({ inject: [AppConfig], useFactory: buildLoggerParams }),
    DatabaseModule,
    QueuesModule,
    StorageModule,
    AuditModule,
    AccessControlModule,
    UsersModule,
    AuthModule,
    HealthModule,
    NotificationsModule,
    ChildrenParentsModule,
    GroupsHallsModule,
    EnrollmentsServicesModule,
    TasksModule,
    DocumentTemplatesModule,
    BranchesModule,
    ScheduleModule,
    FinanceModule,
    HomeModule,
    EmployeesModule,
    RanksModule,
    PayrollModule,
    AnalyticsModule,
    ReportsModule,
    ManagementAccountingModule,
    FranchiseModule,
    FranchiseNetworkModule,
    ChecklistsModule,
    LibraryModule,
    AcademyModule,
    TimesheetModule,
    KpiModule,
    IntegrationsModule,
    MyBaseModule,
    SchedulerModule,
  ],
  providers: [
    { provide: APP_PIPE, useFactory: createValidationPipe },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule {}
