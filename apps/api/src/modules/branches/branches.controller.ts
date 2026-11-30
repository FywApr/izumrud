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
  Put,
  Query,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { MAX_UPLOAD_BYTES, PERMISSIONS } from '@izumrud/shared';
import type { Request, Response } from 'express';
import {
  Client,
  CurrentUser,
  type ClientInfo,
  type RequestUser,
} from '../../common/http/request-context.js';
import { AccessControlService } from '../access-control/access-control.service.js';
import { RequirePermissions } from '../access-control/require-permissions.decorator.js';
import type { UploadedFileLike } from '../children-parents/shared/file-validation.js';
import { BranchProfileService } from './branch-profile.service.js';
import {
  AreaChangeDto,
  BranchListQueryDto,
  BranchStatusDto,
  CreateBranchDto,
  CreateEquipmentDto,
  EquipmentCategoryDto,
  EquipmentListQueryDto,
  HallDto,
  MoveEquipmentDto,
  OrganizationsQueryDto,
  PeriodQueryDto,
  PhotoUploadDto,
  SaveProfileDto,
  UpdateBranchDto,
  UpdateEquipmentCategoryDto,
  UpdateEquipmentDto,
  UpdateHallDto,
} from './branches.dto.js';
import { BranchesService } from './branches.service.js';
import { CapacityService } from './capacity.service.js';
import { EquipmentService } from './equipment.service.js';

const upload = FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } });

function sendImage(res: Response, file: { stream: NodeJS.ReadableStream; contentType: string }) {
  res.setHeader('Content-Type', file.contentType);
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  file.stream.pipe(res);
}

/** Реестр, карточка, характеристика и мощность филиала (ТЗ 2.1.14–2.1.16). */
@ApiTags('branches')
@ApiBearerAuth()
@Controller('branches')
export class BranchesController {
  constructor(
    private readonly branches: BranchesService,
    private readonly profile: BranchProfileService,
    private readonly capacity: CapacityService,
    private readonly equipment: EquipmentService,
    private readonly access: AccessControlService,
  ) {}

  private ctx(req: Request) {
    return this.access.getContext(req);
  }

  @Get()
  @RequirePermissions(PERMISSIONS.BRANCHES_READ)
  @ApiOperation({ summary: 'Реестр филиалов: фильтры, поиск, сортировка, пагинация, показатели' })
  async list(@Req() req: Request, @Query() query: BranchListQueryDto) {
    return this.branches.list(await this.ctx(req), query);
  }

  @Get('organizations')
  @RequirePermissions(PERMISSIONS.BRANCHES_CREATE)
  @ApiOperation({ summary: 'Организации, в которых можно создать филиал (по типу)' })
  async organizations(@Req() req: Request, @Query() query: OrganizationsQueryDto) {
    return this.branches.organizations(await this.ctx(req), query.type);
  }

  @Get('administrator-candidates')
  @RequirePermissions(PERMISSIONS.BRANCHES_READ)
  @ApiOperation({
    summary: 'Сотрудники с доступом к организации/филиалу — кандидаты в администраторы',
  })
  async candidates(
    @Req() req: Request,
    @Query('organizationId', ParseUUIDPipe) organizationId: string,
    @Query('branchId') branchId?: string,
  ) {
    return this.branches.administratorCandidates(
      await this.ctx(req),
      organizationId,
      branchId || undefined,
    );
  }

  @Post()
  @RequirePermissions(PERMISSIONS.BRANCHES_CREATE)
  @ApiOperation({
    summary:
      'Создать филиал (собственный — в своей организации, франчайзи — в организации-франчайзи)',
  })
  async create(
    @Req() req: Request,
    @Body() dto: CreateBranchDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.branches.create(await this.ctx(req), user, dto, client);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.BRANCHES_READ)
  @ApiOperation({ summary: 'Карточка филиала' })
  async get(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() period: PeriodQueryDto,
  ) {
    return this.branches.get(await this.ctx(req), id, period.from, period.to);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.BRANCHES_UPDATE)
  @ApiOperation({
    summary: 'Изменить карточку: контакты, адрес, координаты, график, администратор',
  })
  async update(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateBranchDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.branches.update(await this.ctx(req), user, id, dto, client);
  }

