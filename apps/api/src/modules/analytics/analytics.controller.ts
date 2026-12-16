import { Body, Controller, Get, Param, ParseUUIDPipe, Put, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import {
  Client,
  CurrentUser,
  type ClientInfo,
  type RequestUser,
} from '../../common/http/request-context.js';
import { AccessControlService } from '../access-control/access-control.service.js';
import { AppException } from '../../common/errors/app.exception.js';
import { AnalyticsSettingsService } from './analytics-settings.service.js';
import {
  AnalyticsSettingsDto,
  ClientWorkQueryDto,
  CoachesQueryDto,
  OrganizationQueryDto,
  PeriodQueryDto,
  SeriesQueryDto,
} from './analytics.dto.js';
import { ClientWorkMetricsService } from './client-work-metrics.service.js';
import { CoachDashboardService } from './coach-dashboard.service.js';
import { CoachMetricsService } from './coach-metrics.service.js';

/**
 * Аналитика клиентской работы и тренеров (ТЗ 2.4.3, 2.3.10, 2.3.13). Чтение; права и область
 * проверяются в сервисах:
 *  - client-work: `client_work.analytics.read` (область доступа) или `client_work.manage` (только своя база);
 *  - coaches: `coaches.analytics.read` (область) или `schedule.read.own` (тренер — только себя);
 *    финансовые колонки — `coaches.analytics.finance.read`; дашборды тренеров ТЗ 2.3.8–2.3.9 (B13);
 *  - settings: чтение — `client_work.analytics.read`/`client_work.configure`, запись — `client_work.configure`.
 */
@ApiTags('analytics')
@ApiBearerAuth()
@Controller('analytics')
export class AnalyticsController {
  constructor(
    private readonly clientWork: ClientWorkMetricsService,
    private readonly coaches: CoachMetricsService,
    private readonly coachDashboards: CoachDashboardService,
    private readonly settings: AnalyticsSettingsService,
    private readonly access: AccessControlService,
  ) {}

  @Get('client-work')
  @ApiOperation({
    summary:
      'Показатели клиентской работы (ТЗ 2.4.3): продление, удержание, своевременная оплата, покрытие, отток, риски — всего, по администраторам и филиалам',
  })
  async report(@Req() req: Request, @Query() q: ClientWorkQueryDto) {
    return this.clientWork.report(await this.access.getContext(req), q);
  }

  @Get('client-work/series')
  @ApiOperation({ summary: 'Помесячный ряд: продление % и удержание % (две линии, ТЗ 2.4.3)' })
  async series(@Req() req: Request, @Query() q: SeriesQueryDto) {
    return this.clientWork.series(await this.access.getContext(req), q);
  }

  @Get('settings')
  @ApiOperation({ summary: 'Настройки аналитики: цель удержания, флаги правил риска ТЗ 2.4.2' })
  async getSettings(@Req() req: Request, @Query() q: OrganizationQueryDto) {
    const ctx = await this.access.getContext(req);
    if (!q.organizationId)
      throw AppException.validation([
        { field: 'organizationId', messages: ['Укажите организацию'] },
      ]);
    return this.settings.getFor(ctx, q.organizationId);
  }

  @Put('settings')
  @ApiOperation({ summary: 'Изменить настройки аналитики (client_work.configure, аудит)' })
  async updateSettings(
    @Req() req: Request,
    @Query() q: OrganizationQueryDto,
    @Body() dto: AnalyticsSettingsDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    const ctx = await this.access.getContext(req);
    if (!q.organizationId)
      throw AppException.validation([
        { field: 'organizationId', messages: ['Укажите организацию'] },
      ]);
    return this.settings.update(ctx, user, q.organizationId, dto, client);
  }

  @Get('coaches')
  @ApiOperation({
    summary:
      'Сводный дашборд тренеров (ТЗ 2.3.9): дети, группы, посещаемость, продление, удержание (цель организации), ' +
      'отток, пробные, долги/оборот (только coaches.analytics.finance.read), зона внимания с причинами. ' +
      'Фильтры: период, организация, филиал, подразделение, тренер',
  })
  async coachList(@Req() req: Request, @Query() q: CoachesQueryDto) {
    return this.coaches.list(await this.access.getContext(req), q);
  }

  // Статический путь — до `coaches/:id`.
  @Get('coaches/me')
  @ApiOperation({
    summary:
      'Мой дашборд тренера (ТЗ 2.3.8): запись тренера текущего пользователя; нет записи → 404',
  })
  async myDashboard(@Req() req: Request, @Query() q: PeriodQueryDto) {
    return this.coachDashboards.dashboard(await this.access.getContext(req), q, { self: true });
  }

  @Get('coaches/:id')
  @ApiOperation({ summary: 'Показатели одного тренера за период' })
  async coach(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() q: PeriodQueryDto,
  ) {
    return this.coaches.list(await this.access.getContext(req), q, id);
  }

  @Get('coaches/:id/dashboard')
  @ApiOperation({
    summary:
      'Индивидуальный дашборд тренера (ТЗ 2.3.8): руководство — в области; тренер — только себя (иначе 404)',
  })
  async coachDashboard(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() q: PeriodQueryDto,
  ) {
    return this.coachDashboards.dashboard(await this.access.getContext(req), q, { coachId: id });
  }
}
