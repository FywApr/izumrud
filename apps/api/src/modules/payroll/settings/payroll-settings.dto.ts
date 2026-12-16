import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  KPI_CODES,
  PAYROLL_BASE_REFS,
  PAYROLL_ITEM_KINDS,
  PAYROLL_VALUE_MODES,
  PAY_TYPES,
  RATE_LESSON_KINDS,
  RATE_MODES,
  ROLE_CODES,
  SALARY_FOR_TAX_MODES,
  TAX_PAYERS,
  type KpiCode,
  type PayType,
  type PayrollBaseRef,
  type PayrollItemKind,
  type PayrollValueMode,
  type RateLessonKind,
  type RateMode,
  type SalaryForTaxMode,
  type TaxPayer,
} from '@izumrud/shared';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])(-01)?$/;
const trim = Transform(({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value,
);
const emptyToUndefined = Transform(({ value }: { value: unknown }) =>
  value === '' ? undefined : value,
);
const toBool = Transform(({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value,
);
const MONTH_MSG = 'Месяц в формате ГГГГ-ММ';

/** Числа денег/процентов/планов передаются строками (не float); точность проверяет сервис. */
const Str =
  (max = 32) =>
  (target: object, key: string) => {
    IsString()(target, key);
    MaxLength(max)(target, key);
  };

export class OrganizationQueryDto {
  @ApiProperty() @IsUUID() organizationId: string;
}

export class OptionalOrganizationQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
}

// --------------------------------------------------------------- условия оплаты

export class KpiOverrideDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() enabled?: boolean;
  @ApiPropertyOptional({ description: 'Строка, до 4 знаков' }) @IsOptional() @Str() plan?: string;
  @ApiPropertyOptional({ description: 'Строка, 0..100, до 2 знаков' })
  @IsOptional()
  @Str()
  weightPercent?: string;
  @ApiPropertyOptional({ description: 'Строка, до 2 знаков' }) @IsOptional() @Str() fund?: string;
}

export class CreatePayTermDto {
  @ApiProperty({ enum: PAY_TYPES }) @IsIn(PAY_TYPES) payType: PayType;
  @ApiProperty({ description: 'С какого месяца действует версия: ГГГГ-ММ' })
  @trim
  @Matches(MONTH, { message: MONTH_MSG })
  validFrom: string;
  @ApiPropertyOptional({ description: 'Оклад (FIXED — обязателен; PIECE_KPI — индивидуально)' })
  @emptyToUndefined
  @IsOptional()
  @Str()
  baseSalary?: string;
  @ApiPropertyOptional({
    enum: SALARY_FOR_TAX_MODES,
    description: '«Оклад к вычету», только хранение',
  })
  @IsOptional()
  @IsIn(SALARY_FOR_TAX_MODES)
  salaryForTaxMode?: SalaryForTaxMode;
  @ApiPropertyOptional({ description: 'Сумма (FIXED) или процент (PERCENT)' })
  @emptyToUndefined
  @IsOptional()
  @Str()
  salaryForTaxValue?: string;
  @ApiPropertyOptional({ description: 'Шаблон мотивации (обязателен для PIECE_KPI)' })
  @IsOptional()
  @IsUUID()
  motivationTemplateId?: string;
  @ApiPropertyOptional() @emptyToUndefined @IsOptional() @Str() plannedWorkHours?: string;
  @ApiPropertyOptional() @emptyToUndefined @IsOptional() @Str() percentBonusRate?: string;
  @ApiPropertyOptional() @emptyToUndefined @IsOptional() @Str() voucherChildBonus?: string;
  @ApiPropertyOptional({
    description:
      'Индивидуальные переопределения KPI: { RETENTION: { enabled, plan, weightPercent, fund } }',
  })
  @IsOptional()
  @IsObject()
  kpiOverrides?: Partial<Record<KpiCode, KpiOverrideDto>>;
  @ApiPropertyOptional() @trim @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class PayTermListQueryDto extends PaginationQueryDto {
  @ApiProperty() @IsUUID() organizationId: string;
  @ApiPropertyOptional({ description: 'Поиск по ФИО / табельному номеру' })
  @trim
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() departmentId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() positionId?: string;
  @ApiPropertyOptional({ enum: PAY_TYPES, description: 'Тип оплаты текущей версии (2.3.12)' })
  @IsOptional()
  @IsIn(PAY_TYPES)
  payType?: PayType;
  @ApiPropertyOptional({ description: 'Статус сотрудника: ACTIVE / DISMISSED / …' })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  status?: string;
  @ApiPropertyOptional({ description: 'На месяц ГГГГ-ММ (по умолчанию текущий)' })
  @trim
  @IsOptional()
  @Matches(MONTH, { message: MONTH_MSG })
  month?: string;
}

// --------------------------------------------------------------------- ставки

export class CreateCoachRateDto {
  @ApiProperty() @IsUUID() organizationId: string;
  @ApiPropertyOptional({
    description: 'Персональная ставка (сотрудник); ровно одно из employeeId/positionId',
  })
  @IsOptional()
  @IsUUID()
  employeeId?: string;
  @ApiPropertyOptional({ description: 'Ставка по должности-шаблону' })
  @IsOptional()
  @IsUUID()
  positionId?: string;
  @ApiProperty({ enum: RATE_LESSON_KINDS }) @IsIn(RATE_LESSON_KINDS) lessonKind: RateLessonKind;
  @ApiProperty({ enum: RATE_MODES }) @IsIn(RATE_MODES) rateMode: RateMode;
  @ApiProperty({ description: 'Процент 0..100 (PERCENT) или сумма (FIXED_AMOUNT), строкой' })
  @Str()
  value: string;
  @ApiProperty({ description: 'С какого месяца: ГГГГ-ММ' })
  @trim
  @Matches(MONTH, { message: MONTH_MSG })
  validFrom: string;
  @ApiPropertyOptional() @trim @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class CoachRateListQueryDto {
  @ApiProperty() @IsUUID() organizationId: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() employeeId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() positionId?: string;
  @ApiPropertyOptional({ enum: RATE_LESSON_KINDS })
  @IsOptional()
  @IsIn(RATE_LESSON_KINDS)
  lessonKind?: RateLessonKind;
  @ApiPropertyOptional({ description: 'Только действующие на текущий месяц и будущие' })
  @toBool
  @IsOptional()
  @IsBoolean()
  currentOnly?: boolean;
}

export class EffectiveRatesQueryDto {
  @ApiProperty() @IsUUID() employeeId: string;
  @ApiPropertyOptional({ description: 'Месяц ГГГГ-ММ (по умолчанию текущий)' })
  @trim
  @IsOptional()
  @Matches(MONTH, { message: MONTH_MSG })
  month?: string;
}

// ------------------------------------------------------------------ справочники

export class CreateItemTypeDto {
  @ApiProperty() @IsUUID() organizationId: string;
  @ApiProperty({ enum: PAYROLL_ITEM_KINDS }) @IsIn(PAYROLL_ITEM_KINDS) kind: PayrollItemKind;
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(255) name: string;
  @ApiPropertyOptional({ enum: PAYROLL_VALUE_MODES })
  @IsOptional()
  @IsIn(PAYROLL_VALUE_MODES)
  valueMode?: PayrollValueMode;
  @ApiPropertyOptional({ description: 'Сумма (FIXED) или процент (PERCENT)' })
  @emptyToUndefined
  @IsOptional()
  @Str()
  value?: string;
  @ApiPropertyOptional({ enum: PAYROLL_BASE_REFS })
  @IsOptional()
  @IsIn(PAYROLL_BASE_REFS)
  baseRef?: PayrollBaseRef;
}

export class UpdateItemTypeDto {
  @ApiPropertyOptional()
  @trim
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name?: string;
  @ApiPropertyOptional({ enum: ['ACTIVE', 'ARCHIVED'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'ARCHIVED'])
  status?: 'ACTIVE' | 'ARCHIVED';
  @ApiPropertyOptional({ enum: PAYROLL_VALUE_MODES })
  @IsOptional()
  @IsIn(PAYROLL_VALUE_MODES)
  valueMode?: PayrollValueMode;
  @ApiPropertyOptional() @emptyToUndefined @IsOptional() @Str() value?: string;
  @ApiPropertyOptional({ enum: PAYROLL_BASE_REFS })
  @IsOptional()
  @IsIn(PAYROLL_BASE_REFS)
  baseRef?: PayrollBaseRef;
}

export class ItemTypeListQueryDto {
  @ApiProperty() @IsUUID() organizationId: string;
  @ApiPropertyOptional({ enum: PAYROLL_ITEM_KINDS })
  @IsOptional()
  @IsIn(PAYROLL_ITEM_KINDS)
  kind?: PayrollItemKind;
  @ApiPropertyOptional() @toBool @IsOptional() @IsBoolean() includeArchived?: boolean;
}

export class TaxRuleVersionInputDto {
  @ApiProperty({ enum: PAYROLL_BASE_REFS }) @IsIn(PAYROLL_BASE_REFS) baseRef: PayrollBaseRef;
  @ApiProperty({ enum: ['FIXED', 'PERCENT'] }) @IsIn(['FIXED', 'PERCENT']) valueMode:
    'FIXED' | 'PERCENT';
  @ApiProperty({ description: 'Сумма (FIXED) или процент (PERCENT)' }) @Str() value: string;
  @ApiProperty({ enum: TAX_PAYERS }) @IsIn(TAX_PAYERS) payer: TaxPayer;
  @ApiProperty({ description: 'ГГГГ-ММ' })
  @trim
  @Matches(MONTH, { message: MONTH_MSG })
  validFrom: string;
  @ApiPropertyOptional() @trim @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class CreateTaxRuleDto extends TaxRuleVersionInputDto {
  @ApiProperty() @IsUUID() organizationId: string;
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(255) name: string;
}

export class UpdateTaxRuleDto {
  @ApiPropertyOptional()
  @trim
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name?: string;
  @ApiPropertyOptional({ enum: ['ACTIVE', 'ARCHIVED'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'ARCHIVED'])
  status?: 'ACTIVE' | 'ARCHIVED';
}

// ------------------------------------------------------------ шаблоны мотивации

export class KpiSettingInputDto {
  @ApiProperty({ enum: KPI_CODES }) @IsIn(KPI_CODES) kpi: KpiCode;
  @ApiPropertyOptional({ default: false }) @IsOptional() @IsBoolean() enabled?: boolean;
  @ApiPropertyOptional({ default: '0' }) @IsOptional() @Str() plan?: string;
  @ApiPropertyOptional({ default: '0' }) @IsOptional() @Str() weightPercent?: string;
  @ApiPropertyOptional({ default: '0' }) @IsOptional() @Str() fund?: string;
}

export class TemplateVersionInputDto {
  @ApiProperty({ description: 'С какого месяца: ГГГГ-ММ' })
  @trim
  @Matches(MONTH, { message: MONTH_MSG })
  validFrom: string;
  @ApiPropertyOptional({ default: '0' }) @emptyToUndefined @IsOptional() @Str() baseSalary?: string;
  @ApiPropertyOptional() @emptyToUndefined @IsOptional() @Str() plannedWorkHours?: string;
  @ApiPropertyOptional({ default: '0', description: 'Процентная премия, % (0 по умолчанию)' })
  @emptyToUndefined
  @IsOptional()
  @Str()
  percentBonusRate?: string;
  @ApiPropertyOptional({ default: '0' })
  @emptyToUndefined
  @IsOptional()
  @Str()
  voucherChildBonus?: string;
  @ApiPropertyOptional({ enum: SALARY_FOR_TAX_MODES })
  @IsOptional()
  @IsIn(SALARY_FOR_TAX_MODES)
  salaryForTaxMode?: SalaryForTaxMode;
  @ApiPropertyOptional() @emptyToUndefined @IsOptional() @Str() salaryForTaxValue?: string;
  @ApiPropertyOptional({
    type: [KpiSettingInputDto],
    description: 'Не указанные KPI создаются выключенными с нулями',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(0)
  @ArrayMaxSize(KPI_CODES.length)
  @ValidateNested({ each: true })
  @Type(() => KpiSettingInputDto)
  kpi?: KpiSettingInputDto[];
  @ApiPropertyOptional() @trim @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class CreateTemplateDto extends TemplateVersionInputDto {
  @ApiProperty() @IsUUID() organizationId: string;
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(255) name: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() positionId?: string;
  @ApiPropertyOptional({ enum: ROLE_CODES }) @IsOptional() @IsIn(ROLE_CODES) roleCode?: string;
}

export class UpdateTemplateDto {
  @ApiPropertyOptional()
  @trim
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name?: string;
  @ApiPropertyOptional({ enum: ['ACTIVE', 'ARCHIVED'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'ARCHIVED'])
  status?: 'ACTIVE' | 'ARCHIVED';
}

export class TemplateListQueryDto {
  @ApiProperty() @IsUUID() organizationId: string;
  @ApiPropertyOptional() @toBool @IsOptional() @IsBoolean() includeArchived?: boolean;
}

export class SetKpiPlanDto {
  @ApiProperty() @IsUUID() employeeId: string;
  @ApiProperty({ description: 'Месяц ГГГГ-ММ' })
  @trim
  @Matches(MONTH, { message: MONTH_MSG })
  month: string;
  @ApiProperty({ enum: KPI_CODES }) @IsIn(KPI_CODES) kpi: KpiCode;
  @ApiProperty({ description: 'План, строкой, до 4 знаков' }) @Str() plan: string;
}

export class KpiPlanQueryDto {
  @ApiProperty() @IsUUID() employeeId: string;
  @ApiPropertyOptional({ description: 'Месяц ГГГГ-ММ' })
  @trim
  @IsOptional()
  @Matches(MONTH, { message: MONTH_MSG })
  month?: string;
}

export class PreviewKpiFactDto {
  @ApiProperty({ description: 'Факт, строкой' }) @Str() fact: string;
  @ApiPropertyOptional({ description: 'Явный план (иначе — план периода/сотрудника/шаблона)' })
  @IsOptional()
  @Str()
  plan?: string;
}

export class MotivationPreviewDto {
  @ApiPropertyOptional({
    description: 'Сотрудник: параметры берутся из его условий оплаты на месяц',
  })
  @IsOptional()
  @IsUUID()
  employeeId?: string;
  @ApiPropertyOptional({
    description: 'Или шаблон (организация обязательна): версия, действующая на месяц',
  })
  @IsOptional()
  @IsUUID()
  templateId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
  @ApiProperty({ description: 'Месяц ГГГГ-ММ' })
  @trim
  @Matches(MONTH, { message: MONTH_MSG })
  month: string;
  @ApiPropertyOptional({ description: 'Явные факты по KPI: { RETENTION: { fact: "92.5" } }' })
  @IsOptional()
  @IsObject()
  kpiFacts?: Partial<Record<KpiCode, PreviewKpiFactDto>>;
  @ApiPropertyOptional({ description: 'Оплаты за основные услуги за период' })
  @emptyToUndefined
  @IsOptional()
  @Str()
  mainServicePayments?: string;
  @ApiPropertyOptional({ description: 'Возвраты за период' })
  @emptyToUndefined
  @IsOptional()
  @Str()
  refunds?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(100000) voucherChildren?: number;
}
