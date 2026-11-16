import { Module } from '@nestjs/common';
import { UsersService } from './users.service.js';

/**
 * Учётные записи сотрудников. Управление пользователями через API (создание, блокировка,
 * назначение ролей) будет добавлено вместе с экраном администрирования; сейчас первый
 * администратор создаётся seed-скриптом.
 */
@Module({
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
