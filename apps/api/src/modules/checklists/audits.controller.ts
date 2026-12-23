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
} from '../../common/http/request-context.js';
import { AccessControlService } from '../access-control/access-control.service.js';
import { RequirePermissions } from '../access-control/require-permissions.decorator.js';
import type { UploadedFileLike } from '../children-parents/shared/file-validation.js';
import {
  AnswerDto,
  AuditAssignmentCreateDto,
  AuditAssignmentListQueryDto,
  AuditCompleteDto,
  AuditMethodologyCreateDto,
  CancelDto,
  FileUploadDto,
  FindingCreateDto,
  FindingListQueryDto,
  FindingStatusDto,
  FindingUpdateDto,
  RunCreateDto,
  RunListQueryDto,
  SummaryQueryDto,
} from './checklists.dto.js';
import { AuditAssignmentsService } from './audit-assignments.service.js';
import { AuditMethodologyService } from './audit-methodology.service.js';
import { FindingsService } from './findings.service.js';
import { RunFilesService } from './run-files.service.js';
import { RunsService } from './runs.service.js';
import { SummaryService } from './summary.service.js';

const P = PERMISSIONS;
const upload = FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } });

/**
 * Аудиты стандартов (ТЗ 2.5.11, 2.5.12): прохождение чек-листа назначения AUDIT на филиале, замечания с
 * серьёзностью, подтверждающие файлы и задачи на исправление. Рейтинг не вычисляется — только факты (Q-FR-11).
 * Франчайзи видит аудиты своих организаций/филиалов (по `audits.read` в своей области); сводка по сети — область «Сеть».
 */
@ApiTags('audits')
@ApiBearerAuth()
@Controller('audits')
export class AuditsController {
  constructor(
    private readonly access: AccessControlService,
    private readonly runs: RunsService,
    private readonly files: RunFilesService,
    private readonly findings: FindingsService,
    private readonly summary: SummaryService,
    private readonly assignments: AuditAssignmentsService,
    private readonly methodologies: AuditMethodologyService,
  ) {}

  private ctx(req: Request) {
    return this.access.getContext(req);
  }

  @Get('summary')
  @RequirePermissions(P.AUDITS_READ)
  @ApiOperation({
    summary:
      'Результаты аудитов по организациям и филиалам: число аудитов, нарушения по серьёзности, открытые критические. Только факты',
  })
  async summaryGet(@Req() req: Request, @Query() q: SummaryQueryDto) {
    return this.summary.audits(await this.ctx(req), q);
  }

  @Get('findings')
  @RequirePermissions(P.AUDITS_READ)
  @ApiOperation({
    summary: 'Реестр нарушений (фильтры: серьёзность, статус, организация, филиал, период)',
  })
  async listFindings(@Req() req: Request, @Query() q: FindingListQueryDto) {
    return this.findings.list(await this.ctx(req), q);
  }

  @Patch('findings/:findingId/status')
  @RequirePermissions(P.AUDITS_MANAGE)
  @ApiOperation({ summary: 'Статус исправления нарушения (после завершения аудита)' })
  async setFindingStatus(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('findingId', ParseUUIDPipe) findingId: string,
    @Body() dto: FindingStatusDto,
    @Client() client: ClientInfo,
  ) {
    return this.findings.setStatus(await this.ctx(req), user, findingId, dto, client);
  }

  // ---- назначение проверок со сроком и аудитором (ТЗ 2.5.11); маршруты ДО `:id` ------------------------

  @Get('assignments')
  @RequirePermissions(P.AUDITS_READ)
  @ApiOperation({
    summary: 'Назначенные проверки: срок, аудитор, статус; просроченные — признак overdue и фильтр',
  })
  async listAssignments(@Req() req: Request, @Query() q: AuditAssignmentListQueryDto) {
    return this.assignments.list(await this.ctx(req), q);
  }

  @Post('assignments')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions(P.AUDITS_MANAGE)
  @ApiOperation({
    summary: 'Назначить аудит по шаблону организации/филиалу со сроком и аудитором (идемпотентно)',
  })
  async createAssignment(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Body() dto: AuditAssignmentCreateDto,
    @Client() client: ClientInfo,
  ) {
    return this.assignments.create(await this.ctx(req), user, dto, client);
  }

