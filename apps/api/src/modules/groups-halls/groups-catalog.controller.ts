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
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@izumrud/shared';
import type { Request } from 'express';
import {
  Client,
  CurrentUser,
  type ClientInfo,
  type RequestUser,
} from '../../common/http/request-context.js';
import { AccessControlService } from '../access-control/access-control.service.js';
import { RequirePermissions } from '../access-control/require-permissions.decorator.js';
import {
  BranchFilterQueryDto,
  CreateCoachDto,
  CreateGroupDto,
  CreateHallDto,
  GroupsQueryDto,
  NameDto,
  SlotInputDto,
  UpdateCoachDto,
  UpdateDirectionDto,
  UpdateGroupDto,
  UpdateHallDto,
} from './dto/groups.dto.js';
import { GroupsCatalogService } from './groups-catalog.service.js';

/** Минимальные справочники для зачисления (ТЗ 2.1.18–2.1.20). */
@ApiTags('groups')
@ApiBearerAuth()
@Controller()
export class GroupsCatalogController {
  constructor(
    private readonly catalog: GroupsCatalogService,
    private readonly access: AccessControlService,
  ) {}

  @Get('directions')
  @ApiOperation({ summary: 'Справочник направлений (groups.read или tariffs.read)' })
  async directions(@Req() req: Request, @Query() query: BranchFilterQueryDto) {
    return this.catalog.listDirections(await this.access.getContext(req), query.includeArchived);
  }

  @Post('directions')
  @RequirePermissions(PERMISSIONS.GROUPS_MANAGE)
  @ApiOperation({ summary: 'Создать направление (уровень сети)' })
  async createDirection(
    @Req() req: Request,
    @Body() dto: NameDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.catalog.createDirection(await this.access.getContext(req), user, dto.name, client);
  }

  @Patch('directions/:id')
  @RequirePermissions(PERMISSIONS.GROUPS_MANAGE)
  @ApiOperation({ summary: 'Изменить или архивировать направление' })
  async updateDirection(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateDirectionDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.catalog.updateDirection(await this.access.getContext(req), user, id, dto, client);
  }

  @Get('coaches')
  @RequirePermissions(PERMISSIONS.GROUPS_READ)
  @ApiOperation({ summary: 'Тренеры в области доступа (фильтр по филиалу)' })
  async coaches(@Req() req: Request, @Query() query: BranchFilterQueryDto) {
    return this.catalog.listCoaches(
      await this.access.getContext(req),
      query.branchId,
      query.includeArchived,
    );
  }

  @Post('coaches')
  @RequirePermissions(PERMISSIONS.GROUPS_MANAGE)
  @ApiOperation({ summary: 'Добавить тренера (минимальная карточка до модуля «Сотрудники»)' })
  async createCoach(
    @Req() req: Request,
    @Body() dto: CreateCoachDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.catalog.createCoach(await this.access.getContext(req), user, dto, client);
  }

  @Patch('coaches/:id')
  @RequirePermissions(PERMISSIONS.GROUPS_MANAGE)
  @ApiOperation({ summary: 'Изменить тренера, его филиалы или статус' })
  async updateCoach(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCoachDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.catalog.updateCoach(await this.access.getContext(req), user, id, dto, client);
  }

  @Get('halls')
  @RequirePermissions(PERMISSIONS.GROUPS_READ)
  @ApiOperation({ summary: 'Залы в области доступа' })
  async halls(@Req() req: Request, @Query() query: BranchFilterQueryDto) {
    return this.catalog.listHalls(
      await this.access.getContext(req),
      query.branchId,
      query.includeArchived,
    );
  }

  @Post('halls')
  @RequirePermissions(PERMISSIONS.GROUPS_MANAGE)
  @ApiOperation({ summary: 'Добавить зал филиала' })
  async createHall(
    @Req() req: Request,
    @Body() dto: CreateHallDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.catalog.createHall(await this.access.getContext(req), user, dto, client);
  }

  @Patch('halls/:id')
  @RequirePermissions(PERMISSIONS.GROUPS_MANAGE)
  @ApiOperation({ summary: 'Изменить или архивировать зал' })
  async updateHall(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateHallDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.catalog.updateHall(await this.access.getContext(req), user, id, dto, client);
  }

  @Get('groups')
  @RequirePermissions(PERMISSIONS.GROUPS_READ)
  @ApiOperation({ summary: 'Группы с расписанием и числом действующих услуг' })
  async groups(@Req() req: Request, @Query() query: GroupsQueryDto) {
    return this.catalog.listGroups(await this.access.getContext(req), query);
  }

  @Get('groups/:id')
  @RequirePermissions(PERMISSIONS.GROUPS_READ)
  @ApiOperation({ summary: 'Группа' })
  async group(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.catalog.getGroup(await this.access.getContext(req), id);
  }

  @Post('groups')
  @RequirePermissions(PERMISSIONS.GROUPS_MANAGE)
  @ApiOperation({ summary: 'Создать группу: тренер + зал + регулярное расписание (ТЗ 2.1.18)' })
  async createGroup(
    @Req() req: Request,
    @Body() dto: CreateGroupDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.catalog.createGroup(await this.access.getContext(req), user, dto, client);
  }

  @Patch('groups/:id')
  @RequirePermissions(PERMISSIONS.GROUPS_MANAGE)
  @ApiOperation({ summary: 'Изменить группу' })
  async updateGroup(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateGroupDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.catalog.updateGroup(await this.access.getContext(req), user, id, dto, client);
  }

  @Post('groups/:id/slots')
  @RequirePermissions(PERMISSIONS.GROUPS_MANAGE)
  @ApiOperation({ summary: 'Добавить занятие в регулярное расписание группы' })
  async addSlot(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SlotInputDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.catalog.addSlot(await this.access.getContext(req), user, id, dto, client);
  }

  @Post('groups/:id/slots/:slotId/archive')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(PERMISSIONS.GROUPS_MANAGE)
  @ApiOperation({ summary: 'Убрать занятие из расписания (история сохраняется)' })
  async archiveSlot(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('slotId', ParseUUIDPipe) slotId: string,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    await this.catalog.archiveSlot(await this.access.getContext(req), user, id, slotId, client);
  }
}
