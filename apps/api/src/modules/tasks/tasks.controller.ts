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
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FileFieldsInterceptor, FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  ACCOUNTING_REQUEST_TYPES,
  MAX_UPLOAD_BYTES,
  PERMISSIONS,
  type AccountingRequestType,
  type TaskAttachmentKind,
} from '@izumrud/shared';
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
import type { UploadedFileLike } from '../children-parents/shared/file-validation.js';
import {
  AccountingAssignmentDto,
  AssigneesQueryDto,
  AttachDto,
  CalendarDayDto,
  CommentDto,
  CreateTaskDto,
  SuggestedAssigneeQueryDto,
  TaskSettingsDto,
  TasksQueryDto,
  TransitionDto,
  TypeConfigDto,
  UpdateDraftDto,
} from './tasks.dto.js';
import { TasksService } from './tasks.service.js';

/** Задачи и запросы в отдел учёта (ТЗ 2.1.29). */
@ApiTags('tasks')
@ApiBearerAuth()
@Controller()
export class TasksController {
  constructor(
    private readonly tasks: TasksService,
    private readonly access: AccessControlService,
  ) {}

  private ctx(req: Request) {
    return this.access.getContext(req);
  }

  @Get('tasks')
  @ApiOperation({
    summary: 'Реестр задач: своя область (tasks.read) + задачи, где я автор или ответственный',
  })
  async list(@Req() req: Request, @Query() query: TasksQueryDto) {
    return this.tasks.list(await this.ctx(req), query);
  }

  @Get('tasks/stats')
  @ApiOperation({ summary: 'Агрегаты: всего, активные, просроченные, на согласовании, выполнены' })
  async stats(@Req() req: Request, @Query('branchId') branchId?: string) {
    return this.tasks.stats(await this.ctx(req), branchId || undefined);
  }

  @Get('tasks/accounting/summary')
  @ApiOperation({
    summary:
      'Счётчики сотрудника учёта: мои задачи, перерасчёты на согласовании, переводы, ваучерные дети (по закреплениям тренеров; область прав применяется)',
  })
  async accountingSummary(@Req() req: Request) {
    return this.tasks.accountingSummary(await this.ctx(req));
  }

  @Get('tasks/assignees')
  @RequirePermissions(PERMISSIONS.TASKS_CREATE)
  @ApiOperation({ summary: 'Кому можно назначить задачу в филиале' })
  async assignees(@Req() req: Request, @Query() query: AssigneesQueryDto) {
    return this.tasks.assignees(await this.ctx(req), query.branchId, query.kind);
  }

  @Get('tasks/suggested-assignee')
  @RequirePermissions(PERMISSIONS.TASKS_CREATE)
  @ApiOperation({
    summary:
      'Предлагаемый ответственный за запрос: ваучерный ребёнок — ответственный по ваучерам, иначе по закреплению тренеров; null с причиной',
  })
  async suggestedAssignee(@Req() req: Request, @Query() query: SuggestedAssigneeQueryDto) {
    return this.tasks.suggestAssignee(await this.ctx(req), query);
  }

  @Get('tasks/request-types')
  @ApiOperation({ summary: 'Фиксированные типы запросов, их поля и обязательность' })
  typeConfigs() {
    return this.tasks.typeConfigs();
  }

  @Put('tasks/request-types/:type')
  @RequirePermissions(PERMISSIONS.TASKS_CONFIGURE)
  @ApiOperation({ summary: 'Настроить обязательность предусмотренных полей типа (уровень сети)' })
  async updateTypeConfig(
    @Req() req: Request,
    @Param('type') type: string,
    @Body() dto: TypeConfigDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    if (!(ACCOUNTING_REQUEST_TYPES as readonly string[]).includes(type))
      throw AppException.notFound('Тип запроса не найден');
    return this.tasks.updateTypeConfig(
      await this.ctx(req),
      user,
      type as AccountingRequestType,
      dto.requiredFields,
      client,
    );
  }

  @Get('organizations/:organizationId/task-settings')
  @RequirePermissions(PERMISSIONS.TASKS_CONFIGURE)
  @ApiOperation({ summary: 'Сроки и контакты эскалации организации' })
  settings(@Param('organizationId', ParseUUIDPipe) organizationId: string) {
    return this.tasks.settings(organizationId);
  }

  @Put('organizations/:organizationId/task-settings')
  @RequirePermissions(PERMISSIONS.TASKS_CONFIGURE)
  @ApiOperation({ summary: 'Изменить сроки и контакты эскалации' })
  async updateSettings(
    @Req() req: Request,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Body() dto: TaskSettingsDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.tasks.updateSettings(await this.ctx(req), user, organizationId, dto, client);
  }

  @Get('organizations/:organizationId/accounting-assignments')
  @RequirePermissions(PERMISSIONS.TASKS_CONFIGURE)
  @ApiOperation({ summary: 'Закрепления «сотрудник учёта ↔ тренер» (history=true — с историей)' })
  async assignments(
    @Req() req: Request,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Query('history') history?: string,
  ) {
    return this.tasks.accountingAssignments(
      await this.ctx(req),
      organizationId,
      history === 'true',
    );
  }