  @Delete('assignments/:assignmentId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(P.AUDITS_MANAGE)
  async revokeAssignment(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('assignmentId', ParseUUIDPipe) assignmentId: string,
    @Client() client: ClientInfo,
  ) {
    await this.assignments.revoke(await this.ctx(req), user, assignmentId, client);
  }

  // ---- методика аудит-рейтинга (ТЗ 2.5.11; Q-FR-11) ------------------------------------------------

  @Get('rating-methodologies')
  @RequirePermissions(P.AUDITS_READ)
  @ApiOperation({ summary: 'Версии методики аудит-рейтинга (по умолчанию методики нет)' })
  async listMethodologies(@Req() req: Request) {
    return this.methodologies.list(await this.ctx(req));
  }

  @Post('rating-methodologies')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions(P.AUDITS_MANAGE)
  @ApiOperation({ summary: 'Создать новую версию методики (не утверждена; только «Сеть»)' })
  async createMethodology(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Body() dto: AuditMethodologyCreateDto,
    @Client() client: ClientInfo,
  ) {
    return this.methodologies.create(await this.ctx(req), user, dto, client);
  }

  @Post('rating-methodologies/:methodologyId/approve')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.AUDITS_MANAGE)
  @ApiOperation({
    summary: 'Утвердить версию методики: рейтинг начинает считаться по ней (только «Сеть»)',
  })
  async approveMethodology(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('methodologyId', ParseUUIDPipe) methodologyId: string,
    @Client() client: ClientInfo,
  ) {
    return this.methodologies.approve(await this.ctx(req), user, methodologyId, client);
  }

  @Get()
  @ApiOperation({ summary: 'Аудиты в области пользователя' })
  async list(@Req() req: Request, @CurrentUser() user: RequestUser, @Query() q: RunListQueryDto) {
    return this.runs.list(await this.ctx(req), user, 'AUDIT', q);
  }

  @Post()
  @RequirePermissions(P.AUDITS_CONDUCT)
  @ApiOperation({
    summary: 'Начать аудит филиала по шаблону аудита; аудитор — текущий пользователь',
  })
  async start(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Body() dto: RunCreateDto,
    @Client() client: ClientInfo,
  ) {
    return this.runs.start(await this.ctx(req), user, 'AUDIT', dto, client);
  }

  @Get(':id')
  async get(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.runs.get(await this.ctx(req), user, id, 'AUDIT');
  }

  @Put(':id/answers/:itemId')
  @RequirePermissions(P.AUDITS_CONDUCT)
  async setAnswer(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body() dto: AnswerDto,
    @Client() client: ClientInfo,
  ) {
    return this.runs.setAnswer(await this.ctx(req), user, 'AUDIT', id, itemId, dto, client);
  }

  @Post(':id/files')
  @RequirePermissions(P.AUDITS_CONDUCT)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(upload)
  async uploadFile(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: UploadedFileLike | undefined,
    @Body() dto: FileUploadDto,
    @Client() client: ClientInfo,
  ) {
    return this.files.upload(await this.ctx(req), user, 'AUDIT', id, file, dto, client);
  }

  @Delete(':id/files/:fileId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(P.AUDITS_CONDUCT)
  async removeFile(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @Client() client: ClientInfo,
  ) {
    await this.files.remove(await this.ctx(req), user, 'AUDIT', id, fileId, client);
  }

  @Get(':id/files/:fileId/download')
  @RequirePermissions(P.AUDITS_READ)
  async downloadFile(
    @Req() req: Request,
    @Res() res: Response,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @Client() client: ClientInfo,
  ) {
    const f = await this.files.download(await this.ctx(req), user, 'AUDIT', id, fileId, client);
    res.setHeader('Content-Type', f.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(f.fileName)}`,
    );
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    f.stream.pipe(res);
  }

  @Post(':id/findings')
  @RequirePermissions(P.AUDITS_CONDUCT)
  @ApiOperation({ summary: 'Зафиксировать замечание/нарушение (серьёзность, в т.ч. CRITICAL)' })
  async createFinding(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: FindingCreateDto,
    @Client() client: ClientInfo,
  ) {
    return this.findings.create(await this.ctx(req), user, id, dto, client);
  }

  @Patch(':id/findings/:findingId')
  @RequirePermissions(P.AUDITS_CONDUCT)
  async updateFinding(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('findingId', ParseUUIDPipe) findingId: string,
    @Body() dto: FindingUpdateDto,
    @Client() client: ClientInfo,
  ) {
    await this.findings.update(await this.ctx(req), user, id, findingId, dto, client);
  }

  @Delete(':id/findings/:findingId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(P.AUDITS_CONDUCT)
  async removeFinding(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('findingId', ParseUUIDPipe) findingId: string,
    @Client() client: ClientInfo,
  ) {
    await this.findings.remove(await this.ctx(req), user, id, findingId, client);
  }

  @Post(':id/complete')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.AUDITS_CONDUCT)
  @ApiOperation({
    summary:
      'Завершить аудит: обязательные пункты заполнены, у каждого «не соответствует» есть замечание; для замечаний создаются задачи на исправление (общий механизм «Задачи»); в теле можно указать исполнителя и срок по каждому замечанию (corrections)',
  })
  async complete(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AuditCompleteDto,
    @Client() client: ClientInfo,
  ) {
    return this.runs.complete(await this.ctx(req), user, 'AUDIT', id, client, dto.corrections);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.AUDITS_CONDUCT)
  async cancel(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelDto,
    @Client() client: ClientInfo,
  ) {
    return this.runs.cancel(await this.ctx(req), user, 'AUDIT', id, dto.reason, client);
  }
}
