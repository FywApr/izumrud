import { MineFlag } from '../tasks/accounting-scope.js';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  AWAITING_STATUSES,
  BANK_OPERATION_STATUSES,
  CHARGE_STATUSES,
  FINANCE_REPORTS,
  PARTIAL_FIRST_MONTH_MODES,
  PARTIAL_FIRST_MONTH_TRIGGERS,
  OBLIGATION_STATUSES,
  PAYMENT_SOURCES,
  RECALC_KINDS,
  RECALC_STATUSES,
  REFUND_BASES,
  REFUND_STATUSES,
  TARIFF_CATEGORIES,
  type AwaitingStatus,
  type BankOperationStatus,
  type ChargeStatus,
  type FinanceReportKind,
  type ObligationStatus,
  type PartialFirstMonthMode,
  type PartialFirstMonthTrigger,
  type PaymentSource,
  type RecalcKind,
  type RecalcStatus,
  type RefundBasis,
  type RefundStatus,
  type TariffCategory,
} from '@izumrud/shared';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { PriceVersionInputDto } from '../enrollments-services/tariffs/tariffs.dto.js';
import { DateOnly, OptionalText, trim } from '../children-parents/shared/validation.js';

const MONEY = /^\d{1,12}([.,]\d{1,2})?$/;
const MONTH = /^\d{4}-\d{2}(-01)?$/;
const KEY = /^[A-Za-z0-9_-]{8,80}$/;
const Money = (required = true) =>
  required
    ? [trim, IsString(), Matches(MONEY, { message: 'Сумма: число, до 2 знаков после точки' })]
    : [];
const RequestKey = () => [IsString(), Matches(KEY, { message: 'Ключ повтора формы' })];
const Bool = Transform(
  ({ value }: { value: unknown }) => value === true || value === 'true' || value === '1',
);
/** Список UUID из multipart (через запятую) или JSON-массива. */
const IdList = Transform(({ value }: { value: unknown }) =>
  Array.isArray(value)
    ? value
    : typeof value === 'string' && value.trim()
      ? value
          .split(',')
          .map((v) => v.trim())
          .filter(Boolean)
      : undefined,
);
function apply(target: object, key: string, decorators: PropertyDecorator[]) {
  for (const d of decorators) d(target, key);
}

export class PageQueryDto {
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  pageSize?: number;
  @ApiPropertyOptional() @OptionalText(120) search?: string;
}

export class ChargeQueryDto extends PageQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() childId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() serviceId?: string;
  @ApiPropertyOptional({ example: '2026-12' }) @IsOptional() @Matches(MONTH) period?: string;
  @ApiPropertyOptional({ enum: CHARGE_STATUSES })
  @IsOptional()
  @IsIn(CHARGE_STATUSES)
  status?: ChargeStatus;
  @ApiPropertyOptional({ enum: TARIFF_CATEGORIES })
  @IsOptional()
  @IsIn(TARIFF_CATEGORIES)
  category?: TariffCategory;
  @ApiPropertyOptional() @IsOptional() @IsUUID() directionId?: string;
}

export class PaymentQueryDto extends PageQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() childId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() methodId?: string;
  @ApiPropertyOptional() @IsOptional() @DateOnly() from?: string;
  @ApiPropertyOptional() @IsOptional() @DateOnly() to?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() authorId?: string;
  @ApiPropertyOptional({ enum: PAYMENT_SOURCES })
  @IsOptional()
  @IsIn(PAYMENT_SOURCES)
  source?: PaymentSource;
  @ApiPropertyOptional({ enum: TARIFF_CATEGORIES })
  @IsOptional()
  @IsIn(TARIFF_CATEGORIES)
  category?: TariffCategory;
  @ApiPropertyOptional() @IsOptional() @IsUUID() directionId?: string;
}

