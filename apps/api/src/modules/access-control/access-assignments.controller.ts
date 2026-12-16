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
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@izumrud/shared';
import type { Request } from 'express';
import {
  Client,
  CurrentUser,
  type ClientInfo,
  type RequestUser,
} from '../../common/http/request-context.js';
import { AccessAssignmentsService } from './access-assignments.service.js';
import { AccessControlService } from './access-control.service.js';
import {
  AccessAssignmentsQueryDto,
  CreateAccessAssignmentDto,
  EndAccessAssignmentDto,
} from './dto/access-assignment.dto.js';
import { RequirePermissions } from './require-permissions.decorator.js';

@ApiTags('access')
@ApiBearerAuth()
@Controller()
export class AccessAssignmentsController {
  constructor(
    private readonly assignments: AccessAssignmentsService,
    private readonly access: AccessControlService,
  ) {}

  @Get('users/:id/access-assignments')
  @RequirePermissions(PERMISSIONS.ACCESS_MANAGE)
  @ApiOperation({ summary: 'Назначения доступа пользователя (по умолчанию — действующие)' })
  async list(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: AccessAssignmentsQueryDto,
  ) {
    return this.assignments.list(await this.access.getContext(req), id, query);
  }

  @Post('access-assignments')
  @RequirePermissions(PERMISSIONS.ACCESS_MANAGE)
  @ApiOperation({ summary: 'Выдать роль в области (не шире собственных полномочий)' })
  async grant(
    @Req() req: Request,
    @Body() dto: CreateAccessAssignmentDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.assignments.grant(await this.access.getContext(req), user, dto, client);
  }

  @Post('access-assignments/:id/end')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.ACCESS_MANAGE)
  @ApiOperation({ summary: 'Закрыть назначение (valid_to = сейчас); удаления нет' })
  async end(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EndAccessAssignmentDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.assignments.end(await this.access.getContext(req), user, id, dto, client);
  }
}
