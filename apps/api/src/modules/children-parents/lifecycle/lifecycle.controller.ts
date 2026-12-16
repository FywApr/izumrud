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
import { LeaveReasonsService } from './leave-reasons.service.js';
import {
  CreateLeaveReasonDto,
  LeaveReasonListQueryDto,
  LeaveReportQueryDto,
  LifecycleQueryDto,
  RecordLeaveReasonDto,
  UpdateLeaveReasonDto,
} from './lifecycle.dto.js';
import { LifecycleService } from './lifecycle.service.js';

/** Жизненный цикл ребёнка и причины ухода (ТЗ 2.4.1, 2.5.3; фаза B11). */
@ApiTags('lifecycle')
@ApiBearerAuth()
@Controller()
export class LifecycleController {
  constructor(
    private readonly lifecycle: LifecycleService,
    private readonly reasons: LeaveReasonsService,
    private readonly access: AccessControlService,
  ) {}

  private ctx(req: Request) {
    return this.access.getContext(req);
  }

  @Get('children/:id/lifecycle')
  @RequirePermissions(PERMISSIONS.CHILDREN_LIFECYCLE_READ)
  @ApiOperation({
    summary:
      'Лента жизненного цикла ребёнка из существующих журналов; типы событий — по правам модулей, суммы — при finance.read',
  })
  async timeline(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: LifecycleQueryDto,
  ) {
    return this.lifecycle.timeline(await this.ctx(req), id, query);
  }

  @Get('children/:id/leave-reasons')
  @ApiOperation({
    summary:
      'Причины ухода по отчислениям ребёнка: администратор и родитель рядом, расхождение, история (children.lifecycle.read или client_work.manage)',
  })
  async childReasons(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.reasons.forChild(await this.ctx(req), id);
  }

  @Post('children/:id/leave-reasons')
  @RequirePermissions(PERMISSIONS.CLIENT_WORK_MANAGE)
  @ApiOperation({
    summary:
      'Внести причину ухода (ADMIN — по справочнику; PARENT — со слов родителя). Прежняя версия того же источника закрывается, не перезаписывается',
  })
  async recordReason(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RecordLeaveReasonDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.reasons.record(await this.ctx(req), user, id, dto, client);
  }

  @Get('leave-reasons')
  @ApiOperation({ summary: 'Справочник причин ухода организации' })
  async list(@Req() req: Request, @Query() query: LeaveReasonListQueryDto) {
    return this.reasons.list(
      await this.ctx(req),
      query.organizationId,
      query.includeInactive ?? false,
    );
  }

  @Get('leave-reasons/report')
  @RequirePermissions(PERMISSIONS.CLIENT_WORK_ANALYTICS_READ)
  @ApiOperation({
    summary:
      'Уходы за период: причины администратора и родителя рядом, расхождения, количество по причинам',
  })
  async report(@Req() req: Request, @Query() query: LeaveReportQueryDto) {
    return this.reasons.report(await this.ctx(req), query);
  }

  @Post('leave-reasons')
  @RequirePermissions(PERMISSIONS.CLIENT_WORK_CONFIGURE)
  @ApiOperation({ summary: 'Добавить причину ухода в справочник организации' })
  async create(
    @Req() req: Request,
    @Body() dto: CreateLeaveReasonDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.reasons.create(await this.ctx(req), user, dto, client);
  }

  @Patch('leave-reasons/:id')
  @RequirePermissions(PERMISSIONS.CLIENT_WORK_CONFIGURE)
  @ApiOperation({ summary: 'Изменить или архивировать (active=false) причину; удаления нет' })
  async update(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateLeaveReasonDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.reasons.update(await this.ctx(req), user, id, dto, client);
  }
}
