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
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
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
import { EmployeeAbsencesService } from './employee-absences.service.js';
import { EmployeeDocumentsService } from './employee-documents.service.js';
import {
  AbsenceDecisionDto,
  AbsenceDocumentFormDto,
  CancelAbsenceDto,
  CreateAbsenceDto,
  EmployeeDocumentListQueryDto,
  UpdateEmployeeDocumentDto,
  UploadEmployeeDocumentDto,
  UploadEmployeeDocumentFormDto,
  VerifyEmployeeDocumentDto,
} from './employees.dto.js';

const upload = FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } });

function sendFile(
  res: Response,
  file: {
    stream: NodeJS.ReadableStream;
    contentType: string;
    fileName: string;
    contentLength?: number;
  },
) {
  res.setHeader('Content-Type', file.contentType);
  res.setHeader(
    'Content-Disposition',
    `attachment; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
  );
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (file.contentLength !== undefined) res.setHeader('Content-Length', String(file.contentLength));
  file.stream.pipe(res);
}

/** Документы сотрудников и справки тренера (ТЗ 2.3.2–2.3.3). */
@ApiTags('employees')
@ApiBearerAuth()
@Controller('employees/:id/documents')
export class EmployeeDocumentsController {
  constructor(
    private readonly documents: EmployeeDocumentsService,
    private readonly access: AccessControlService,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.EMPLOYEES_READ)
  @ApiOperation({
    summary:
      'Документы сотрудника со статусом (действует / истекает / истёк / отсутствует); чувствительные — только с employees.documents.medical.read',
  })
  async list(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: EmployeeDocumentListQueryDto,
  ) {
    return this.documents.list(
      await this.access.getContext(req),
      id,
      query.includeArchived ?? false,
    );
  }

  @Post()
  @RequirePermissions(PERMISSIONS.EMPLOYEES_DOCUMENTS_MANAGE)
  @UseInterceptors(upload)
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: UploadEmployeeDocumentFormDto })
  @ApiOperation({
    summary:
      'Загрузить документ (PDF/JPEG/PNG/WEBP до 20 МБ). Новая справка заменяет действующую того же типа (прежняя — в архив)',
  })
  async upload(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UploadEmployeeDocumentDto,
    @UploadedFile() file: UploadedFileLike | undefined,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.documents.upload(await this.access.getContext(req), user, id, dto, file, client);
  }

  @Get(':documentId')
  @RequirePermissions(PERMISSIONS.EMPLOYEES_READ)
  @ApiOperation({
    summary: 'Карточка документа (просмотр чувствительного документа журналируется)',
  })
  async get(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.documents.get(await this.access.getContext(req), user, id, documentId, client);
  }

  @Patch(':documentId')
  @RequirePermissions(PERMISSIONS.EMPLOYEES_DOCUMENTS_MANAGE)
  @ApiOperation({
    summary: 'Изменить название и даты документа (сроки требуют повторной проверки)',
  })
  async update(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
    @Body() dto: UpdateEmployeeDocumentDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.documents.update(
      await this.access.getContext(req),
      user,
      id,
      documentId,
      dto,
      client,
    );
  }

  @Post(':documentId/verify')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.EMPLOYEES_DOCUMENTS_MANAGE)
  @ApiOperation({ summary: 'Отметка проверки документа' })
  async verify(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
    @Body() dto: VerifyEmployeeDocumentDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.documents.verify(
      await this.access.getContext(req),
      user,
      id,
      documentId,
      dto,
      client,
    );
  }

  @Post(':documentId/archive')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.EMPLOYEES_DOCUMENTS_MANAGE)
  @ApiOperation({ summary: 'Архивировать документ (не удаляется)' })
  async archive(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.documents.archive(await this.access.getContext(req), user, id, documentId, client);
  }

  @Get(':documentId/content')
  @RequirePermissions(PERMISSIONS.EMPLOYEES_READ)
  @ApiOperation({ summary: 'Скачать файл документа (поток через API; обращение журналируется)' })
  async content(
    @Req() req: Request,
    @Res() res: Response,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    sendFile(
      res,
      await this.documents.download(
        await this.access.getContext(req),
        user,
        id,
        documentId,
        client,
      ),
    );
  }
}

/** Отпуска и отсутствия сотрудников (ТЗ 2.3.2). */
@ApiTags('employees')
@ApiBearerAuth()
@Controller('employees/:id/absences')
export class EmployeeAbsencesController {
  constructor(
    private readonly absences: EmployeeAbsencesService,
    private readonly access: AccessControlService,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.EMPLOYEES_ABSENCES_READ)
  @ApiOperation({ summary: 'Отсутствия сотрудника с историей решений' })
  async list(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.absences.list(await this.access.getContext(req), id);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.EMPLOYEES_ABSENCES_MANAGE)
  @ApiOperation({ summary: 'Зарегистрировать отсутствие (статус «Ожидает решения»)' })
  async create(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateAbsenceDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.absences.create(await this.access.getContext(req), user, id, dto, client);
  }

  @Post(':absenceId/decision')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.EMPLOYEES_ABSENCES_MANAGE)
  @ApiOperation({ summary: 'Решение: согласовать или отклонить (отклонение — с причиной)' })
  async decide(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('absenceId', ParseUUIDPipe) absenceId: string,
    @Body() dto: AbsenceDecisionDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.absences.decide(
      await this.access.getContext(req),
      user,
      id,
      absenceId,
      dto,
      client,
    );
  }

  @Post(':absenceId/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.EMPLOYEES_ABSENCES_MANAGE)
  @ApiOperation({ summary: 'Отменить отсутствие' })
  async cancel(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('absenceId', ParseUUIDPipe) absenceId: string,
    @Body() dto: CancelAbsenceDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.absences.cancel(
      await this.access.getContext(req),
      user,
      id,
      absenceId,
      dto,
      client,
    );
  }

  @Post(':absenceId/document')
  @RequirePermissions(PERMISSIONS.EMPLOYEES_ABSENCES_MANAGE)
  @UseInterceptors(upload)
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: AbsenceDocumentFormDto })
  @ApiOperation({
    summary: 'Прикрепить документ (больничный — с employees.documents.medical.read)',
  })
  async attach(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('absenceId', ParseUUIDPipe) absenceId: string,
    @UploadedFile() file: UploadedFileLike | undefined,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.absences.attachDocument(
      await this.access.getContext(req),
      user,
      id,
      absenceId,
      file,
      client,
    );
  }

  @Get(':absenceId/document')
  @RequirePermissions(PERMISSIONS.EMPLOYEES_ABSENCES_READ)
  @ApiOperation({ summary: 'Скачать документ отсутствия (обращение журналируется)' })
  async download(
    @Req() req: Request,
    @Res() res: Response,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('absenceId', ParseUUIDPipe) absenceId: string,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    sendFile(
      res,
      await this.absences.downloadDocument(
        await this.access.getContext(req),
        user,
        id,
        absenceId,
        client,
      ),
    );
  }
}
