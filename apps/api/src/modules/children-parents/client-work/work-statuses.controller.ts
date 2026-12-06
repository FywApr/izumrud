import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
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
} from '../../../common/http/request-context.js';
import { AccessControlService } from '../../access-control/access-control.service.js';
import { RequirePermissions } from '../../access-control/require-permissions.decorator.js';
import {
  UpdateWorkStatusDefinitionDto,
  WorkStatusAnalyticsQueryDto,
  WorkStatusDefinitionDto,
  WorkStatusListQueryDto,
} from './client-work.dto.js';
import { WorkStatusService } from './work-status.service.js';

/** Справочник рабочих статусов и аналитика (Замечания 30.11, 1.8). */
@ApiTags('work-statuses')
@ApiBearerAuth()
@Controller('work-statuses')
export class WorkStatusesController {
  constructor(
    private readonly statuses: WorkStatusService,
    private readonly access: AccessControlService,
  ) {}

  @Get()
  @ApiOperation({
    summary:
      'Справочник рабочих статусов (children.read или client_work.manage); архив — только client_work.configure',
  })
  async list(@Req() req: Request, @Query() query: WorkStatusListQueryDto) {
    return this.statuses.list(await this.access.getContext(req), query.includeInactive ?? false);
  }

  @Get('analytics')
  @RequirePermissions(PERMISSIONS.CLIENT_WORK_MANAGE)
  @ApiOperation({
    summary:
      'Аналитика: по статусам, филиалам, администраторам; динамика 12 мес.; дни в «Не ходит»',
  })
  async analytics(@Req() req: Request, @Query() query: WorkStatusAnalyticsQueryDto) {
    return this.statuses.analytics(await this.access.getContext(req), query);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.CLIENT_WORK_CONFIGURE)
  @ApiOperation({ summary: 'Добавить рабочий статус' })
  async create(
    @Req() req: Request,
    @Body() dto: WorkStatusDefinitionDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.statuses.create(await this.access.getContext(req), user, dto, client);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.CLIENT_WORK_CONFIGURE)
  @ApiOperation({ summary: 'Изменить или архивировать (active=false) статус; удаления нет' })
  async update(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateWorkStatusDefinitionDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.statuses.update(await this.access.getContext(req), user, id, dto, client);
  }
}
