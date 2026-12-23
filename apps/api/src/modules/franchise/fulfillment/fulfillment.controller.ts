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
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@izumrud/shared';
import type { Request, Response } from 'express';
import {
  Client,
  CurrentUser,
  type ClientInfo,
  type RequestUser,
} from '../../../common/http/request-context.js';
import { AccessControlService } from '../../access-control/access-control.service.js';
import { RequirePermissions } from '../../access-control/require-permissions.decorator.js';
import {
  DeliveryConfirmDto,
  DeliveryCreateDto,
  DeliveryListQueryDto,
  DeliveryVoidDto,
  EntitlementChangeDto,
  ActTemplateApprovalDto,
  ActTemplateUpdateDto,
  TransferActCreateDto,
} from './fulfillment.dto.js';
import { FulfillmentService } from './fulfillment.service.js';
import { ActTemplateService } from './act-template.service.js';
import { TransferActService } from './transfer-act.service.js';

const P = PERMISSIONS;

/**
 * Исполнение пакета «положено / передано / получено» (ТЗ 2.5.17). Guard проверяет наличие права; область
 * (организация или «Сеть») — в сервисах. Запись передач, изменений пакета и актов — только «Сеть».
 */
@ApiTags('franchise-fulfillment')
@ApiBearerAuth()
@Controller('franchise')
export class FulfillmentController {
  constructor(
    private readonly access: AccessControlService,
    private readonly fulfillment: FulfillmentService,
    private readonly acts: TransferActService,
    private readonly actTemplate: ActTemplateService,
  ) {}

  private ctx(req: Request) {
    return this.access.getContext(req);
  }

  @Get('package-versions/:versionId/items')
  @RequirePermissions(P.FRANCHISE_READ)
  @ApiOperation({ summary: 'Положенные позиции версии пакета (версия неизменяема)' })
  async items(@Req() req: Request, @Param('versionId', ParseUUIDPipe) versionId: string) {
    return this.fulfillment.packageItems(await this.ctx(req), versionId);
  }

  @Get('organizations/:organizationId/fulfillment')
  @RequirePermissions(P.FRANCHISE_FULFILLMENT_READ)
  @ApiOperation({
    summary: 'Положено / передано / получено / остаток по позициям пакета организации',
  })
  async summary(
    @Req() req: Request,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
  ) {
    return this.fulfillment.summary(await this.ctx(req), organizationId);
  }

  @Get('organizations/:organizationId/fulfillment/deliveries')
  @RequirePermissions(P.FRANCHISE_FULFILLMENT_READ)
  async deliveries(
    @Req() req: Request,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Query() q: DeliveryListQueryDto,
  ) {
    return this.fulfillment.deliveries(await this.ctx(req), organizationId, q);
  }

  @Post('organizations/:organizationId/fulfillment/deliveries')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions(P.FRANCHISE_FULFILLMENT_MANAGE)
  @ApiOperation({
    summary:
      'Зарегистрировать передачу (частичную). Сверх положенного — 409; ограниченный режим — 409 FRANCHISE_RESTRICTED',
  })
  async createDelivery(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Body() dto: DeliveryCreateDto,
    @Client() client: ClientInfo,
  ) {
    return this.fulfillment.createDelivery(await this.ctx(req), user, organizationId, dto, client);
  }

  @Post('fulfillment/deliveries/:id/confirm')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.FRANCHISE_FULFILLMENT_CONFIRM)
  @ApiOperation({
    summary: 'Подтвердить получение (для цифрового доступа — активацию); подтверждает получатель',
  })
  async confirm(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DeliveryConfirmDto,
    @Client() client: ClientInfo,
  ) {
    return this.fulfillment.confirm(await this.ctx(req), user, id, dto, client);
  }

  @Post('fulfillment/deliveries/:id/void')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.FRANCHISE_FULFILLMENT_MANAGE)
  @ApiOperation({ summary: 'Аннулировать неподтверждённую передачу (причина обязательна)' })
  async voidDelivery(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DeliveryVoidDto,
    @Client() client: ClientInfo,
  ) {
    return this.fulfillment.voidDelivery(await this.ctx(req), user, id, dto, client);
  }

  @Get('organizations/:organizationId/fulfillment/changes')
  @RequirePermissions(P.FRANCHISE_FULFILLMENT_READ)
  @ApiOperation({ summary: 'История зарегистрированных изменений пакета' })
  async changes(
    @Req() req: Request,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
  ) {
    return this.fulfillment.changes(await this.ctx(req), organizationId);
  }

  @Post('organizations/:organizationId/fulfillment/changes')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions(P.FRANCHISE_FULFILLMENT_MANAGE)
  @ApiOperation({ summary: 'Зарегистрировать изменение пакета по организации (± к положенному)' })
  async addChange(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Body() dto: EntitlementChangeDto,
    @Client() client: ClientInfo,
  ) {
    return this.fulfillment.addChange(await this.ctx(req), user, organizationId, dto, client);
  }

  @Get('fulfillment/act-template')
  @RequirePermissions(P.FRANCHISE_FULFILLMENT_READ)
  @ApiOperation({
    summary: 'Шаблон акта передачи: текст, версии, список подстановок (образец, пока не утверждён)',
  })
  async actTemplateGet(@Req() req: Request) {
    return this.actTemplate.get(await this.ctx(req));
  }

  @Put('fulfillment/act-template')
  @RequirePermissions(P.FRANCHISE_FULFILLMENT_MANAGE)
  @ApiOperation({
    summary: 'Сохранить новую версию шаблона акта (только «Сеть»); утверждение формы сбрасывается',
  })
  async actTemplateUpdate(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Body() dto: ActTemplateUpdateDto,
    @Client() client: ClientInfo,
  ) {
    return this.actTemplate.update(await this.ctx(req), user, dto, client);
  }

  @Put('fulfillment/act-template/approval')
  @RequirePermissions(P.FRANCHISE_FULFILLMENT_MANAGE)
  @ApiOperation({
    summary: 'Отметить форму акта утверждённой заказчиком / вернуть в образец (только «Сеть»)',
  })
  async actTemplateApproval(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Body() dto: ActTemplateApprovalDto,
    @Client() client: ClientInfo,
  ) {
    return this.actTemplate.setApproval(await this.ctx(req), user, dto, client);
  }

  @Get('organizations/:organizationId/fulfillment/acts')
  @RequirePermissions(P.FRANCHISE_FULFILLMENT_READ)
  async listActs(
    @Req() req: Request,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
  ) {
    return this.acts.list(await this.ctx(req), organizationId);
  }

  @Post('organizations/:organizationId/fulfillment/acts')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions(P.FRANCHISE_FULFILLMENT_MANAGE)
  @ApiOperation({
    summary: 'Сформировать акт передачи (PDF, приватное хранилище) по выбранным передачам',
  })
  async createAct(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Body() dto: TransferActCreateDto,
    @Client() client: ClientInfo,
  ) {
    return this.acts.create(
      await this.ctx(req),
      user,
      organizationId,
      dto.deliveryIds,
      client,
      dto.requestKey,
    );
  }

  @Get('fulfillment/acts/:id/download')
  @RequirePermissions(P.FRANCHISE_FULFILLMENT_READ)
  async downloadAct(
    @Req() req: Request,
    @Res() res: Response,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ) {
    const f = await this.acts.download(await this.ctx(req), user, id, client);
    res.setHeader('Content-Type', f.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(f.fileName)}`,
    );
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    f.stream.pipe(res);
  }
}
