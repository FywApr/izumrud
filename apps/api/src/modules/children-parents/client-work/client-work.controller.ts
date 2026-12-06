import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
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
  AssignResponsibleDto,
  ContactDto,
  EndResponsibleDto,
  RiskSettingsDto,
  WorkStatusDto,
} from './client-work.dto.js';
import { ClientWorkService } from './client-work.service.js';

/** Подготовка рабочего места «Моя база» (ТЗ 2.4.2). */
@ApiTags('client-work')
@ApiBearerAuth()
@Controller()
export class ClientWorkController {
  constructor(
    private readonly work: ClientWorkService,
    private readonly access: AccessControlService,
  ) {}

  private ctx(req: Request) {
    return this.access.getContext(req);
  }

  @Get('children/:id/client-work')
  @RequirePermissions(PERMISSIONS.CHILDREN_READ)
  @ApiOperation({ summary: 'Ответственные, рабочий статус, контакты и причины риска ребёнка' })
  async view(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.work.view(await this.ctx(req), id);
  }

  @Get('children/:id/responsible/candidates')
  @RequirePermissions(PERMISSIONS.CHILDREN_RESPONSIBLE_ASSIGN)
  @ApiOperation({ summary: 'Сотрудники, которых можно назначить ответственными в филиале' })
  async candidates(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('branchId', ParseUUIDPipe) branchId: string,
  ) {
    return this.work.eligibleAdmins(await this.ctx(req), id, branchId);
  }

  @Post('children/:id/responsible')
  @RequirePermissions(PERMISSIONS.CHILDREN_RESPONSIBLE_ASSIGN)
  @ApiOperation({
    summary: 'Назначить ответственного администратора в филиале (история сохраняется)',
  })
  async assign(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignResponsibleDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.work.assignResponsible(await this.ctx(req), user, id, dto, client);
  }

  @Post('children/:id/responsible/:assignmentId/end')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.CHILDREN_RESPONSIBLE_ASSIGN)
  @ApiOperation({ summary: 'Снять ответственного' })
  async end(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('assignmentId', ParseUUIDPipe) assignmentId: string,
    @Body() dto: EndResponsibleDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.work.endResponsible(await this.ctx(req), user, id, assignmentId, dto, client);
  }

  @Post('children/:id/work-status')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.CLIENT_WORK_MANAGE)
  @ApiOperation({
    summary:
      'Назначить рабочий статус из справочника (не меняет статус ребёнка; причина/комментарий — по справочнику)',
  })
  async workStatus(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: WorkStatusDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.work.setWorkStatus(await this.ctx(req), user, id, dto, client);
  }

  @Post('children/:id/contacts')
  @RequirePermissions(PERMISSIONS.CLIENT_WORK_MANAGE)
  @ApiOperation({ summary: 'Зафиксировать контакт с семьёй (результат и следующее действие)' })
  async contact(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ContactDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.work.addContact(await this.ctx(req), user, id, dto, client);
  }

  @Get('organizations/:organizationId/risk-settings')
  @RequirePermissions(PERMISSIONS.CHILDREN_READ)
  @ApiOperation({ summary: 'Пороги зоны риска организации' })
  async riskSettings(
    @Req() req: Request,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
  ) {
    return this.work.riskSettingsFor(await this.ctx(req), organizationId);
  }

  @Put('organizations/:organizationId/risk-settings')
  @RequirePermissions(PERMISSIONS.CLIENT_WORK_CONFIGURE)
  @ApiOperation({ summary: 'Изменить пороги зоны риска' })
  async updateRiskSettings(
    @Req() req: Request,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Body() dto: RiskSettingsDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.work.updateRiskSettings(await this.ctx(req), user, organizationId, dto, client);
  }
}
