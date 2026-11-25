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
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { MAX_UPLOAD_BYTES, PERMISSIONS } from '@izumrud/shared';
import type { Request, Response } from 'express';
import {
  Client,
  CurrentUser,
  type ClientInfo,
  type RequestUser,
} from '../../../common/http/request-context.js';
import { AccessControlService } from '../../access-control/access-control.service.js';
import { RequirePermissions } from '../../access-control/require-permissions.decorator.js';
import type { UploadedFileLike } from '../shared/file-validation.js';
import { ChildDocumentDto, ChildDocumentsDto } from '../shared/swagger.dto.js';
import { ChildDocumentsService } from './child-documents.service.js';
import {
  UpdateDocumentDto,
  UploadDocumentDto,
  UploadDocumentFormDto,
  VerifyDocumentDto,
} from './dto/document.dto.js';

@ApiTags('children')
@ApiBearerAuth()
@Controller('children/:id/documents')
export class ChildDocumentsController {
  constructor(
    private readonly documents: ChildDocumentsService,
    private readonly access: AccessControlService,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.CHILDREN_READ)
  @ApiOperation({ summary: 'Документы ребёнка (медицинские — только с documents.medical.read)' })
  @ApiOkResponse({ type: ChildDocumentsDto })
  async list(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.documents.list(await this.access.getContext(req), id);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.CHILDREN_READ, PERMISSIONS.DOCUMENTS_UPLOAD)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: UploadDocumentFormDto })
  @ApiOperation({
    summary:
      'Загрузить документ (PDF/JPEG/PNG, до 20 МБ; тип по содержимому; фото обрабатываются, PDF — нет)',
  })
  @ApiCreatedResponse({ type: ChildDocumentDto })
  async upload(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UploadDocumentDto,
    @UploadedFile() file: UploadedFileLike | undefined,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.documents.upload(await this.access.getContext(req), user, id, dto, file, client);
  }

  @Patch(':documentId')
  @RequirePermissions(PERMISSIONS.CHILDREN_READ, PERMISSIONS.DOCUMENTS_UPLOAD)
  @ApiOperation({ summary: 'Изменить даты/название/статус документа' })
  @ApiOkResponse({ type: ChildDocumentDto })
  async update(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
    @Body() dto: UpdateDocumentDto,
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

  @Post(':documentId/verification')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.CHILDREN_READ, PERMISSIONS.MEDICAL_MANAGE)
  @ApiOperation({ summary: 'Отметка проверки медицинского документа (ТЗ 2.1.28)' })
  @ApiOkResponse({ type: ChildDocumentDto })
  async verify(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
    @Body() dto: VerifyDocumentDto,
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

  @Get(':documentId/history')
  @RequirePermissions(PERMISSIONS.CHILDREN_READ)
  @ApiOperation({ summary: 'История документа (события журнала аудита)' })
  async history(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
  ) {
    return this.documents.history(await this.access.getContext(req), id, documentId);
  }

  @Get(':documentId/content')
  @RequirePermissions(PERMISSIONS.CHILDREN_READ)
  @ApiOperation({ summary: 'Скачать файл документа (поток через API; обращение журналируется)' })
  async content(
    @Req() req: Request,
    @Res() res: Response,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    const file = await this.documents.download(
      await this.access.getContext(req),
      user,
      id,
      documentId,
      client,
    );
    res.setHeader('Content-Type', file.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
    );
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (file.contentLength !== undefined)
      res.setHeader('Content-Length', String(file.contentLength));
    file.stream.pipe(res);
  }
}
