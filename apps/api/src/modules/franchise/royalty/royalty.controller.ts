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
import {
  Client,
  CurrentUser,
  type ClientInfo,
  type RequestUser,
} from '../../../common/http/request-context.js';
import { AccessControlService } from '../../access-control/access-control.service.js';
import { RequirePermissions } from '../../access-control/require-permissions.decorator.js';
import {
  RoyaltyAdjustmentCreateDto,
  RoyaltyCalculateAllDto,
  RoyaltyCalculateDto,
  RoyaltyListQueryDto,
  RoyaltyMonthQueryDto,
  RoyaltyPaymentCreateDto,
  RoyaltyPaymentReverseDto,
  RoyaltySummaryQueryDto,
} from './royalty.dto.js';
import { RoyaltyService } from './royalty.service.js';

const P = PERMISSIONS;

/**
 * Реестр роялти франчайзи (ТЗ 2.5.9, 2.5.12; ADR-065). Чтение — область сети или собственная организация;
 * расчёт, оплаты и корректировки — только область «Сеть» (проверка в сервисе).
 */
@ApiTags('franchise-royalty')
@ApiBearerAuth()
@Controller('franchise/royalty')
export class RoyaltyController {
  constructor(
    private readonly access: AccessControlService,
    private readonly royalty: RoyaltyService,
  ) {}

  private ctx(req: Request) {
    return this.access.getContext(req);
  }

  @Get('accruals')
  @RequirePermissions(P.ROYALTY_READ)
  @ApiOperation({ summary: 'Реестр роялти: фильтры организация, период, статус, просрочка' })
  async list(@Req() req: Request, @Query() q: RoyaltyListQueryDto) {
    return this.royalty.list(await this.ctx(req), q);
  }

  @Get('summary')
  @RequirePermissions(P.ROYALTY_READ)
  @ApiOperation({ summary: 'Итоги: начислено, корректировки, оплачено, долг, просрочка' })
  async summary(@Req() req: Request, @Query() q: RoyaltySummaryQueryDto) {
    return this.royalty.summary(await this.ctx(req), q.organizationId);
  }

  @Get('preview')
  @RequirePermissions(P.ROYALTY_CALCULATE)
  @ApiOperation({
    summary:
      'Предварительный расчёт (DRAFT) за месяц: в реестр не записывается; для месяца со снимком — расхождение',
  })
  async preview(@Req() req: Request, @Query() q: RoyaltyMonthQueryDto) {
    return this.royalty.preview(await this.ctx(req), q);
  }

  @Post('accruals/calculate')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.ROYALTY_CALCULATE)
  @ApiOperation({
    summary:
      'Рассчитать и зафиксировать роялти за закрытый месяц. Идемпотентно: повтор возвращает существующую запись (EXISTS); без модели/ставок — NOT_ACCRUED',
  })
  async calculate(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Body() dto: RoyaltyCalculateDto,
    @Client() client: ClientInfo,
  ) {
    return this.royalty.calculate(await this.ctx(req), user, dto, client);
  }

  @Post('accruals/calculate-all')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.ROYALTY_CALCULATE)
  @ApiOperation({
    summary:
      'Рассчитать роялти по всем франчайзи за закрытый месяц (идемпотентно); по каждой организации — CREATED/EXISTS/NOT_ACCRUED(причина)/ERROR. Только «Сеть»',
  })
  async calculateAll(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Body() dto: RoyaltyCalculateAllDto,
    @Client() client: ClientInfo,
  ) {
    return this.royalty.calculateAll(await this.ctx(req), user, dto.month, client);
  }

  @Get('accruals/:id')
  @RequirePermissions(P.ROYALTY_READ)
  @ApiOperation({ summary: 'Строка реестра: снимок расчёта, корректировки, оплаты (история)' })
  async get(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.royalty.get(await this.ctx(req), id);
  }

  @Post('accruals/:id/payments')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions(P.ROYALTY_PAYMENTS_MANAGE)
  @ApiOperation({
    summary:
      'Зарегистрировать фактическую оплату роялти (частичную или полную). Идемпотентно по requestKey; сумма > долга — 409',
  })
  async pay(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RoyaltyPaymentCreateDto,
    @Client() client: ClientInfo,
  ) {
    return this.royalty.registerPayment(await this.ctx(req), user, id, dto, client);
  }

  @Post('payments/:paymentId/reverse')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions(P.ROYALTY_PAYMENTS_MANAGE)
  @ApiOperation({ summary: 'Сторно оплаты роялти (причина обязательна; запись не удаляется)' })
  async reverse(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
    @Body() dto: RoyaltyPaymentReverseDto,
    @Client() client: ClientInfo,
  ) {
    return this.royalty.reversePayment(await this.ctx(req), user, paymentId, dto, client);
  }

  @Post('accruals/:id/adjustments')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions(P.ROYALTY_ADJUST)
  @ApiOperation({
    summary: 'Корректировка начисления (±, причина обязательна); исходный снимок не меняется',
  })
  async adjust(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RoyaltyAdjustmentCreateDto,
    @Client() client: ClientInfo,
  ) {
    return this.royalty.adjust(await this.ctx(req), user, id, dto, client);
  }
}
