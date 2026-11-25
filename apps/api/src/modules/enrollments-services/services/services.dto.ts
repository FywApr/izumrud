import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { DISCOUNT_TYPES, MAX_DURATION_MONTHS, type DiscountType } from '@izumrud/shared';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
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
  ValidateNested,
} from 'class-validator';
import { DateOnly, OptionalText, trim } from '../../children-parents/shared/validation.js';

export class DiscountDto {
  @ApiProperty({ enum: DISCOUNT_TYPES }) @IsIn(DISCOUNT_TYPES) type: DiscountType;
  @ApiPropertyOptional({ example: '10', description: 'Процент (для ставок, не заданных ТЗ)' })
  @IsOptional()
  @Matches(/^\d{1,3}(\.\d{1,2})?$/, { message: 'Процент, до 2 знаков' })
  percent?: string;
  @ApiPropertyOptional({ example: '2027-05-31' }) @IsOptional() @DateOnly() validUntil?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() relativeChildId?: string;
  @ApiPropertyOptional() @OptionalText(500) reason?: string;
}

class ConditionCoreDto {
  @ApiProperty() @IsUUID() tariffId: string;
  @ApiProperty({ type: [String], description: 'Слоты расписания группы (дни занятий)' })
  @IsArray()
  @ArrayMaxSize(7)
  @IsUUID('all', { each: true })
  slotIds: string[];
  @ApiProperty({ minimum: 1, maximum: MAX_DURATION_MONTHS })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_DURATION_MONTHS)
  durationMonths: number;
  @ApiProperty({ type: DiscountDto })
  @ValidateNested()
  @Type(() => DiscountDto)
  discount: DiscountDto;
}

export class QuoteDto extends ConditionCoreDto {
  @ApiProperty() @IsUUID() childId: string;
  @ApiProperty() @IsUUID() branchId: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() groupId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() coachId?: string;
  @ApiProperty({ example: '2026-12-01' }) @DateOnly() startDate: string;
}

export class CreateEnrollmentDto extends QuoteDto {
  @ApiPropertyOptional({ description: 'Номер заявки (ваучерные тарифы)' })
  @OptionalText(64)
  voucherApplicationNumber?: string;
  @ApiPropertyOptional() @OptionalText(2000) comment?: string;
}

export class OptionsQueryDto {
  @ApiProperty() @IsUUID() branchId: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() coachId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() groupId?: string;
}

export class ChangeConditionsDto extends ConditionCoreDto {
  @ApiProperty({ example: '2026-12-01' }) @DateOnly() effectiveFrom: string;
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите основание' })
  @MaxLength(1000)
  reason: string;
  @ApiPropertyOptional() @OptionalText(2000) comment?: string;
}

export class RequestActionDto {
  @ApiPropertyOptional() @OptionalText(1000) comment?: string;
}

export class RejectDto {
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите причину' })
  @MaxLength(1000)
  comment: string;
}

export class EndServiceDto {
  @ApiProperty({ example: '2026-12-31' }) @DateOnly() endDate: string;
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите причину' })
  @MaxLength(1000)
  reason: string;
}

export class ExpelDto extends EndServiceDto {}

export class TransferDto {
  @ApiProperty() @IsUUID() branchId: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() groupId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() coachId?: string;
  @ApiPropertyOptional({ description: 'Новый тариф, если прежний несовместим с новой группой' })
  @IsOptional()
  @IsUUID()
  tariffId?: string;
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMaxSize(7)
  @IsUUID('all', { each: true })
  slotIds: string[];
  @ApiProperty({ example: '2026-12-15' }) @DateOnly() transferDate: string;
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите причину' })
  @MaxLength(1000)
  reason: string;
  @ApiPropertyOptional({
    description: 'Ключ запроса (UUID формы): повтор возвращает уже выполненный перевод',
  })
  @IsOptional()
  @IsUUID()
  requestKey?: string;
}
