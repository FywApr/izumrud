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
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@izumrud/shared';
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
import { sendDownload } from '../library/library.controller.js';
import { AcademySummaryService } from './academy-summary.service.js';
import {
  AssignDto,
  AssignmentListQueryDto,
  AttemptSubmitDto,
  AttestationCreateDto,
  AttestationListQueryDto,
  CertificateListQueryDto,
  CourseCreateDto,
  CourseListQueryDto,
  CourseUpdateDto,
  SummaryQueryDto,
} from './academy.dto.js';
import { AssignmentsService } from './assignments.service.js';
import { AttestationsService } from './attestations.service.js';
import { CertificatesService } from './certificates.service.js';
import { CoursesService } from './courses.service.js';

const P = PERMISSIONS;

/** Академия (ТЗ 2.5.6, 2.5.12; ADR-072): курсы, назначения, прохождение, тесты, сертификаты, аттестация, сводка. */
@ApiTags('academy')
@ApiBearerAuth()
@Controller('academy')
export class AcademyController {
  constructor(
    private readonly access: AccessControlService,
    private readonly courses: CoursesService,
    private readonly assignments: AssignmentsService,
    private readonly certificates: CertificatesService,
    private readonly attestations: AttestationsService,
    private readonly summary: AcademySummaryService,
  ) {}

  private ctx(req: Request) {
    return this.access.getContext(req);
  }

  // ------------------------------------------------------------------ курсы

  @Get('courses')
  @RequirePermissions(P.ACADEMY_READ)
  async listCourses(@Req() req: Request, @Query() q: CourseListQueryDto) {
    return this.courses.list(await this.ctx(req), q);
  }

  @Post('courses')
  @RequirePermissions(P.ACADEMY_MANAGE)
  @ApiOperation({
    summary:
      'Создать курс (DRAFT): материалы по порядку и необязательный тест; сетевой — только «Сеть»',
  })
  async createCourse(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Body() dto: CourseCreateDto,
    @Client() client: ClientInfo,
  ) {
    return this.courses.create(await this.ctx(req), user, dto, client);
  }

  @Get('courses/:id')
  @RequirePermissions(P.ACADEMY_READ)
  async getCourse(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.courses.get(await this.ctx(req), id);
  }

  @Patch('courses/:id')
  @RequirePermissions(P.ACADEMY_MANAGE)
  @ApiOperation({
    summary: 'Изменить курс — только DRAFT (опубликованный неизменяем: используйте копию)',
  })
  async updateCourse(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CourseUpdateDto,
    @Client() client: ClientInfo,
  ) {
    return this.courses.update(await this.ctx(req), user, id, dto, client);
  }

