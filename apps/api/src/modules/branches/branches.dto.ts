import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  BRANCH_SORT_FIELDS,
  BRANCH_STATUSES,
  BRANCH_TYPES,
  EQUIPMENT_CONDITIONS,
  EQUIPMENT_KINDS,
  type BranchSortField,
  type BranchStatus,
  type BranchType,
  type EquipmentCondition,
  type EquipmentKind,
} from '@izumrud/shared';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEmail,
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
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { DateOnly, OptionalText, trim } from '../children-parents/shared/validation.js';

const nullable = Transform(({ value }: { value: unknown }) => (value === '' ? null : value));
const AREA = /^\d{1,7}(\.\d{1,2})?$/;
const COORD = /^-?\d{1,3}(\.\d{1,6})?$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$|^24:00$/;

export class TimeIntervalDto {
  @ApiProperty({ example: '09:00' }) @Matches(TIME, { message: 'Время ЧЧ:ММ' }) from: string;
  @ApiProperty({ example: '21:00' }) @Matches(TIME, { message: 'Время ЧЧ:ММ' }) to: string;
}

export class WeeklyDayDto {
  @ApiProperty({ minimum: 1, maximum: 7 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(7)
  dayOfWeek: number;
  @ApiProperty({ type: [TimeIntervalDto] })
  @IsArray()
  @ArrayMaxSize(6)
  @ValidateNested({ each: true })
  @Type(() => TimeIntervalDto)
  intervals: TimeIntervalDto[];
}

class BranchFieldsDto {
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @nullable @OptionalText(120) city?:
    string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @nullable @OptionalText(500) address?:
    string | null;
  @ApiPropertyOptional({ nullable: true, example: '43.238949' })
  @IsOptional()
  @nullable
  @ValidateIf((_, v) => v !== null)
  @Matches(COORD, { message: 'Широта — число до 6 знаков' })
  latitude?: string | null;
  @ApiPropertyOptional({ nullable: true, example: '76.889709' })
  @IsOptional()
  @nullable
  @ValidateIf((_, v) => v !== null)
  @Matches(COORD, { message: 'Долгота — число до 6 знаков' })
  longitude?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @nullable
  @ValidateIf((_, v) => v !== null)
  @Matches(/^\+?[\d\s()-]{10,20}$/, { message: 'Телефон' })
  phone?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @nullable
  @ValidateIf((_, v) => v !== null)
  @IsEmail({}, { message: 'Email' })
  @MaxLength(255)
  email?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @nullable
  @OptionalText(255)
  contactPerson?: string | null;
  @ApiPropertyOptional({ type: [WeeklyDayDto], nullable: true, description: 'Часы работы филиала' })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsArray()
  @ArrayMaxSize(7)
  @ValidateNested({ each: true })
  @Type(() => WeeklyDayDto)
  workingHours?: WeeklyDayDto[] | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @nullable
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  administratorId?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @nullable @OptionalText(2000) comment?:
    string | null;
  @ApiPropertyOptional({ example: 'Asia/Almaty' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z]+\/[A-Za-z_]+$/, { message: 'Часовой пояс IANA' })
  timeZone?: string;
}

export class CreateBranchDto extends BranchFieldsDto {
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Обязательное поле' })
  @MaxLength(255)
  name: string;
  @ApiProperty({ description: 'Организация-владелец (её тип = тип филиала)' })
  @IsUUID()
  organizationId: string;
  @ApiProperty({ enum: BRANCH_TYPES }) @IsIn(BRANCH_TYPES) type: BranchType;
}

export class UpdateBranchDto extends BranchFieldsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @trim
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name?: string;
}

export class BranchStatusDto {
  @ApiProperty({ enum: BRANCH_STATUSES }) @IsIn(BRANCH_STATUSES) status: BranchStatus;
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите основание' })
  @MaxLength(1000)
  reason: string;
}

const toInt = Transform(({ value }: { value: unknown }) =>
  value === undefined || value === '' ? undefined : Number(value),
);

export class BranchListQueryDto {
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(100) search?: string;
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(120) city?: string;
  @ApiPropertyOptional({ enum: BRANCH_STATUSES })
  @IsOptional()
  @IsIn(BRANCH_STATUSES)
  status?: BranchStatus;
  @ApiPropertyOptional({ enum: BRANCH_TYPES }) @IsOptional() @IsIn(BRANCH_TYPES) type?: BranchType;
  @ApiPropertyOptional() @IsOptional() @IsUUID() administratorId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
  @ApiPropertyOptional({ example: '2026-11-01' }) @IsOptional() @DateOnly() from?: string;
  @ApiPropertyOptional({ example: '2026-11-30' }) @IsOptional() @DateOnly() to?: string;
  @ApiPropertyOptional({ enum: BRANCH_SORT_FIELDS })
  @IsOptional()
  @IsIn(BRANCH_SORT_FIELDS)
  sort?: BranchSortField;
  @ApiPropertyOptional({ enum: ['asc', 'desc'] }) @IsOptional() @IsIn(['asc', 'desc']) order?:
    'asc' | 'desc';
  @ApiPropertyOptional() @IsOptional() @toInt @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional() @IsOptional() @toInt @IsInt() @Min(1) @Max(100) pageSize?: number;
}

export class PeriodQueryDto {
  @ApiPropertyOptional({ example: '2026-11-01' }) @IsOptional() @DateOnly() from?: string;
  @ApiPropertyOptional({ example: '2026-11-30' }) @IsOptional() @DateOnly() to?: string;
}

export class OrganizationsQueryDto {
  @ApiPropertyOptional({ enum: BRANCH_TYPES }) @IsOptional() @IsIn(BRANCH_TYPES) type?: BranchType;
}

// ---------------------------------------------------------------------------
// Характеристика
// ---------------------------------------------------------------------------
export class SaveProfileDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 6 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(6)
  currentStep?: number;
  @ApiPropertyOptional({ description: 'Значения разделов: { general: { objectType: "…" }, … }' })
  @IsOptional()
  @IsObject()
  data?: Record<string, Record<string, string | null>>;
  @ApiPropertyOptional({
    nullable: true,
    description: 'Общая площадь, м² — только до завершения анкеты; далее — /profile/area',
  })
  @IsOptional()
  @nullable
  @ValidateIf((_, v) => v !== null)
  @Matches(AREA, { message: 'Площадь в м², до 2 знаков' })
  totalAreaSqm?: string | null;
  @ApiPropertyOptional({ description: 'Причина изменения (обязательна после завершения анкеты)' })
  @OptionalText(1000)
  reason?: string;
}

