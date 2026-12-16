import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiExcludeEndpoint, ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle, ThrottlerGuard } from '@nestjs/throttler';
import { PERMISSIONS } from '@izumrud/shared';
import type { Request } from 'express';
import { Public } from '../../../common/decorators/public.decorator.js';
import { AppException } from '../../../common/errors/app.exception.js';
import {
  Client,
  CurrentUser,
  type ClientInfo,
  type RequestUser,
} from '../../../common/http/request-context.js';
import { AccessControlService } from '../../access-control/access-control.service.js';
import { RequirePermissions } from '../../access-control/require-permissions.decorator.js';
import { CrmActionsService } from './crm-actions.service.js';
import { CrmConnectionsService } from './crm-connections.service.js';
import { CrmEventsService } from './crm-events.service.js';
import { CrmWebhookService } from './crm-webhook.service.js';
import {
  CrmActionDto,
  crmActionKindParam,
  CrmBulkPreviewDto,
  CrmBulkSendDto,
  CrmEventsQueryDto,
  CrmLeadLinkDto,
  CrmLeadLookupQueryDto,
  CrmLogQueryDto,
  OrganizationQueryDto,
  UpdateCrmConnectionDto,
} from './crm.dto.js';
import { WEBHOOK_TOKEN_HEADER } from './webhook-auth.js';

const P = PERMISSIONS;

/** Подключение CRM, журнал, повтор, индикатор (ТЗ 2.4.4, 2.4.5). */
@ApiTags('integrations')
@ApiBearerAuth()
@Controller('integrations/crm')
export class CrmIntegrationController {
  constructor(
    private readonly connections: CrmConnectionsService,
    private readonly events: CrmEventsService,
    private readonly actions: CrmActionsService,
    private readonly access: AccessControlService,
  ) {}

  private ctx(req: Request) {
    return this.access.getContext(req);
  }

  @Get()
  @RequirePermissions(P.INTEGRATIONS_CRM_CONFIGURE)
  @ApiOperation({ summary: 'Настройки подключения AmoCRM (секреты не возвращаются)' })
  async get(@Req() req: Request, @Query() q: OrganizationQueryDto) {
    return this.connections.get(await this.ctx(req), q.organizationId);
  }

  @Put()
  @RequirePermissions(P.INTEGRATIONS_CRM_CONFIGURE)
  @ApiOperation({ summary: 'Сохранить настройки/доступы AmoCRM (доступы — только запись)' })
  async update(
    @Req() req: Request,
    @Body() dto: UpdateCrmConnectionDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.connections.update(await this.ctx(req), user, dto, client);
  }

