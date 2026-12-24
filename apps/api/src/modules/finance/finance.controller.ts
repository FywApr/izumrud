import {
  Body,
  Controller,
  Get,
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
import type { Readable } from 'node:stream';
import { AppException } from '../../common/errors/app.exception.js';
import {
  Client,
  CurrentUser,
  type ClientInfo,
  type RequestUser,
} from '../../common/http/request-context.js';
import { AccessControlService } from '../access-control/access-control.service.js';
import {
  RequireAnyPermission,
  RequirePermissions,
} from '../access-control/require-permissions.decorator.js';
import type { UploadedFileLike } from '../children-parents/shared/file-validation.js';
import { AccountsService } from './accounts.service.js';
import { BankPaymentsService } from './bank/bank-payments.service.js';
import { AwaitingPaymentService } from './awaiting-payment.service.js';
import { ChargesService } from './charges.service.js';
import { DebtorsService } from './debtors.service.js';
import { FinanceSettingsService } from './finance-settings.service.js';
import {
  AccountAdjustDto,
  AccountsQueryDto,
  AdjustChargeDto,
  BankLinkDto,
  BankQueryDto,
  BankRegisterDto,
  ChargeQueryDto,
  ClosePeriodDto,
  CreatePaymentDto,
  DebtorQueryDto,
  DebtorSummaryQueryDto,
  AwaitingPaymentQueryDto,
  FinanceSettingsDto,
  FinanceSettingsPatchDto,
  ManualChargeDto,
  MassRecalcApplyDto,
  MassRecalcPreviewDto,
  NoteDto,
  ObligationsQueryDto,
  OffsetDto,
  OrganizationQueryDto,
  PaymentMethodCreateDto,
  PaymentMethodUpdateDto,
  PaymentPreviewDto,
  PaymentQueryDto,
  ReallocateDto,
  ReasonDto,
  RecalcCreateDto,
  RecalcDecisionDto,
  RecalcQueryDto,
  ReconciliationQueryDto,
  RefundCreateDto,
  RefundQueryDto,
  ReportKindParam,
  ReportQueryDto,
  StatementQueryDto,
  TrialOffsetCandidateQueryDto,
  TrialOffsetDto,
} from './finance.dto.js';
import { InvoicesService } from './invoices.service.js';
import { MassRecalcService } from './mass-recalc.service.js';
import { PaymentMethodsService } from './payment-methods.service.js';
import { PaymentsService } from './payments.service.js';
import { RecalculationsService } from './recalculations.service.js';
import { ReconciliationService } from './reconciliation.service.js';
import { RefundsService } from './refunds.service.js';
import { ReportsService } from './reports.service.js';
import { TrialBillingService } from './trial-billing.service.js';

const upload = FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } });

