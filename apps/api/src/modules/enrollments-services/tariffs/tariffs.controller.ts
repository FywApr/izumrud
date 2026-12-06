import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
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
  CoachCategoryDto,
  CreateSurchargeOptionDto,
  CreateTariffDto,
  UpdateSurchargeOptionDto,
  UpdateCoachCategoryDto,
  PriceVersionInputDto,
  TariffsQueryDto,
  UpdateTariffDto,
} from './tariffs.dto.js';
import { TariffsService } from './tariffs.service.js';

@ApiTags('tariffs')
@ApiBearerAuth()
@Controller('tariffs')
export class TariffsController {
  constructor(
    private readonly tariffs: TariffsService,
    private readonly access: AccessControlService,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.TARIFFS_READ)
  @ApiOperation({ summary: 'Справочник тарифов (ТЗ 2.2.1)' })
  list(@Query() query: TariffsQueryDto) {
    return this.tariffs.list(query);
  }

  @Get('cities')
  @RequirePermissions(PERMISSIONS.TARIFFS_READ)
  @ApiOperation({ summary: 'Города филиалов — для области цены «город»' })
  cities() {
    return this.tariffs.cities();
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.TARIFFS_READ)
  @ApiOperation({ summary: 'Тариф с историей версий цены' })
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.tariffs.get(id);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.TARIFFS_MANAGE)
  @ApiOperation({ summary: 'Создать тариф с первой версией цены' })
  async create(
    @Req() req: Request,
    @Body() dto: CreateTariffDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.tariffs.create(await this.access.getContext(req), user, dto, client);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.TARIFFS_MANAGE)
  @ApiOperation({ summary: 'Изменить параметры или статус тарифа (цены — только версиями)' })
  async update(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTariffDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.tariffs.update(await this.access.getContext(req), user, id, dto, client);
  }

  @Post(':id/price-versions')
  @RequirePermissions(PERMISSIONS.TARIFFS_MANAGE)
  @ApiOperation({
    summary: 'Новая версия цены с датой начала (оформленные услуги не пересчитываются)',
  })
  async addVersion(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PriceVersionInputDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.tariffs.addPriceVersion(await this.access.getContext(req), user, id, dto, client);
  }
}

@ApiTags('tariffs')
@ApiBearerAuth()
@Controller('coach-categories')
export class CoachCategoriesController {
  constructor(
    private readonly tariffs: TariffsService,
    private readonly access: AccessControlService,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.TARIFFS_READ)
  @ApiOperation({ summary: 'Категории тренеров для цены индивидуальных и доп. занятий (ТЗ 2.2.3)' })
  list(@Query('includeArchived') includeArchived?: string) {
    return this.tariffs.listCoachCategories(includeArchived === 'true');
  }

  @Post()
  @RequirePermissions(PERMISSIONS.TARIFFS_MANAGE)
  @ApiOperation({ summary: 'Создать категорию тренера (уровень «Сеть»)' })
  async create(
    @Req() req: Request,
    @Body() dto: CoachCategoryDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.tariffs.createCoachCategory(await this.access.getContext(req), user, dto, client);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.TARIFFS_MANAGE)
  @ApiOperation({ summary: 'Изменить или архивировать категорию тренера' })
  async update(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCoachCategoryDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.tariffs.updateCoachCategory(
      await this.access.getContext(req),
      user,
      id,
      dto,
      client,
    );
  }
}

@ApiTags('tariffs')
@ApiBearerAuth()
@Controller('voucher-surcharge-options')
export class VoucherSurchargeOptionsController {
  constructor(
    private readonly tariffs: TariffsService,
    private readonly access: AccessControlService,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.TARIFFS_READ)
  @ApiOperation({ summary: 'Справочник сумм доплаты «Ваучер с доплатой» (Замечания 1.6)' })
  list(@Query('includeArchived') includeArchived?: string) {
    return this.tariffs.listSurchargeOptions(includeArchived === 'true');
  }

  @Post()
  @RequirePermissions(PERMISSIONS.TARIFFS_MANAGE)
  @ApiOperation({ summary: 'Добавить сумму доплаты (уровень «Сеть»)' })
  async create(
    @Req() req: Request,
    @Body() dto: CreateSurchargeOptionDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.tariffs.createSurchargeOption(await this.access.getContext(req), user, dto, client);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.TARIFFS_MANAGE)
  @ApiOperation({ summary: 'Переименовать или архивировать доплату (удаления нет)' })
  async update(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSurchargeOptionDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.tariffs.updateSurchargeOption(
      await this.access.getContext(req),
      user,
      id,
      dto,
      client,
    );
  }
}