  @Post(':id/status')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.BRANCHES_STATUS)
  @ApiOperation({ summary: 'Сменить статус филиала (архив — без действующих услуг и групп)' })
  async status(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: BranchStatusDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.branches.setStatus(await this.ctx(req), user, id, dto, client);
  }

  @Get(':id/history')
  @RequirePermissions(PERMISSIONS.BRANCHES_READ)
  @ApiOperation({ summary: 'История изменений карточки филиала' })
  async history(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.branches.history(await this.ctx(req), id);
  }

  @Get(':id/capacity')
  @RequirePermissions(PERMISSIONS.BRANCHES_ANALYTICS_READ)
  @ApiOperation({ summary: 'Производственная мощность за период (источники и дата расчёта)' })
  async capacityView(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() period: PeriodQueryDto,
  ) {
    return this.capacity.capacity(await this.ctx(req), id, period);
  }

  // ---------------------------------------------------------------------------
  // Характеристика (ТЗ 2.1.16)
  // ---------------------------------------------------------------------------
  @Get(':id/profile')
  @RequirePermissions(PERMISSIONS.BRANCH_PROFILE_READ)
  @ApiOperation({ summary: 'Характеристика филиала: разделы, залы, площади, фото' })
  async getProfile(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.profile.get(await this.ctx(req), id);
  }

  @Put(':id/profile')
  @RequirePermissions(PERMISSIONS.BRANCH_PROFILE_MANAGE)
  @ApiOperation({ summary: 'Сохранить черновик / корректировку разделов анкеты' })
  async saveProfile(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SaveProfileDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.profile.save(await this.ctx(req), user, id, dto, client);
  }

  @Post(':id/profile/complete')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.BRANCH_PROFILE_MANAGE)
  @ApiOperation({ summary: 'Завершить заполнение (проверка обязательных полей)' })
  async completeProfile(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.profile.complete(await this.ctx(req), user, id, client);
  }

  @Post(':id/profile/area')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.BRANCH_PROFILE_MANAGE)
  @ApiOperation({ summary: 'Изменить общую площадь: изменение с даты или исправление ошибки' })
  async changeArea(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AreaChangeDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.profile.changeTotalArea(await this.ctx(req), user, id, dto, client);
  }

  @Get(':id/profile/history')
  @RequirePermissions(PERMISSIONS.BRANCH_PROFILE_READ)
  @ApiOperation({ summary: 'История характеристики и площадей' })
  async profileHistory(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.profile.history(await this.ctx(req), id);
  }

  @Post(':id/profile/halls')
  @RequirePermissions(PERMISSIONS.BRANCH_PROFILE_MANAGE)
  @ApiOperation({ summary: 'Добавить зал (площадь, дата начала использования, часы доступности)' })
  async addHall(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: HallDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.profile.addHall(await this.ctx(req), user, id, dto, client);
  }

  @Patch(':id/profile/halls/:hallId')
  @RequirePermissions(PERMISSIONS.BRANCH_PROFILE_MANAGE)
  @ApiOperation({
    summary: 'Изменить зал: назначение, график, площадь (с историей), окончание использования',
  })
  async updateHall(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('hallId', ParseUUIDPipe) hallId: string,
    @Body() dto: UpdateHallDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.profile.updateHall(await this.ctx(req), user, id, hallId, dto, client);
  }

  @Post(':id/profile/photos')
  @RequirePermissions(PERMISSIONS.BRANCH_PROFILE_MANAGE)
  @UseInterceptors(upload)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Фото раздела анкеты (JPEG/PNG; поворот, 2000 px, до 2 МБ)' })
  async uploadPhoto(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PhotoUploadDto,
    @UploadedFile() file: UploadedFileLike | undefined,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.profile.uploadPhoto(await this.ctx(req), user, id, dto, file, client);
  }

  @Get(':id/profile/photos/:photoId/content')
  @RequirePermissions(PERMISSIONS.BRANCH_PROFILE_READ)
  @ApiOperation({ summary: 'Фото анкеты' })
  async photo(
    @Req() req: Request,
    @Res() res: Response,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('photoId', ParseUUIDPipe) photoId: string,
  ) {
    sendImage(res, (await this.profile.photoContent(await this.ctx(req), id, photoId)) as never);
  }

  @Post(':id/profile/photos/:photoId/archive')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.BRANCH_PROFILE_MANAGE)
  @ApiOperation({ summary: 'Убрать фото из анкеты (архив, файл сохраняется)' })
  async archivePhoto(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('photoId', ParseUUIDPipe) photoId: string,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.profile.archivePhoto(await this.ctx(req), user, id, photoId, client);
  }

  // ---------------------------------------------------------------------------
  // Оснащение филиала (ТЗ 2.1.17)
  // ---------------------------------------------------------------------------
  @Get(':id/equipment')
  @RequirePermissions(PERMISSIONS.EQUIPMENT_READ)
  @ApiOperation({ summary: 'Реестр оснащения филиала' })
  async equipmentList(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() q: EquipmentListQueryDto,
  ) {
    return this.equipment.list(await this.ctx(req), id, q);
  }

  @Post(':id/equipment')
  @RequirePermissions(PERMISSIONS.EQUIPMENT_MANAGE)
  @ApiOperation({ summary: 'Добавить позицию: инвентарная единица или количественная позиция' })
  async equipmentCreate(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateEquipmentDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.equipment.create(await this.ctx(req), user, id, dto, client);
  }

  @Get(':id/equipment/movements')
  @RequirePermissions(PERMISSIONS.EQUIPMENT_READ)
  @ApiOperation({ summary: 'Перемещения оснащения филиала (входящие и исходящие)' })
  async movements(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.equipment.branchMovements(await this.ctx(req), id);
  }
}

