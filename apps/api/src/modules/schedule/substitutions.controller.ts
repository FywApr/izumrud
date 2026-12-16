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
  CancelSubstitutionDto,
  CreateSubstitutionDto,
  SubstitutionListQueryDto,
} from './substitutions.dto.js';
import { SubstitutionsService } from './substitutions.service.js';

/** Замены тренеров с двойным подтверждением (ТЗ 2.3.5). Область данных проверяется в сервисе. */
@ApiTags('schedule')
@ApiBearerAuth()
@Controller('schedule')
export class SubstitutionsController {
  constructor(
    private readonly substitutions: SubstitutionsService,
    private readonly access: AccessControlService,
  ) {}

  private ctx(req: Request) {
    return this.access.getContext(req);
  }

  @Post('lessons/:id/substitution')
  @RequirePermissions(PERMISSIONS.SCHEDULE_SUBSTITUTIONS_MANAGE)
  @ApiOperation({ summary: 'Назначить замену тренера на занятие (ТЗ 2.3.5)' })
  async create(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateSubstitutionDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.substitutions.create(await this.ctx(req), user, id, dto, client);
  }

  @Get('substitutions')
  @ApiOperation({ summary: 'Список замен с фильтрами (свои — для тренера)' })
  async list(@Req() req: Request, @Query() q: SubstitutionListQueryDto) {
    return this.substitutions.list(await this.ctx(req), q);
  }

  @Get('substitutions/:id')
  @ApiOperation({ summary: 'Замена с историей' })
  async get(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.substitutions.get(await this.ctx(req), id);
  }

  @Post('substitutions/:id/confirm-substitute')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.SCHEDULE_SUBSTITUTIONS_CONFIRM_OWN)
  @ApiOperation({ summary: 'Подтверждение замещающим тренером (только свои замены)' })
  async confirmSubstitute(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.substitutions.confirmAsSubstitute(await this.ctx(req), user, id, client);
  }

  @Post('substitutions/:id/confirm-methodist')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.SCHEDULE_SUBSTITUTIONS_APPROVE)
  @ApiOperation({ summary: 'Подтверждение методистом' })
  async confirmMethodist(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.substitutions.confirmAsMethodist(await this.ctx(req), user, id, client);
  }

  @Post('substitutions/:id/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.SCHEDULE_SUBSTITUTIONS_MANAGE)
  @ApiOperation({ summary: 'Отмена замены с причиной (до подтверждения)' })
  async cancel(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelSubstitutionDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.substitutions.cancel(await this.ctx(req), user, id, dto, client);
  }
}
