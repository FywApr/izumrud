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
import { AppException } from '../../common/errors/app.exception.js';
import {
  Client,
  CurrentUser,
  type ClientInfo,
  type RequestUser,
} from '../../common/http/request-context.js';
import { AccessControlService } from '../access-control/access-control.service.js';
import { RequirePermissions } from '../access-control/require-permissions.decorator.js';
import {
  CheckInDto,
  CorrectionDto,
  EntryListQueryDto,
  ManualEntryDto,
  MyEntriesQueryDto,
  ReportQueryDto,
} from './timesheet.dto.js';
import { TimesheetService } from './timesheet.service.js';

const P = PERMISSIONS;

/** Тайм-трекер (ТЗ 2.5.6; ADR-073). */
@ApiTags('timesheet')
@ApiBearerAuth()
@Controller('timesheet')
export class TimesheetController {
  constructor(
    private readonly access: AccessControlService,
    private readonly timesheet: TimesheetService,
  ) {}

  private ctx(req: Request) {
    return this.access.getContext(req);
  }

  @Post('check-in')
  @RequirePermissions(P.TIMESHEET_SELF)
  @ApiOperation({ summary: 'Отметить приход (только для собственного сотрудника учётной записи)' })
  async checkIn(
    @CurrentUser() user: RequestUser,
    @Body() dto: CheckInDto,
    @Client() client: ClientInfo,
  ) {
    return this.timesheet.checkIn(user, dto, client);
  }

  @Post('check-out')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.TIMESHEET_SELF)
  @ApiOperation({ summary: 'Отметить уход (закрывает собственную открытую запись)' })
  async checkOut(@CurrentUser() user: RequestUser, @Client() client: ClientInfo) {
    return this.timesheet.checkOut(user, client);
  }

  @Get('my')
  @RequirePermissions(P.TIMESHEET_SELF)
  async my(@CurrentUser() user: RequestUser, @Query() q: MyEntriesQueryDto) {
    return this.timesheet.myEntries(user, q);
  }

  @Get('report')
  @ApiOperation({
    summary:
      'План (график сотрудника) и факт по дням; своего сотрудника или по employeeId (нужно timesheet.read)',
  })
  async report(@Req() req: Request, @CurrentUser() user: RequestUser, @Query() q: ReportQueryDto) {
    const ctx = await this.ctx(req);
    if (!ctx.has(P.TIMESHEET_READ) && !ctx.has(P.TIMESHEET_SELF)) throw AppException.forbidden();
    return this.timesheet.report(ctx, user, q);
  }

  @Get('entries')
  @RequirePermissions(P.TIMESHEET_READ)
  async list(@Req() req: Request, @Query() q: EntryListQueryDto) {
    return this.timesheet.list(await this.ctx(req), q);
  }

  @Post('entries')
  @RequirePermissions(P.TIMESHEET_MANAGE)
  @ApiOperation({ summary: 'Ручная запись рабочего времени (причина обязательна)' })
  async create(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Body() dto: ManualEntryDto,
    @Client() client: ClientInfo,
  ) {
    return this.timesheet.createManual(await this.ctx(req), user, dto, client);
  }

  @Get('entries/:id')
  async get(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const ctx = await this.ctx(req);
    if (!ctx.has(P.TIMESHEET_READ) && !ctx.has(P.TIMESHEET_SELF)) throw AppException.forbidden();
    return this.timesheet.get(ctx, user, id);
  }

  @Post('entries/:id/corrections')
  @RequirePermissions(P.TIMESHEET_MANAGE)
  @ApiOperation({
    summary: 'Исправить время записи (новая строка журнала исправлений; причина обязательна)',
  })
  async correct(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CorrectionDto,
    @Client() client: ClientInfo,
  ) {
    return this.timesheet.correct(await this.ctx(req), user, id, dto, client);
  }
}
