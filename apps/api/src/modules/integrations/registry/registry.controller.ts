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
import { CrmEventsService } from '../crm/crm-events.service.js';
import { QueueMonitorService } from './queue-monitor.service.js';
import {
  QueueJobParamDto,
  RegistryLogQueryDto,
  RegistryOrganizationQueryDto,
  RegistryProviderParamDto,
  RegistryUpdateDto,
} from './registry.dto.js';
import { RegistryService } from './registry.service.js';

const P = PERMISSIONS;

/** Единый реестр интеграций (ТЗ 2.5.15; ADR-074). Секреты не возвращаются никогда. */
@ApiTags('integrations-registry')
@ApiBearerAuth()
@Controller('integrations/registry')
export class RegistryController {
  constructor(
    private readonly access: AccessControlService,
    private readonly registry: RegistryService,
    private readonly queues: QueueMonitorService,
    private readonly crmEvents: CrmEventsService,
  ) {}

  private ctx(req: Request) {
    return this.access.getContext(req);
  }

  @Get()
  @RequirePermissions(P.INTEGRATIONS_REGISTRY_READ)
  @ApiOperation({
    summary: 'Реестр провайдеров организации: статус, настройки (без секретов), последняя ошибка',
  })
  async list(@Req() req: Request, @Query() q: RegistryOrganizationQueryDto) {
    return this.registry.list(await this.ctx(req), q.organizationId);
  }

  @Get('log')
  @RequirePermissions(P.INTEGRATIONS_REGISTRY_READ)
  @ApiOperation({ summary: 'История синхронизации и действий (журнал интеграции)' })
  async log(@Req() req: Request, @Query() q: RegistryLogQueryDto) {
    return this.registry.log(await this.ctx(req), q);
  }

  @Get('queues')
  @RequirePermissions(P.INTEGRATIONS_QUEUES_READ)
  @ApiOperation({ summary: 'Мониторинг очередей: BullMQ, outbox CRM, события в конечной ошибке' })
  async queueOverview(@Req() req: Request) {
    return this.queues.overview(await this.ctx(req));
  }

  @Get('queues/:queue/failed')
  @RequirePermissions(P.INTEGRATIONS_QUEUES_READ)
  @ApiOperation({ summary: 'Неудавшиеся задания очереди BullMQ (причина без токенов)' })
  async failed(@Req() req: Request, @Param('queue') queue: string) {
    return this.queues.failedJobs(await this.ctx(req), queue);
  }

  @Post('queues/:queue/jobs/:jobId/retry')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.INTEGRATIONS_REGISTRY_MANAGE, P.INTEGRATIONS_QUEUES_READ)
  @ApiOperation({ summary: 'Повторить неудавшееся задание BullMQ' })
  async retryJob(
    @Req() req: Request,
    @Param() p: QueueJobParamDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.queues.retryJob(await this.ctx(req), user, p.queue, p.jobId, client);
  }

  @Post('events/:id/retry')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.INTEGRATIONS_REGISTRY_MANAGE)
  @ApiOperation({
    summary: 'Ручной повтор события outbox в конечной ошибке (переданное не повторяется)',
  })
  async retryEvent(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.crmEvents.retry(await this.ctx(req), user, id, client, {
      read: P.INTEGRATIONS_REGISTRY_READ,
      retry: P.INTEGRATIONS_REGISTRY_MANAGE,
    });
  }

  @Put(':provider')
  @RequirePermissions(P.INTEGRATIONS_REGISTRY_MANAGE)
  @ApiOperation({
    summary:
      'Настройки и секреты провайдера (секреты — только запись; AmoCRM и API франчайзи — в своих разделах)',
  })
  async update(
    @Req() req: Request,
    @Param() p: RegistryProviderParamDto,
    @Body() dto: RegistryUpdateDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.registry.update(await this.ctx(req), user, p.provider, dto, client);
  }

  @Post(':provider/check')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.INTEGRATIONS_REGISTRY_MANAGE)
  @ApiOperation({
    summary: 'Проверка соединения: реальный вызов провайдера либо NOT_AVAILABLE (без имитации)',
  })
  async check(
    @Req() req: Request,
    @Param() p: RegistryProviderParamDto,
    @Body() dto: RegistryOrganizationQueryDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.registry.check(await this.ctx(req), user, p.provider, dto.organizationId, client);
  }
}
