import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';
import { Public } from '../../../common/decorators/public.decorator.js';
import { AppException } from '../../../common/errors/app.exception.js';
import {
  ApiKeyGuard,
  ApiKeyThrottlerGuard,
  RequireApiScope,
  type ApiClientPrincipal,
} from './api-key.guard.js';
import { ExternalChangesQueryDto, ExternalListQueryDto } from './api-clients.dto.js';
import {
  ExternalChangePageDto,
  ExternalChildDto,
  ExternalChildPageDto,
  ExternalContactDto,
  ExternalContactPageDto,
  ExternalPaymentDto,
  ExternalPaymentPageDto,
  ExternalRefundDto,
  ExternalRefundPageDto,
  ExternalTrialDto,
  ExternalTrialPageDto,
} from './external-api.responses.js';
import { ExternalApiAccessLogInterceptor } from './external-api-access-log.interceptor.js';
import { ExternalApiService } from './external-api.service.js';

function principal(req: Request): ApiClientPrincipal {
  const p = (req as Request & { apiClient?: ApiClientPrincipal }).apiClient;
  if (!p) throw AppException.unauthorized('Ключ API недействителен');
  return p;
}

/**
 * Внешний API для CRM франчайзи (ТЗ 2.5.10). Только чтение, только данные организации ключа.
 * Авторизация — `Authorization: Bearer izk_…` (ключ выпускается в `/integrations/api-clients`); JWT не используется.
 * Пагинация — курсорная (`cursor` → `nextCursor`); лимит запросов — на ключ (throttler `session`). Фильтр
 * `branchId` и запрос по id; запись чужой организации — 404. Webhooks нет (ТЗ не требует).
 */
@ApiTags('external-crm-api')
@ApiBearerAuth()
@Public()
@SkipThrottle({ login: true })
@UseGuards(ApiKeyThrottlerGuard, ApiKeyGuard)
@UseInterceptors(ExternalApiAccessLogInterceptor)
@Controller('external')
export class ExternalApiController {
  constructor(private readonly external: ExternalApiService) {}

  @Get('children')
  @RequireApiScope('children.read')
  @ApiOperation({
    summary: 'Дети организации (без ИИН, заметок, медицинских данных, фото и документов)',
  })
  @ApiOkResponse({ type: ExternalChildPageDto })
  children(@Req() req: Request, @Query() q: ExternalListQueryDto) {
    return this.external.children(principal(req).organizationId, q);
  }

  @Get('children/:id')
  @RequireApiScope('children.read')
  @ApiOperation({ summary: 'Ребёнок по id (чужая организация — 404)' })
  @ApiOkResponse({ type: ExternalChildDto })
  @ApiNotFoundResponse({ description: 'Не найден в организации ключа' })
  child(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.external.child(principal(req).organizationId, id);
  }

  @Get('contacts')
  @RequireApiScope('contacts.read')
  @ApiOperation({ summary: 'Контакты родителей и связи с детьми (без заметок и учётных записей)' })
  @ApiOkResponse({ type: ExternalContactPageDto })
  contacts(@Req() req: Request, @Query() q: ExternalListQueryDto) {
    return this.external.contacts(principal(req).organizationId, q);
  }

  @Get('contacts/:id')
  @RequireApiScope('contacts.read')
  @ApiOperation({ summary: 'Контакт по id (чужая организация — 404)' })
  @ApiOkResponse({ type: ExternalContactDto })
  @ApiNotFoundResponse({ description: 'Не найден в организации ключа' })
  contact(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.external.contact(principal(req).organizationId, id);
  }

  @Get('trials')
  @RequireApiScope('trials.read')
  @ApiOperation({ summary: 'Записи на пробные занятия (без комментариев и обратной связи)' })
  @ApiOkResponse({ type: ExternalTrialPageDto })
  trials(@Req() req: Request, @Query() q: ExternalListQueryDto) {
    return this.external.trials(principal(req).organizationId, q);
  }

  @Get('trials/:id')
  @RequireApiScope('trials.read')
  @ApiOperation({ summary: 'Пробное занятие по id (чужая организация — 404)' })
  @ApiOkResponse({ type: ExternalTrialDto })
  @ApiNotFoundResponse({ description: 'Не найдено в организации ключа' })
  trial(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.external.trial(principal(req).organizationId, id);
  }

  @Get('payments')
  @RequireApiScope('payments.read')
  @ApiOperation({ summary: 'Оплаты (сумма — строка; без назначения/комментария/чеков)' })
  @ApiOkResponse({ type: ExternalPaymentPageDto })
  payments(@Req() req: Request, @Query() q: ExternalListQueryDto) {
    return this.external.payments(principal(req).organizationId, q);
  }

  @Get('payments/:id')
  @RequireApiScope('payments.read')
  @ApiOperation({ summary: 'Оплата по id (чужая организация — 404)' })
  @ApiOkResponse({ type: ExternalPaymentDto })
  @ApiNotFoundResponse({ description: 'Не найдена в организации ключа' })
  payment(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.external.payment(principal(req).organizationId, id);
  }

  @Get('refunds')
  @RequireApiScope('payments.read')
  @ApiOperation({ summary: 'Выполненные возвраты (сумма — строка; без причин и заявлений)' })
  @ApiOkResponse({ type: ExternalRefundPageDto })
  refunds(@Req() req: Request, @Query() q: ExternalListQueryDto) {
    return this.external.refunds(principal(req).organizationId, q);
  }

  @Get('refunds/:id')
  @RequireApiScope('payments.read')
  @ApiOperation({ summary: 'Выполненный возврат по id (чужая организация — 404)' })
  @ApiOkResponse({ type: ExternalRefundDto })
  @ApiNotFoundResponse({ description: 'Не найден в организации ключа' })
  refund(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.external.refund(principal(req).organizationId, id);
  }

  @Get('changes')
  @RequireApiScope('changes.read')
  @ApiOperation({
    summary:
      'Лента изменений (тип, id, время; включая выполненные возвраты) по курсору `after` или с момента `since`',
  })
  @ApiOkResponse({ type: ExternalChangePageDto })
  changes(@Req() req: Request, @Query() q: ExternalChangesQueryDto) {
    return this.external.changes(principal(req).organizationId, q);
  }
}