  @Put('organizations/:organizationId/accounting-assignments')
  @RequirePermissions(PERMISSIONS.TASKS_CONFIGURE)
  @ApiOperation({
    summary: 'Закрепить сотрудника учёта за тренером (прежнее закрепление закрывается)',
  })
  async setAssignment(
    @Req() req: Request,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Body() dto: AccountingAssignmentDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.tasks.setAccountingAssignment(
      await this.ctx(req),
      user,
      organizationId,
      dto,
      client,
    );
  }

  @Post('organizations/:organizationId/accounting-assignments/:id/close')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.TASKS_CONFIGURE)
  @ApiOperation({ summary: 'Снять закрепление (строка закрывается, история сохраняется)' })
  async closeAssignment(
    @Req() req: Request,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.tasks.closeAccountingAssignment(
      await this.ctx(req),
      user,
      organizationId,
      id,
      client,
    );
  }

  @Get('organizations/:organizationId/work-calendar')
  @ApiOperation({ summary: 'Исключения рабочего календаря (по умолчанию пн–пт)' })
  @RequirePermissions(PERMISSIONS.TASKS_READ)
  async calendar(
    @Req() req: Request,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
  ) {
    return this.tasks.readCalendarDays(await this.ctx(req), organizationId);
  }

  @Put('organizations/:organizationId/work-calendar')
  @RequirePermissions(PERMISSIONS.TASKS_CONFIGURE)
  @ApiOperation({ summary: 'Задать рабочий/нерабочий день' })
  async setCalendarDay(
    @Req() req: Request,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Body() dto: CalendarDayDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.tasks.setCalendarDay(await this.ctx(req), user, organizationId, dto, client);
  }

  @Post('tasks')
  @RequirePermissions(PERMISSIONS.TASKS_CREATE)
  @UseInterceptors(
    FileFieldsInterceptor(
      Object.keys(TasksService.FILE_FIELDS).map((name) => ({ name, maxCount: 5 })),
      { limits: { fileSize: MAX_UPLOAD_BYTES, files: 10 } },
    ),
  )
  @ApiConsumes('multipart/form-data', 'application/json')
  @ApiOperation({
    summary:
      'Создать задачу / запрос в отдел учёта (JSON или multipart с файлами в полях supportingDocument, receipt, application, decision, other); submit=true — сразу отправить',
  })
  async create(
    @Req() req: Request,
    @Body() dto: CreateTaskDto,
    @UploadedFiles() uploaded: Record<string, UploadedFileLike[]> | undefined,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    const files: Partial<Record<TaskAttachmentKind, UploadedFileLike[]>> = {};
    for (const [field, list] of Object.entries(uploaded ?? {})) {
      const kind = TasksService.FILE_FIELDS[field];
      if (kind) files[kind] = list;
    }
    return this.tasks.create(await this.ctx(req), user, dto, client, files);
  }

  @Get('tasks/:id')
  @ApiOperation({ summary: 'Задача с историей, вложениями и доступными действиями' })
  async get(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.tasks.get(await this.ctx(req), id);
  }

  @Patch('tasks/:id')
  @ApiOperation({ summary: 'Изменить свой черновик' })
  async update(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateDraftDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.tasks.updateDraft(await this.ctx(req), user, id, dto, client);
  }

  @Post('tasks/:id/transition')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Переход статуса по матрице (права проверяются для каждого действия)' })
  async transition(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TransitionDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.tasks.transition(
      await this.ctx(req),
      user,
      id,
      dto.action,
      dto.comment,
      dto.financialOperationId,
      client,
    );
  }

  @Post('tasks/:id/comments')
  @ApiOperation({ summary: 'Комментарий участника задачи' })
  async comment(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CommentDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.tasks.comment(await this.ctx(req), user, id, dto.text, client);
  }

  @Post('tasks/:id/attachments')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  @ApiConsumes('multipart/form-data', 'application/json')
  @ApiOperation({
    summary: 'Вложение: файл, существующий документ ребёнка или сформированный документ',
  })
  async attach(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AttachDto,
    @UploadedFile() file: UploadedFileLike | undefined,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.tasks.attach(await this.ctx(req), user, id, dto, file, client);
  }

  @Get('tasks/:id/attachments/:attachmentId/content')
  @ApiOperation({ summary: 'Скачать вложение (поток через API, с проверкой прав)' })
  async download(
    @Req() req: Request,
    @Res() res: Response,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('attachmentId', ParseUUIDPipe) attachmentId: string,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    const file = await this.tasks.downloadAttachment(
      await this.ctx(req),
      user,
      id,
      attachmentId,
      client,
    );
    res.setHeader('Content-Type', file.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
    );
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    file.stream.pipe(res);
  }
}
