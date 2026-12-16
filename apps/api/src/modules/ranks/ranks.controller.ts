import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Module,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS, RANK_DOCUMENT_KINDS, type RankDocumentKind } from '@izumrud/shared';
import type { Request, Response } from 'express';
import { AppException } from '../../common/errors/app.exception.js';
import {
  Client,
  CurrentUser,
  type ClientInfo,
  type RequestUser,
} from '../../common/http/request-context.js';
import { AccessControlService } from '../access-control/access-control.service.js';
import { RequirePermissions } from '../access-control/require-permissions.decorator.js';
import { DocumentTemplatesModule } from '../document-templates/document-templates.module.js';
import { RanksDocumentsService } from './ranks-documents.service.js';
import {
  CreateRankApplicationDto,
  DocumentFieldsDto,
  GenerateRankDocumentsDto,
  PreviewRankDocumentsDto,
  RankApplicationListQueryDto,
  RankChildSearchQueryDto,
  RankDecisionDto,
  ReturnRankApplicationDto,
  UpdateRankApplicationDto,
} from './ranks.dto.js';
import { RanksService } from './ranks.service.js';

const P = PERMISSIONS;

/**
 * Заявки на разряды (ТЗ 2.3.6–2.3.7). Область данных (организация → филиал, «своя» заявка
 * тренера) проверяется в сервисе; декоратор разрешений — грубая проверка наличия права.
 */
@ApiTags('ranks')
@ApiBearerAuth()
@Controller('ranks')
export class RanksController {
  constructor(
    private readonly ranks: RanksService,
    private readonly documents: RanksDocumentsService,
    private readonly access: AccessControlService,
  ) {}

  private ctx(req: Request) {
    return this.access.getContext(req);
  }

  @Get('children-search')
  @RequirePermissions(P.RANKS_APPLICATIONS_CREATE)
  @ApiOperation({
    summary:
      'Поиск детей для заявки: scope=own — дети групп тренера (по умолчанию), scope=all — вся область доступа',
  })
  async searchChildren(
    @Req() req: Request,
    @Query() q: RankChildSearchQueryDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.ranks.searchChildren(await this.ctx(req), user.id, q);
  }

  @Get('applications')
  @ApiOperation({ summary: 'Заявки на разряды (свои — тренеру; в области — read/process)' })
  async list(@Req() req: Request, @Query() q: RankApplicationListQueryDto) {
    return this.ranks.list(await this.ctx(req), q);
  }

  @Post('applications')
  @RequirePermissions(P.RANKS_APPLICATIONS_CREATE)
  @ApiOperation({ summary: 'Создать черновик заявки (идемпотентно по requestKey)' })
  async create(
    @Req() req: Request,
    @Body() dto: CreateRankApplicationDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.ranks.create(await this.ctx(req), user, dto, client);
  }

  @Get('applications/:id')
  @ApiOperation({ summary: 'Заявка с позициями и историей' })
  async get(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.ranks.detail(await this.ctx(req), id);
  }

  @Patch('applications/:id')
  @RequirePermissions(P.RANKS_APPLICATIONS_CREATE)
  @ApiOperation({ summary: 'Правка черновика (только автор, только до отправки)' })
  async update(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRankApplicationDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.ranks.update(await this.ctx(req), user, id, dto, client);
  }

  @Post('applications/:id/submit')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.RANKS_APPLICATIONS_CREATE)
  @ApiOperation({ summary: '«Отправить на разряды»: DRAFT → SUBMITTED, менеджерам по разрядам' })
  async submit(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.ranks.submit(await this.ctx(req), user, id, client);
  }

  @Post('applications/:id/start-review')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.RANKS_APPLICATIONS_PROCESS)
  @ApiOperation({ summary: 'Взять в рассмотрение: SUBMITTED → IN_REVIEW' })
  async startReview(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.ranks.startReview(await this.ctx(req), user, id, client);
  }

  @Post('applications/:id/return')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.RANKS_APPLICATIONS_PROCESS)
  @ApiOperation({
    summary: 'Запрос изменений: возврат в черновик с причиной (история сохраняется)',
  })
  async returnToDraft(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReturnRankApplicationDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.ranks.returnToDraft(await this.ctx(req), user, id, dto, client);
  }

  @Put('applications/:id/document-fields')
  @RequirePermissions(P.RANKS_APPLICATIONS_PROCESS)
  @ApiOperation({ summary: 'Ручные поля документов (реквизиты заявки и позиций), IN_REVIEW' })
  async fields(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DocumentFieldsDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.documents.saveFields(await this.ctx(req), user, id, dto, client);
  }

  @Post('applications/:id/items/:itemId/preview')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.RANKS_APPLICATIONS_PROCESS)
  @ApiOperation({
    summary: 'Предпросмотр заявления и ходатайства (без сохранения); 409 — шаблон не загружен',
  })
  async preview(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body() dto: PreviewRankDocumentsDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.documents.preview(await this.ctx(req), user, id, itemId, dto);
  }

  @Post('applications/:id/items/:itemId/documents')
  @RequirePermissions(P.RANKS_APPLICATIONS_PROCESS)
  @ApiOperation({
    summary:
      'Сформировать заявление и ходатайство по ребёнку одним действием; 409 — шаблон не загружен',
  })
  async generate(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body() dto: GenerateRankDocumentsDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.documents.generate(await this.ctx(req), user, id, itemId, dto, client);
  }

  @Get('applications/:id/items/:itemId/documents/:kind/content')
  @ApiOperation({
    summary:
      'PDF документа (kind = application | petition); inline=true — для печати. read, process или автор заявки',
  })
  async download(
    @Req() req: Request,
    @Res() res: Response,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Param('kind') kind: string,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
    @Query('inline') inline?: string,
  ) {
    if (!(RANK_DOCUMENT_KINDS as readonly string[]).includes(kind))
      throw AppException.notFound('Документ не найден');
    const file = await this.documents.open(
      await this.ctx(req),
      user,
      id,
      itemId,
      kind as RankDocumentKind,
      client,
    );
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `${inline === 'true' ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
    );
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    file.stream.pipe(res);
  }

  @Post('applications/:id/file')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.RANKS_APPLICATIONS_PROCESS)
  @ApiOperation({
    summary: 'Подана в комиссию: IN_REVIEW → FILED (документы по всем детям готовы)',
  })
  async file(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.ranks.file(await this.ctx(req), user, id, client);
  }

  @Post('applications/:id/items/:itemId/decision')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.RANKS_APPLICATIONS_PROCESS)
  @ApiOperation({
    summary: 'Решение по ребёнку: «Разряд присвоен» (запись у ребёнка) или «Отказ» (причина)',
  })
  async decide(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body() dto: RankDecisionDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.ranks.decide(await this.ctx(req), user, id, itemId, dto, client);
  }
}

@Module({
  imports: [DocumentTemplatesModule],
  controllers: [RanksController],
  providers: [RanksService, RanksDocumentsService],
  exports: [RanksService],
})
export class RanksModule {}
