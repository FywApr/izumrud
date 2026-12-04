import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@izumrud/shared';
import type { Request } from 'express';
import {
  Client,
  CurrentUser,
  type ClientInfo,
  type RequestUser,
} from '../../common/http/request-context.js';
import { AccessControlService } from '../access-control/access-control.service.js';
import { RequirePermissions } from '../access-control/require-permissions.decorator.js';
import {
  CoachCandidatesQueryDto,
  GroupRegistryQueryDto,
  RevokeOverrideDto,
  TariffOverrideDto,
} from './dto/groups.dto.js';
import { GroupsRegistryService } from './groups-registry.service.js';

/**
 * Реестр и карточка группы (ТЗ 2.1.18, 2.1.19). Доступ: groups.read в области либо свои группы
 * тренера (schedule.read.own) — проверяется в сервисе.
 */
@ApiTags('groups')
@ApiBearerAuth()
@Controller()
export class GroupsRegistryController {
  constructor(
    private readonly registry: GroupsRegistryService,
    private readonly access: AccessControlService,
  ) {}

  private ctx(req: Request) {
    return this.access.getContext(req);
  }

  @Get('group-registry')
  @ApiOperation({ summary: 'Реестр групп: фильтры, сортировка, пагинация' })
  async list(@Req() req: Request, @Query() q: GroupRegistryQueryDto) {
    return this.registry.list(await this.ctx(req), q);
  }

  @Get('groups/:id/card')
  @ApiOperation({ summary: 'Карточка группы: summary и возможности' })
  async card(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.registry.detail(await this.ctx(req), id);
  }

  @Get('groups/:id/children')
  @ApiOperation({ summary: 'Дети группы из действующих услуг (без дублей)' })
  async children(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.registry.children(await this.ctx(req), id);
  }

  @Get('groups/:id/tariffs')
  @ApiOperation({ summary: 'Тарифы группы: автоматический подбор и ручные исключения' })
  async tariffs(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.registry.tariffs(await this.ctx(req), id);
  }

  @Post('groups/:id/tariff-overrides')
  @RequirePermissions(PERMISSIONS.GROUPS_MANAGE)
  @ApiOperation({ summary: 'Явно разрешить или исключить тариф (с причиной)' })
  async addOverride(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TariffOverrideDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.registry.addOverride(await this.ctx(req), user, id, dto, client);
  }

  @Post('groups/:id/tariff-overrides/:overrideId/revoke')
  @RequirePermissions(PERMISSIONS.GROUPS_MANAGE)
  @ApiOperation({ summary: 'Отменить ручное исключение тарифа' })
  async revokeOverride(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('overrideId', ParseUUIDPipe) overrideId: string,
    @Body() dto: RevokeOverrideDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.registry.revokeOverride(
      await this.ctx(req),
      user,
      id,
      overrideId,
      dto.reason,
      client,
    );
  }

  @Get('groups/:id/history')
  @ApiOperation({ summary: 'История изменений группы' })
  async history(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.registry.history(await this.ctx(req), id);
  }

  @Get('groups/:id/slots/:slotId/impact')
  @ApiOperation({ summary: 'Какие услуги затронет изменение занятия расписания' })
  async impact(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('slotId', ParseUUIDPipe) slotId: string,
  ) {
    return this.registry.slotImpact(await this.ctx(req), id, slotId);
  }

  @Get('coach-user-candidates')
  @RequirePermissions(PERMISSIONS.GROUPS_MANAGE)
  @ApiOperation({ summary: 'Учётные записи для связи с тренером' })
  async coachUsers(@Req() req: Request, @Query() q: CoachCandidatesQueryDto) {
    return this.registry.coachUserCandidates(await this.ctx(req), q.branchId);
  }
}
