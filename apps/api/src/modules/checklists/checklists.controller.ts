import {
  Body,
  Controller,
  Delete,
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
import {
  AnswerDto,
  AssignmentCreateDto,
  EmployeeCandidatesQueryDto,
  CancelDto,
  DraftUpdateDto,
  FileUploadDto,
  RunCreateDto,
  RunListQueryDto,
  SummaryQueryDto,
  TemplateCreateDto,
  TemplateListQueryDto,
} from './checklists.dto.js';
import { RunFilesService } from './run-files.service.js';
import { RunsService } from './runs.service.js';
import { SummaryService } from './summary.service.js';
import { TemplatesService } from './templates.service.js';

const P = PERMISSIONS;
const upload = FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } });

function sendFile(
  res: Response,
  f: { stream: NodeJS.ReadableStream; contentType: string; fileName: string },
) {
  res.setHeader('Content-Type', f.contentType);
  res.setHeader(
    'Content-Disposition',
    `attachment; filename*=UTF-8''${encodeURIComponent(f.fileName)}`,
  );
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  f.stream.pipe(res);
}

/**
 * Конструктор чек-листов (ТЗ 2.5.8): шаблоны с версиями, назначения и прохождения.
 * Guard проверяет наличие права; область (сеть/организация/филиал) — в сервисах на каждой операции.
 * Эндпоинты, где достаточно любого из нескольких прав, проверяют их в сервисе.
 */
@ApiTags('checklists')
@ApiBearerAuth()
@Controller('checklists')
export class ChecklistsController {
  constructor(
    private readonly access: AccessControlService,
    private readonly templates: TemplatesService,
    private readonly runs: RunsService,
    private readonly files: RunFilesService,
    private readonly summary: SummaryService,
  ) {}

  private ctx(req: Request) {
    return this.access.getContext(req);
  }

  // ---------------------------------------------------------------- шаблоны

  @Get('templates')
  @ApiOperation({ summary: 'Шаблоны чек-листов и аудитов: сетевые и своей области' })
  async listTemplates(@Req() req: Request, @Query() q: TemplateListQueryDto) {
    return this.templates.list(await this.ctx(req), q);
  }

  @Post('templates')
  @RequirePermissions(P.CHECKLISTS_TEMPLATES_MANAGE)
  @ApiOperation({
    summary: 'Создать шаблон (версия 1 — черновик). Сетевой шаблон — только область «Сеть»',
  })
  async createTemplate(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Body() dto: TemplateCreateDto,
    @Client() client: ClientInfo,
  ) {
    return this.templates.create(await this.ctx(req), user, dto, client);
  }

  @Get('templates/:id')
  @ApiOperation({ summary: 'Шаблон: опубликованная версия и (для управляющих) черновик' })
  async getTemplate(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.templates.get(await this.ctx(req), id);
  }

  @Get('templates/:id/versions/:version')
  @ApiOperation({ summary: 'Версия шаблона (опубликованные неизменяемы)' })
  async getVersion(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('version') version: string,
  ) {
    return this.templates.getVersion(await this.ctx(req), id, Number.parseInt(version, 10) || 0);
  }

  @Put('templates/:id/draft')
  @RequirePermissions(P.CHECKLISTS_TEMPLATES_MANAGE)
  @ApiOperation({
    summary:
      'Сохранить черновик. Если черновика нет, создаётся новая версия на основе правки; опубликованные версии не меняются',
  })
  async saveDraft(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DraftUpdateDto,
    @Client() client: ClientInfo,
  ) {
    return this.templates.saveDraft(await this.ctx(req), user, id, dto, client);
  }

  @Delete('templates/:id/draft')
  @RequirePermissions(P.CHECKLISTS_TEMPLATES_MANAGE)
  @ApiOperation({ summary: 'Отбросить черновик (опубликованные версии остаются)' })
  async discardDraft(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ) {
    return this.templates.discardDraft(await this.ctx(req), user, id, client);
  }

