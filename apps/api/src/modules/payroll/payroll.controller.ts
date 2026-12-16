import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import {
  Client,
  CurrentUser,
  type ClientInfo,
  type RequestUser,
} from '../../common/http/request-context.js';
import { AccessControlService } from '../access-control/access-control.service.js';
import {
  ExportQueryDto,
  RegisterPayoutDto,
  ReversePayoutDto,
  CommentDto,
  CorrectionDto,
  OneOffCancelDto,
  OneOffDto,
  OrgQueryDto,
  PeriodListQueryDto,
  PreviewDto,
  RunDto,
  StatementListQueryDto,
  TransitionDto,
} from './payroll.dto.js';
import { PayoutsService } from './payouts.service.js';
import { PayslipsService } from './payslips.service.js';
import { PayrollReportsService } from './reports.service.js';
import { PeriodsService } from './periods.service.js';
import { RunsService } from './runs.service.js';
import { parseMonth } from './settings/settings-common.js';
import { StatementsService } from './statements.service.js';

function sendBuffer(res: Response, buffer: Buffer, contentType: string, fileName: string) {
  res.setHeader('Content-Type', contentType);
  res.setHeader(
    'Content-Disposition',
    `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
  );
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(buffer);
}

/**
 * Расчёт зарплаты (ТЗ 2.3.10–2.3.17, B8). Права проверяются в сервисах по организации:
 * payroll.calculate (запуск, передача на утверждение), payroll.approve (утверждение/возврат/комментарии),
 * payroll.corrections.manage (корректировки, разовые), payroll.read (суммы), payroll.read.own (свои ведомости).
 * Без payroll.read суммы в ответах скрыты (null).
 */
@ApiTags('payroll')
@ApiBearerAuth()
@Controller('payroll')
export class PayrollController {
  constructor(
    private readonly periods: PeriodsService,
    private readonly runs: RunsService,
    private readonly statements: StatementsService,
    private readonly access: AccessControlService,
    private readonly payouts: PayoutsService,
    private readonly payslips: PayslipsService,
    private readonly reports: PayrollReportsService,
  ) {}

  private ctx(req: Request) {
    return this.access.getContext(req);
  }

  @Get('periods')
  @ApiOperation({ summary: 'Периоды зарплаты организации за год' })
  async listPeriods(@Req() req: Request, @Query() q: PeriodListQueryDto) {
    return this.periods.list(await this.ctx(req), q.organizationId, q.year);
  }

  @Get('periods/:month')
  @ApiOperation({ summary: 'Обзор периода: статус, актуальный запуск, итоги, история утверждения' })
  async period(@Req() req: Request, @Param('month') month: string, @Query() q: OrgQueryDto) {
    return this.periods.view(await this.ctx(req), q.organizationId, parseMonth(month, 'month'));
  }

  @Post('periods/:month/preview')
  @HttpCode(200)
  @ApiOperation({ summary: 'Предпросмотр расчёта без записи' })
  async preview(@Req() req: Request, @Param('month') month: string, @Body() dto: PreviewDto) {
    return this.runs.preview(
      await this.ctx(req),
      dto.organizationId,
      parseMonth(month, 'month'),
      dto.cutoff,
    );
  }

  @Post('periods/:month/runs')
  @ApiOperation({
    summary:
      'Запуск расчёта (идемпотентен по requestKey; одновременный запуск периода — 409; 200 — повтор без нового запуска)',
  })
  async run(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Param('month') month: string,
    @Body() dto: RunDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    const view = await this.runs.run(
      await this.ctx(req),
      user,
      dto.organizationId,
      parseMonth(month, 'month'),
      dto,
      client,
    );
    if (view.reused) res.status(200);
    return view;
  }

  @Post('periods/:month/submit')
  @HttpCode(200)
  @ApiOperation({ summary: 'Передать период на утверждение (DRAFT → ON_APPROVAL)' })
  async submit(
    @Req() req: Request,
    @Param('month') month: string,
    @Body() dto: TransitionDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.periods.submit(
      await this.ctx(req),
      user,
      dto.organizationId,
      parseMonth(month, 'month'),
      client,
    );
  }

  @Post('periods/:month/approve')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Утвердить период (ON_APPROVAL → APPROVED); нельзя со своей ведомостью',
  })
  async approve(
    @Req() req: Request,
    @Param('month') month: string,
    @Body() dto: TransitionDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.periods.approve(
      await this.ctx(req),
      user,
      dto.organizationId,
      parseMonth(month, 'month'),
      client,
    );
  }

  @Post('periods/:month/return')
  @HttpCode(200)
  @ApiOperation({ summary: 'Вернуть период на доработку (ON_APPROVAL → DRAFT) с причиной' })
  async returnPeriod(
    @Req() req: Request,
    @Param('month') month: string,
    @Body() dto: TransitionDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.periods.returnToDraft(
      await this.ctx(req),
      user,
      dto.organizationId,
      parseMonth(month, 'month'),
      dto.reason ?? '',
      client,
    );
  }

  @Get('periods/:month/statements')
  @ApiOperation({
    summary: 'Ведомости актуального запуска (фильтры 2.3.16); суммы — только с payroll.read',
  })
  async listStatements(
    @Req() req: Request,
    @Param('month') month: string,
    @Query() q: StatementListQueryDto,
  ) {
    return this.statements.list(await this.ctx(req), { ...q, month: parseMonth(month, 'month') });
  }

  @Get('periods/:month/one-off-items')
  @ApiOperation({ summary: 'Разовые доплаты и удержания месяца' })
  async listOneOffs(@Req() req: Request, @Param('month') month: string, @Query() q: OrgQueryDto) {
    return this.statements.listOneOffs(
      await this.ctx(req),
      q.organizationId,
      parseMonth(month, 'month'),
    );
  }

  @Post('one-off-items')
  @ApiOperation({
    summary: 'Разовая доплата/удержание (основание и автор; только в черновике периода)',
  })
  async createOneOff(
    @Req() req: Request,
    @Body() dto: OneOffDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.statements.createOneOff(
      await this.ctx(req),
      user,
      { ...dto, month: parseMonth(dto.month, 'month') },
      client,
    );
  }

  @Post('one-off-items/:id/cancel')
  @HttpCode(200)
  @ApiOperation({ summary: 'Отменить разовую запись (в черновике периода) с причиной' })
  async cancelOneOff(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: OneOffCancelDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.statements.cancelOneOff(await this.ctx(req), user, id, dto.reason, client);
  }

  @Get('me/statements')
  @ApiOperation({ summary: 'Мои утверждённые ведомости (payroll.read.own)' })
  async mine(@Req() req: Request) {
    return this.statements.mine(await this.ctx(req));
  }

  @Get('statements/:id')
  @ApiOperation({ summary: 'Ведомость: строки, расшифровка базы, корректировки, комментарии' })
  async statement(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.statements.detail(await this.ctx(req), id);
  }

  @Post('statements/:id/corrections')
  @ApiOperation({
    summary:
      'Корректировка строки: было → стало, основание, автор (в следующий открытый период, если период закрыт)',
  })
  async correction(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CorrectionDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.statements.createCorrection(await this.ctx(req), user, id, dto, client);
  }

  @Post('statements/:id/comments')
  @ApiOperation({ summary: 'Комментарий руководителя (текст, автор, дата)' })
  async comment(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CommentDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.statements.addComment(await this.ctx(req), user, id, dto.text, client);
  }

  // ------------------------------------------------------------------ B9: выплаты

  @Get('statements/:id/payouts')
  @ApiOperation({ summary: 'Выплаты по ведомости и производный статус (payroll.read)' })
  async statementPayouts(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.payouts.statementPayouts(await this.ctx(req), id);
  }

  @Post('statements/:id/payouts')
  @ApiOperation({
    summary:
      'Зарегистрировать фактическую выплату (payroll.payouts.manage); Σ выплат ≤ «К выплате», идемпотентно по requestKey (200 — повтор)',
  })
  async registerPayout(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RegisterPayoutDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    const r = await this.payouts.registerPayout(await this.ctx(req), user, id, dto, client);
    if (r.reused) res.status(200);
    return r;
  }

  @Post('statements/:id/payouts/:payoutId/cancel')
  @ApiOperation({
    summary: 'Отменить выплату отдельной записью с причиной (исходная не меняется)',
  })
  async reversePayout(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('payoutId', ParseUUIDPipe) payoutId: string,
    @Body() dto: ReversePayoutDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    const r = await this.payouts.reversePayout(
      await this.ctx(req),
      user,
      id,
      payoutId,
      dto,
      client,
    );
    if (r.reused) res.status(200);
    return r;
  }

  @Get('periods/:month/payouts')
  @ApiOperation({ summary: 'Реестр выплат периода (payroll.read)' })
  async payoutsRegister(
    @Req() req: Request,
    @Param('month') month: string,
    @Query() q: StatementListQueryDto,
  ) {
    return this.payouts.register(
      await this.ctx(req),
      q.organizationId,
      parseMonth(month, 'month'),
      q.employeeId,
    );
  }

  // ------------------------------------------------------------------ B9: выгрузка

  @Get('periods/:month/export')
  @ApiOperation({
    summary:
      'Excel-выгрузка ведомостей (kind=statements, с теми же фильтрами и правами, что список) или реестра выплат (kind=payouts); payroll.export',
  })
  async export(
    @Req() req: Request,
    @Res() res: Response,
    @Param('month') month: string,
    @Query() q: ExportQueryDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    const { kind, page: _page, pageSize: _pageSize, ...filters } = q;
    const file = await this.reports.export(
      await this.ctx(req),
      user,
      kind,
      { ...filters, month: parseMonth(month, 'month') },
      client,
    );
    sendBuffer(res, file.buffer, file.contentType, file.fileName);
  }

  // ------------------------------------------------------------------ B9: расчётный лист

  @Get('me/payslips')
  @ApiOperation({ summary: 'Мои расчётные листы (утверждённые периоды; payroll.read.own)' })
  async myPayslips(@Req() req: Request) {
    return this.payslips.list(await this.ctx(req));
  }

  @Get('me/payslips/:id')
  @ApiOperation({ summary: 'Мой расчётный лист; чужой или неутверждённый — 404' })
  async myPayslip(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.payslips.detail(await this.ctx(req), id);
  }

  @Get('me/payslips/:id/pdf')
  @ApiOperation({ summary: 'PDF моего расчётного листа по шаблону PAYSLIP (нет шаблона — 409)' })
  async myPayslipPdf(
    @Req() req: Request,
    @Res() res: Response,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    const f = await this.payslips.pdfForOwn(await this.ctx(req), user, id, client);
    sendBuffer(res, f.buffer, 'application/pdf', f.fileName);
  }

  @Get('statements/:id/payslip/pdf')
  @ApiOperation({
    summary: 'PDF расчётного листа сотрудника для руководителя/бухгалтера (payroll.read)',
  })
  async payslipPdf(
    @Req() req: Request,
    @Res() res: Response,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    const f = await this.payslips.pdfForManager(await this.ctx(req), user, id, client);
    sendBuffer(res, f.buffer, 'application/pdf', f.fileName);
  }
}