  @Post('courses/:id/publish')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.ACADEMY_MANAGE)
  async publishCourse(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ) {
    return this.courses.publish(await this.ctx(req), user, id, client);
  }

  @Post('courses/:id/archive')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.ACADEMY_MANAGE)
  async archiveCourse(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ) {
    return this.courses.archive(await this.ctx(req), user, id, client);
  }

  @Post('courses/:id/copy')
  @RequirePermissions(P.ACADEMY_MANAGE)
  async copyCourse(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ) {
    return this.courses.copy(await this.ctx(req), user, id, client);
  }

  // ------------------------------------------------------------------ назначения

  @Post('assignments')
  @RequirePermissions(P.ACADEMY_ASSIGN)
  @ApiOperation({
    summary:
      'Назначить курс: по сотрудникам, роли, филиалу или организации (повторное назначение пропускается)',
  })
  async assign(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Body() dto: AssignDto,
    @Client() client: ClientInfo,
  ) {
    return this.assignments.assign(await this.ctx(req), user, dto, client);
  }

  @Get('assignments')
  @RequirePermissions(P.ACADEMY_ASSIGN)
  async listAssignments(@Req() req: Request, @Query() q: AssignmentListQueryDto) {
    return this.assignments.list(await this.ctx(req), q);
  }

  @Post('assignments/:id/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.ACADEMY_ASSIGN)
  async cancelAssignment(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ) {
    return this.assignments.cancel(await this.ctx(req), user, id, client);
  }

  // ------------------------------------------------------------------ обучающийся

  @Get('my/assignments')
  @RequirePermissions(P.ACADEMY_READ)
  @ApiOperation({ summary: 'Мои назначения (пользователь, связанный с сотрудником)' })
  async myAssignments(@CurrentUser() user: RequestUser) {
    return this.assignments.myList(user);
  }

  @Get('my/assignments/:id')
  @RequirePermissions(P.ACADEMY_READ)
  async myAssignment(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.assignments.myDetail(user, id);
  }

  @Post('my/assignments/:id/items/:itemId/complete')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.ACADEMY_READ)
  @ApiOperation({
    summary:
      'Отметить материал курса изученным (идемпотентно); может завершить курс и выдать сертификат',
  })
  async completeItem(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Client() client: ClientInfo,
  ) {
    return this.assignments.completeItem(user, id, itemId, client);
  }

  @Get('my/assignments/:id/items/:itemId/download')
  @RequirePermissions(P.ACADEMY_READ)
  async downloadItem(
    @Res() res: Response,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
  ) {
    sendDownload(res, await this.assignments.downloadItem(user, id, itemId));
  }

  @Post('my/assignments/:id/test/attempts')
  @RequirePermissions(P.ACADEMY_READ)
  @ApiOperation({
    summary: 'Сдать попытку теста: оценка на сервере; «сдал/не сдал» только при заданном пороге',
  })
  async submitAttempt(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AttemptSubmitDto,
    @Client() client: ClientInfo,
  ) {
    return this.assignments.submitAttempt(user, id, dto, client);
  }

  @Get('my/certificates')
  @RequirePermissions(P.ACADEMY_READ)
  async myCertificates(@CurrentUser() user: RequestUser) {
    return this.certificates.mine(user);
  }

  @Get('my/attestations')
  @RequirePermissions(P.ACADEMY_READ)
  async myAttestations(@CurrentUser() user: RequestUser) {
    return this.attestations.mine(user);
  }

  // ------------------------------------------------------------------ сертификаты, аттестация, сводка

  @Get('certificates')
  @RequirePermissions(P.ACADEMY_ASSIGN)
  async listCertificates(@Req() req: Request, @Query() q: CertificateListQueryDto) {
    return this.certificates.list(await this.ctx(req), q);
  }

  @Get('certificates/:id/download')
  @RequirePermissions(P.ACADEMY_READ)
  @ApiOperation({
    summary: 'PDF внутреннего сертификата (владелец или уполномоченный в области организации)',
  })
  async downloadCertificate(
    @Req() req: Request,
    @Res() res: Response,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const f = await this.certificates.pdf(await this.ctx(req), user, id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(f.fileName)}`,
    );
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(f.buffer);
  }

  @Post('attestations')
  @RequirePermissions(P.ACADEMY_ATTEST)
  @ApiOperation({
    summary: 'Записать результат аттестации вручную (только область «Сеть»; запись неизменяема)',
  })
  async createAttestation(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Body() dto: AttestationCreateDto,
    @Client() client: ClientInfo,
  ) {
    return this.attestations.create(await this.ctx(req), user, dto, client);
  }

  @Get('attestations')
  @RequirePermissions(P.ACADEMY_READ)
  async listAttestations(@Req() req: Request, @Query() q: AttestationListQueryDto) {
    const ctx = await this.ctx(req);
    if (!ctx.has(P.ACADEMY_ASSIGN) && !ctx.has(P.ACADEMY_ATTEST)) throw AppException.forbidden();
    return this.attestations.list(ctx, q);
  }

  @Get('summary')
  @RequirePermissions(P.ACADEMY_READ)
  @ApiOperation({
    summary: 'Сводка выполнения обучения по организациям и филиалам (факты, без процентов)',
  })
  async summaryReport(@Req() req: Request, @Query() q: SummaryQueryDto) {
    return this.summary.summary(await this.ctx(req), q);
  }
}
