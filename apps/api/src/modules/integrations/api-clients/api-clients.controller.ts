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
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@izumrud/shared';
import type { Request } from 'express';
import {
  Client,
  CurrentUser,
  type ClientInfo,
  type RequestUser,
} from '../../../common/http/request-context.js';
import { AccessControlService } from '../../access-control/access-control.service.js';
import { RequirePermissions } from '../../access-control/require-permissions.decorator.js';
import { ApiClientsQueryDto, IssueApiClientDto } from './api-clients.dto.js';
import { ApiClientsService } from './api-clients.service.js';

const P = PERMISSIONS;

/** Управление ключами внешнего API франчайзи (ТЗ 2.5.10). Токен возвращается один раз. */
@ApiTags('integrations-api-clients')
@ApiBearerAuth()
@Controller('integrations/api-clients')
export class ApiClientsController {
  constructor(
    private readonly access: AccessControlService,
    private readonly clients: ApiClientsService,
  ) {}

  @Get()
  @RequirePermissions(P.API_CLIENTS_MANAGE)
  @ApiOperation({ summary: 'Ключи организации (токены не возвращаются)' })
  async list(@Req() req: Request, @Query() q: ApiClientsQueryDto) {
    return this.clients.list(await this.access.getContext(req), q.organizationId);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions(P.API_CLIENTS_MANAGE)
  @ApiOperation({ summary: 'Выпустить ключ (токен показывается один раз)' })
  async issue(
    @Req() req: Request,
    @Body() dto: IssueApiClientDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.clients.issue(await this.access.getContext(req), user, dto, client);
  }

  @Post(':id/rotate')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.API_CLIENTS_MANAGE)
  @ApiOperation({ summary: 'Ротация: новый токен, прежний недействителен сразу' })
  async rotate(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.clients.rotate(await this.access.getContext(req), user, id, client);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.API_CLIENTS_MANAGE)
  @ApiOperation({ summary: 'Отозвать ключ (необратимо)' })
  async revoke(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.clients.revoke(await this.access.getContext(req), user, id, client);
  }
}
