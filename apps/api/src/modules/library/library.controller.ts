import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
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
import type { UploadedFileLike } from '../children-parents/shared/file-validation.js';
import {
  CategoryCreateDto,
  CategoryListQueryDto,
  CategoryUpdateDto,
  MaterialCreateDto,
  MaterialListQueryDto,
  MaterialUpdateDto,
  VersionCreateDto,
} from './library.dto.js';
import { LibraryService } from './library.service.js';

const P = PERMISSIONS;
const upload = FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } });

export function sendDownload(
  res: Response,
  f: { stream: NodeJS.ReadableStream; contentType: string; fileName: string },
): void {
  res.setHeader('Content-Type', f.contentType);
  res.setHeader(
    'Content-Disposition',
    `attachment; filename*=UTF-8''${encodeURIComponent(f.fileName)}`,
  );
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  f.stream.pipe(res);
}

/** Единая библиотека материалов (ТЗ 2.5.6, 2.5.12; ADR-071). */
@ApiTags('library')
@ApiBearerAuth()
@Controller('library')
export class LibraryController {
  constructor(
    private readonly access: AccessControlService,
    private readonly library: LibraryService,
  ) {}

  private ctx(req: Request) {
    return this.access.getContext(req);
  }

  @Get('categories')
  @RequirePermissions(P.LIBRARY_READ)
  async categories(@Req() req: Request, @Query() q: CategoryListQueryDto) {
    return this.library.listCategories(await this.ctx(req), q);
  }

  @Post('categories')
  @RequirePermissions(P.LIBRARY_MANAGE)
  @ApiOperation({ summary: 'Создать раздел (сетевой — только область «Сеть»)' })
  async createCategory(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Body() dto: CategoryCreateDto,
    @Client() client: ClientInfo,
  ) {
    return this.library.createCategory(await this.ctx(req), user, dto, client);
  }

  @Patch('categories/:id')
  @RequirePermissions(P.LIBRARY_MANAGE)
  async updateCategory(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CategoryUpdateDto,
    @Client() client: ClientInfo,
  ) {
    return this.library.updateCategory(await this.ctx(req), user, id, dto, client);
  }

  @Post('categories/:id/archive')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.LIBRARY_MANAGE)
  async archiveCategory(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ) {
    return this.library.setCategoryArchived(await this.ctx(req), user, id, true, client);
  }

  @Post('categories/:id/restore')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.LIBRARY_MANAGE)
  async restoreCategory(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ) {
    return this.library.setCategoryArchived(await this.ctx(req), user, id, false, client);
  }

  @Get('materials')
  @RequirePermissions(P.LIBRARY_READ)
  @ApiOperation({ summary: 'Поиск и список материалов (с учётом области и аудитории)' })
  async list(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Query() q: MaterialListQueryDto,
  ) {
    return this.library.list(await this.ctx(req), user, q);
  }

  @Post('materials')
  @RequirePermissions(P.LIBRARY_MANAGE)
  @ApiOperation({ summary: 'Создать материал (без версии); затем опубликовать версию' })
  async create(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Body() dto: MaterialCreateDto,
    @Client() client: ClientInfo,
  ) {
    return this.library.create(await this.ctx(req), user, dto, client);
  }

  @Get('materials/:id')
  @RequirePermissions(P.LIBRARY_READ)
  async get(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.library.get(await this.ctx(req), user, id);
  }

  @Patch('materials/:id')
  @RequirePermissions(P.LIBRARY_MANAGE)
  async update(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MaterialUpdateDto,
    @Client() client: ClientInfo,
  ) {
    return this.library.update(await this.ctx(req), user, id, dto, client);
  }

  @Post('materials/:id/archive')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.LIBRARY_MANAGE)
  async archive(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ) {
    return this.library.setArchived(await this.ctx(req), user, id, true, client);
  }

  @Post('materials/:id/restore')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.LIBRARY_MANAGE)
  async restore(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ) {
    return this.library.setArchived(await this.ctx(req), user, id, false, client);
  }

  @Post('materials/:id/versions')
  @RequirePermissions(P.LIBRARY_MANAGE)
  @UseInterceptors(upload)
  @ApiConsumes('multipart/form-data', 'application/json')
  @ApiOperation({
    summary: 'Опубликовать новую версию: файл (PDF, изображение, MP4) либо внешняя https-ссылка',
  })
  async publishVersion(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: UploadedFileLike | undefined,
    @Body() dto: VersionCreateDto,
    @Client() client: ClientInfo,
  ) {
    return this.library.publishVersion(await this.ctx(req), user, id, file, dto, client);
  }

  @Get('materials/:id/download')
  @RequirePermissions(P.LIBRARY_READ)
  @ApiOperation({ summary: 'Скачать файл текущей версии (поток через API; публичных ссылок нет)' })
  async downloadCurrent(
    @Req() req: Request,
    @Res() res: Response,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ) {
    sendDownload(
      res,
      await this.library.download(await this.ctx(req), user, id, undefined, client),
    );
  }

  @Get('materials/:id/versions/:version/download')
  @RequirePermissions(P.LIBRARY_READ)
  async downloadVersion(
    @Req() req: Request,
    @Res() res: Response,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('version', ParseIntPipe) version: number,
    @Client() client: ClientInfo,
  ) {
    sendDownload(res, await this.library.download(await this.ctx(req), user, id, version, client));
  }
}
