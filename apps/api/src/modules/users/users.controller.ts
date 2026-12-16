import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS, type CreateEmployeeAccountResult } from '@izumrud/shared';
import type { Request, Response } from 'express';
import {
  Client,
  CurrentUser,
  type ClientInfo,
  type RequestUser,
} from '../../common/http/request-context.js';
import { AccessControlService } from '../access-control/access-control.service.js';
import { RequirePermissions } from '../access-control/require-permissions.decorator.js';
import { BlockUserDto, CreateEmployeeAccountDto, UsersListQueryDto } from './users.dto.js';
import { UsersAdminService } from './users-admin.service.js';

@ApiTags('users')
@ApiBearerAuth()
@Controller()
export class UsersController {
  constructor(
    private readonly users: UsersAdminService,
    private readonly access: AccessControlService,
  ) {}

  @Get('users')
  @RequirePermissions(PERMISSIONS.USERS_READ)
  @ApiOperation({ summary: 'Учётные записи в области пользователя (без секретов)' })
  async list(@Req() req: Request, @Query() query: UsersListQueryDto) {
    return this.users.list(await this.access.getContext(req), query);
  }

  @Get('employees/:id/account')
  @RequirePermissions(PERMISSIONS.USERS_READ)
  @ApiOperation({ summary: 'Учётная запись сотрудника (вкладка «Доступы и учётные записи»)' })
  async employeeAccount(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.users.getEmployeeAccount(await this.access.getContext(req), id);
  }

  @Post('employees/:id/account')
  @RequirePermissions(PERMISSIONS.USERS_MANAGE)
  @ApiOperation({
    summary:
      'Создать учётную запись сотрудника (одноразовый временный пароль в ответе) или привязать существующую',
  })
  async createAccount(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateEmployeeAccountDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ): Promise<CreateEmployeeAccountResult> {
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    return this.users.createAccount(await this.access.getContext(req), user, id, dto, client);
  }

  @Post('users/:id/block')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.USERS_MANAGE)
  @ApiOperation({ summary: 'Заблокировать учётную запись и отозвать все сессии' })
  async block(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: BlockUserDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.users.block(await this.access.getContext(req), user, id, dto, client);
  }

  @Post('users/:id/reset-password')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.USERS_MANAGE)
  @ApiOperation({
    summary:
      'Сбросить пароль: новый одноразовый временный пароль в ответе, все сессии отозваны, смена обязательна',
  })
  async resetPassword(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    return this.users.resetPassword(await this.access.getContext(req), user, id, client);
  }

  @Post('users/:id/unblock')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.USERS_MANAGE)
  @ApiOperation({ summary: 'Разблокировать учётную запись' })
  async unblock(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: BlockUserDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.users.unblock(await this.access.getContext(req), user, id, dto, client);
  }
}
