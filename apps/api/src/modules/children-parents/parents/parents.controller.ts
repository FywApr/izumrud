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
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { PERMISSIONS } from '@izumrud/shared';
import type { Request } from 'express';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';
import {
  Client,
  CurrentUser,
  type ClientInfo,
  type RequestUser,
} from '../../../common/http/request-context.js';
import { AccessControlService } from '../../access-control/access-control.service.js';
import { RequirePermissions } from '../../access-control/require-permissions.decorator.js';
import { ParentConsentsService } from '../consents/parent-consents.service.js';
import { RecordConsentDto } from '../consents/dto/consent.dto.js';
import { EntityHistoryService } from '../history/entity-history.service.js';
import { LinkChildDto } from '../relations/relation.dto.js';
import { ParentChildRelationsService } from '../relations/parent-child-relations.service.js';
import {
  HistoryPageDto,
  ParentChildLinkDto,
  ParentConsentsDto,
  ParentDetailDto,
  ParentPageDto,
} from '../shared/swagger.dto.js';
import { CreateParentDto, ParentListQueryDto, UpdateParentDto } from './dto/parent.dto.js';
import { ParentsService } from './parents.service.js';

@ApiTags('parents')
@ApiBearerAuth()
@ApiNotFoundResponse({ description: 'Родитель не найден или вне области доступа' })
@Controller('parents')
export class ParentsController {
  constructor(
    private readonly parents: ParentsService,
    private readonly relations: ParentChildRelationsService,
    private readonly consents: ParentConsentsService,
    private readonly history: EntityHistoryService,
    private readonly access: AccessControlService,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.PARENTS_READ)
  @ApiOperation({ summary: 'Реестр родителей (ТЗ 2.1.6)' })
  @ApiOkResponse({ type: ParentPageDto })
  async list(@Req() req: Request, @Query() query: ParentListQueryDto) {
    return this.parents.list(await this.access.getContext(req), query);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.PARENTS_CREATE)
  @ApiOperation({
    summary: 'Создание родителя (проверка совпадения телефона; без автоматического объединения)',
  })
  @ApiCreatedResponse({ type: ParentDetailDto })
  @ApiConflictResponse({ description: 'POSSIBLE_DUPLICATE — найден родитель с тем же телефоном' })
  async create(
    @Req() req: Request,
    @Body() dto: CreateParentDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.parents.create(await this.access.getContext(req), user, dto, client);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.PARENTS_READ)
  @ApiOperation({ summary: 'Карточка родителя' })
  @ApiOkResponse({ type: ParentDetailDto })
  async get(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.parents.get(await this.access.getContext(req), id);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.PARENTS_UPDATE)
  @ApiOperation({
    summary: 'Изменение данных родителя (контакты — при праве parents.contacts.read)',
  })
  @ApiOkResponse({ type: ParentDetailDto })
  async update(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateParentDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.parents.update(await this.access.getContext(req), user, id, dto, client);
  }

  @Get(':id/children')
  @RequirePermissions(PERMISSIONS.PARENTS_READ)
  @ApiOperation({ summary: 'Дети родителя (только доступные пользователю)' })
  @ApiOkResponse({ type: ParentChildLinkDto, isArray: true })
  async children(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.parents.listChildren(await this.access.getContext(req), id);
  }

  @Post(':id/children')
  @RequirePermissions(PERMISSIONS.PARENTS_READ, PERMISSIONS.CHILDREN_UPDATE)
  @ApiOperation({ summary: 'Привязать ребёнка к родителю' })
  @ApiCreatedResponse({ type: ParentChildLinkDto, isArray: true })
  @ApiConflictResponse({ description: 'Связь уже существует' })
  async linkChild(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: LinkChildDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    const ctx = await this.access.getContext(req);
    await this.relations.link(ctx, user, dto.childId, id, dto, client);
    return this.parents.listChildren(ctx, id);
  }

  @Get(':id/consents')
  @RequirePermissions(PERMISSIONS.PARENTS_READ)
  @ApiOperation({ summary: 'Согласия: текущее состояние и полная история' })
  @ApiOkResponse({ type: ParentConsentsDto })
  async consentsList(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.consents.get(await this.access.getContext(req), id);
  }

  @Post(':id/consents')
  @RequirePermissions(PERMISSIONS.PARENTS_UPDATE)
  @ApiOperation({
    summary: 'Зафиксировать предоставление или отзыв согласия (неизменяемое событие)',
  })
  @ApiCreatedResponse({ type: ParentConsentsDto })
  async recordConsent(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RecordConsentDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.consents.record(await this.access.getContext(req), user, id, dto, client);
  }

  @Get(':id/history')
  @RequirePermissions(PERMISSIONS.CHILDREN_HISTORY_READ)
  @ApiOperation({ summary: 'История изменений родителя' })
  @ApiOkResponse({ type: HistoryPageDto })
  async historyPage(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQueryDto,
  ) {
    return this.history.forParent(
      await this.access.getContext(req),
      id,
      query.page,
      query.pageSize,
    );
  }
}
