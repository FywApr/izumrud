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
  OrganizationListQueryDto,
  PackageAssignDto,
  PackageReassignDto,
  PackageCreateDto,
  PackageUpdateDto,
  PackageVersionCreateDto,
  ProfileUpdateDto,
  RegistrationApproveDto,
  RegistrationDocumentBodyDto,
  RegistrationListQueryDto,
  RegistrationRejectDto,
  RegistrationUpdateDto,
  StatusChangeDto,
} from './franchise.dto.js';
import { FranchiseOrganizationsService } from './organizations/franchise-organizations.service.js';
import { PackagesService } from './packages/packages.service.js';
import { RegistrationDocumentsService } from './registrations/registration-documents.service.js';
import { RegistrationsService } from './registrations/registrations.service.js';

const P = PERMISSIONS;
const upload = FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } });

/**
 * Ядро франчайзинга (ТЗ 2.5.9, 2.5.13). Guard проверяет наличие права; область (сеть/организация) и
 * состояние заявки проверяются в сервисах на каждой операции.
 */
@ApiTags('franchise')
@ApiBearerAuth()
@Controller('franchise')
export class FranchiseController {
  constructor(
    private readonly access: AccessControlService,
    private readonly registrations: RegistrationsService,
    private readonly documents: RegistrationDocumentsService,
    private readonly organizations: FranchiseOrganizationsService,
    private readonly packages: PackagesService,
  ) {}

  private ctx(req: Request) {
    return this.access.getContext(req);
  }

  // ---- заявки ---------------------------------------------------------------------------------

  @Post('applications')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions(P.FRANCHISE_REGISTRATIONS_MANAGE)
  @ApiOperation({
    summary: 'Создать черновик заявки на подключение франчайзи (можно сразу с шагами)',
  })
  async createApplication(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Body() dto: RegistrationUpdateDto,
    @Client() client: ClientInfo,
  ) {
    return this.registrations.create(await this.ctx(req), user, dto, client);
  }

  @Get('applications')
  @RequirePermissions(P.FRANCHISE_REGISTRATIONS_READ)
  @ApiOperation({ summary: 'Реестр заявок (область «Сеть»)' })
  async listApplications(@Req() req: Request, @Query() q: RegistrationListQueryDto) {
    return this.registrations.list(await this.ctx(req), q);
  }

  @Get('applications/:id')
  @RequirePermissions(P.FRANCHISE_REGISTRATIONS_READ)
  async getApplication(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.registrations.get(await this.ctx(req), id);
  }

  @Patch('applications/:id')
  @RequirePermissions(P.FRANCHISE_REGISTRATIONS_MANAGE)
  @ApiOperation({ summary: 'Заполнить шаги черновика (передаются только изменяемые разделы)' })
  async updateApplication(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RegistrationUpdateDto,
    @Client() client: ClientInfo,
  ) {
    return this.registrations.update(await this.ctx(req), user, id, dto, client);
  }

