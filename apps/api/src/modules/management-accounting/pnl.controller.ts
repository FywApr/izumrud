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
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS, PNL_EXCEL_CONTENT_TYPE } from '@izumrud/shared';
import type { Request, Response } from 'express';
import {
  Client,
  CurrentUser,
  type ClientInfo,
  type RequestUser,
} from '../../common/http/request-context.js';
import { AccessControlService } from '../access-control/access-control.service.js';
import { RequirePermissions } from '../access-control/require-permissions.decorator.js';
import {
  PnlCorrectionsQueryDto,
  PnlDrillQueryDto,
  PnlFixDto,
  PnlFixationsQueryDto,
  PnlQueryDto,
} from './management-accounting.dto.js';
import { buildRevenueWorkbook, buildPnlWorkbook } from './pnl/pnl-excel.js';
import { PnlFixationsService } from './pnl/pnl-fixations.service.js';
import { PnlService } from './pnl/pnl.service.js';

const P = PERMISSIONS;

/**
 * Управленческий ОПиУ (ТЗ 2.5.16). Guard проверяет наличие права; область (организация → филиал), право
 * источника (finance.reports.read), расходы (expenses.read) и ФОТ (payroll.read + analytics.fot.read)
 * проверяются в сервисах на каждом запросе, в том числе при выгрузке в Excel.
 */
@ApiTags('pnl')
@ApiBearerAuth()
@Controller('pnl')
export class PnlController {
  constructor(
    private readonly access: AccessControlService,
    private readonly pnl: PnlService,
    private readonly fixations: PnlFixationsService,
  ) {}

  private ctx(req: Request) {
    return this.access.getContext(req);
  }

  @Get()
  @RequirePermissions(P.PNL_READ)
  @ApiOperation({
    summary:
      'ОПиУ за месяц: доходы (начисления за оказанные услуги), корректировки, расходы, результат; для зафиксированного месяца — три колонки',
  })
  async report(@Req() req: Request, @Query() q: PnlQueryDto) {
    return this.pnl.report(await this.ctx(req), q);
  }

  @Get('revenue-report')
  @RequirePermissions(P.PNL_READ)
  @ApiOperation({ summary: 'Отчёт по выручке для ОПиУ по филиалам и направлениям' })
  async revenue(@Req() req: Request, @Query() q: PnlQueryDto) {
    return this.pnl.revenueReport(await this.ctx(req), q);
  }

  @Get('excel')
  @RequirePermissions(P.PNL_READ, P.PNL_EXPORT)
  @ApiOperation({
    summary:
      'Excel полного ОПиУ (те же значения, что и в GET /pnl; для зафиксированного месяца — три колонки). Нужны pnl.read и pnl.export; ФОТ — только при payroll.read + analytics.fot.read',
  })
  async pnlExcel(@Req() req: Request, @Res() res: Response, @Query() q: PnlQueryDto) {
    const report = await this.pnl.report(await this.ctx(req), q);
    const buffer = await buildPnlWorkbook(report);
    res.setHeader('Content-Type', PNL_EXCEL_CONTENT_TYPE);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(`ОПиУ ${report.month.slice(0, 7)}.xlsx`)}`,
    );
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(buffer);
  }

  @Get('revenue-report/excel')
  @RequirePermissions(P.PNL_READ, P.PNL_EXPORT)
  @ApiOperation({
    summary: 'Excel отчёта по выручке (те же значения; права и область проверяются заново)',
  })
  async revenueExcel(@Req() req: Request, @Res() res: Response, @Query() q: PnlQueryDto) {
    const report = await this.pnl.revenueReport(await this.ctx(req), q);
    const buffer = await buildRevenueWorkbook(report);
    res.setHeader('Content-Type', PNL_EXCEL_CONTENT_TYPE);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(`Выручка для ОПиУ ${report.month.slice(0, 7)}.xlsx`)}`,
    );
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(buffer);
  }

  @Get('drill')
  @RequirePermissions(P.PNL_READ)
  @ApiOperation({
    summary:
      'Переход к первичным операциям суммы отчёта (начисления, корректировки, оплаты, возвраты, расходы, ведомости); сумма выборки равна ячейке',
  })
  async drill(@Req() req: Request, @Query() q: PnlDrillQueryDto) {
    return this.pnl.drill(await this.ctx(req), q);
  }

  @Get('corrections')
  @RequirePermissions(P.PNL_READ)
  @ApiOperation({
    summary:
      'Корректировки прошлых периодов: внесённые в месяце (ENTERED_IN_MONTH) либо после фиксации месяца (AFTER_FIXATION): ребёнок, филиал, исходный месяц, сумма, причина, автор',
  })
  async corrections(@Req() req: Request, @Query() q: PnlCorrectionsQueryDto) {
    return this.pnl.corrections(await this.ctx(req), q);
  }

  @Get('fixations')
  @RequirePermissions(P.PNL_READ)
  @ApiOperation({ summary: 'Версии фиксации месяца' })
  async fixationList(@Req() req: Request, @Query() q: PnlFixationsQueryDto) {
    return this.fixations.list(await this.ctx(req), q);
  }

  @Post('fixations')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions(P.PNL_FIX)
  @ApiOperation({
    summary:
      '«Зафиксировать»: неизменяемый снимок месяца без блокировки операций; повтор — новая версия; идемпотентно по requestKey',
  })
  async fix(
    @Req() req: Request,
    @Body() dto: PnlFixDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.fixations.fix(await this.ctx(req), user, dto, client);
  }

  @Get('fixations/:id')
  @RequirePermissions(P.PNL_READ)
  @ApiOperation({ summary: 'Исходный снимок отчёта на дату фиксации (в области пользователя)' })
  async fixation(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.pnl.snapshotReport(await this.ctx(req), id);
  }
}