/** Ручная оплата (ТЗ 2.2.8): multipart с необязательным файлом чека. Автор — из сессии. */
export class CreatePaymentDto {
  @ApiProperty() @IsUUID() childId!: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiProperty({ example: '24000.00' }) amount!: string;
  @ApiProperty() @IsUUID() methodId!: string;
  @ApiProperty({ example: '2026-12-04' }) @DateOnly() paidOn!: string;
  @ApiPropertyOptional() @OptionalText(500) purpose?: string;
  @ApiPropertyOptional() @OptionalText(2000) comment?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() sellerId?: string;
  @ApiPropertyOptional({ type: [String], description: 'Явное назначение на начисления' })
  @IdList
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID('all', { each: true })
  chargeIds?: string[];
  @ApiPropertyOptional({ description: 'Запрос учёта «Проверка оплаты», который закрывает оплата' })
  @IsOptional()
  @IsUUID()
  taskId?: string;
  @ApiPropertyOptional({
    maxLength: 100,
    description:
      'Ф8: номер чека или перевода. Обязателен, если у способа оплаты requiresReference (400). Не уникален: повтор даёт warnings в ответе.',
  })
  @OptionalText(100)
  externalReference?: string;
  @ApiProperty() requestKey!: string;
}
apply(CreatePaymentDto.prototype, 'amount', Money());
apply(CreatePaymentDto.prototype, 'requestKey', [
  ...RequestKey(),
  // Префиксы зарезервированы под внутренние ключи оплаты при оформлении (`enr-…-pay`, `trial-…-pay`).
  Matches(/^(?!(enr|trial)-)/i, { message: 'Ключ повтора формы: зарезервированный префикс' }),
]);

export class PaymentPreviewDto {
  @ApiProperty() @IsUUID() childId!: string;
  @ApiProperty() amount!: string;
  @ApiPropertyOptional({ type: [String] })
  @IdList
  @IsOptional()
  @IsArray()
  @IsUUID('all', { each: true })
  chargeIds?: string[];
}
apply(PaymentPreviewDto.prototype, 'amount', Money());

export class AllocationLineDto {
  @ApiProperty() @IsUUID() chargeId!: string;
  @ApiProperty() amount!: string;
}
apply(AllocationLineDto.prototype, 'amount', Money());

export class ReallocateDto {
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите причину' })
  @MaxLength(1000)
  reason!: string;
  @ApiProperty({ type: [AllocationLineDto] })
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => AllocationLineDto)
  lines!: AllocationLineDto[];
  @ApiProperty() @IsString() expectedVersion!: string;
}

export class OffsetDto {
  @ApiProperty() @IsUUID() childId!: string;
  @ApiProperty() amount!: string;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsUUID('all', { each: true })
  chargeIds?: string[];
  @ApiProperty() @IsString() expectedVersion!: string;
  @ApiProperty({ description: 'Явное подтверждение зачёта (ТЗ 2.2.11)' })
  @IsBoolean()
  confirm!: boolean;
}
apply(OffsetDto.prototype, 'amount', Money());

export class PaymentMethodCreateDto {
  @ApiProperty() @IsUUID() organizationId!: string;
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(120) name!: string;
  @ApiPropertyOptional() @OptionalText(200) channel?: string;
  @ApiPropertyOptional({
    description: 'Ф8: номер чека/перевода обязателен при оплате этим способом',
  })
  @IsOptional()
  @IsBoolean()
  requiresReference?: boolean;
}