  @Post('check')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.INTEGRATIONS_CRM_CONFIGURE)
  @ApiOperation({ summary: 'Проверить соединение (без доступов — NOT_CONNECTED)' })
  async check(
    @Req() req: Request,
    @Body() dto: OrganizationQueryDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.connections.check(await this.ctx(req), user, dto.organizationId, client);
  }

  @Post('webhook-secret')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.INTEGRATIONS_CRM_CONFIGURE)
  @ApiOperation({ summary: 'Выпустить новый секрет входящего webhook (показывается один раз)' })
  async rotateSecret(
    @Req() req: Request,
    @Body() dto: OrganizationQueryDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.connections.rotateWebhookSecret(
      await this.ctx(req),
      user,
      dto.organizationId,
      client,
    );
  }

  @Get('status')
  @ApiOperation({ summary: 'Индикатор соединения с CRM (рабочее место администратора)' })
  async status(@Req() req: Request, @Query() q: OrganizationQueryDto) {
    return this.connections.status(await this.ctx(req), q.organizationId);
  }

  @Get('log')
  @RequirePermissions(P.INTEGRATIONS_CRM_LOG_READ)
  @ApiOperation({
    summary: 'Журнал интеграции: организация, действие, внешний ID, дата, статус, ошибка',
  })
  async log(@Req() req: Request, @Query() q: CrmLogQueryDto) {
    return this.events.listLog(await this.ctx(req), q);
  }

  @Get('events')
  @RequirePermissions(P.INTEGRATIONS_CRM_LOG_READ)
  @ApiOperation({ summary: 'Очередь событий CRM (outbox) с фильтрами' })
  async list(@Req() req: Request, @Query() q: CrmEventsQueryDto) {
    return this.events.listEvents(await this.ctx(req), q);
  }

  @Post('events/:id/retry')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.INTEGRATIONS_CRM_RETRY)
  @ApiOperation({ summary: 'Ручной повтор отправки (переданное событие не повторяется)' })
  async retry(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.events.retry(await this.ctx(req), user, id, client);
  }

  @Post('bulk/preview')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.CLIENT_WORK_BULK_REMINDERS)
  @ApiOperation({ summary: 'Предпросмотр получателей рассылки через CRM (ничего не отправляет)' })
  async bulkPreview(@Req() req: Request, @Body() dto: CrmBulkPreviewDto) {
    return this.actions.bulkPreview(await this.ctx(req), dto);
  }

  @Post('bulk/send')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.CLIENT_WORK_BULK_REMINDERS)
  @ApiOperation({
    summary: 'Рассылка через каналы CRM после подтверждения (идемпотентно по requestKey)',
  })
  async bulkSend(
    @Req() req: Request,
    @Body() dto: CrmBulkSendDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.actions.bulkSend(await this.ctx(req), user, dto, client);
  }

  @Get('leads/:externalId')
  @RequirePermissions(P.TRIALS_MANAGE)
  @ApiOperation({ summary: 'Данные лида CRM для записи на пробное (не сохраняются)' })
  async lead(
    @Req() req: Request,
    @Param('externalId') externalId: string,
    @Query() q: CrmLeadLookupQueryDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.actions.lookupLead(await this.ctx(req), user, q.organizationId, externalId);
  }
}

/** Действия рабочего места по ребёнку (ТЗ 2.4.2, 2.4.5) и связь с лидом (ТЗ 2.4.4). */
@ApiTags('integrations')
@ApiBearerAuth()
@Controller('children/:id/crm')
export class ChildCrmController {
  constructor(
    private readonly actions: CrmActionsService,
    private readonly access: AccessControlService,
  ) {}

  @Get('events')
  @RequirePermissions(P.CLIENT_WORK_MANAGE)
  @ApiOperation({ summary: 'Действия и события CRM по ребёнку: статус, результат, ошибка' })
  async events(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.actions.childEvents(await this.access.getContext(req), id);
  }

  @Post('lead-link')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.TRIALS_MANAGE)
  @ApiOperation({ summary: 'Связать ребёнка с лидом AmoCRM по внешнему ID' })
  async link(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CrmLeadLinkDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.actions.linkLead(
      await this.access.getContext(req),
      user,
      id,
      dto.leadExternalId,
      client,
    );
  }

  @Post(':action')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.CLIENT_WORK_MANAGE)
  @ApiOperation({
    summary:
      '«Позвонить» / «Написать» / «Поздравить» через CRM (action: call | message | congratulate)',
  })
  async act(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('action') action: string,
    @Body() dto: CrmActionDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    const kind = crmActionKindParam(action);
    if (!kind) throw AppException.notFound('Действие не найдено');
    return this.actions.act(await this.access.getContext(req), user, id, kind, dto, client);
  }
}

/**
 * Входящий webhook AmoCRM. Публичный (без JWT), проверка секрета подключения; отдельный лимит
 * запросов (throttler `session`). Ответ 2xx — только после записи события.
 */
@Controller('integrations/amocrm/webhook')
@UseGuards(ThrottlerGuard)
@SkipThrottle({ login: true })
export class CrmWebhookController {
  constructor(private readonly webhook: CrmWebhookService) {}

  @Public()
  @Post(':connectionId')
  @HttpCode(HttpStatus.OK)
  @ApiExcludeEndpoint()
  async receive(
    @Param('connectionId') connectionId: string,
    @Headers(WEBHOOK_TOKEN_HEADER) header: string | undefined,
    @Query('token') queryToken: string | undefined,
    @Body() body: unknown,
  ) {
    const token = typeof header === 'string' && header ? header : (queryToken ?? null);
    return this.webhook.receive(connectionId, typeof token === 'string' ? token : null, body);
  }
}
