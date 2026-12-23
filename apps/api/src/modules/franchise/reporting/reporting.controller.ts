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
} from '../../../common/http/request-context.js';
import { AccessControlService } from '../../access-control/access-control.service.js';
import { RequirePermissions } from '../../access-control/require-permissions.decorator.js';
import type { UploadedFileLike } from '../../children-parents/shared/file-validation.js';
import { RestrictedModeService } from '../restrictions/restricted-mode.service.js';
import { ReportFilesService } from './report-files.service.js';
import { ReportTypesService } from './report-types.service.js';
import {
  AcceptDto,
  CommentDto,
  OverrideCreateDto,
  OverrideRevokeDto,
  ReportCreateDto,
  ReportListQueryDto,
  ReportTypeCreateDto,
  ReportTypeUpdateDto,
  ReportUpdateDto,
  ReturnDto,
  SettingsUpdateDto,
  SummaryQueryDto,
} from './reporting.dto.js';
import { ReportingService } from './reporting.service.js';

const P = PERMISSIONS;
const upload = FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } });

/**
 * Отчётность франчайзи, сроки, ограниченный режим (ТЗ 2.5.12, 2.5.18). Guard проверяет наличие права; область
 * (организация/«Сеть») и состояние отчёта проверяются в сервисах на каждой операции.
 */
@ApiTags('franchise-reporting')
@ApiBearerAuth()
@Controller('franchise')
export class ReportingController {
  constructor(
    private readonly access: AccessControlService,
    private readonly reports: ReportingService,
    private readonly types: ReportTypesService,
    private readonly files: ReportFilesService,
    private readonly restricted: RestrictedModeService,
  ) {}

  private ctx(req: Request) {
    return this.access.getContext(req);
  }

  // ---- типы и настройки -------------------------------------------------------------------------

  @Get('report-types')
  @RequirePermissions(P.FRANCHISE_REPORTS_READ)
  async listTypes(@Req() req: Request) {
    return this.types.list(await this.ctx(req));
  }

  @Post('report-types')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions(P.FRANCHISE_REPORT_TYPES_MANAGE)
  @ApiOperation({
    summary: 'Создать тип отчёта: периодичность, срок, обязательность, комплектность',
  })
  async createType(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Body() dto: ReportTypeCreateDto,
    @Client() client: ClientInfo,
  ) {
    return this.types.create(await this.ctx(req), user, dto, client);
  }

  @Patch('report-types/:id')
  @RequirePermissions(P.FRANCHISE_REPORT_TYPES_MANAGE)
  async updateType(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReportTypeUpdateDto,
    @Client() client: ClientInfo,
  ) {
    return this.types.update(await this.ctx(req), user, id, dto, client);
  }

  @Get('report-settings')
  @RequirePermissions(P.FRANCHISE_REPORTS_READ)
  @ApiOperation({ summary: 'Сроки и SLA (по умолчанию из ТЗ 2.5.18)' })
  async getSettings(@Req() req: Request) {
    return this.types.getSettings(await this.ctx(req));
  }

  @Put('report-settings')
  @RequirePermissions(P.FRANCHISE_REPORTS_SETTINGS_MANAGE)
  @ApiOperation({
    summary: 'Изменить сроки и SLA (администратор системы); действует на новые сроки',
  })
  async updateSettings(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Body() dto: SettingsUpdateDto,
    @Client() client: ClientInfo,
  ) {
    return this.types.updateSettings(await this.ctx(req), user, dto, client);
  }

  // ---- отчёты -----------------------------------------------------------------------------------

  @Get('reports')
  @RequirePermissions(P.FRANCHISE_REPORTS_READ)
  @ApiOperation({
    summary: 'Отчёты в области пользователя (статус, просрочка — отдельным признаком)',
  })
  async list(@Req() req: Request, @Query() q: ReportListQueryDto) {
    return this.reports.list(await this.ctx(req), q);
  }

  @Get('reports/summary')
  @RequirePermissions(P.FRANCHISE_REPORTS_READ)
  @ApiOperation({
    summary: 'Блок «Отчётность в головной офис»: ближайшие сроки и последние отчёты',
  })
  async summary(@Req() req: Request, @Query() q: SummaryQueryDto) {
    return this.reports.summary(await this.ctx(req), q.organizationId);
  }

  @Post('reports')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions(P.FRANCHISE_REPORT_TYPES_MANAGE)
  @ApiOperation({
    summary: 'Создать отчёт вручную (разовый или догоняющий период), область «Сеть»',
  })
  async create(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Body() dto: ReportCreateDto,
    @Client() client: ClientInfo,
  ) {
    return this.reports.createManual(await this.ctx(req), user, dto, client);
  }