export class PaymentMethodUpdateDto {
  @ApiPropertyOptional()
  @IsOptional()
  @trim
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name?: string;
  @ApiPropertyOptional() @OptionalText(200) channel?: string | null;
  @ApiPropertyOptional({ enum: ['ACTIVE', 'ARCHIVED'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'ARCHIVED'])
  status?: 'ACTIVE' | 'ARCHIVED';
  @ApiPropertyOptional({
    description: 'Ф8: номер чека/перевода обязателен при оплате этим способом',
  })
  @IsOptional()
  @IsBoolean()
  requiresReference?: boolean;
}

export class ManualChargeDto {
  @ApiProperty() @IsUUID() serviceId!: string;
  @ApiProperty({ example: '2026-12' }) @Matches(MONTH) period!: string;
  @ApiProperty() amount!: string;
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите причину' })
  @MaxLength(1000)
  reason!: string;
  @ApiProperty() requestKey!: string;
}
apply(ManualChargeDto.prototype, 'amount', Money());
apply(ManualChargeDto.prototype, 'requestKey', RequestKey());

export class AdjustChargeDto {
  @ApiProperty({ enum: ['CORRECTION', 'WRITE_OFF'] }) @IsIn(['CORRECTION', 'WRITE_OFF']) kind!:
    'CORRECTION' | 'WRITE_OFF';
  @ApiProperty() amount!: string;
  @ApiPropertyOptional({ enum: ['DECREASE', 'INCREASE'] })
  @IsOptional()
  @IsIn(['DECREASE', 'INCREASE'])
  direction?: 'DECREASE' | 'INCREASE';
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите причину' })
  @MaxLength(1000)
  reason!: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() taskId?: string;
  @ApiProperty() requestKey!: string;
}
apply(AdjustChargeDto.prototype, 'amount', Money());
apply(AdjustChargeDto.prototype, 'requestKey', RequestKey());

export class AccountAdjustDto {
  @ApiProperty() amount!: string;
  @ApiProperty({ enum: ['CREDIT', 'DEBIT'] }) @IsIn(['CREDIT', 'DEBIT']) direction!:
    'CREDIT' | 'DEBIT';
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(1000) reason!: string;
  @ApiProperty() requestKey!: string;
}
apply(AccountAdjustDto.prototype, 'amount', Money());
apply(AccountAdjustDto.prototype, 'requestKey', RequestKey());

export class AccountsQueryDto extends PageQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional() @IsOptional() @Bool @IsBoolean() nonZero?: boolean;
}

export class StatementQueryDto {
  @ApiPropertyOptional() @IsOptional() @DateOnly() from?: string;
  @ApiPropertyOptional() @IsOptional() @DateOnly() to?: string;
}

export class ObligationsQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional() @IsOptional() @DateOnly() from?: string;
  @ApiPropertyOptional() @IsOptional() @DateOnly() to?: string;
  @ApiPropertyOptional({ enum: OBLIGATION_STATUSES })
  @IsOptional()
  @IsIn(OBLIGATION_STATUSES)
  status?: ObligationStatus;
  @ApiPropertyOptional() @OptionalText(120) search?: string;
}

export class RefundCreateDto {
  @ApiProperty() @IsUUID() childId!: string;
  @ApiProperty() amount!: string;
  @ApiProperty({ enum: REFUND_BASES }) @IsIn(REFUND_BASES) basis!: RefundBasis;
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите основание' })
  @MaxLength(1000)
  reason!: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() sourcePaymentId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() sourceChargeId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() taskId?: string;
  @ApiProperty() requestKey!: string;
}
apply(RefundCreateDto.prototype, 'amount', Money());
apply(RefundCreateDto.prototype, 'requestKey', RequestKey());

export class RefundQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() childId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional({ enum: REFUND_STATUSES })
  @IsOptional()
  @IsIn(REFUND_STATUSES)
  status?: RefundStatus;
  @ApiPropertyOptional() @IsOptional() @DateOnly() from?: string;
  @ApiPropertyOptional() @IsOptional() @DateOnly() to?: string;
}

export class NoteDto {
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Обязательное поле' })
  @MaxLength(2000)
  note!: string;
}

export class ReasonDto {
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите причину' })
  @MaxLength(2000)
  reason!: string;
}

export class RecalcCreateDto {
  @ApiProperty({ enum: ['SICK', 'VACATION', 'INDIVIDUAL'] })
  @IsIn(['SICK', 'VACATION', 'INDIVIDUAL'])
  kind!: 'SICK' | 'VACATION' | 'INDIVIDUAL';
  @ApiProperty() @IsUUID() childId!: string;
  @ApiProperty() @IsUUID() serviceId!: string;
  @ApiProperty() @DateOnly() periodFrom!: string;
  @ApiProperty() @DateOnly() periodTo!: string;
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите основание' })
  @MaxLength(2000)
  basis!: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() childDocumentId?: string;
  @ApiPropertyOptional({ enum: ['APPLICATION', 'MEMO'] })
  @IsOptional()
  @IsIn(['APPLICATION', 'MEMO'])
  basisType?: 'APPLICATION' | 'MEMO';
  @ApiPropertyOptional() @IsOptional() @IsString() requestedAmount?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() chargeId?: string;
  @ApiPropertyOptional({ description: 'Запрос учёта, из которого проводится перерасчёт' })
  @IsOptional()
  @IsUUID()
  taskId?: string;
  @ApiProperty() requestKey!: string;
}
apply(RecalcCreateDto.prototype, 'requestKey', RequestKey());

