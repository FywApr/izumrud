import { Controller, Get, Param, ParseUUIDPipe, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { AccessControlService } from '../../access-control/access-control.service.js';
import { AttributionListQueryDto, AttributionQueryDto } from './attribution.dto.js';
import { AttributionService } from './attribution.service.js';

/**
 * Атрибуция оплат тренеру (ТЗ 2.3.10). Только чтение. Доступ проверяется в сервисе:
 * payroll.attribution.read (по области) или payroll.attribution.read.own (только свои данные).
 */
@ApiTags('payroll-attribution')
@ApiBearerAuth()
@Controller('payroll/attribution')
export class AttributionController {
  constructor(
    private readonly service: AttributionService,
    private readonly access: AccessControlService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Ожидаемо / факт / разница по тренерам области за месяц' })
  async list(@Req() req: Request, @Query() q: AttributionListQueryDto) {
    return this.service.list(await this.access.getContext(req), q);
  }

  @Get('reconciliation')
  @ApiOperation({
    summary: 'Сверка: распределения vs атрибутировано за месяц, список неатрибутируемых',
  })
  async reconciliation(@Req() req: Request, @Query() q: AttributionListQueryDto) {
    return this.service.reconciliation(await this.access.getContext(req), q);
  }

  @Get('me')
  @ApiOperation({ summary: 'Тренер: собственные ожидаемо/факт и неоплатившие дети за месяц' })
  async mine(@Req() req: Request, @Query() q: AttributionQueryDto) {
    return this.service.coachReport(await this.access.getContext(req), 'me', q.month, q.cutoff);
  }

  @Get('coaches/:coachId')
  @ApiOperation({ summary: 'Тренер: ожидаемо/факт и расшифровка неоплативших детей за месяц' })
  async coach(
    @Req() req: Request,
    @Param('coachId', ParseUUIDPipe) coachId: string,
    @Query() q: AttributionQueryDto,
  ) {
    return this.service.coachReport(await this.access.getContext(req), coachId, q.month, q.cutoff);
  }
}
