import { Module } from '@nestjs/common';
import { AssignmentsService } from './assignments.service.js';
import { DirectoriesService } from './directories.service.js';
import { EmployeeAbsencesService } from './employee-absences.service.js';
import { EmployeeAccess } from './employee-access.js';
import {
  EmployeeDocumentsController,
  EmployeeAbsencesController,
} from './employee-documents.controller.js';
import { EmployeeDocumentsService } from './employee-documents.service.js';
import { EmployeeProfileService } from './employee-profile.service.js';
import {
  DirectoriesController,
  EmployeesController,
  EmployeesOverviewController,
} from './employees.controller.js';
import { EmployeesAnalyticsService } from './employees-analytics.service.js';
import { EmployeesService } from './employees.service.js';

/**
 * Модуль «Сотрудники» — кадры, ядро (ТЗ 2.3.1–2.3.3). План: docs/employees-payroll-delta.md, фаза B1.
 * Порядок контроллеров важен: статические пути `/employees/analytics|settings` — до `/employees/:id`.
 */
@Module({
  controllers: [
    EmployeesOverviewController,
    DirectoriesController,
    EmployeesController,
    EmployeeDocumentsController,
    EmployeeAbsencesController,
  ],
  providers: [
    EmployeeAccess,
    DirectoriesService,
    AssignmentsService,
    EmployeesService,
    EmployeeDocumentsService,
    EmployeeAbsencesService,
    EmployeeProfileService,
    EmployeesAnalyticsService,
  ],
  exports: [EmployeeAccess],
})
export class EmployeesModule {}
