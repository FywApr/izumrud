import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  PRICE_SCOPES,
  TARIFF_CATEGORIES,
  TARIFF_TABS,
  TRAINING_LEVELS,
  type PriceScope,
  type TariffCategory,
  type TariffTab,
  type TrainingLevel,
} from '@izumrud/shared';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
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
import { DateOnly, OptionalText, trim } from '../../children-parents/shared/validation.js';

/** Деньги — строкой, до 2 знаков (NUMERIC(14,2)). */
export const MONEY = /^\d{1,12}(\.\d{1,2})?$/;
const STATUSES = ['ACTIVE', 'ARCHIVED'] as const;
const nullable = Transform(({ value }: { value: unknown }) => (value === '' ? null : value));

export class PriceVersionInputDto {
  @ApiProperty({ example: '8800.00' })
  @Matches(MONEY, { message: 'Сумма в тенге, до 2 знаков' })
  amount: string;

  @ApiPropertyOptional({ example: '800.00', description: 'Доплата родителя («Ваучер с доплатой»)' })
  @IsOptional()
  @Matches(MONEY, { message: 'Сумма в тенге, до 2 знаков' })
  surchargeAmount?: string;

  @ApiProperty({ example: '2026-12-01' }) @DateOnly() effectiveFrom: string;

  @ApiProperty({ enum: PRICE_SCOPES }) @IsIn(PRICE_SCOPES) scope: PriceScope;

  @ApiPropertyOptional()
  @ValidateIf((o: PriceVersionInputDto) => o.scope === 'CITY')
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите город' })
  @MaxLength(120)
  city?: string;

  @ApiPropertyOptional({ type: [String] })
  @ValidateIf((o: PriceVersionInputDto) => o.scope === 'BRANCHES')
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  branchIds?: string[];

  @ApiPropertyOptional({ description: 'Категория тренера (тарифы с ценой по категории, ТЗ 2.2.3)' })
  @IsOptional()
  @IsUUID()
  coachCategoryId?: string;
  @ApiPropertyOptional() @OptionalText(500) comment?: string;
}

class TariffFieldsDto {
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @nullable @IsUUID() directionId?:
    string | null;
  @ApiPropertyOptional({ enum: TRAINING_LEVELS, nullable: true })
  @IsOptional()
  @nullable
  @IsIn(TRAINING_LEVELS)
  level?: TrainingLevel | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @nullable
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(7)
  lessonsPerWeek?: number | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @nullable
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(62)
  lessonsPerMonth?: number | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @nullable
  @Type(() => Number)
  @IsInt()
  @Min(5)
  @Max(600)
  lessonDurationMinutes?: number | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @nullable
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(3660)
  validityDays?: number | null;
  @ApiPropertyOptional({ enum: PRICE_SCOPES })
  @IsOptional()
  @IsIn(PRICE_SCOPES)
  territory?: PriceScope;
  @ApiPropertyOptional()
  @ValidateIf((o: TariffFieldsDto) => o.territory === 'CITY')
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите город' })
  @MaxLength(120)
  territoryCity?: string;
  @ApiPropertyOptional({ type: [String] })
  @ValidateIf((o: TariffFieldsDto) => o.territory === 'BRANCHES')
  @IsArray()
  @ArrayUnique()
  @IsUUID('all', { each: true })
  territoryBranchIds?: string[];
}

export class CreateTariffDto extends TariffFieldsDto {
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Обязательное поле' })
  @MaxLength(200)
  name: string;
  @ApiProperty({ enum: TARIFF_CATEGORIES }) @IsIn(TARIFF_CATEGORIES) category: TariffCategory;
  @ApiPropertyOptional({
    description:
      'Цена по категории тренера (ТЗ 2.2.3; индивидуальные и дополнительные). Задаётся при создании.',
  })
  @IsOptional()
  @IsBoolean()
  priceByCoachCategory?: boolean;
  @ApiProperty({ type: PriceVersionInputDto, description: 'Первая версия цены' })
  @ValidateNested()
  @Type(() => PriceVersionInputDto)
  price: PriceVersionInputDto;
}

export class UpdateTariffDto extends TariffFieldsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @trim
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name?: string;
  @ApiPropertyOptional({ enum: STATUSES })
  @IsOptional()
  @IsIn(STATUSES)
  status?: (typeof STATUSES)[number];
}

export class TariffsQueryDto {
  @ApiPropertyOptional({
    enum: TARIFF_TABS,
    description:
      'Вкладка справочника: категория (действующие), ARCHIVE (архив любой категории), LEGACY_VOUCHER (прежние ваучерные категории; отметка legacy)',
  })
  @IsOptional()
  @IsIn(TARIFF_TABS)
  tab?: TariffTab;
  @ApiPropertyOptional({ enum: TARIFF_CATEGORIES })
  @IsOptional()
  @IsIn(TARIFF_CATEGORIES)
  category?: TariffCategory;
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(100) search?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  includeArchived?: boolean;
}

export class CoachCategoryDto {
  @ApiProperty({ example: 'Высшая категория' })
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Обязательное поле' })
  @MaxLength(120)
  name: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(999)
  sortOrder?: number;
}

export class UpdateCoachCategoryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @trim
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(999)
  sortOrder?: number;
  @ApiPropertyOptional({ enum: STATUSES })
  @IsOptional()
  @IsIn(STATUSES)
  status?: (typeof STATUSES)[number];
}

export class CreateSurchargeOptionDto {
  @ApiProperty({ example: 'Доплата 5 000 ₸' })
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Обязательное поле' })
  @MaxLength(120)
  name: string;
  @ApiProperty({ example: '5000.00', description: 'Сумма доплаты родителя, больше нуля' })
  @Matches(MONEY, { message: 'Сумма в тенге, до 2 знаков' })
  amount: string;
}

export class UpdateSurchargeOptionDto {
  @ApiPropertyOptional()
  @IsOptional()
  @trim
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name?: string;
  @ApiPropertyOptional({ enum: STATUSES, description: 'ARCHIVED — архив (удаления нет)' })
  @IsOptional()
  @IsIn(STATUSES)
  status?: (typeof STATUSES)[number];
}