export class RecalcDecisionDto {
  @ApiProperty({ enum: ['APPROVE', 'REJECT'] }) @IsIn(['APPROVE', 'REJECT']) decision!:
    'APPROVE' | 'REJECT';
  @ApiPropertyOptional() @IsOptional() @IsString() amount?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() chargeId?: string;
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите решение' })
  @MaxLength(2000)
  comment!: string;
}

export class RecalcQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() childId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional({ enum: RECALC_KINDS }) @IsOptional() @IsIn(RECALC_KINDS) kind?: RecalcKind;
  @ApiPropertyOptional({ enum: RECALC_STATUSES })
  @IsOptional()
  @IsIn(RECALC_STATUSES)
  status?: RecalcStatus;
  @ApiPropertyOptional({
    description:
      'true — только мои: тренеры из закреплений отдела учёта (У1; фильтр, не граница доступа — область прав не расширяется)',
  })
  @MineFlag
  @IsOptional()
  @IsBoolean()
  mine?: boolean;
}

export class DebtorQueryDto extends PageQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() coachId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() responsibleId?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(MONTH) period?: string;
  @ApiPropertyOptional() @IsOptional() @Bool @IsBoolean() includeExpelled?: boolean;
  @ApiPropertyOptional() @IsOptional() @Matches(MONEY) minDebt?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(3650)
  minDays?: number;
}

export class DebtorSummaryQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(3)
  @Max(24)
  months?: number;
}

export class ReportQueryDto {
  @ApiPropertyOptional() @IsOptional() @DateOnly() from?: string;
  @ApiPropertyOptional() @IsOptional() @DateOnly() to?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() methodId?: string;
  @ApiPropertyOptional({ enum: TARIFF_CATEGORIES })
  @IsOptional()
  @IsIn(TARIFF_CATEGORIES)
  category?: TariffCategory;
  @ApiPropertyOptional() @IsOptional() @IsUUID() directionId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() authorId?: string;
}

export class ReportKindParam {
  @ApiProperty({ enum: FINANCE_REPORTS }) @IsIn(FINANCE_REPORTS) kind!: FinanceReportKind;
}

export class ReconciliationQueryDto {
  @ApiProperty() @DateOnly() from!: string;
  @ApiProperty() @DateOnly() to!: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() childId?: string;
}

export class ClosePeriodDto {
  @ApiProperty() @IsUUID() organizationId!: string;
  @ApiProperty({ example: '2026-11' }) @Matches(MONTH) month!: string;
}

export class OrganizationQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
}

export class FinanceSettingsDto {
  @ApiProperty() @IsUUID() organizationId!: string;
  @ApiProperty({ example: '2026-12', nullable: true })
  @IsOptional()
  @Matches(MONTH)
  accrualStartMonth?: string | null;
  @ApiPropertyOptional({ description: 'Автозачёт остатка при ежемесячном начислении' })
  @IsOptional()
  @IsBoolean()
  autoOffsetOnAccrual?: boolean;
}

/** Ф2/А1: режим первого неполного месяца и напоминание продавцу (PATCH /finance/settings). */
export class FinanceSettingsPatchDto {
  @ApiProperty() @IsUUID() organizationId!: string;
  @ApiPropertyOptional({
    enum: PARTIAL_FIRST_MONTH_MODES,
    description:
      'PRORATE — ТЗ 2.2.5 (по умолчанию); FULL_THEN_RECALC — полная цена, затем перерасчёт',
  })
  @IsOptional()
  @IsIn(PARTIAL_FIRST_MONTH_MODES)
  partialFirstMonthMode?: PartialFirstMonthMode;
  @ApiPropertyOptional({
    enum: PARTIAL_FIRST_MONTH_TRIGGERS,
    nullable: true,
    description: 'Обязателен для FULL_THEN_RECALC',
  })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsIn(PARTIAL_FIRST_MONTH_TRIGGERS)
  partialFirstMonthTrigger?: PartialFirstMonthTrigger | null;
  @ApiPropertyOptional({
    description: 'Напоминание продавцу о неоплаченных абонементах (по умолчанию выключено)',
  })
  @IsOptional()
  @IsBoolean()
  awaitingReminderEnabled?: boolean;
  @ApiPropertyOptional({ example: '18:00', description: 'Время напоминания, Asia/Almaty (ЧЧ:ММ)' })
  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'Время в формате ЧЧ:ММ' })
  awaitingReminderTime?: string;
}

