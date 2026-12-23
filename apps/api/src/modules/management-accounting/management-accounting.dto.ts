import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { ExpenseAllocationMethod, PnlCorrectionsMode, PnlDrillMetric } from '@izumrud/shared';
import { Transform, Type } from 'class-transformer';
import {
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
} from 'class-validator';
import { DateOnly, trim } from '../children-parents/shared/validation.js';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])(-01)?$/;
const KEY = /^[A-Za-z0-9_-]{8,80}$/;
const MONEY = /^\d{1,12}([.,]\d{1,2})?$/;
const Bool = Transform(
  ({ value }: { value: unknown }) => value === true || value === 'true' || value === '1',
);

export const DRILL_METRICS: PnlDrillMetric[] = [
  'CHARGED',
  'VOUCHER_FUNDING',
  'DISCOUNTS',
  'RECALCULATIONS',
  'OTHER_ADJUSTMENTS',
  'WRITE_OFFS',
  'DEBT',
  'PAID',
  'REFUNDS',
  'PRIOR_PERIOD',
  'EXPENSES_REGISTRY',
  'EXPENSES_PAYROLL_MANUAL',
  'EXPENSES_NETWORK_WIDE',
  'FOT',
];

export class PnlQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiProperty({ example: '2026-11-01' })
  @IsString()
  @Matches(MONTH, { message: 'Месяц: ГГГГ-ММ или ГГГГ-ММ-01' })
  month!: string;
  @ApiPropertyOptional({ description: 'Версия фиксации для трёх колонок (по умолчанию последняя)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  version?: number;
}

export class PnlCorrectionsQueryDto extends PnlQueryDto {
  @ApiPropertyOptional({ enum: ['ENTERED_IN_MONTH', 'AFTER_FIXATION'] })
  @IsOptional()
  @IsIn(['ENTERED_IN_MONTH', 'AFTER_FIXATION'])
  mode?: PnlCorrectionsMode;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class PnlDrillQueryDto extends PnlQueryDto {
  @ApiProperty({ enum: DRILL_METRICS }) @IsIn(DRILL_METRICS) metric!: PnlDrillMetric;
  @ApiPropertyOptional({ description: 'UUID направления или `none` — без направления' })
  @IsOptional()
  @Matches(/^(none|[0-9a-fA-F-]{36})$/)
  directionId?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class PnlFixDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
  @ApiProperty()
  @IsString()
  @Matches(MONTH, { message: 'Месяц: ГГГГ-ММ или ГГГГ-ММ-01' })
  month!: string;
  @ApiProperty() @IsString() @Matches(KEY, { message: 'Ключ повтора формы' }) requestKey!: string;
}

export class PnlFixationsQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
  @ApiProperty()
  @IsString()
  @Matches(MONTH, { message: 'Месяц: ГГГГ-ММ или ГГГГ-ММ-01' })
  month!: string;
}

export class AllocationUpdateDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
  @ApiProperty({ enum: ['EQUAL', 'BY_INCOME'], nullable: true })
  @IsOptional()
  @IsIn(['EQUAL', 'BY_INCOME'])
  method!: ExpenseAllocationMethod | null;
  @ApiProperty() @IsBoolean() enabled!: boolean;
}

export class OrgQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
}

export class CategoryListQueryDto extends OrgQueryDto {
  @ApiPropertyOptional() @IsOptional() @Bool @IsBoolean() includeArchived?: boolean;
}

export class CategoryCreateDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите название' })
  @MaxLength(120)
  name!: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isPayroll?: boolean;
}

export class CategoryUpdateDto {
  @ApiPropertyOptional()
  @IsOptional()
  @trim
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name?: string;
  @ApiPropertyOptional({ enum: ['ACTIVE', 'ARCHIVED'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'ARCHIVED'])
  status?: 'ACTIVE' | 'ARCHIVED';
}

export class ExpenseListQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional({ enum: ['ALL', 'NETWORK_WIDE'] })
  @IsOptional()
  @IsIn(['ALL', 'NETWORK_WIDE'])
  scope?: 'ALL' | 'NETWORK_WIDE';
  @ApiPropertyOptional() @IsOptional() @IsUUID() categoryId?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(MONTH) period?: string;
  @ApiPropertyOptional() @IsOptional() @DateOnly() from?: string;
  @ApiPropertyOptional() @IsOptional() @DateOnly() to?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

/** multipart/form-data: файл-основание — в поле `file`. */
export class ExpenseCreateDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
  @ApiPropertyOptional({ description: 'Пусто — общесетевой расход' })
  @Transform(({ value }: { value: unknown }) => (value === '' ? undefined : value))
  @IsOptional()
  @IsUUID()
  branchId?: string;
  @ApiProperty() @IsUUID() categoryId!: string;
  @ApiProperty({ example: '2026-11' })
  @IsString()
  @Matches(MONTH, { message: 'Период: ГГГГ-ММ' })
  period!: string;
  @ApiProperty() @DateOnly() expenseDate!: string;
  @ApiProperty({ example: '150000.00' })
  @trim
  @IsString()
  @Matches(MONEY, { message: 'Сумма: число, до 2 знаков после точки' })
  amount!: string;
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите основание' })
  @MaxLength(2000)
  basis!: string;
  @ApiProperty() @IsString() @Matches(KEY, { message: 'Ключ повтора формы' }) requestKey!: string;
  @ApiPropertyOptional({
    description: 'Подтверждение повторного ручного ввода уже учтённой зарплаты',
  })
  @IsOptional()
  @Bool
  @IsBoolean()
  acknowledgeDuplicate?: boolean;
}

export class ExpenseReverseDto {
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите причину' })
  @MaxLength(2000)
  reason!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Matches(KEY) requestKey?: string;
}