  @Post('templates/:id/publish')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.CHECKLISTS_TEMPLATES_MANAGE)
  @ApiOperation({ summary: 'Опубликовать черновик: версия становится неизменяемой' })
  async publish(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ) {
    return this.templates.publish(await this.ctx(req), user, id, client);
  }

  @Post('templates/:id/archive')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.CHECKLISTS_TEMPLATES_MANAGE)
  async archive(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ) {
    return this.templates.setArchived(await this.ctx(req), user, id, true, client);
  }

  @Post('templates/:id/restore')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.CHECKLISTS_TEMPLATES_MANAGE)
  async restore(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ) {
    return this.templates.setArchived(await this.ctx(req), user, id, false, client);
  }

  // ---------------------------------------------------------------- назначения

  @Get('templates/:id/assignments')
  @RequirePermissions(P.CHECKLISTS_READ)
  async listAssignments(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.templates.listAssignments(await this.ctx(req), id);
  }

  @Get('employee-candidates')
  @RequirePermissions(P.CHECKLISTS_TEMPLATES_MANAGE)
  @ApiOperation({
    summary:
      'Кандидаты в исполнители назначения чек-листа: действующие сотрудники организации/филиала (id, ФИО, должность)',
  })
  async employeeCandidates(@Req() req: Request, @Query() q: EmployeeCandidatesQueryDto) {
    return this.templates.employeeCandidates(await this.ctx(req), q);
  }

  @Post('templates/:id/assignments')
  @RequirePermissions(P.CHECKLISTS_TEMPLATES_MANAGE)
  @ApiOperation({
    summary: 'Назначить шаблон организации, филиалу, роли или сотруднику (идемпотентно)',
  })
  async createAssignment(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignmentCreateDto,
    @Client() client: ClientInfo,
  ) {
    return this.templates.createAssignment(await this.ctx(req), user, id, dto, client);
  }

  @Delete('templates/:id/assignments/:assignmentId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(P.CHECKLISTS_TEMPLATES_MANAGE)
  async revokeAssignment(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('assignmentId', ParseUUIDPipe) assignmentId: string,
    @Client() client: ClientInfo,
  ) {
    await this.templates.revokeAssignment(await this.ctx(req), user, id, assignmentId, client);
  }

  // ---------------------------------------------------------------- прохождения

  @Get('summary')
  @RequirePermissions(P.CHECKLISTS_READ)
  @ApiOperation({
    summary: 'Выполнение чек-листов по организациям и филиалам — только счётчики (Q-FR-11)',
  })
  async summaryGet(@Req() req: Request, @Query() q: SummaryQueryDto) {
    return this.summary.checklists(await this.ctx(req), q);
  }

  @Get('runs')
  @ApiOperation({ summary: 'Прохождения чек-листов в области (свои — при праве исполнения)' })
  async listRuns(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Query() q: RunListQueryDto,
  ) {
    return this.runs.list(await this.ctx(req), user, 'GENERAL', q);
  }

  @Post('runs')
  @RequirePermissions(P.CHECKLISTS_EXECUTE)
  @ApiOperation({ summary: 'Начать прохождение назначенного шаблона в филиале' })
  async startRun(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Body() dto: RunCreateDto,
    @Client() client: ClientInfo,
  ) {
    return this.runs.start(await this.ctx(req), user, 'GENERAL', dto, client);
  }

  @Get('runs/:id')
  async getRun(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.runs.get(await this.ctx(req), user, id, 'GENERAL');
  }

  @Put('runs/:id/answers/:itemId')
  @RequirePermissions(P.CHECKLISTS_EXECUTE)
  @ApiOperation({
    summary:
      'Ответ на пункт (полная замена значения). SIGNATURE: signature = ACKNOWLEDGEMENT — отметка с автором и временем; не электронная подпись',
  })
  async setAnswer(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body() dto: AnswerDto,
    @Client() client: ClientInfo,
  ) {
    return this.runs.setAnswer(await this.ctx(req), user, 'GENERAL', id, itemId, dto, client);
  }

  @Post('runs/:id/files')
  @RequirePermissions(P.CHECKLISTS_EXECUTE)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(upload)
  @ApiOperation({
    summary: 'Файл к пункту: фото, изображение подписи или вложение (private-хранилище)',
  })
  async uploadFile(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: UploadedFileLike | undefined,
    @Body() dto: FileUploadDto,
    @Client() client: ClientInfo,
  ) {
    return this.files.upload(await this.ctx(req), user, 'GENERAL', id, file, dto, client);
  }

  @Delete('runs/:id/files/:fileId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(P.CHECKLISTS_EXECUTE)
  async removeFile(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @Client() client: ClientInfo,
  ) {
    await this.files.remove(await this.ctx(req), user, 'GENERAL', id, fileId, client);
  }

  @Get('runs/:id/files/:fileId/download')
  async downloadFile(
    @Req() req: Request,
    @Res() res: Response,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @Client() client: ClientInfo,
  ) {
    sendFile(
      res,
      await this.files.download(await this.ctx(req), user, 'GENERAL', id, fileId, client),
    );
  }

  @Post('runs/:id/complete')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.CHECKLISTS_EXECUTE)
  @ApiOperation({
    summary: 'Завершить: все обязательные пункты должны быть заполнены (400 со списком пунктов)',
  })
  async complete(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ) {
    return this.runs.complete(await this.ctx(req), user, 'GENERAL', id, client);
  }

  @Post('runs/:id/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.CHECKLISTS_EXECUTE)
  async cancel(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelDto,
    @Client() client: ClientInfo,
  ) {
    return this.runs.cancel(await this.ctx(req), user, 'GENERAL', id, dto.reason, client);
  }
}