export class AreaChangeDto {
  @ApiProperty({ example: '420.5' })
  @Matches(AREA, { message: 'Площадь в м², до 2 знаков' })
  value: string;
  @ApiProperty({ enum: ['ACTUAL_CHANGE', 'CORRECTION'] })
  @IsIn(['ACTUAL_CHANGE', 'CORRECTION'])
  kind: 'ACTUAL_CHANGE' | 'CORRECTION';
  @ApiProperty({ example: '2026-12-01' }) @DateOnly() effectiveFrom: string;
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите причину' })
  @MaxLength(1000)
  reason: string;
}

export class HallDto {
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Обязательное поле' })
  @MaxLength(120)
  name: string;
  @ApiProperty({ example: '180' })
  @Matches(AREA, { message: 'Площадь в м², до 2 знаков' })
  areaSqm: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @nullable @OptionalText(255) purpose?:
    string | null;
  @ApiProperty({ example: '2026-12-01', description: 'Дата начала использования' })
  @DateOnly()
  usedFrom: string;
  @ApiPropertyOptional({
    type: [WeeklyDayDto],
    nullable: true,
    description: 'Часы доступности зала',
  })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsArray()
  @ArrayMaxSize(7)
  @ValidateNested({ each: true })
  @Type(() => WeeklyDayDto)
  availability?: WeeklyDayDto[] | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @nullable @OptionalText(2000) comment?:
    string | null;
}

export class EndHallUsageDto {
  @ApiProperty({ example: '2026-12-31' }) @DateOnly() usedTo: string;
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите причину' })
  @MaxLength(1000)
  reason: string;
}

