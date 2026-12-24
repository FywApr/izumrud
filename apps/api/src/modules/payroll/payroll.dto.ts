import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  PAY_TYPES,
  PAYOUT_STATUSES,
  PAYROLL_EXPORT_KINDS,
  PAYROLL_ITEM_KINDS,
  type PayType,
  type PayoutStatus,
  type PayrollExportKind,
  type PayrollItemKind,
} from '@izumrud/shared';
import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  IsBoolean,
} from 'class-validator';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const MONTH_MSG = 'Месяц в формате ГГГГ-ММ';
const trim = Transform(({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value,
);

export class OrgQueryDto {
  @ApiProperty() @IsUUID() organizationId: string;
}

export class PeriodListQueryDto extends OrgQueryDto {
  @ApiPropertyOptional({ description: 'Год (по умолчанию текущий)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  year?: number;
}

export class RunDto {
  @ApiProperty() @IsUUID() organizationId: string;
  @ApiProperty({ description: 'Ключ идемпотентности (повтор формы не создаёт новый запуск)' })
  @trim
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  requestKey: string;
  @ApiPropertyOptional({ description: 'Момент среза (ISO 8601); по умолчанию — сейчас' })
  @IsOptional()
  @IsISO8601()
  cutoff?: string;
}

export class PreviewDto {
  @ApiProperty() @IsUUID() organizationId: string;
  @ApiPropertyOptional() @IsOptional() @IsISO8601() cutoff?: string;
}

export class TransitionDto {
  @ApiProperty() @IsUUID() organizationId: string;
  @ApiPropertyOptional({ description: 'Причина (обязательна при возврате)' })
  @trim
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  reason?: string;
}

export class StatementListQueryDto extends OrgQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() employeeId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() departmentId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() positionId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional({ enum: PAY_TYPES }) @IsOptional() @IsIn(PAY_TYPES) payType?: PayType;
  @ApiPropertyOptional({ enum: ['UNRESOLVED', 'OK'] })
  @IsOptional()
  @IsIn(['UNRESOLVED', 'OK'])
  status?: 'UNRESOLVED' | 'OK';
  @ApiPropertyOptional({ enum: PAYOUT_STATUSES })
  @IsOptional()
  @IsIn(PAYOUT_STATUSES)
  payoutStatus?: PayoutStatus;
  @ApiPropertyOptional() @trim @IsOptional() @IsString() @MaxLength(100) search?: string;
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;
  @ApiPropertyOptional({ default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  pageSize: number = 50;
}

export class CommentDto {
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(4000) text: string;
}

export class CorrectionDto {
  @ApiProperty({ description: 'Ключ строки ведомости (lineKey)' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  lineKey: string;
  @ApiProperty({ description: 'Новое значение суммы строки, строкой, до 2 знаков' })
  @IsString()
  @MaxLength(20)
  newAmount: string;
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(2000) reason: string;
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(80) requestKey: string;
}

export class OneOffDto {
  @ApiProperty() @IsUUID() organizationId: string;
  @ApiProperty() @IsUUID() employeeId: string;
  @ApiProperty({ description: 'Месяц ГГГГ-ММ' })
  @Matches(MONTH, { message: MONTH_MSG })
  month: string;
  @ApiProperty({ enum: PAYROLL_ITEM_KINDS }) @IsIn(PAYROLL_ITEM_KINDS) kind: PayrollItemKind;
  @ApiProperty({ description: 'Сумма > 0, строкой' }) @IsString() @MaxLength(20) amount: string;
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(2000) reason: string;
  @ApiPropertyOptional({ description: 'Тип из справочника (должен быть утверждён)' })
  @IsOptional()
  @IsUUID()
  itemTypeId?: string;
  @ApiPropertyOptional({
    description:
      'З4: вид «Корректировка ваучера за месяц» (ручная сумма; вид создаётся в справочнике при первом использовании). Нельзя вместе с itemTypeId',
  })
  @IsOptional()
  @IsBoolean()
  voucherAdjustment?: boolean;
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(80) requestKey: string;
}

export class OneOffCancelDto {
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(2000) reason: string;
}

export class RegisterPayoutDto {
  @ApiProperty({ description: 'Сумма > 0 строкой, до 2 знаков; Σ выплат ≤ «К выплате»' })
  @IsString()
  @MaxLength(20)
  amount: string;
  @ApiProperty({ description: 'Дата фактической операции ГГГГ-ММ-ДД (не в будущем)' })
  @IsString()
  @MaxLength(10)
  paidOn: string;
  @ApiProperty({ description: 'Способ выплаты (текст)' })
  @trim
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  method: string;
  @ApiPropertyOptional({ description: 'Реквизиты операции (номер платёжки и т. п.)' })
  @trim
  @IsOptional()
  @IsString()
  @MaxLength(120)
  reference?: string;
  @ApiProperty({ description: 'Ключ идемпотентности' })
  @trim
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  requestKey: string;
}

export class ReversePayoutDto {
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(2000) reason: string;
  @ApiProperty({ description: 'Ключ идемпотентности' })
  @trim
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  requestKey: string;
}

export class ExportQueryDto extends StatementListQueryDto {
  @ApiProperty({ enum: PAYROLL_EXPORT_KINDS }) @IsIn(PAYROLL_EXPORT_KINDS) kind: PayrollExportKind;
}