function sendFile(
  res: Response,
  file: { stream: Readable; contentType: string; fileName: string },
) {
  res.setHeader('Content-Type', file.contentType);
  res.setHeader(
    'Content-Disposition',
    `attachment; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
  );
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  file.stream.pipe(res);
}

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
 * «Финансы и оплаты» (ТЗ 2.2.1–2.2.21). Guard проверяет наличие права; область (организация →
 * филиал → ребёнок) и принадлежность объектов проверяются в сервисах на каждой операции.
 */
@ApiTags('finance')
@ApiBearerAuth()
@Controller('finance')
export class FinanceController {
  constructor(
    private readonly access: AccessControlService,
    private readonly charges: ChargesService,
    private readonly payments: PaymentsService,
    private readonly methods: PaymentMethodsService,
    private readonly accounts: AccountsService,
    private readonly invoices: InvoicesService,
    private readonly refunds: RefundsService,
    private readonly recalcs: RecalculationsService,
    private readonly debtors: DebtorsService,
    private readonly reconciliation: ReconciliationService,
    private readonly reports: ReportsService,
    private readonly bank: BankPaymentsService,
    private readonly settings: FinanceSettingsService,
    private readonly trials: TrialBillingService,
    private readonly awaiting: AwaitingPaymentService,
  ) {}

  private ctx(req: Request) {
    return this.access.getContext(req);
  }

  // ---------------------------------------------------------------- сводка / настройки
  @Get('summary')
  @RequirePermissions(PERMISSIONS.FINANCE_READ)
  @ApiOperation({
    summary: 'Сводные показатели «Финансы и оплаты»: оплаты, начисления, долг, лицевые счета',
  })
  async summary(
    @Req() req: Request,
    @Query() q: { from?: string; to?: string; branchId?: string },
  ) {
    return this.reports.summary(await this.ctx(req), q);
  }

  @Get('settings')
  @ApiOperation({ summary: 'Настройки финансов организации (месяц запуска автоначисления)' })
  async getSettings(@Req() req: Request, @Query() q: OrganizationQueryDto) {
    if (!q.organizationId) throw AppException.badRequest('Укажите организацию');
    return this.settings.get(await this.ctx(req), q.organizationId);
  }

  @Put('settings')
  @RequirePermissions(PERMISSIONS.FINANCE_CHARGES_MANAGE)
  @ApiOperation({ summary: 'Запуск автоначисления с месяца (уровень организации)' })
  async setSettings(
    @Req() req: Request,
    @Body() dto: FinanceSettingsDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.settings.set(await this.ctx(req), user, dto, client);
  }

  @Patch('settings')
  @RequirePermissions(PERMISSIONS.FINANCE_CHARGES_MANAGE)
  @ApiOperation({
    summary:
      'Режим первого неполного месяца (ADR-085) и напоминание продавцу о неоплаченных абонементах',
  })
  async patchSettings(
    @Req() req: Request,
    @Body() dto: FinanceSettingsPatchDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.settings.patch(await this.ctx(req), user, dto, client);
  }

  // ---------------------------------------------------------------- начисления
  @Post('accrual/run')
  @RequirePermissions(PERMISSIONS.FINANCE_CHARGES_MANAGE)
  @ApiOperation({ summary: 'Повторный запуск автоначисления текущего месяца (идемпотентно)' })
  async runAccrual(@Req() req: Request) {
    const ctx = await this.ctx(req);
    if (ctx.scopeFilter(PERMISSIONS.FINANCE_CHARGES_MANAGE).kind !== 'all')
      throw AppException.forbidden('Запуск начислений — область «Сеть»');
    return this.charges.runAccrual();
  }

  @Post('services/:id/accrue')
  @ApiOperation({
    summary: 'Начисление текущего месяца по услуге (после оформления; идемпотентно)',
  })
  async accrueService(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.charges.accrueAfterEnrollment(await this.ctx(req), user, id);
  }

  @Get('services/:id/payable')
  @ApiOperation({
    summary:
      'К оплате при оформлении: полная цена, начисление месяца по занятиям, ожидаемый остаток на счёте',
  })
  async payable(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.charges.payable(await this.ctx(req), id);
  }

  @Get('trial-offsets/candidate')
  @ApiOperation({
    summary: 'Оплаченное пробное, доступное к зачёту в абонемент (один раз на ребёнка)',
  })
  async trialCandidate(@Req() req: Request, @Query() q: TrialOffsetCandidateQueryDto) {
    return { candidate: await this.trials.candidate(await this.ctx(req), q.childId) };
  }

  @Post('trial-offsets')
  @RequirePermissions(PERMISSIONS.FINANCE_PAYMENTS_CREATE)
  @ApiOperation({
    summary: 'Зачесть оплату пробного в начисление абонемента (один раз на ребёнка)',
  })
  async trialOffset(
    @Req() req: Request,
    @Body() dto: TrialOffsetDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.trials.offset(await this.ctx(req), user, dto, client);
  }

  @Get('charges')
  @RequirePermissions(PERMISSIONS.FINANCE_CHARGES_READ)
  @ApiOperation({ summary: 'Реестр начислений (ТЗ 2.2.6)' })
  async listCharges(@Req() req: Request, @Query() q: ChargeQueryDto) {
    return this.charges.list(await this.ctx(req), q);
  }

  @Get('charges/:id')
  @RequirePermissions(PERMISSIONS.FINANCE_CHARGES_READ)
  @ApiOperation({ summary: 'Карточка начисления: расчёт, условия, перерасчёты, оплаты, история' })
  async charge(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.charges.detail(await this.ctx(req), id);
  }

  @Post('charges/manual')
  @RequirePermissions(PERMISSIONS.FINANCE_CHARGES_MANAGE)
  @ApiOperation({ summary: 'Ручное начисление по услуге без автоначисления (Q-FIN-05)' })
  async manualCharge(
    @Req() req: Request,
    @Body() dto: ManualChargeDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.charges.manualCharge(await this.ctx(req), user, dto, client);
  }

  @Post('charges/:id/adjust')
  @ApiOperation({
    summary: 'Исправление начисления или списание долга (отдельные операции, ТЗ 2.2.17)',
  })
  async adjustCharge(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdjustChargeDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.charges.adjust(await this.ctx(req), user, id, dto, client);
  }

  // ---------------------------------------------------------------- способы оплаты
  @Get('payment-methods')
  @ApiOperation({ summary: 'Справочник способов оплаты (ТЗ 2.2.7)' })
  async methodsList(@Req() req: Request, @Query() q: OrganizationQueryDto) {
    return this.methods.list(await this.ctx(req), q.organizationId);
  }

  @Post('payment-methods')
  @RequirePermissions(PERMISSIONS.FINANCE_PAYMENT_METHODS_MANAGE)
  async methodCreate(
    @Req() req: Request,
    @Body() dto: PaymentMethodCreateDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.methods.create(await this.ctx(req), user, dto, client);
  }

  @Patch('payment-methods/:id')
  @RequirePermissions(PERMISSIONS.FINANCE_PAYMENT_METHODS_MANAGE)
  async methodUpdate(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PaymentMethodUpdateDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.methods.update(await this.ctx(req), user, id, dto, client);
  }

  @Get('payment-methods/:id/history')
  async methodHistory(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.methods.history(await this.ctx(req), id);
  }

  // ---------------------------------------------------------------- оплаты
  @Get('payments')
  @RequirePermissions(PERMISSIONS.FINANCE_READ)
  @ApiOperation({ summary: 'Все оплаты с фильтрами (ТЗ 2.2.8, 2.2.19)' })
  async paymentsList(@Req() req: Request, @Query() q: PaymentQueryDto) {
    return this.payments.list(await this.ctx(req), q);
  }

  @Post('payments/preview')
  @RequirePermissions(PERMISSIONS.FINANCE_READ)
  @ApiOperation({ summary: 'Предпросмотр распределения оплаты (ТЗ 2.2.10)' })
  async paymentPreview(@Req() req: Request, @Body() dto: PaymentPreviewDto) {
    return this.payments.preview(await this.ctx(req), dto);
  }

  @Post('payments')
  @RequirePermissions(PERMISSIONS.FINANCE_PAYMENTS_CREATE)
  @UseInterceptors(upload)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: 'Добавить ручную оплату (автор — вошедший пользователь, долг уменьшается сразу)',
  })
  async paymentCreate(
    @Req() req: Request,
    @Body() dto: CreatePaymentDto,
    @UploadedFile() file: UploadedFileLike | undefined,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.payments.create(await this.ctx(req), user, dto, file, client);
  }

  @Get('payments/:id')
  @RequirePermissions(PERMISSIONS.FINANCE_READ)
  async payment(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.payments.detail(await this.ctx(req), id);
  }

  @Get('payments/:id/receipt')
  @RequirePermissions(PERMISSIONS.FINANCE_READ)
  async receipt(
    @Req() req: Request,
    @Res() res: Response,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    sendFile(res, await this.payments.receipt(await this.ctx(req), user, id, client));
  }

  @Post('payments/:id/reallocate')
  @RequirePermissions(PERMISSIONS.FINANCE_PAYMENTS_REALLOCATE)
  @ApiOperation({ summary: 'Изменить распределение оплаты с причиной (прежнее сохраняется)' })
  async reallocate(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReallocateDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.payments.reallocate(await this.ctx(req), user, id, dto, client);
  }

  // ---------------------------------------------------------------- лицевые счета
  @Get('accounts')
  @RequirePermissions(PERMISSIONS.FINANCE_READ)
  @ApiOperation({ summary: 'Лицевые счета: единый баланс (без категории «Переплаты»)' })
  async accountsList(@Req() req: Request, @Query() q: AccountsQueryDto) {
    return this.accounts.list(await this.ctx(req), q);
  }

  @Post('accounts/offset')
  @RequirePermissions(PERMISSIONS.FINANCE_PAYMENTS_REALLOCATE)
  @ApiOperation({ summary: 'Зачёт остатка лицевого счёта (только с подтверждением)' })
  async offset(
    @Req() req: Request,
    @Body() dto: OffsetDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.payments.offsetBalance(await this.ctx(req), user, dto, client);
  }

  @Get('accounts/:childId')
  @RequirePermissions(PERMISSIONS.FINANCE_READ)
  async account(@Req() req: Request, @Param('childId', ParseUUIDPipe) childId: string) {
    return this.accounts.summary(await this.ctx(req), childId);
  }

  @Get('accounts/:childId/history')
  @RequirePermissions(PERMISSIONS.FINANCE_READ)
  async accountHistory(@Req() req: Request, @Param('childId', ParseUUIDPipe) childId: string) {
    return this.accounts.history(await this.ctx(req), childId);
  }

  @Get('accounts/:childId/statement')
  @RequirePermissions(PERMISSIONS.FINANCE_READ)
  async statement(
    @Req() req: Request,
    @Param('childId', ParseUUIDPipe) childId: string,
    @Query() q: StatementQueryDto,
  ) {
    return this.accounts.statement(await this.ctx(req), childId, q.from, q.to);
  }

  @Get('accounts/:childId/statement.pdf')
  @RequirePermissions(PERMISSIONS.FINANCE_READ)
  @ApiOperation({ summary: 'Выписка по лицевому счёту для родителя (PDF для печати и отправки)' })
  async statementPdf(
    @Req() req: Request,
    @Res() res: Response,
    @Param('childId', ParseUUIDPipe) childId: string,
    @Query() q: StatementQueryDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    const pdf = await this.accounts.statementPdf(
      await this.ctx(req),
      user,
      childId,
      q.from,
      q.to,
      client,
    );
    sendBuffer(res, pdf.buffer, 'application/pdf', pdf.fileName);
  }

  @Post('accounts/:childId/adjust')
  @RequirePermissions(PERMISSIONS.FINANCE_RECALC_APPROVE)
  @ApiOperation({ summary: 'Ручная корректировка лицевого счёта (автор и причина обязательны)' })
  async adjustAccount(
    @Req() req: Request,
    @Param('childId', ParseUUIDPipe) childId: string,
    @Body() dto: AccountAdjustDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.accounts.adjustAccount(await this.ctx(req), user, childId, dto, client);
  }

  @Get('accounts/:childId/invoices')
  @RequirePermissions(PERMISSIONS.FINANCE_READ)
  async invoicesList(@Req() req: Request, @Param('childId', ParseUUIDPipe) childId: string) {
    return this.invoices.list(await this.ctx(req), childId);
  }

  @Post('accounts/:childId/invoices')
  @RequirePermissions(PERMISSIONS.FINANCE_PAYMENTS_CREATE)
  @ApiOperation({ summary: 'Единый счёт к оплате по ребёнку (ТЗ 2.2.10)' })
  async invoiceCreate(
    @Req() req: Request,
    @Param('childId', ParseUUIDPipe) childId: string,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.invoices.create(await this.ctx(req), user, childId, client);
  }

  @Get('obligations')
  @RequirePermissions(PERMISSIONS.FINANCE_READ)
  @ApiOperation({
    summary: 'Обязательства перед клиентами: отчисленные с положительным остатком (ТЗ 2.2.12)',
  })
  async obligations(@Req() req: Request, @Query() q: ObligationsQueryDto) {
    return this.accounts.obligations(await this.ctx(req), q);
  }

  // ---------------------------------------------------------------- возвраты
  @Get('refunds')
  @RequirePermissions(PERMISSIONS.FINANCE_READ)
  async refundsList(@Req() req: Request, @Query() q: RefundQueryDto) {
    return this.refunds.list(await this.ctx(req), q);
  }

  @Post('refunds')
  @RequirePermissions(PERMISSIONS.FINANCE_REFUNDS_MANAGE)
  @UseInterceptors(upload)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Оформить возврат (резервирует сумму на лицевом счёте)' })
  async refundCreate(
    @Req() req: Request,
    @Body() dto: RefundCreateDto,
    @UploadedFile() file: UploadedFileLike | undefined,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.refunds.create(await this.ctx(req), user, dto, file, client);
  }

  @Get('refunds/:id')
  @RequirePermissions(PERMISSIONS.FINANCE_READ)
  async refund(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.refunds.get(await this.ctx(req), id);
  }

  @Get('refunds/:id/application')
  @RequirePermissions(PERMISSIONS.FINANCE_READ)
  async refundApplication(
    @Req() req: Request,
    @Res() res: Response,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    sendFile(res, await this.refunds.application(await this.ctx(req), id));
  }

  @Post('refunds/:id/complete')
  @RequirePermissions(PERMISSIONS.FINANCE_REFUNDS_MANAGE)
  @ApiOperation({
    summary: 'Отметить возврат выполненным — после подтверждения фактической выплаты',
  })
  async refundComplete(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: NoteDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.refunds.complete(await this.ctx(req), user, id, dto.note, client);
  }

  @Post('refunds/:id/cancel')
  @RequirePermissions(PERMISSIONS.FINANCE_REFUNDS_MANAGE)
  async refundCancel(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReasonDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.refunds.cancel(await this.ctx(req), user, id, dto.reason, client);
  }

  // ---------------------------------------------------------------- перерасчёты
  @Get('recalculations')
  @RequireAnyPermission(
    PERMISSIONS.FINANCE_READ,
    PERMISSIONS.FINANCE_CHARGES_READ,
    PERMISSIONS.FINANCE_RECALC_REQUEST,
  )
  async recalcList(@Req() req: Request, @Query() q: RecalcQueryDto) {
    return this.recalcs.list(await this.ctx(req), q);
  }

  @Post('recalculations')
  @RequirePermissions(PERMISSIONS.FINANCE_RECALC_REQUEST)
  @ApiOperation({
    summary: 'Заявление на перерасчёт: справка, отпуск, индивидуальный (ТЗ 2.2.15–2.2.17)',
  })
  async recalcCreate(
    @Req() req: Request,
    @Body() dto: RecalcCreateDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.recalcs.create(await this.ctx(req), user, dto, client);
  }

  @Get('recalculations/:id')
  @RequireAnyPermission(
    PERMISSIONS.FINANCE_READ,
    PERMISSIONS.FINANCE_CHARGES_READ,
    PERMISSIONS.FINANCE_RECALC_REQUEST,
  )
  async recalc(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.recalcs.get(await this.ctx(req), id);
  }

  @Post('recalculations/:id/decision')
  @RequirePermissions(PERMISSIONS.FINANCE_RECALC_APPROVE)
  @ApiOperation({ summary: 'Решение согласующего: одобрение проводит одну корректировку' })
  async recalcDecide(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RecalcDecisionDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.recalcs.decide(await this.ctx(req), user, id, dto, client);
  }

  @Post('recalculations/:id/cancel')
  @RequirePermissions(PERMISSIONS.FINANCE_RECALC_REQUEST)
  async recalcCancel(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReasonDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.recalcs.cancel(await this.ctx(req), user, id, dto.reason, client);
  }

  @Get('transfers/:transferId/recalc-preview')
  @RequireAnyPermission(
    PERMISSIONS.FINANCE_READ,
    PERMISSIONS.FINANCE_CHARGES_READ,
    PERMISSIONS.FINANCE_RECALC_REQUEST,
  )
  @ApiOperation({
    summary: 'Перевод в середине месяца: предпросмотр по ТЗ 2.1.13 (Google Docs), без проводок',
  })
  async transferPreview(
    @Req() req: Request,
    @Param('transferId', ParseUUIDPipe) transferId: string,
  ) {
    return this.recalcs.transferPreview(await this.ctx(req), transferId);
  }

  @Post('transfers/:transferId/recalc')
  @RequirePermissions(PERMISSIONS.FINANCE_RECALC_REQUEST)
  async transferRecalc(
    @Req() req: Request,
    @Param('transferId', ParseUUIDPipe) transferId: string,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.recalcs.createTransfer(await this.ctx(req), user, transferId, client);
  }

  // ---------------------------------------------------------------- ожидают оплаты
  @Get('awaiting-payment')
  @RequirePermissions(PERMISSIONS.FINANCE_READ)
  @ApiOperation({
    summary:
      'Ожидают оплаты (Ф4): абонементы и платные пробные, по которым первое начисление не оплачено',
  })
  async awaitingPayment(
    @Req() req: Request,
    @Query() q: AwaitingPaymentQueryDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.awaiting.list(await this.ctx(req), user, q);
  }

  // ---------------------------------------------------------------- должники
  @Get('debtors')
  @RequirePermissions(PERMISSIONS.FINANCE_READ)
  @ApiOperation({ summary: 'Реестр должников (ТЗ 2.2.13)' })
  async debtorsList(@Req() req: Request, @Query() q: DebtorQueryDto) {
    return this.debtors.list(await this.ctx(req), q);
  }

  @Get('debtors/summary')
  @RequirePermissions(PERMISSIONS.FINANCE_READ)
  @ApiOperation({ summary: 'Новые и хронические должники, динамика на конец месяцев (ТЗ 2.2.14)' })
  async debtorsSummary(@Req() req: Request, @Query() q: DebtorSummaryQueryDto) {
    return this.debtors.summary(await this.ctx(req), q);
  }

  // ---------------------------------------------------------------- сверка, периоды, отчёты
  @Get('reconciliation')
  @RequirePermissions(PERMISSIONS.FINANCE_REPORTS_READ)
  @ApiOperation({
    summary: 'Финансовая сверка: начислено − перерасчёты − оплачено = долг − остаток',
  })
  async reconcile(@Req() req: Request, @Query() q: ReconciliationQueryDto) {
    return this.reconciliation.run(await this.ctx(req), q);
  }

  @Get('periods')
  async periods(@Req() req: Request, @Query() q: OrganizationQueryDto) {
    if (!q.organizationId) throw AppException.badRequest('Укажите организацию');
    return this.reconciliation.periods(await this.ctx(req), q.organizationId);
  }

  @Post('periods/close')
  @RequirePermissions(PERMISSIONS.FINANCE_PERIOD_CLOSE)
  @ApiOperation({ summary: 'Закрыть расчётный месяц после сверки (ТЗ 2.2.4)' })
  async closePeriod(
    @Req() req: Request,
    @Body() dto: ClosePeriodDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.reconciliation.close(await this.ctx(req), user, dto, client);
  }

  @Get('reports/:kind')
  @RequirePermissions(PERMISSIONS.FINANCE_REPORTS_READ)
  async report(@Req() req: Request, @Param() p: ReportKindParam, @Query() q: ReportQueryDto) {
    return this.reports.report(await this.ctx(req), p.kind, q);
  }

  @Get('reports/:kind/excel')
  @RequirePermissions(PERMISSIONS.FINANCE_REPORTS_READ)
  @ApiOperation({ summary: 'Выгрузка отчёта в Excel (те же значения, что в API)' })
  async reportExcel(
    @Req() req: Request,
    @Res() res: Response,
    @Param() p: ReportKindParam,
    @Query() q: ReportQueryDto,
  ) {
    const x = await this.reports.excel(await this.ctx(req), p.kind, q);
    sendBuffer(
      res,
      x.buffer,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      x.fileName,
    );
  }

  // ---------------------------------------------------------------- банк
  @Get('bank/status')
  @RequirePermissions(PERMISSIONS.FINANCE_READ)
  bankStatus() {
    return this.bank.status();
  }

  @Get('bank/operations')
  @RequirePermissions(PERMISSIONS.FINANCE_READ)
  @ApiOperation({ summary: 'Нераспознанные и разобранные банковские оплаты (ТЗ 2.2.21)' })
  async bankList(@Req() req: Request, @Query() q: BankQueryDto) {
    return this.bank.list(await this.ctx(req), q);
  }

  @Post('bank/operations')
  @RequirePermissions(PERMISSIONS.FINANCE_BANK_MATCH)
  @ApiOperation({ summary: 'Зарегистрировать неопознанную оплату в общей очереди' })
  async bankRegister(
    @Req() req: Request,
    @Body() dto: BankRegisterDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.bank.registerManual(await this.ctx(req), user, dto, client);
  }

  @Get('bank/operations/:id')
  @RequirePermissions(PERMISSIONS.FINANCE_READ)
  async bankOperation(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.bank.get(await this.ctx(req), id);
  }

  @Post('bank/operations/:id/link')
  @RequirePermissions(PERMISSIONS.FINANCE_BANK_MATCH)
  @ApiOperation({ summary: 'Привязать к ребёнку вручную' })
  async bankLink(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: BankLinkDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.bank.link(await this.ctx(req), user, id, dto, client);
  }

  @Post('bank/operations/:id/refund')
  @RequirePermissions(PERMISSIONS.FINANCE_BANK_MATCH, PERMISSIONS.FINANCE_REFUNDS_MANAGE)
  async bankRefund(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReasonDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.bank.requestRefund(await this.ctx(req), user, id, dto.reason, client);
  }
}

/** Массовый перерасчёт действующих привязок тарифа (ТЗ 2.2.1) — отдельная защищённая операция. */
@ApiTags('tariffs')
@ApiBearerAuth()
@Controller('tariffs')
export class TariffMassRecalcController {
  constructor(
    private readonly access: AccessControlService,
    private readonly mass: MassRecalcService,
  ) {}

  @Get(':id/mass-recalc')
  async history(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.mass.history(await this.access.getContext(req), id);
  }

  @Post(':id/mass-recalc/preview')
  @RequirePermissions(PERMISSIONS.FINANCE_TARIFFS_MASS_RECALC)
  @ApiOperation({
    summary: 'Предварительный расчёт: затронутые услуги и дети, старые и новые суммы',
  })
  async preview(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MassRecalcPreviewDto,
  ) {
    return this.mass.preview(await this.access.getContext(req), id, dto);
  }

  @Post(':id/mass-recalc')
  @RequirePermissions(PERMISSIONS.FINANCE_TARIFFS_MASS_RECALC)
  @ApiOperation({
    summary: 'Подтвердить массовый перерасчёт с даты (без изменения прошлых месяцев)',
  })
  async apply(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MassRecalcApplyDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.mass.apply(await this.access.getContext(req), user, id, dto, client);
  }
}