export class UpdateHallDto {
  @ApiPropertyOptional()
  @IsOptional()
  @trim
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @nullable @OptionalText(255) purpose?:
    string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @nullable @OptionalText(2000) comment?:
    string | null;
  @ApiPropertyOptional({ type: [WeeklyDayDto], nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsArray()
  @ArrayMaxSize(7)
  @ValidateNested({ each: true })
  @Type(() => WeeklyDayDto)
  availability?: WeeklyDayDto[] | null;
  @ApiPropertyOptional({
    type: AreaChangeDto,
    description: 'Изменение или исправление площади зала',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => AreaChangeDto)
  area?: AreaChangeDto;
  @ApiPropertyOptional({ type: EndHallUsageDto, description: 'Окончание использования зала' })
  @IsOptional()
  @ValidateNested()
  @Type(() => EndHallUsageDto)
  endUsage?: EndHallUsageDto;
}

export class PhotoUploadDto {
  @ApiProperty({ minimum: 3, maximum: 6 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(6)
  section: number;
  @ApiPropertyOptional() @OptionalText(500) caption?: string;
}

// ---------------------------------------------------------------------------
// Оснащение
// ---------------------------------------------------------------------------
export class EquipmentCategoryDto {
  @ApiProperty()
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

export class UpdateEquipmentCategoryDto {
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
  @ApiPropertyOptional({ enum: ['ACTIVE', 'ARCHIVED'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'ARCHIVED'])
  status?: 'ACTIVE' | 'ARCHIVED';
}

export class CreateEquipmentDto {
  @ApiProperty() @IsUUID() categoryId: string;
  @ApiProperty({ enum: EQUIPMENT_KINDS }) @IsIn(EQUIPMENT_KINDS) kind: EquipmentKind;
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Обязательное поле' })
  @MaxLength(255)
  name: string;
  @ApiPropertyOptional({ nullable: true, description: 'Обязателен для инвентарной единицы' })
  @IsOptional()
  @nullable
  @OptionalText(64)
  inventoryNumber?: string | null;
  @ApiProperty({ minimum: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  quantity: number;
  @ApiPropertyOptional({ example: 'шт.' })
  @IsOptional()
  @trim
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  unit?: string;
  @ApiProperty({ enum: EQUIPMENT_CONDITIONS })
  @IsIn(EQUIPMENT_CONDITIONS)
  condition: EquipmentCondition;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @nullable
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  hallId?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @nullable
  @ValidateIf((_, v) => v !== null)
  @DateOnly()
  receivedOn?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @nullable @OptionalText(2000) comment?:
    string | null;
}

export class UpdateEquipmentDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() categoryId?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @trim
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name?: string;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @nullable
  @OptionalText(64)
  inventoryNumber?: string | null;
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @IsNotEmpty() @MaxLength(20) unit?: string;
  @ApiPropertyOptional({ enum: EQUIPMENT_CONDITIONS })
  @IsOptional()
  @IsIn(EQUIPMENT_CONDITIONS)
  condition?: EquipmentCondition;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @nullable
  @ValidateIf((_, v) => v !== null)
  @DateOnly()
  receivedOn?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @nullable @OptionalText(2000) comment?:
    string | null;
  @ApiPropertyOptional({
    description: 'Количество по итогам пересчёта (только партия; нужна причина)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  quantity?: number;
  @ApiPropertyOptional({ enum: ['ACTIVE', 'ARCHIVED'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'ARCHIVED'])
  status?: 'ACTIVE' | 'ARCHIVED';
  @ApiPropertyOptional({
    description: 'Причина (обязательна при изменении количества или статуса)',
  })
  @OptionalText(1000)
  reason?: string;
}

export class MoveEquipmentDto {
  @ApiProperty() @IsUUID() toBranchId: string;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @nullable
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  toHallId?: string | null;
  @ApiProperty({ minimum: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1, { message: 'Количество — больше нуля' })
  quantity: number;
  @ApiProperty({ example: '2026-11-26' }) @DateOnly() movedOn: string;
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите основание' })
  @MaxLength(1000)
  reason: string;
  @ApiPropertyOptional() @OptionalText(2000) comment?: string;
  @ApiProperty({ description: 'UUID операции из формы — защита от повторного выполнения' })
  @IsUUID()
  requestKey: string;
}

export class EquipmentListQueryDto {
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(100) search?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() categoryId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() hallId?: string;
  @ApiPropertyOptional({ enum: EQUIPMENT_CONDITIONS })
  @IsOptional()
  @IsIn(EQUIPMENT_CONDITIONS)
  condition?: EquipmentCondition;
  @ApiPropertyOptional({ enum: EQUIPMENT_KINDS })
  @IsOptional()
  @IsIn(EQUIPMENT_KINDS)
  kind?: EquipmentKind;
  @ApiPropertyOptional({ enum: ['ACTIVE', 'ARCHIVED'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'ARCHIVED'])
  status?: 'ACTIVE' | 'ARCHIVED';
  @ApiPropertyOptional({ description: 'Показывать позиции с нулевым остатком' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  includeEmpty?: boolean;
  @ApiPropertyOptional() @IsOptional() @toInt @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional() @IsOptional() @toInt @IsInt() @Min(1) @Max(100) pageSize?: number;
}