  @Get('reports/:id')
  @RequirePermissions(P.FRANCHISE_REPORTS_READ)
  async get(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.reports.get(await this.ctx(req), id);
  }

  @Patch('reports/:id')
  @RequirePermissions(P.FRANCHISE_REPORTS_SUBMIT)
  @ApiOperation({
    summary: 'Сменить ответственного за отчёт (пользователь с доступом в организации)',
  })
  async update(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReportUpdateDto,
    @Client() client: ClientInfo,
  ) {
    return this.reports.setResponsible(await this.ctx(req), user, id, dto, client);
  }

  @Post('reports/:id/files')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions(P.FRANCHISE_REPORTS_SUBMIT)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(upload)
  @ApiOperation({ summary: 'Приложить файл к отчёту (PDF/JPEG/PNG/WebP, приватное хранилище)' })
  async uploadFile(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: UploadedFileLike | undefined,
    @Client() client: ClientInfo,
  ) {
    return this.files.upload(await this.ctx(req), user, id, file, client);
  }

  @Delete('reports/:id/files/:fileId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(P.FRANCHISE_REPORTS_SUBMIT)
  async removeFile(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @Client() client: ClientInfo,
  ) {
    await this.files.remove(await this.ctx(req), user, id, fileId, client);
  }

  @Get('reports/:id/files/:fileId/download')
  @RequirePermissions(P.FRANCHISE_REPORTS_READ)
  async downloadFile(
    @Req() req: Request,
    @Res() res: Response,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @Client() client: ClientInfo,
  ) {
    const f = await this.files.download(await this.ctx(req), user, id, fileId, client);
    res.setHeader('Content-Type', f.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(f.fileName)}`,
    );
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    f.stream.pipe(res);
  }

  @Post('reports/:id/comments')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.FRANCHISE_REPORTS_READ)
  @ApiOperation({ summary: 'Комментарий к отчёту (франчайзи-сторона или головной офис)' })
  async comment(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CommentDto,
    @Client() client: ClientInfo,
  ) {
    return this.reports.comment(await this.ctx(req), user, id, dto, client);
  }

  @Post('reports/:id/submit')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.FRANCHISE_REPORTS_SUBMIT)
  @ApiOperation({
    summary: 'Отправить отчёт (и повторно после доработки); нужна комплектность файлов',
  })
  async submit(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ) {
    return this.reports.submit(await this.ctx(req), user, id, client);
  }

  @Post('reports/:id/start-review')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.FRANCHISE_REPORTS_REVIEW)
  async startReview(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ) {
    return this.reports.startReview(await this.ctx(req), user, id, client);
  }

  @Post('reports/:id/return')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.FRANCHISE_REPORTS_REVIEW)
  @ApiOperation({ summary: 'Вернуть на доработку (комментарий обязателен; срок — 2 рабочих дня)' })
  async returnReport(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReturnDto,
    @Client() client: ClientInfo,
  ) {
    return this.reports.returnForRevision(await this.ctx(req), user, id, dto, client);
  }

  @Post('reports/:id/accept')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.FRANCHISE_REPORTS_REVIEW)
  @ApiOperation({ summary: 'Принять отчёт (только головной офис, после начала проверки)' })
  async accept(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AcceptDto,
    @Client() client: ClientInfo,
  ) {
    return this.reports.accept(await this.ctx(req), user, id, dto.comment, client);
  }

  // ---- ограниченный режим -----------------------------------------------------------------------

  @Get('organizations/:id/restriction')
  @RequirePermissions(P.FRANCHISE_REPORTS_READ)
  @ApiOperation({ summary: 'Ограниченный режим организации: состояние, причины, снятия, журнал' })
  async restriction(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.restricted.view(await this.ctx(req), id);
  }

  @Post('organizations/:id/restriction/overrides')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions(P.FRANCHISE_RESTRICTIONS_MANAGE)
  @ApiOperation({ summary: 'Ручное снятие ограничения: причина и срок действия обязательны' })
  async grantOverride(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: OverrideCreateDto,
    @Client() client: ClientInfo,
  ) {
    return this.restricted.grantOverride(await this.ctx(req), user, id, dto, client);
  }

  @Post('organizations/:id/restriction/overrides/:overrideId/revoke')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.FRANCHISE_RESTRICTIONS_MANAGE)
  async revokeOverride(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('overrideId', ParseUUIDPipe) overrideId: string,
    @Body() dto: OverrideRevokeDto,
    @Client() client: ClientInfo,
  ) {
    return this.restricted.revokeOverride(
      await this.ctx(req),
      user,
      id,
      overrideId,
      dto.reason,
      client,
    );
  }
}