  @Post('applications/:id/submit')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.FRANCHISE_REGISTRATIONS_MANAGE)
  @ApiOperation({ summary: 'Отправить заявку на проверку (все шаги заполнены)' })
  async submit(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ) {
    return this.registrations.submit(await this.ctx(req), user, id, client);
  }

  @Post('applications/:id/start-review')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.FRANCHISE_REGISTRATIONS_REVIEW)
  @ApiOperation({ summary: 'Взять заявку на проверку документов' })
  async startReview(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ) {
    return this.registrations.startReview(await this.ctx(req), user, id, client);
  }

  @Post('applications/:id/approve')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.FRANCHISE_APPROVE)
  @ApiOperation({
    summary: 'Подтвердить заявку: создаёт организацию FRANCHISE, филиалы и назначение пакета',
  })
  async approve(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RegistrationApproveDto,
    @Client() client: ClientInfo,
  ) {
    return this.registrations.approve(await this.ctx(req), user, id, dto, client);
  }

  @Post('applications/:id/reject')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.FRANCHISE_APPROVE)
  @ApiOperation({ summary: 'Отклонить заявку (причина обязательна)' })
  async reject(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RegistrationRejectDto,
    @Client() client: ClientInfo,
  ) {
    return this.registrations.reject(await this.ctx(req), user, id, dto, client);
  }

  @Get('applications/:id/documents')
  @RequirePermissions(P.FRANCHISE_REGISTRATIONS_READ)
  async listDocuments(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.documents.list(await this.ctx(req), id);
  }

  @Post('applications/:id/documents')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions(P.FRANCHISE_REGISTRATIONS_MANAGE)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(upload)
  @ApiOperation({
    summary: 'Загрузить документ для проверки (PDF/JPEG/PNG/WebP, приватное хранилище)',
  })
  async uploadDocument(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RegistrationDocumentBodyDto,
    @UploadedFile() file: UploadedFileLike | undefined,
    @Client() client: ClientInfo,
  ) {
    return this.documents.upload(await this.ctx(req), user, id, body.kind, file, client);
  }

  @Delete('applications/:id/documents/:documentId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(P.FRANCHISE_REGISTRATIONS_MANAGE)
  async removeDocument(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
    @Client() client: ClientInfo,
  ) {
    await this.documents.remove(await this.ctx(req), user, id, documentId, client);
  }

  @Get('applications/:id/documents/:documentId/download')
  @RequirePermissions(P.FRANCHISE_REGISTRATIONS_READ)
  async downloadDocument(
    @Req() req: Request,
    @Res() res: Response,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
    @Client() client: ClientInfo,
  ) {
    const f = await this.documents.download(await this.ctx(req), user, id, documentId, client);
    res.setHeader('Content-Type', f.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(f.fileName)}`,
    );
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    f.stream.pipe(res);
  }

  // ---- организации-франчайзи ------------------------------------------------------------------

  @Get('organizations')
  @RequirePermissions(P.FRANCHISE_READ)
  @ApiOperation({ summary: 'Франчайзи в области пользователя (сеть — все; иначе только свои)' })
  async listOrganizations(@Req() req: Request, @Query() q: OrganizationListQueryDto) {
    return this.organizations.list(await this.ctx(req), q);
  }

  @Get('organizations/:id')
  @RequirePermissions(P.FRANCHISE_READ)
  async getOrganization(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.organizations.get(await this.ctx(req), id);
  }

  @Patch('organizations/:id')
  @RequirePermissions(P.FRANCHISE_PROFILE_MANAGE)
  @ApiOperation({
    summary: 'Редактировать карточку франчайзи (юр. данные, договор, ответственный)',
  })
  async updateOrganization(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ProfileUpdateDto,
    @Client() client: ClientInfo,
  ) {
    return this.organizations.update(await this.ctx(req), user, id, dto, client);
  }

  @Post('organizations/:id/logo')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.FRANCHISE_PROFILE_MANAGE)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(upload)
  @ApiOperation({ summary: 'Загрузить логотип франчайзи (JPEG/PNG/WebP, приватное хранилище)' })
  async uploadLogo(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: UploadedFileLike | undefined,
    @Client() client: ClientInfo,
  ) {
    return this.organizations.uploadLogo(await this.ctx(req), user, id, file, client);
  }

  @Get('organizations/:id/logo')
  @RequirePermissions(P.FRANCHISE_READ)
  @ApiOperation({ summary: 'Логотип франчайзи (приватная отдача через API)' })
  async downloadLogo(
    @Req() req: Request,
    @Res() res: Response,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const f = await this.organizations.downloadLogo(await this.ctx(req), id);
    res.setHeader('Content-Type', f.contentType);
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Cache-Control', 'private, no-cache');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    f.stream.pipe(res);
  }

  @Get('organizations/:id/responsible-candidates')
  @ApiOperation({
    summary:
      'Кандидаты на ответственного/исполнителя (пользователи с действующим доступом в организации; только id и имя). Нужно любое из: franchise.profile.manage, franchise.launch.manage, franchise.reports.submit — в области этой организации',
  })
  async responsibleCandidates(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.organizations.responsibleCandidates(await this.ctx(req), id);
  }

  @Post('organizations/:id/status')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.FRANCHISE_STATUS_MANAGE)
  @ApiOperation({ summary: 'Сменить статус Активен/Приостановлен/Архив (причина обязательна)' })
  async changeStatus(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: StatusChangeDto,
    @Client() client: ClientInfo,
  ) {
    return this.organizations.changeStatus(await this.ctx(req), user, id, dto, client);
  }

  @Get('organizations/:id/status-history')
  @RequirePermissions(P.FRANCHISE_READ)
  async statusHistory(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.organizations.statusHistory(await this.ctx(req), id);
  }

  @Get('organizations/:id/package')
  @RequirePermissions(P.FRANCHISE_READ)
  @ApiOperation({ summary: 'Действующий пакет организации и история назначений' })
  async organizationPackage(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.packages.organizationPackage(await this.ctx(req), id);
  }

  @Put('organizations/:id/package')
  @RequirePermissions(P.FRANCHISE_PACKAGES_MANAGE)
  @ApiOperation({
    summary: 'Назначить версию пакета организации (действует сразу, история сохраняется)',
  })
  async assignPackage(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PackageAssignDto,
    @Client() client: ClientInfo,
  ) {
    return this.packages.assign(await this.ctx(req), user, id, dto, client);
  }

  // ---- пакеты ----------------------------------------------------------------------------------

  @Get('feature-catalog')
  @RequirePermissions(P.FRANCHISE_READ)
  @ApiOperation({ summary: 'Каталог функций пакета' })
  featureCatalog() {
    return this.packages.featureCatalog();
  }

  @Get('packages')
  @RequirePermissions(P.FRANCHISE_READ)
  @ApiOperation({ summary: 'Пакеты франшизы (область «Сеть»)' })
  async listPackages(@Req() req: Request) {
    return this.packages.list(await this.ctx(req));
  }

  @Post('packages')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions(P.FRANCHISE_PACKAGES_MANAGE)
  async createPackage(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Body() dto: PackageCreateDto,
    @Client() client: ClientInfo,
  ) {
    return this.packages.create(await this.ctx(req), user, dto, client);
  }

  @Patch('packages/:id')
  @RequirePermissions(P.FRANCHISE_PACKAGES_MANAGE)
  async updatePackage(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PackageUpdateDto,
    @Client() client: ClientInfo,
  ) {
    return this.packages.update(await this.ctx(req), user, id, dto, client);
  }

  @Post('packages/:id/reassign-versions')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.FRANCHISE_PACKAGES_MANAGE)
  @ApiOperation({
    summary:
      'Массовый перевод организаций с версии N на новую версию того же пакета (явная операция, аудит по каждой организации)',
  })
  async reassignVersions(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PackageReassignDto,
    @Client() client: ClientInfo,
  ) {
    return this.packages.reassignVersions(await this.ctx(req), user, id, dto, client);
  }

  @Get('packages/:id/versions')
  @RequirePermissions(P.FRANCHISE_READ)
  async versions(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.packages.versions(await this.ctx(req), id);
  }

  @Post('packages/:id/versions')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions(P.FRANCHISE_PACKAGES_MANAGE)
  @ApiOperation({
    summary:
      'Новая неизменяемая версия пакета: функции и параметры роялти (ставок по умолчанию нет)',
  })
  async createVersion(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PackageVersionCreateDto,
    @Client() client: ClientInfo,
  ) {
    return this.packages.createVersion(await this.ctx(req), user, id, dto, client);
  }
}
