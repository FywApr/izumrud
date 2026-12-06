import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CONTACT_TYPES, type ContactType } from '@izumrud/shared';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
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
} from 'class-validator';
import { DateOnly, OptionalText, trim } from '../shared/validation.js';

export class AssignResponsibleDto {
  @ApiProperty() @IsUUID() branchId: string;
  @ApiProperty() @IsUUID() userId: string;
  @ApiPropertyOptional() @OptionalText(500) reason?: string;
}

export class EndResponsibleDto {
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите основание' })
  @MaxLength(500)
  reason: string;
}

export class WorkStatusDto {
  @ApiProperty({ description: 'Активный статус справочника (GET /work-statuses)' })
  @IsUUID()
  statusId: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional({ description: 'Связанная задача ребёнка (необязательно)' })
  @IsOptional()
  @IsUUID()
  taskId?: string;
  @ApiPropertyOptional({ description: 'Обязательна, если так задано в справочнике' })
  @OptionalText(500)
  reason?: string;
  @ApiPropertyOptional({ description: 'Обязателен, если так задано в справочнике' })
  @OptionalText(1000)
  comment?: string;
}

export class ContactDto {
  @ApiProperty({ enum: CONTACT_TYPES }) @IsIn(CONTACT_TYPES) type: ContactType;
  @ApiProperty({ example: '2026-11-24T10:30:00+05:00' }) @IsISO8601() contactedAt: string;
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите результат' })
  @MaxLength(500)
  result: string;
  @ApiPropertyOptional() @OptionalText(2000) comment?: string;
  @ApiPropertyOptional() @OptionalText(500) nextAction?: string;
  @ApiPropertyOptional({ example: '2026-11-28' }) @IsOptional() @DateOnly() nextActionAt?: string;
  /** Обещанная дата оплаты должника (ТЗ 2.2.13): на дату создаётся напоминание-задача. */
  @ApiPropertyOptional({ example: '2026-12-10' })
  @IsOptional()
  @DateOnly()
  promisedPaymentOn?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
}

export class RiskSettingsDto {
  @ApiProperty({ default: 70 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  attendanceThresholdPercent: number;
  @ApiProperty({ default: 30 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(365)
  attendanceWindowDays: number;
  @ApiProperty({ default: 16 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(28)
  unpaidCheckDayOfMonth: number;
  @ApiProperty({ default: 14 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(90)
  clearanceExpiringDays: number;

  @ApiPropertyOptional({
    nullable: true,
    description: 'N пропусков подряд (1–50). null — правило выключено; не передано — не меняется.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  consecutiveAbsences?: number | null;
  @ApiPropertyOptional({
    nullable: true,
    description: 'Нет посещений N дней (1–365). null — правило выключено.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(365)
  noAttendanceDays?: number | null;
  @ApiPropertyOptional({
    nullable: true,
    description: 'Хранится, не применяется до согласования Q-CF-10. День месяца 1–28.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(28)
  paymentDueDay?: number | null;
  @ApiPropertyOptional({ nullable: true, description: 'Хранится, не применяется (Q-CF-10).' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(28)
  debtOverdueDay?: number | null;
  @ApiPropertyOptional({ nullable: true, description: 'Хранится, не применяется (Q-CF-10).' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(28)
  criticalDebtDay?: number | null;
}

export class WorkStatusDefinitionDto {
  @ApiProperty({ maxLength: 80 })
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите название' })
  @MaxLength(80)
  name: string;
  @ApiProperty({ example: '#16a34a' })
  @IsString()
  @Matches(/^#[0-9a-fA-F]{6}$/, { message: 'Цвет в формате #RRGGBB' })
  color: string;
  @ApiPropertyOptional({ default: false }) @IsOptional() @IsBoolean() reasonRequired?: boolean;
  @ApiPropertyOptional({ default: false }) @IsOptional() @IsBoolean() commentRequired?: boolean;
  @ApiPropertyOptional({ default: false, description: 'Считать риском (зона риска)' })
  @IsOptional()
  @IsBoolean()
  countsAsRisk?: boolean;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1000)
  sortOrder?: number;
}

export class UpdateWorkStatusDefinitionDto {
  @ApiPropertyOptional({ maxLength: 80 })
  @IsOptional()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите название' })
  @MaxLength(80)
  name?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/^#[0-9a-fA-F]{6}$/, { message: 'Цвет в формате #RRGGBB' })
  color?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() reasonRequired?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() commentRequired?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() countsAsRisk?: boolean;
  @ApiPropertyOptional({ description: 'false — архивировать (удаления нет)' })
  @IsOptional()
  @IsBoolean()
  active?: boolean;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1000)
  sortOrder?: number;
}

export class WorkStatusListQueryDto {
  @ApiPropertyOptional({ description: 'Включить архивные' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => value === 'true' || value === true)
  @IsBoolean()
  includeInactive?: boolean;
}

export class WorkStatusAnalyticsQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional({
    description: 'Статус для расчёта «дней в статусе»; по умолчанию «Не ходит»',
  })
  @IsOptional()
  @IsUUID()
  notAttendingStatusId?: string;
}
