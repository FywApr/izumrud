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
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { MAX_UPLOAD_BYTES, PERMISSIONS } from '@izumrud/shared';
import type { Request, Response } from 'express';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';
import {
  Client,
  CurrentUser,
  type ClientInfo,
  type RequestUser,
} from '../../../common/http/request-context.js';
import { AccessControlService } from '../../access-control/access-control.service.js';
import { RequirePermissions } from '../../access-control/require-permissions.decorator.js';
import type { UploadedFileLike } from '../../children-parents/shared/file-validation.js';
import {
  LaunchSettingsUpdateDto,
  LaunchStageUpdateDto,
  LaunchTaskCreateDto,
  LaunchTransitionDto,
} from './launch.dto.js';
import { LaunchService } from './launch.service.js';

const P = PERMISSIONS;
const upload = FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } });

/**
 * Путь запуска франчайзи (ТЗ 2.5.17). Guard проверяет наличие права; область организации/«Сеть» и статус этапа —
 * в сервисе на каждой операции. Чужая организация и этап — 404.
 */
@ApiTags('franchise-launch')
@ApiBearerAuth()
@Controller('franchise')
export class LaunchController {
  constructor(
    private readonly access: AccessControlService,
    private readonly launch: LaunchService,
  ) {}

  private ctx(req: Request) {
    return this.access.getContext(req);
  }

  @Get('launch/settings')
  @RequirePermissions(P.FRANCHISE_LAUNCH_MANAGE)
  @ApiOperation({
    summary: 'Сетевые настройки обязательности этапов пути запуска по умолчанию (только «Сеть»)',
  })
  async settings(@Req() req: Request) {
    return this.launch.getSettings(await this.ctx(req));
  }

  @Put('launch/settings')
  @RequirePermissions(P.FRANCHISE_LAUNCH_MANAGE)
  @ApiOperation({
    summary:
      'Изменить обязательность этапов по умолчанию (применяется при старте путей; «Запуск» всегда обязательный)',
  })
  async updateSettings(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Body() dto: LaunchSettingsUpdateDto,
    @Client() client: ClientInfo,
  ) {
    return this.launch.updateSettings(await this.ctx(req), user, dto, client);
  }

  @Get('launch')
  @RequirePermissions(P.FRANCHISE_LAUNCH_READ)
  @ApiOperation({ summary: 'Сводка путей запуска в области пользователя' })
  async overview(@Req() req: Request, @Query() q: PaginationQueryDto) {
    return this.launch.overview(await this.ctx(req), q.page, q.pageSize);
  }

  @Get('organizations/:organizationId/launch')
  @RequirePermissions(P.FRANCHISE_LAUNCH_READ)
  @ApiOperation({ summary: 'Путь запуска организации: семь этапов, статусы, доступные действия' })
  async path(@Req() req: Request, @Param('organizationId', ParseUUIDPipe) organizationId: string) {
    return this.launch.getPath(await this.ctx(req), organizationId);
  }

  @Post('organizations/:organizationId/launch')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.FRANCHISE_LAUNCH_MANAGE)
  @ApiOperation({
    summary: 'Начать путь запуска (идемпотентно); в ограниченном режиме — 409 FRANCHISE_RESTRICTED',
  })
  async start(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Client() client: ClientInfo,
  ) {
    return this.launch.start(await this.ctx(req), user, organizationId, client);
  }

  @Get('launch/stages/:id')
  @RequirePermissions(P.FRANCHISE_LAUNCH_READ)
  async stage(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.launch.getStage(await this.ctx(req), id);
  }

  @Patch('launch/stages/:id')
  @RequirePermissions(P.FRANCHISE_LAUNCH_MANAGE)
  @ApiOperation({
    summary: 'Ответственный, плановая дата; признак обязательности — только головной офис',
  })
  async update(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: LaunchStageUpdateDto,
    @Client() client: ClientInfo,
  ) {
    return this.launch.update(await this.ctx(req), user, id, dto, client);
  }

  @Post('launch/stages/:id/transition')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.FRANCHISE_LAUNCH_READ)
  @ApiOperation({
    summary:
      'Переход этапа: start, submit_review (франчайзи); agree, complete, return (только головной офис)',
  })
  async transition(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: LaunchTransitionDto,
    @Client() client: ClientInfo,
  ) {
    return this.launch.transition(await this.ctx(req), user, id, dto, client);
  }

  @Post('launch/stages/:id/tasks')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions(P.FRANCHISE_LAUNCH_MANAGE)
  @ApiOperation({ summary: 'Создать задачу этапа (общий механизм «Задачи», уровень организации)' })
  async createTask(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: LaunchTaskCreateDto,
    @Client() client: ClientInfo,
  ) {
    return this.launch.createTask(await this.ctx(req), user, id, dto, client);
  }

  @Post('launch/stages/:id/files')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions(P.FRANCHISE_LAUNCH_MANAGE)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(upload)
  @ApiOperation({
    summary: 'Приложить подтверждающий файл (PDF/JPEG/PNG/WebP, приватное хранилище)',
  })
  async uploadFile(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: UploadedFileLike | undefined,
    @Client() client: ClientInfo,
  ) {
    return this.launch.uploadFile(await this.ctx(req), user, id, file, client);
  }

  @Get('launch/stages/:id/files/:fileId/download')
  @RequirePermissions(P.FRANCHISE_LAUNCH_READ)
  async downloadFile(
    @Req() req: Request,
    @Res() res: Response,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @Client() client: ClientInfo,
  ) {
    const f = await this.launch.downloadFile(await this.ctx(req), user, id, fileId, client);
    res.setHeader('Content-Type', f.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(f.fileName)}`,
    );
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    f.stream.pipe(res);
  }
}
