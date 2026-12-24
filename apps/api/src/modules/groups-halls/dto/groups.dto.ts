import { MineFlag } from '../../tasks/accounting-scope.js';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { TRAINING_LEVELS, type TrainingLevel } from '@izumrud/shared';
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
import { OptionalText, trim } from '../../children-parents/shared/validation.js';

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const STATUSES = ['ACTIVE', 'ARCHIVED'] as const;

export class NameDto {
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Обязательное поле' })
  @MaxLength(120)
  name: string;
}

export class UpdateDirectionDto {
  @ApiPropertyOptional()
  @IsOptional()
  @trim
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name?: string;
  @ApiPropertyOptional({ enum: STATUSES })
  @IsOptional()
  @IsIn(STATUSES)
  status?: (typeof STATUSES)[number];
}

export class CreateCoachDto {
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Обязательное поле' })
  @MaxLength(255)
  fullName: string;
  @ApiPropertyOptional()
  @OptionalText(20)
  @Matches(/^\+?[\d\s()-]{10,20}$/, { message: 'Телефон' })
  phone?: string;
  @ApiProperty({ type: [String], description: 'Филиалы одной организации' })
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(50)
  @IsUUID('all', { each: true })
  branchIds: string[];
  @ApiPropertyOptional({ nullable: true, description: 'Категория тренера (ТЗ 2.2.3)' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (value === '' ? null : value))
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  categoryId?: string | null;
  @ApiPropertyOptional({ nullable: true, description: 'Учётная запись тренера (права «*.own»)' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (value === '' ? null : value))
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  userId?: string | null;
}

export class UpdateCoachDto {
  @ApiPropertyOptional()
  @IsOptional()
  @trim
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  fullName?: string;
  @ApiPropertyOptional() @OptionalText(20) phone?: string;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsUUID('all', { each: true })
  branchIds?: string[];
  @ApiPropertyOptional({ nullable: true, description: 'Категория тренера (ТЗ 2.2.3)' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (value === '' ? null : value))
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  categoryId?: string | null;
  @ApiPropertyOptional({ enum: STATUSES })
  @IsOptional()
  @IsIn(STATUSES)
  status?: (typeof STATUSES)[number];
  @ApiPropertyOptional({ nullable: true, description: 'Учётная запись тренера (права «*.own»)' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (value === '' ? null : value))
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  userId?: string | null;
}

export class CreateHallDto extends NameDto {
  @ApiProperty() @IsUUID() branchId: string;
}

export class UpdateHallDto extends UpdateDirectionDto {}

export class SlotInputDto {
  @ApiProperty({ minimum: 1, maximum: 7, description: 'ISO: 1 — понедельник' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(7)
  dayOfWeek: number;
  @ApiProperty({ example: '17:00' }) @Matches(TIME, { message: 'Время ЧЧ:ММ' }) startTime: string;
  @ApiProperty({ example: '18:00' }) @Matches(TIME, { message: 'Время ЧЧ:ММ' }) endTime: string;
}

export class CreateGroupDto {
  @ApiProperty() @IsUUID() branchId: string;
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Обязательное поле' })
  @MaxLength(120)
  name: string;
  @ApiProperty() @IsUUID() directionId: string;
  @ApiProperty({ enum: TRAINING_LEVELS }) @IsIn(TRAINING_LEVELS) level: TrainingLevel;
  @ApiPropertyOptional({
    enum: TRAINING_LEVELS,
    isArray: true,
    description: 'Дополнительные допустимые уровни (смешанная группа, ТЗ 2.1.19)',
  })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsIn(TRAINING_LEVELS, { each: true })
  additionalLevels?: TrainingLevel[];
  @ApiProperty() @IsUUID() coachId: string;
  @ApiProperty() @IsUUID() hallId: string;
  @ApiPropertyOptional({ default: 23 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  capacity?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isCompetitive?: boolean;
  @ApiProperty({ type: [SlotInputDto] })
  @IsArray()
  @ArrayMaxSize(21)
  @ValidateNested({ each: true })
  @Type(() => SlotInputDto)
  slots: SlotInputDto[];
}

export class UpdateGroupDto {
  @ApiPropertyOptional()
  @IsOptional()
  @trim
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name?: string;
  @ApiPropertyOptional({ enum: TRAINING_LEVELS })
  @IsOptional()
  @IsIn(TRAINING_LEVELS)
  level?: TrainingLevel;
  @ApiPropertyOptional({
    enum: TRAINING_LEVELS,
    isArray: true,
    description: 'Дополнительные допустимые уровни (смешанная группа, ТЗ 2.1.19)',
  })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsIn(TRAINING_LEVELS, { each: true })
  additionalLevels?: TrainingLevel[];
  @ApiPropertyOptional() @IsOptional() @IsUUID() coachId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() hallId?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  capacity?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isCompetitive?: boolean;
  @ApiPropertyOptional({ enum: STATUSES })
  @IsOptional()
  @IsIn(STATUSES)
  status?: (typeof STATUSES)[number];
}

const toBool = Transform(({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value,
);

export class GroupsQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() coachId?: string;
  @ApiPropertyOptional({ description: 'Включая архивные' })
  @IsOptional()
  @toBool
  @IsBoolean()
  includeArchived?: boolean;
}

export class BranchFilterQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional() @IsOptional() @toBool @IsBoolean() includeArchived?: boolean;
}

const SORTS = ['name', 'branch', 'coach', 'children', 'free', 'attendance'] as const;

/** Реестр групп (ТЗ 2.1.18): поиск, фильтры, сортировка, пагинация. */
export class GroupRegistryQueryDto {
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(120) search?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() coachId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() directionId?: string;
  @ApiPropertyOptional({ enum: TRAINING_LEVELS })
  @IsOptional()
  @IsIn(TRAINING_LEVELS)
  level?: TrainingLevel;
  @ApiPropertyOptional({ enum: STATUSES })
  @IsOptional()
  @IsIn(STATUSES)
  status?: (typeof STATUSES)[number];
  @ApiPropertyOptional({
    description:
      'true — только мои: тренеры из закреплений отдела учёта (У1; фильтр, не граница доступа — область прав не расширяется)',
  })
  @MineFlag
  @IsOptional()
  @IsBoolean()
  mine?: boolean;
  @ApiPropertyOptional({ enum: SORTS }) @IsOptional() @IsIn(SORTS) sort?: (typeof SORTS)[number];
  @ApiPropertyOptional({ enum: ['asc', 'desc'] }) @IsOptional() @IsIn(['asc', 'desc']) order?:
    'asc' | 'desc';
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;
  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize: number = 20;
}

export class TariffOverrideDto {
  @ApiProperty() @IsUUID() tariffId: string;
  @ApiProperty({ enum: ['ALLOW', 'EXCLUDE'] }) @IsIn(['ALLOW', 'EXCLUDE']) mode:
    'ALLOW' | 'EXCLUDE';
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите причину' })
  @MaxLength(1000)
  reason: string;
}

export class RevokeOverrideDto {
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите причину' })
  @MaxLength(1000)
  reason: string;
}

export class CoachCandidatesQueryDto {
  @ApiProperty() @IsUUID() branchId: string;
}