@ApiTags('equipment')
@ApiBearerAuth()
@Controller('equipment')
export class EquipmentController {
  constructor(
    private readonly equipment: EquipmentService,
    private readonly access: AccessControlService,
  ) {}

  private ctx(req: Request) {
    return this.access.getContext(req);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.EQUIPMENT_READ)
  @ApiOperation({ summary: 'Позиция оснащения' })
  async get(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.equipment.get(await this.ctx(req), id);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.EQUIPMENT_MANAGE)
  @ApiOperation({ summary: 'Изменить позицию (количество партии и статус — с причиной)' })
  async update(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateEquipmentDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.equipment.update(await this.ctx(req), user, id, dto, client);
  }

  @Post(':id/move')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.EQUIPMENT_MOVE)
  @ApiOperation({
    summary: 'Переместить в другой филиал/зал (атомарно, повтор по ключу не дублирует)',
  })
  async move(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MoveEquipmentDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.equipment.move(await this.ctx(req), user, id, dto, client);
  }

  @Get(':id/history')
  @RequirePermissions(PERMISSIONS.EQUIPMENT_READ)
  @ApiOperation({ summary: 'История позиции: перемещения и изменения' })
  async history(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.equipment.history(await this.ctx(req), id);
  }

  @Post(':id/photo')
  @RequirePermissions(PERMISSIONS.EQUIPMENT_MANAGE)
  @UseInterceptors(upload)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Фото позиции (JPEG/PNG)' })
  async uploadPhoto(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: UploadedFileLike | undefined,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.equipment.uploadPhoto(await this.ctx(req), user, id, file, client);
  }

  @Get(':id/photo')
  @RequirePermissions(PERMISSIONS.EQUIPMENT_READ)
  @ApiOperation({ summary: 'Фото позиции' })
  async photo(@Req() req: Request, @Res() res: Response, @Param('id', ParseUUIDPipe) id: string) {
    sendImage(res, (await this.equipment.photoContent(await this.ctx(req), id)) as never);
  }
}

@ApiTags('equipment')
@ApiBearerAuth()
@Controller('equipment-categories')
export class EquipmentCategoriesController {
  constructor(
    private readonly equipment: EquipmentService,
    private readonly access: AccessControlService,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.EQUIPMENT_READ)
  @ApiOperation({ summary: 'Справочник категорий оснащения' })
  list(@Query('includeArchived') includeArchived?: string) {
    return this.equipment.categories(includeArchived === 'true');
  }

  @Post()
  @RequirePermissions(PERMISSIONS.EQUIPMENT_MANAGE)
  @ApiOperation({ summary: 'Создать категорию (уровень сети)' })
  async create(
    @Req() req: Request,
    @Body() dto: EquipmentCategoryDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.equipment.createCategory(await this.access.getContext(req), user, dto, client);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.EQUIPMENT_MANAGE)
  @ApiOperation({ summary: 'Изменить или архивировать категорию' })
  async update(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateEquipmentCategoryDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.equipment.updateCategory(await this.access.getContext(req), user, id, dto, client);
  }
}
