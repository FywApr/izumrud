import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ROYALTY_STATUSES, type RoyaltyStatus } from '@izumrud/shared';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';
import { DateOnly } from '../../children-parents/shared/validation.js';

const trim = Transform(({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value,
);
const toBool = Transform(({ value }: { value: unknown }) =>
  value === 'true' || value === true ? true : value === 'false' || value === false ? false : value,
);
const MONEY = /^\d{1,12}(\.\d{1,2})?$/;
const SIGNED_MONEY = /^-?\d{1,12}(\.\d{1,2})?$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])-01$/;
const REQUEST_KEY = /^[A-Za-z0-9._:-]{8,80}$/;

export class RoyaltyListQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
  @ApiPropertyOptional({ description: 'Первый день месяца, с (ГГГГ-ММ-01)' })
  @IsOptional()
  @Matches(MONTH, { message: 'Месяц — первый день, ГГГГ-ММ-01' })
  from?: string;
  @ApiPropertyOptional({ description: 'Первый день месяца, по (ГГГГ-ММ-01)' })
  @IsOptional()
  @Matches(MONTH, { message: 'Месяц — первый день, ГГГГ-ММ-01' })
  to?: string;
  @ApiPropertyOptional({ enum: ROYALTY_STATUSES.filter((s) => s !== 'DRAFT') })
  @IsOptional()
  @IsIn(ROYALTY_STATUSES.filter((s) => s !== 'DRAFT'))
  status?: Exclude<RoyaltyStatus, 'DRAFT'>;
  @ApiPropertyOptional({ description: 'Только с просроченным долгом' })
  @IsOptional()
  @toBool
  @IsBoolean()
  overdue?: boolean;
}

export class RoyaltyMonthQueryDto {
  @ApiProperty() @IsUUID() organizationId!: string;
  @ApiProperty({ description: 'Первый день месяца (ГГГГ-ММ-01)' })
  @Matches(MONTH, { message: 'Месяц — первый день, ГГГГ-ММ-01' })
  month!: string;
}

export class RoyaltySummaryQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
}

export class RoyaltyCalculateDto extends RoyaltyMonthQueryDto {}

export class RoyaltyPaymentCreateDto {
  @ApiProperty({ example: '50000.00' })
  @trim
  @IsString()
  @Matches(MONEY, { message: 'Сумма: до 2 знаков после точки' })
  amount!: string;
  @ApiProperty({ example: '2026-12-15' }) @DateOnly() paidOn!: string;
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(60) method?: string;
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(1000) comment?: string;
  @ApiProperty({ description: 'Ключ идемпотентности: повтор не создаёт вторую оплату' })
  @trim
  @IsString()
  @Matches(REQUEST_KEY, { message: 'Ключ: 8–80 символов (буквы, цифры, . _ : -)' })
  requestKey!: string;
}

export class RoyaltyPaymentReverseDto {
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MinLength(3) @MaxLength(1000) reason!: string;
  @ApiProperty()
  @trim
  @IsString()
  @Matches(REQUEST_KEY, { message: 'Ключ: 8–80 символов (буквы, цифры, . _ : -)' })
  requestKey!: string;
}

export class RoyaltyAdjustmentCreateDto {
  @ApiProperty({
    example: '-5000.00',
    description: 'Знак: «+» увеличивает, «−» уменьшает начисленное',
  })
  @trim
  @IsString()
  @Matches(SIGNED_MONEY, { message: 'Сумма со знаком: до 2 знаков после точки' })
  amount!: string;
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MinLength(3) @MaxLength(1000) reason!: string;
  @ApiProperty()
  @trim
  @IsString()
  @Matches(REQUEST_KEY, { message: 'Ключ: 8–80 символов (буквы, цифры, . _ : -)' })
  requestKey!: string;
}

export class RoyaltyCalculateAllDto {
  @ApiProperty({ description: 'Первый день закрытого месяца (ГГГГ-ММ-01)' })
  @Matches(MONTH, { message: 'Месяц — первый день, ГГГГ-ММ-01' })
  month!: string;
}
