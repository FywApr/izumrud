import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@izumrud/shared';
import type { Request } from 'express';
import {
  Client,
  CurrentUser,
  type ClientInfo,
  type RequestUser,
} from '../../common/http/request-context.js';
import { AccessControlService } from '../access-control/access-control.service.js';
import { RequirePermissions } from '../access-control/require-permissions.decorator.js';
import {
  StandardCreateDto,
  StandardListQueryDto,
  StandardVersionCreateDto,
} from './checklists.dto.js';
import { StandardsService } from './standards.service.js';

const P = PERMISSIONS;

/** Реестр стандартов бренда (ТЗ 2.5.12): сетевой ресурс ГО, читают все области, ведёт только «Сеть» (ADR-063). */
@ApiTags('standards')
@ApiBearerAuth()
@Controller('standards')
export class StandardsController {
  constructor(
    private readonly access: AccessControlService,
    private readonly standards: StandardsService,
  ) {}

  private ctx(req: Request) {
    return this.access.getContext(req);
  }

  @Get()
  @RequirePermissions(P.STANDARDS_READ)
  async list(@Req() req: Request, @Query() q: StandardListQueryDto) {
    return this.standards.list(await this.ctx(req), q);
  }

  @Post()
  @RequirePermissions(P.STANDARDS_MANAGE)
  @ApiOperation({ summary: 'Создать стандарт (версия 1); только область «Сеть»' })
  async create(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Body() dto: StandardCreateDto,
    @Client() client: ClientInfo,
  ) {
    return this.standards.create(await this.ctx(req), user, dto, client);
  }

  @Get(':id')
  @RequirePermissions(P.STANDARDS_READ)
  async get(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.standards.get(await this.ctx(req), id);
  }

  @Post(':id/versions')
  @RequirePermissions(P.STANDARDS_MANAGE)
  @ApiOperation({ summary: 'Опубликовать новую версию стандарта (прежние неизменяемы)' })
  async addVersion(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: StandardVersionCreateDto,
    @Client() client: ClientInfo,
  ) {
    return this.standards.addVersion(await this.ctx(req), user, id, dto, client);
  }

  @Post(':id/archive')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.STANDARDS_MANAGE)
  async archive(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ) {
    return this.standards.setArchived(await this.ctx(req), user, id, true, client);
  }

  @Post(':id/restore')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.STANDARDS_MANAGE)
  async restore(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ) {
    return this.standards.setArchived(await this.ctx(req), user, id, false, client);
  }
}
