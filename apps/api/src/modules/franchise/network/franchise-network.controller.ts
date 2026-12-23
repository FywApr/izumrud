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
import { AppException } from '../../../common/errors/app.exception.js';
import { AccessControlService } from '../../access-control/access-control.service.js';
import { RequirePermissions } from '../../access-control/require-permissions.decorator.js';
import type { AccessContext } from '../../access-control/access-context.js';
import type { UploadedFileLike } from '../../children-parents/shared/file-validation.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { assertNetworkScope } from '../franchise-scope.js';
import { AppealsService } from './appeals.service.js';
import { FranchiseAttachmentsService } from './franchise-attachments.service.js';
import { ProfileDocumentsService } from './profile-documents.service.js';
import { FranchiseOverviewService } from './franchise-overview.service.js';
import { NetworkOverviewQueryDto, OverviewQueryDto } from './network.dto.js';
import { NetworkOverviewService } from './network-overview.service.js';
import {
  AppealCreateDto,
  AppealListQueryDto,
  AppealMessageDto,
  RecommendationCreateDto,
  RecommendationListQueryDto,
  RecommendationRespondDto,
  RecommendationWithdrawDto,
} from './recommendations.dto.js';
import { RecommendationsService } from './recommendations.service.js';

const P = PERMISSIONS;
const upload = FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } });

