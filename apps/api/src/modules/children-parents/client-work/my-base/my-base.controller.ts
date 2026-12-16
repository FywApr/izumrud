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
import { AppException } from '../../../../common/errors/app.exception.js';
import {
  Client,
  CurrentUser,
  type ClientInfo,
  type RequestUser,
} from '../../../../common/http/request-context.js';
import { AccessControlService } from '../../../access-control/access-control.service.js';
import { RequirePermissions } from '../../../access-control/require-permissions.decorator.js';
import { today } from '../../../finance/finance-core.js';
import { ClientCareSettingsService } from './care-settings.service.js';
import { ClientWorkEventsService } from './client-work-events.service.js';
import {
  ClientCareSettingsDto,
  CompleteEventDto,
  EventCrmActionDto,
  MyBaseEventsQueryDto,
  MyBaseQueryDto,
  MyBaseScopeQueryDto,
  NpsDto,
} from './my-base.dto.js';
import { MyBaseService } from './my-base.service.js';

const P = PERMISSIONS;

/**
 * «Моя база» администратора (ТЗ 2.4.2, фаза B10). Список и счётчики: `client_work.manage` (своя база)
 * или `client_work.analytics.read` (выбор администратора/филиала) — проверка в сервисе.
 */
@ApiTags('client-work')
@ApiBearerAuth()
@Controller()
export class MyBaseController {
  constructor(
    private readonly myBase: MyBaseService,
    private readonly events: ClientWorkEventsService,
    private readonly care: ClientCareSettingsService,
    private readonly access: AccessControlService,
  ) {}

  private ctx(req: Request) {
    return this.access.getContext(req);
  }

  @Get('client-work/my-base')
  @ApiOperation({
    summary:
      'Моя база: закреплённые дети (группы, услуги, долг, посещаемость, допуск, коммуникация, следующее действие, риск, рабочий статус)',
  })
  async list(@Req() req: Request, @Query() q: MyBaseQueryDto) {
    return this.myBase.list(await this.ctx(req), q);
  }

  @Get('client-work/my-base/counters')
  @ApiOperation({ summary: 'Счётчики «Моей базы»: риски, плановая забота, позитивные поводы' })
  async counters(@Req() req: Request, @Query() q: MyBaseScopeQueryDto) {
    return this.myBase.counters(await this.ctx(req), q);
  }

  @Get('client-work/my-base/events')
  @ApiOperation({
    summary:
      'События раздела: риски (вычисляются), плановая забота, позитивные поводы, «сообщить результат родителю»',
  })
  async eventList(@Req() req: Request, @Query() q: MyBaseEventsQueryDto) {
    return this.myBase.eventList(await this.ctx(req), q);
  }

  @Post('client-work/events/:id/complete')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.CLIENT_WORK_MANAGE)
  @ApiOperation({ summary: 'Результат контакта по событию (контакт + закрытие задачи и события)' })
  async complete(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CompleteEventDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.events.complete(await this.ctx(req), user, id, dto, client);
  }

  @Post('client-work/events/:id/dismiss')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.CLIENT_WORK_MANAGE)
  @ApiOperation({ summary: 'Скрыть позитивный повод' })
  async dismiss(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.events.dismiss(await this.ctx(req), user, id, client);
  }

  @Post('client-work/events/:id/congratulate')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.CLIENT_WORK_MANAGE)
  @ApiOperation({
    summary: '«Поздравить» по позитивному поводу через CRM (честный статус NOT_CONNECTED)',
  })
  async congratulate(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EventCrmActionDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.events.congratulate(await this.ctx(req), user, id, dto, client);
  }

  @Post('client-work/events/:id/nps-survey')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.CLIENT_WORK_MANAGE)
  @ApiOperation({ summary: 'Отправить вопрос NPS через CRM по завершённому событию заботы' })
  async npsSurvey(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EventCrmActionDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.events.npsSurvey(await this.ctx(req), user, id, dto, client);
  }

  @Get('children/:id/nps')
  @RequirePermissions(P.CLIENT_WORK_MANAGE)
  @ApiOperation({ summary: 'Ответы NPS ребёнка' })
  async listNps(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.events.listNps(await this.ctx(req), id);
  }

  @Post('children/:id/nps')
  @RequirePermissions(P.CLIENT_WORK_MANAGE)
  @ApiOperation({ summary: 'Внести ответ NPS 0–10 + комментарий' })
  async recordNps(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: NpsDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.events.recordNps(await this.ctx(req), user, id, dto, client);
  }

  @Get('organizations/:organizationId/client-care-settings')
  @ApiOperation({ summary: 'Настройки плановой заботы организации' })
  async careSettings(
    @Req() req: Request,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
  ) {
    return this.care.getFor(await this.ctx(req), organizationId);
  }

  @Put('organizations/:organizationId/client-care-settings')
  @RequirePermissions(P.CLIENT_WORK_CONFIGURE)
  @ApiOperation({ summary: 'Изменить настройки плановой заботы (в пределах сценариев ТЗ 2.4.2)' })
  async updateCareSettings(
    @Req() req: Request,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Body() dto: ClientCareSettingsDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.care.update(await this.ctx(req), user, organizationId, dto, client);
  }

  @Post('organizations/:organizationId/client-work/events/run')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.CLIENT_WORK_CONFIGURE)
  @ApiOperation({
    summary:
      'Сформировать события «Моей базы» за сегодня (идемпотентно; обычно — ежедневное задание)',
  })
  async run(@Req() req: Request, @Param('organizationId', ParseUUIDPipe) organizationId: string) {
    const ctx = await this.ctx(req);
    if (!ctx.canAccess(P.CLIENT_WORK_CONFIGURE, { organizationId })) throw AppException.forbidden();
    const result = await this.events.generate(organizationId, today());
    const followUps = await this.events.generateFollowUps();
    return { ...result, followUps };
  }
}
