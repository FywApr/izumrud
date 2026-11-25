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
import { ChildrenParentsModule } from '../children-parents/children-parents.module.js';
import type { UploadedFileLike } from '../children-parents/shared/file-validation.js';
import { TasksModule } from '../tasks/tasks.module.js';
import {
  CreateTemplateDto,
  DocumentStageDto,
  GenerateDocumentDto,
  NewVersionDto,
  UpdateTemplateDto,
} from './document-templates.dto.js';
import { DocumentTemplatesService } from './document-templates.service.js';

/** Документы по шаблонам и докладные (ТЗ 2.1.30). */
@ApiTags('documents')
@ApiBearerAuth()
@Controller()
export class DocumentTemplatesController {
  constructor(
    private readonly templates: DocumentTemplatesService,
    private readonly access: AccessControlService,
  ) {}

  private ctx(req: Request) {
    return this.access.getContext(req);
  }

  @Get('document-templates')
  @ApiOperation({ summary: 'Шаблоны документов (documents.generate или templates.manage)' })
  async list(@Req() req: Request, @Query('includeArchived') includeArchived?: string) {
    return this.templates.list(await this.ctx(req), includeArchived === 'true');
  }

  @Get('document-templates/:id')
  @ApiOperation({ summary: 'Шаблон со всеми версиями' })
  async get(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.templates.get(await this.ctx(req), id);
  }

  @Post('document-templates')
  @RequirePermissions(PERMISSIONS.TEMPLATES_MANAGE)
  @ApiOperation({ summary: 'Создать шаблон (версия 1)' })
  async create(
    @Req() req: Request,
    @Body() dto: CreateTemplateDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.templates.create(await this.ctx(req), user, dto, client);
  }

  @Post('document-templates/:id/versions')
  @RequirePermissions(PERMISSIONS.TEMPLATES_MANAGE)
  @ApiOperation({ summary: 'Новая версия шаблона (прежние сохраняются)' })
  async newVersion(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: NewVersionDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.templates.newVersion(await this.ctx(req), user, id, dto, client);
  }

  @Patch('document-templates/:id')
  @RequirePermissions(PERMISSIONS.TEMPLATES_MANAGE)
  @ApiOperation({ summary: 'Название, архив, отметка «форма утверждена»' })
  async update(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTemplateDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.templates.update(await this.ctx(req), user, id, dto, client);
  }

  @Post('document-templates/:id/stamp')
  @RequirePermissions(PERMISSIONS.TEMPLATES_STAMP)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Загрузить изображение печати (новая версия шаблона)' })
  async stamp(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: UploadedFileLike | undefined,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.templates.uploadStamp(await this.ctx(req), user, id, file, client);
  }

  @Post('documents/preview')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.DOCUMENTS_GENERATE)
  @ApiOperation({ summary: 'Предпросмотр: текст с подставленными данными (сервер)' })
  async preview(
    @Req() req: Request,
    @Body() dto: GenerateDocumentDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.templates.preview(await this.ctx(req), user, dto);
  }

  @Post('documents/generate')
  @RequirePermissions(PERMISSIONS.DOCUMENTS_GENERATE)
  @ApiOperation({
    summary: 'Сформировать PDF по текущей версии шаблона; докладная передаётся адресату задачей',
  })
  async generate(
    @Req() req: Request,
    @Body() dto: GenerateDocumentDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.templates.generate(await this.ctx(req), user, dto, client);
  }

  @Get('children/:id/generated-documents')
  @RequirePermissions(PERMISSIONS.CHILDREN_READ)
  @ApiOperation({ summary: 'Журнал сформированных документов ребёнка' })
  async listForChild(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.templates.listForChild(await this.ctx(req), id);
  }

  @Post('children/:id/generated-documents/:documentId/stage')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.DOCUMENTS_GENERATE)
  @ApiOperation({
    summary:
      'Этап документа: «Готов к печати» (утверждённая форма) или «Подписан» (подтверждение сотрудника, не ЭЦП)',
  })
  async setStage(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
    @Body() dto: DocumentStageDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.templates.setStage(await this.ctx(req), user, id, documentId, dto, client);
  }

  @Get('children/:id/generated-documents/:documentId/content')
  @RequirePermissions(PERMISSIONS.CHILDREN_READ)
  @ApiOperation({ summary: 'Скачать/открыть PDF (inline — для печати средствами браузера)' })
  async download(
    @Req() req: Request,
    @Res() res: Response,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
    @Query('inline') inline?: string,
  ) {
    const file = await this.templates.download(await this.ctx(req), user, id, documentId, client);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `${inline === 'true' ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
    );
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    file.stream.pipe(res);
  }
}

@Module({
  imports: [ChildrenParentsModule, TasksModule],
  controllers: [DocumentTemplatesController],
  providers: [DocumentTemplatesService],
  exports: [DocumentTemplatesService],
})
export class DocumentTemplatesModule {}
