import { Module } from '@nestjs/common';
import { EmployeesModule } from '../employees/employees.module.js';
import { PasswordService } from '../auth/password.service.js';
import { UsersAdminService } from './users-admin.service.js';
import { UsersController } from './users.controller.js';
import { UsersService } from './users.service.js';

/**
 * Учётные записи сотрудников (фаза B2): создание/привязка, блокировка, список.
 * Назначения доступа — в модуле access-control. Первый администратор создаётся seed-скриптом.
 */
@Module({
  imports: [EmployeesModule],
  controllers: [UsersController],
  providers: [UsersService, UsersAdminService, PasswordService],
  exports: [UsersService],
})
export class UsersModule {}
