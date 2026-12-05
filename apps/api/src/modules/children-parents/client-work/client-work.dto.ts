import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CONTACT_TYPES, WORK_STATUSES, type ContactType, type WorkStatus } from '@izumrud/shared';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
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
  @ApiProperty({ enum: WORK_STATUSES }) @IsIn(WORK_STATUSES) status: WorkStatus;
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional({ description: 'Обязательно для «Запрос в отдел учёта»' })
  @IsOptional()
  @IsUUID()
  taskId?: string;
  @ApiPropertyOptional() @OptionalText(1000) comment?: string;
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
}