function send(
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
 * Контроль сети, обзор карточки, рекомендации ГО, обращения и «Территория» (ТЗ 2.5.10–2.5.13; ADR-075, ADR-076).
 * Guard проверяет наличие права; область (организация/«Сеть») — в сервисах на каждой операции.
 */
@ApiTags('franchise-network')
@ApiBearerAuth()
@Controller('franchise')
export class FranchiseNetworkController {
  constructor(
    private readonly access: AccessControlService,
    private readonly prisma: PrismaService,
    private readonly network: NetworkOverviewService,
    private readonly overview: FranchiseOverviewService,
    private readonly recs: RecommendationsService,
    private readonly appeals: AppealsService,
    private readonly files: FranchiseAttachmentsService,
    private readonly profileDocs: ProfileDocumentsService,
  ) {}

  private ctx(req: Request): Promise<AccessContext> {
    return this.access.getContext(req);
  }

  // ---- контроль сети ----------------------------------------------------------------------------

  @Get('network/overview')
  @RequirePermissions(P.FRANCHISE_NETWORK_READ)
  @ApiOperation({
    summary:
      'Контроль сети ГО: сравнение собственных и франчайзинговых организаций, проблемы со ссылками (только «Сеть»)',
  })
  async networkOverview(@Req() req: Request, @Query() q: NetworkOverviewQueryDto) {
    return this.network.overview(await this.ctx(req), q);
  }

  @Get('organizations/:id/overview')
  @RequirePermissions(P.FRANCHISE_OVERVIEW_READ)
  @ApiOperation({
    summary: 'Обзор карточки франчайзи: показатели, отчётность, обязательства, предупреждения',
  })
  async orgOverview(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() q: OverviewQueryDto,
  ) {
    return this.overview.overview(await this.ctx(req), id, q);
  }

  // ---- рекомендации ГО --------------------------------------------------------------------------

  @Get('recommendations')
  @RequirePermissions(P.FRANCHISE_RECOMMENDATIONS_READ)
  async listRecs(@Req() req: Request, @Query() q: RecommendationListQueryDto) {
    return this.recs.list(await this.ctx(req), q);
  }

  @Post('recommendations')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions(P.FRANCHISE_RECOMMENDATIONS_MANAGE)
  @ApiOperation({ summary: 'ГО создаёт рекомендацию франчайзи (идемпотентно по requestKey)' })
  async createRec(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Body() dto: RecommendationCreateDto,
    @Client() client: ClientInfo,
  ) {
    return this.recs.create(await this.ctx(req), user, dto, client);
  }

  @Get('recommendations/:id')
  @RequirePermissions(P.FRANCHISE_RECOMMENDATIONS_READ)
  async getRec(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.recs.get(await this.ctx(req), id);
  }

  @Post('recommendations/:id/respond')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.FRANCHISE_RECOMMENDATIONS_RESPOND)
  @ApiOperation({
    summary: 'Ответ франчайзи: Принято / Отклонено / Принято с корректировками + комментарий',
  })
  async respondRec(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RecommendationRespondDto,
    @Client() client: ClientInfo,
  ) {
    return this.recs.respond(await this.ctx(req), user, id, dto, client);
  }

  @Post('recommendations/:id/withdraw')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.FRANCHISE_RECOMMENDATIONS_MANAGE)
  async withdrawRec(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RecommendationWithdrawDto,
    @Client() client: ClientInfo,
  ) {
    return this.recs.withdraw(await this.ctx(req), user, id, dto.comment, client);
  }

  @Post('recommendations/:id/files')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions(P.FRANCHISE_RECOMMENDATIONS_MANAGE)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(upload)
  async recUpload(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: UploadedFileLike | undefined,
    @Client() client: ClientInfo,
  ) {
    const ctx = await this.ctx(req);
    assertNetworkScope(ctx, P.FRANCHISE_RECOMMENDATIONS_MANAGE);
    const r = await this.recs.load(ctx, id);
    return this.files.upload(user, this.recs.owner(r), file, client);
  }

  @Get('recommendations/:id/files/:fileId/download')
  @RequirePermissions(P.FRANCHISE_RECOMMENDATIONS_READ)
  async recDownload(
    @Req() req: Request,
    @Res() res: Response,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @Client() client: ClientInfo,
  ) {
    const r = await this.recs.load(await this.ctx(req), id);
    send(res, await this.files.download(user, this.recs.owner(r), fileId, client));
  }

  // ---- обращения --------------------------------------------------------------------------------

  @Get('appeals')
  @RequirePermissions(P.FRANCHISE_APPEALS_READ)
  async listAppeals(@Req() req: Request, @Query() q: AppealListQueryDto) {
    return this.appeals.list(await this.ctx(req), q);
  }

  @Post('appeals')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions(P.FRANCHISE_APPEALS_CREATE)
  @ApiOperation({ summary: 'Франчайзи создаёт обращение в ГО (идемпотентно по requestKey)' })
  async createAppeal(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Body() dto: AppealCreateDto,
    @Client() client: ClientInfo,
  ) {
    return this.appeals.create(await this.ctx(req), user, dto, client);
  }

  @Get('appeals/:id')
  @RequirePermissions(P.FRANCHISE_APPEALS_READ)
  async getAppeal(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.appeals.get(await this.ctx(req), id);
  }

  @Post('appeals/:id/messages')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.FRANCHISE_APPEALS_READ)
  @ApiOperation({
    summary: 'Сообщение в обращении: франчайзи (своя организация) или ГО (ответ и смена статуса)',
  })
  async appealMessage(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AppealMessageDto,
    @Client() client: ClientInfo,
  ) {
    return this.appeals.addMessage(await this.ctx(req), user, id, dto, client);
  }

  @Post('appeals/:id/files')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions(P.FRANCHISE_APPEALS_READ)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(upload)
  async appealUpload(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: UploadedFileLike | undefined,
    @Client() client: ClientInfo,
  ) {
    const a = await this.appeals.assertCanAttach(await this.ctx(req), id);
    return this.files.upload(user, this.appeals.owner(a), file, client);
  }

  @Get('appeals/:id/files/:fileId/download')
  @RequirePermissions(P.FRANCHISE_APPEALS_READ)
  async appealDownload(
    @Req() req: Request,
    @Res() res: Response,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @Client() client: ClientInfo,
  ) {
    const a = await this.appeals.load(await this.ctx(req), id);
    send(res, await this.files.download(user, this.appeals.owner(a), fileId, client));
  }

  // ---- «Территория» (ТЗ 2.5.13; Q-FR-06: только то, что в договоре) -------------------------------

  private async territoryOwner(ctx: AccessContext, organizationId: string, write: boolean) {
    if (!ctx.canAccess(P.FRANCHISE_READ, { organizationId }))
      throw ctx.has(P.FRANCHISE_READ)
        ? AppException.notFound('Франчайзи не найден')
        : AppException.forbidden();
    if (write) {
      if (!ctx.has(P.FRANCHISE_PROFILE_MANAGE)) throw AppException.forbidden();
      assertNetworkScope(ctx, P.FRANCHISE_PROFILE_MANAGE);
    }
    const profile = await this.prisma.franchiseProfile.findUnique({
      where: { organizationId },
      select: { territory: true, exclusiveZone: true },
    });
    if (!profile) throw AppException.notFound('Франчайзи не найден');
    return {
      owner: { type: 'TERRITORY' as const, id: organizationId, organizationId },
      profile,
    };
  }

  @Get('organizations/:id/territory')
  @RequirePermissions(P.FRANCHISE_READ)
  @ApiOperation({
    summary:
      'Вкладка «Территория»: произвольный текст договора, признак эксклюзивности и вложения (границы не вычисляются)',
  })
  async territory(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    const { owner, profile } = await this.territoryOwner(await this.ctx(req), id, false);
    return {
      organizationId: id,
      territory: profile.territory,
      exclusiveZone: profile.exclusiveZone,
      attachments: await this.files.list(owner),
      note: 'Состав и границы территории ТЗ не определяет: хранится только текст и документы договора',
    };
  }

  @Post('organizations/:id/territory/files')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions(P.FRANCHISE_PROFILE_MANAGE)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(upload)
  async territoryUpload(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: UploadedFileLike | undefined,
    @Client() client: ClientInfo,
  ) {
    const { owner } = await this.territoryOwner(await this.ctx(req), id, true);
    return this.files.upload(user, owner, file, client);
  }

  @Delete('organizations/:id/territory/files/:fileId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(P.FRANCHISE_PROFILE_MANAGE)
  async territoryRemove(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @Client() client: ClientInfo,
  ) {
    const { owner } = await this.territoryOwner(await this.ctx(req), id, true);
    await this.files.remove(user, owner, fileId, client);
  }

  @Get('organizations/:id/territory/files/:fileId/download')
  @RequirePermissions(P.FRANCHISE_READ)
  async territoryDownload(
    @Req() req: Request,
    @Res() res: Response,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @Client() client: ClientInfo,
  ) {
    const { owner } = await this.territoryOwner(await this.ctx(req), id, false);
    send(res, await this.files.download(user, owner, fileId, client));
  }

  // ---- документы организации после подтверждения (ТЗ 2.5.13) ---------------------------------------

  @Get('organizations/:id/documents')
  @RequirePermissions(P.FRANCHISE_READ)
  @ApiOperation({
    summary:
      'Документы организации: загруженные после подтверждения + документы заявки (только чтение)',
  })
  async profileDocuments(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.profileDocs.list(await this.ctx(req), id);
  }

  @Post('organizations/:id/documents')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions(P.FRANCHISE_PROFILE_MANAGE)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(upload)
  @ApiOperation({ summary: 'Загрузить документ организации (PDF/JPEG/PNG/WebP, приватный файл)' })
  async profileDocumentUpload(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: UploadedFileLike | undefined,
    @Client() client: ClientInfo,
  ) {
    const owner = await this.profileDocs.owner(await this.ctx(req), id, true);
    return this.files.upload(user, owner, file, client);
  }

  @Delete('organizations/:id/documents/:fileId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(P.FRANCHISE_PROFILE_MANAGE)
  async profileDocumentRemove(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @Client() client: ClientInfo,
  ) {
    const owner = await this.profileDocs.owner(await this.ctx(req), id, true);
    await this.files.remove(user, owner, fileId, client);
  }

  @Get('organizations/:id/documents/:fileId/download')
  @RequirePermissions(P.FRANCHISE_READ)
  async profileDocumentDownload(
    @Req() req: Request,
    @Res() res: Response,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @Client() client: ClientInfo,
  ) {
    const owner = await this.profileDocs.owner(await this.ctx(req), id, false);
    send(res, await this.files.download(user, owner, fileId, client));
  }

  @Get('organizations/:id/application-documents/:documentId/download')
  @RequirePermissions(P.FRANCHISE_READ)
  @ApiOperation({ summary: 'Скачать документ заявки подтверждённой организации (только чтение)' })
  async applicationDocumentDownload(
    @Req() req: Request,
    @Res() res: Response,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
    @Client() client: ClientInfo,
  ) {
    send(
      res,
      await this.profileDocs.downloadApplicationDocument(
        await this.ctx(req),
        user,
        id,
        documentId,
        client,
      ),
    );
  }
}
