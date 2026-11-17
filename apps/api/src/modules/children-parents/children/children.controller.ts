import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { MAX_UPLOAD_BYTES, PERMISSIONS } from '@izumrud/shared';
import type { Request, Response } from 'express';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';
import {
  Client,
  CurrentUser,
  type ClientInfo,
  type RequestUser,
} from '../../../common/http/request-context.js';
import { AccessControlService } from '../../access-control/access-control.service.js';
import { RequirePermissions } from '../../access-control/require-permissions.decorator.js';
import { EntityHistoryService } from '../history/entity-history.service.js';
import { LinkParentDto, UpdateRelationDto } from '../relations/relation.dto.js';
import { ParentChildRelationsService } from '../relations/parent-child-relations.service.js';
import type { UploadedFileLike } from '../shared/file-validation.js';
import {
  ChildDetailDto,
  ChildListItemDto,
  ChildPageDto,
  ChildParentLinkDto,
  HistoryPageDto,
  IinResponseDto,
} from '../shared/swagger.dto.js';
import { ChildrenService } from './children.service.js';
import {
  ArchiveChildDto,
  ChangeStatusDto,
  ChildListQueryDto,
  CreateChildDto,
  IinSearchDto,
  UpdateChildDto,
} from './dto/child.dto.js';

const NO_STORE = 'private, no-store, max-age=0';

@ApiTags('children')
@ApiBearerAuth()
@ApiNotFoundResponse({ description: 'Ребёнок не найден или вне области доступа (IDOR-защита)' })
@Controller('children')
export class ChildrenController {
  constructor(
    private readonly children: ChildrenService,
    private readonly relations: ParentChildRelationsService,
    private readonly history: EntityHistoryService,
    private readonly access: AccessControlService,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.CHILDREN_READ)
  @ApiOperation({
    summary: 'Реестр детей: серверные поиск, фильтры, сортировка, пагинация (ТЗ 2.1.1)',
  })
  @ApiOkResponse({ type: ChildPageDto })
  async list(@Req() req: Request, @Query() query: ChildListQueryDto) {
    return this.children.list(await this.access.getContext(req), query);
  }

