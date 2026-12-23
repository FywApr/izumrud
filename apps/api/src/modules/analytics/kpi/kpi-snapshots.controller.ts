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
} from '../../../common/http/request-context.js';
import { AccessControlService } from '../../access-control/access-control.service.js';
import { RequirePermissions } from '../../access-control/require-permissions.decorator.js';
import { KpiSnapshotCreateDto, KpiSnapshotListQueryDto } from './kpi-snapshots.dto.js';
import { KpiSnapshotsService } from './kpi-snapshots.service.js';

const P = PERMISSIONS;

/** Снимки показателей периода (ТЗ 2.5.8): фиксация, список версий, просмотр. Область — организация или сеть. */
@ApiTags('analytics-snapshots')
@ApiBearerAuth()
@Controller('analytics/snapshots')
export class KpiSnapshotsController {
  constructor(
    private readonly access: AccessControlService,
    private readonly snapshots: KpiSnapshotsService,
  ) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions(P.ANALYTICS_SNAPSHOTS_MANAGE, P.ANALYTICS_KPI_READ)
  @ApiOperation({
    summary:
      'Зафиксировать KPI организации за месяц (неизменяемый снимок; повторная фиксация — новая версия; идемпотентно по requestKey). Не закрывает финансовый месяц и зарплату',
  })
  async create(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Body() dto: KpiSnapshotCreateDto,
    @Client() client: ClientInfo,
  ) {
    return this.snapshots.create(await this.access.getContext(req), user, dto, client);
  }

  @Get()
  @RequirePermissions(P.ANALYTICS_SNAPSHOTS_READ, P.ANALYTICS_KPI_READ)
  @ApiOperation({ summary: 'Версии снимков KPI организации (месяц — необязательный фильтр)' })
  async list(@Req() req: Request, @Query() q: KpiSnapshotListQueryDto) {
    return this.snapshots.list(await this.access.getContext(req), q);
  }

  @Get(':id')
  @RequirePermissions(P.ANALYTICS_SNAPSHOTS_READ, P.ANALYTICS_KPI_READ)
  @ApiOperation({
    summary: 'Снимок KPI: зафиксированные карточки, таблица филиалов и финансовый блок',
  })
  async get(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.snapshots.get(await this.access.getContext(req), id);
  }
}
