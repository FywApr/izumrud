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
import {
  Client,
  CurrentUser,
  type ClientInfo,
  type RequestUser,
} from '../../../common/http/request-context.js';
import { AccessControlService } from '../../access-control/access-control.service.js';
import { RequirePermissions } from '../../access-control/require-permissions.decorator.js';
import { WEBHOOK_TOKEN_HEADER } from '../crm/webhook-auth.js';
import {
  Bitrix24DryRunDto,
  Bitrix24EventsQueryDto,
  Bitrix24JournalQueryDto,
  Bitrix24OrganizationQueryDto,
  Bitrix24PrimaryProviderDto,
  UpdateBitrix24ConnectionDto,
} from './bitrix24.dto.js';
import { Bitrix24IngestService } from './bitrix24-ingest.service.js';
import { Bitrix24SettingsService } from './bitrix24-settings.service.js';

const P = PERMISSIONS;

/** Настройки Битрикс24, основной CRM-провайдер, пробный прогон, журнал и повтор (Б1/Б2). Секреты не возвращаются. */
@ApiTags('integrations')
@ApiBearerAuth()
@Controller('integrations/bitrix24')
export class Bitrix24Controller {
  constructor(
    private readonly settings: Bitrix24SettingsService,
    private readonly ingest: Bitrix24IngestService,
    private readonly access: AccessControlService,
  ) {}

  private ctx(req: Request) {
    return this.access.getContext(req);
  }

  @Get()
  @RequirePermissions(P.INTEGRATIONS_CRM_CONFIGURE)
  @ApiOperation({
    summary:
      'Подключение Битрикс24: статус, соответствие полей, признаки секретов (секреты не возвращаются)',
  })
  async get(@Req() req: Request, @Query() q: Bitrix24OrganizationQueryDto) {
    return this.settings.get(await this.ctx(req), q.organizationId);
  }

  @Put()
  @RequirePermissions(P.INTEGRATIONS_CRM_CONFIGURE)
  @ApiOperation({
    summary:
      'Сохранить настройки/секреты Битрикс24 (REST-вебхук и токен — только запись; отсутствующее поле — без изменений)',
  })
  async update(
    @Req() req: Request,
    @Body() dto: UpdateBitrix24ConnectionDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.settings.update(await this.ctx(req), user, dto, client);
  }

  @Post('check')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.INTEGRATIONS_CRM_CONFIGURE)
  @ApiOperation({
    summary:
      'Проверить REST-доступ (без доступов — «Не подключено»; реальный портал не вызывается)',
  })
  async check(
    @Req() req: Request,
    @Body() dto: Bitrix24OrganizationQueryDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.settings.check(await this.ctx(req), user, dto.organizationId, client);
  }

  @Post('webhook-secret')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.INTEGRATIONS_CRM_CONFIGURE)
  @ApiOperation({
    summary: 'Выпустить общий секрет источника событий (показывается один раз; хранится хэш)',
  })
  async rotate(
    @Req() req: Request,
    @Body() dto: Bitrix24OrganizationQueryDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.settings.rotateWebhookSecret(await this.ctx(req), user, dto.organizationId, client);
  }

  @Get('primary-provider')
  @RequirePermissions(P.INTEGRATIONS_CRM_CONFIGURE)
  @ApiOperation({ summary: 'Основной CRM-провайдер организации и статусы Битрикс24/AmoCRM' })
  async primary(@Req() req: Request, @Query() q: Bitrix24OrganizationQueryDto) {
    return this.settings.getPrimary(await this.ctx(req), q.organizationId);
  }

  @Put('primary-provider')
  @RequirePermissions(P.INTEGRATIONS_CRM_CONFIGURE)
  @ApiOperation({
    summary: 'Сменить основной CRM-провайдер (явное действие, confirm=true, пишется в аудит)',
  })
  async setPrimary(
    @Req() req: Request,
    @Body() dto: Bitrix24PrimaryProviderDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.settings.setPrimary(await this.ctx(req), user, dto, client);
  }

  @Post('dry-run')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.INTEGRATIONS_CRM_CONFIGURE)
  @ApiOperation({
    summary:
      'Пробный прогон соответствия на образце ответа Битрикс24 (ничего не записывает; ИИН в ответ не возвращается)',
  })
  async dryRun(@Req() req: Request, @Body() dto: Bitrix24DryRunDto) {
    return this.settings.dryRun(await this.ctx(req), dto);
  }

  @Get('events')
  @RequirePermissions(P.INTEGRATIONS_CRM_LOG_READ)
  @ApiOperation({ summary: 'Входящие события Битрикс24: статус, попытки, итог, ошибка' })
  async events(@Req() req: Request, @Query() q: Bitrix24EventsQueryDto) {
    return this.ingest.list(await this.ctx(req), q);
  }

  @Post('events/:id/rerun')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.INTEGRATIONS_CRM_RETRY)
  @ApiOperation({ summary: 'Повторить обработку события в конечной ошибке' })
  async rerun(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.ingest.rerun(await this.ctx(req), user, id, client);
  }

  @Get('journal')
  @RequirePermissions(P.INTEGRATIONS_CRM_LOG_READ)
  @ApiOperation({ summary: 'Журнал синхронизации Битрикс24 по шагам с фильтрами' })
  async journal(@Req() req: Request, @Query() q: Bitrix24JournalQueryDto) {
    return this.settings.journal(await this.ctx(req), q);
  }
}

/**
 * Входящий вебхук Битрикс24. Публичный (без JWT и CSRF — Битрикс24 не отправляет cookie): источник проверяется
 * токеном подключения (application_token / общий секрет), сравнение за постоянное время; отдельный лимит запросов
 * (throttler) и ограничение размера тела запроса приложения. Ответ 2xx — только после записи события.
 */
@Controller('integrations/bitrix24/webhook')
@UseGuards(ThrottlerGuard)
@SkipThrottle({ login: true })
export class Bitrix24WebhookController {
  constructor(private readonly ingest: Bitrix24IngestService) {}

  @Public()
  @Post(':connectionId')
  @HttpCode(HttpStatus.OK)
  @ApiExcludeEndpoint()
  async receive(
    @Param('connectionId') connectionId: string,
    @Headers(WEBHOOK_TOKEN_HEADER) header: string | undefined,
    @Query('token') queryToken: unknown,
    @Body() body: unknown,
  ) {
    return this.ingest.receive(
      connectionId,
      {
        header: typeof header === 'string' && header ? header : null,
        query: typeof queryToken === 'string' && queryToken ? queryToken : null,
      },
      body,
    );
  }
}