  @Post('search/iin')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.CHILDREN_READ, PERMISSIONS.CHILDREN_IIN_SEARCH)
  @ApiOperation({ summary: 'Поиск по ИИН (ИИН в теле запроса, не в URL; обращение журналируется)' })
  @ApiOkResponse({ type: ChildListItemDto, isArray: true })
  async searchByIin(
    @Req() req: Request,
    @Body() dto: IinSearchDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.children.searchByIin(await this.access.getContext(req), user, dto.iin, client);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.CHILDREN_CREATE)
  @ApiOperation({
    summary: 'Создание ребёнка (опционально с существующим или новым родителем, транзакционно)',
    description:
      '409 POSSIBLE_DUPLICATE — найдены совпадения (поле conflicts); повторите с confirmDuplicate=true.',
  })
  @ApiCreatedResponse({ type: ChildDetailDto })
  @ApiConflictResponse({ description: 'CONFLICT (ИИН уже зарегистрирован) или POSSIBLE_DUPLICATE' })
  async create(
    @Req() req: Request,
    @Body() dto: CreateChildDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.children.create(await this.access.getContext(req), user, dto, client);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.CHILDREN_READ)
  @ApiOperation({ summary: 'Карточка ребёнка (без ИИН)' })
  @ApiOkResponse({ type: ChildDetailDto })
  async get(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.children.get(await this.access.getContext(req), id);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.CHILDREN_UPDATE)
  @ApiOperation({ summary: 'Изменение данных ребёнка' })
  @ApiOkResponse({ type: ChildDetailDto })
  async update(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateChildDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.children.update(await this.access.getContext(req), user, id, dto, client);
  }

  @Patch(':id/status')
  @RequirePermissions(PERMISSIONS.CHILDREN_UPDATE)
  @ApiOperation({ summary: 'Ручная смена статуса по допустимым переходам (с причиной и историей)' })
  @ApiOkResponse({ type: ChildDetailDto })
  async changeStatus(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ChangeStatusDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.children.changeStatus(await this.access.getContext(req), user, id, dto, client);
  }

  @Get(':id/status-history')
  @RequirePermissions(PERMISSIONS.CHILDREN_HISTORY_READ)
  @ApiOperation({ summary: 'История статусов' })
  async statusHistory(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.children.statusHistory(await this.access.getContext(req), id);
  }

  @Post(':id/archive')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.CHILDREN_ARCHIVE)
  @ApiOperation({ summary: 'Перевод в архив (без физического удаления)' })
  @ApiOkResponse({ type: ChildDetailDto })
  async archive(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ArchiveChildDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.children.archive(await this.access.getContext(req), user, id, dto, client);
  }

  @Post(':id/restore')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.CHILDREN_ARCHIVE)
  @ApiOperation({ summary: 'Восстановление из архива (в статус «Холодная база»)' })
  @ApiOkResponse({ type: ChildDetailDto })
  async restore(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ArchiveChildDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.children.restore(await this.access.getContext(req), user, id, dto, client);
  }

  @Get(':id/sensitive/iin')
  @RequirePermissions(PERMISSIONS.CHILDREN_IIN_READ)
  @ApiOperation({ summary: 'Просмотр ИИН (ТЗ 2.1.3). Каждое обращение фиксируется в аудите' })
  @ApiOkResponse({ type: IinResponseDto })
  async iin(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    res.setHeader('Cache-Control', NO_STORE);
    return this.children.revealIin(await this.access.getContext(req), user, id, client);
  }

  @Get(':id/history')
  @RequirePermissions(PERMISSIONS.CHILDREN_HISTORY_READ)
  @ApiOperation({ summary: 'История изменений из журнала аудита' })
  @ApiOkResponse({ type: HistoryPageDto })
  async historyPage(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQueryDto,
  ) {
    return this.history.forChild(await this.access.getContext(req), id, query.page, query.pageSize);
  }

  // --- Родители ребёнка ---

  @Get(':id/parents')
  @RequirePermissions(PERMISSIONS.CHILDREN_READ)
  @ApiOperation({ summary: 'Родители и представители ребёнка' })
  @ApiOkResponse({ type: ChildParentLinkDto, isArray: true })
  async parentsList(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.relations.listForChild(await this.access.getContext(req), id);
  }

  @Post(':id/parents')
  @RequirePermissions(PERMISSIONS.CHILDREN_UPDATE, PERMISSIONS.PARENTS_READ)
  @ApiOperation({ summary: 'Привязать существующего родителя' })
  @ApiCreatedResponse({ type: ChildParentLinkDto, isArray: true })
  @ApiConflictResponse({ description: 'Связь уже существует' })
  async linkParent(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: LinkParentDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.relations.link(
      await this.access.getContext(req),
      user,
      id,
      dto.parentId,
      dto,
      client,
    );
  }

  @Patch(':id/parents/:relationId')
  @RequirePermissions(PERMISSIONS.CHILDREN_UPDATE)
  @ApiOperation({ summary: 'Изменить тип родства / основной контакт / законного представителя' })
  @ApiOkResponse({ type: ChildParentLinkDto, isArray: true })
  async updateRelation(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('relationId', ParseUUIDPipe) relationId: string,
    @Body() dto: UpdateRelationDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.relations.update(
      await this.access.getContext(req),
      user,
      id,
      relationId,
      dto,
      client,
    );
  }

  @Delete(':id/parents/:relationId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(PERMISSIONS.CHILDREN_UPDATE)
  @ApiOperation({ summary: 'Удалить связь (запись родителя сохраняется)' })
  @ApiNoContentResponse()
  async removeRelation(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('relationId', ParseUUIDPipe) relationId: string,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    await this.relations.remove(await this.access.getContext(req), user, id, relationId, client);
  }

  // --- Фото ---

  @Post(':id/photo')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(PERMISSIONS.CHILDREN_UPDATE)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } },
  })
  @ApiOperation({ summary: 'Загрузить фото (JPEG/PNG/WEBP, до 10 МБ)' })
  async uploadPhoto(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: UploadedFileLike | undefined,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    await this.children.uploadPhoto(await this.access.getContext(req), user, id, file, client);
  }

  @Get(':id/photo')
  @RequirePermissions(PERMISSIONS.CHILDREN_READ)
  @ApiOperation({ summary: 'Фото ребёнка (поток через API, без публичных ссылок)' })
  async photo(@Req() req: Request, @Res() res: Response, @Param('id', ParseUUIDPipe) id: string) {
    const photo = await this.children.getPhoto(await this.access.getContext(req), id);
    res.setHeader('Content-Type', photo.contentType);
    res.setHeader('Cache-Control', NO_STORE);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (photo.contentLength !== undefined)
      res.setHeader('Content-Length', String(photo.contentLength));
    photo.stream.pipe(res);
  }
}