export class AwaitingPaymentQueryDto extends PageQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional({
    description: 'Только мои: продавец абонемента = текущий пользователь (Q-FB17-12)',
  })
  @IsOptional()
  @Bool
  @IsBoolean()
  mine?: boolean;
  @ApiPropertyOptional({ enum: AWAITING_STATUSES })
  @IsOptional()
  @IsIn(AWAITING_STATUSES)
  status?: AwaitingStatus;
}

export class MassRecalcPreviewDto {
  @ApiPropertyOptional({ description: 'Существующая версия цены (обычный путь, будущий месяц)' })
  @ValidateIf((o: MassRecalcPreviewDto) => !o.retroactive)
  @IsUUID()
  priceVersionId?: string;
  @ApiPropertyOptional({ example: '2027-01-01', description: 'Первое число будущего месяца' })
  @ValidateIf((o: MassRecalcPreviewDto) => !o.retroactive)
  @DateOnly()
  effectiveFrom?: string;
  @ApiPropertyOptional({
    description: 'Задним числом: с 1-го числа текущего или прошлого месяца (отдельное право)',
  })
  @IsOptional()
  @IsBoolean()
  retroactive?: boolean;
  @ApiPropertyOptional({
    type: () => PriceVersionInputDto,
    description:
      'Задним числом: новая цена (сумма, область, дата начала = 1-е число текущего/прошлого месяца); версия создаётся при подтверждении',
  })
  @ValidateIf((o: MassRecalcPreviewDto) => Boolean(o.retroactive))
  @ValidateNested()
  @Type(() => PriceVersionInputDto)
  price?: PriceVersionInputDto;
}

export class MassRecalcApplyDto extends MassRecalcPreviewDto {
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите основание' })
  @MaxLength(2000)
  reason!: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) expectedServices!: number;
  @ApiPropertyOptional({ description: 'Ожидаемая сумма разницы из предпросмотра (задним числом)' })
  @IsOptional()
  @IsString()
  expectedTotal?: string;
  @ApiProperty() requestKey!: string;
}
apply(MassRecalcApplyDto.prototype, 'requestKey', RequestKey());

export class BankQueryDto {
  @ApiPropertyOptional({ enum: BANK_OPERATION_STATUSES })
  @IsOptional()
  @IsIn(BANK_OPERATION_STATUSES)
  status?: BankOperationStatus;
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
}

export class BankLinkDto {
  @ApiProperty() @IsUUID() childId!: string;
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите основание' })
  @MaxLength(1000)
  comment!: string;
}

export class BankRegisterDto {
  @ApiProperty() @IsUUID() organizationId!: string;
  @ApiProperty() amount!: string;
  @ApiProperty() @DateOnly() operationDate!: string;
  @ApiProperty() @IsUUID() methodId!: string;
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите назначение' })
  @MaxLength(500)
  purpose!: string;
  @ApiPropertyOptional() @OptionalText(255) payerName?: string;
}
apply(BankRegisterDto.prototype, 'amount', Money());

export class TrialOffsetDto {
  @ApiProperty() @IsUUID() trialBookingId!: string;
  @ApiProperty() @IsUUID() serviceId!: string;
  @ApiProperty() requestKey!: string;
  @ApiPropertyOptional({ description: 'Обязательна при зачёте после окна' })
  @OptionalText(500)
  reason?: string | null;
}
apply(TrialOffsetDto.prototype, 'requestKey', RequestKey());

export class TrialOffsetCandidateQueryDto {
  @ApiProperty() @IsUUID() childId!: string;
}
