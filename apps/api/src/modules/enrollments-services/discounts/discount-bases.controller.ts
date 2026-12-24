import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiNotFoundResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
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
  ArchiveDiscountBasisDto,
  CreateDiscountBasisDto,
  DiscountBasisQueryDto,
  UpdateDiscountBasisDto,
} from './discount-bases.dto.js';
import { DiscountBasesService } from './discount-bases.service.js';

/**
 * Основания скидок в профиле ребёнка (С1). Чтение — `services.read`, запись — `services.enroll` (оформление
 * абонемента — то же право, что подставляет скидку), область — карточка ребёнка (`children.read`).
 * «Спецусловие» дополнительно требует `services.discount.special`; файл документа — только по правам «Документов».
 */
@ApiTags('discount-bases')
@ApiBearerAuth()
@ApiNotFoundResponse({ description: 'Ребёнок/основание не найдены или вне области доступа' })
@Controller('children/:childId/discount-bases')
export class DiscountBasesController {
  constructor(
    private readonly bases: DiscountBasesService,
    private readonly access: AccessControlService,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.SERVICES_READ)
  @ApiOperation({
    summary: 'Основания скидок ребёнка (текущие версии; архив — includeArchived=true)',
  })
  async list(
    @Req() req: Request,
    @Param('childId', ParseUUIDPipe) childId: string,
    @Query() query: DiscountBasisQueryDto,
  ) {
    return this.bases.list(
      await this.access.getContext(req),
      childId,
      query.includeArchived === 'true',
    );
  }

  @Post()
  @RequirePermissions(PERMISSIONS.SERVICES_ENROLL)
  @ApiOperation({ summary: 'Добавить основание скидки в профиль (версия 1)' })
  async create(
    @Req() req: Request,
    @Param('childId', ParseUUIDPipe) childId: string,
    @Body() dto: CreateDiscountBasisDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.bases.create(await this.access.getContext(req), user, childId, dto, client);
  }

  @Get(':rootId/history')
  @RequirePermissions(PERMISSIONS.SERVICES_READ)
  @ApiOperation({ summary: 'История версий основания' })
  async history(
    @Req() req: Request,
    @Param('childId', ParseUUIDPipe) childId: string,
    @Param('rootId', ParseUUIDPipe) rootId: string,
  ) {
    return this.bases.history(await this.access.getContext(req), childId, rootId);
  }

  @Patch(':rootId')
  @RequirePermissions(PERMISSIONS.SERVICES_ENROLL)
  @ApiOperation({
    summary:
      'Изменить основание: создаётся новая версия, прежние не правятся; действующие условия услуг и начисления не меняются',
  })
  async update(
    @Req() req: Request,
    @Param('childId', ParseUUIDPipe) childId: string,
    @Param('rootId', ParseUUIDPipe) rootId: string,
    @Body() dto: UpdateDiscountBasisDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.bases.update(await this.access.getContext(req), user, childId, rootId, dto, client);
  }

  @Post(':rootId/archive')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.SERVICES_ENROLL)
  @ApiOperation({ summary: 'Архивировать основание (новая версия-архив; перестаёт предлагаться)' })
  async archive(
    @Req() req: Request,
    @Param('childId', ParseUUIDPipe) childId: string,
    @Param('rootId', ParseUUIDPipe) rootId: string,
    @Body() dto: ArchiveDiscountBasisDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.bases.archive(
      await this.access.getContext(req),
      user,
      childId,
      rootId,
      dto,
      client,
    );
  }
}
