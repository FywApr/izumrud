import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { TIME_ENTRY_STATUSES, type TimeEntryStatus } from '@izumrud/shared';
import { Transform } from 'class-transformer';
import {
  IsDateString,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto.js';
import { DateOnly } from '../children-parents/shared/validation.js';

const trim = Transform(({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value,
);

export class CheckInDto {
  @ApiPropertyOptional({
    description: 'Филиал; обязателен, если у сотрудника несколько действующих назначений',
  })
  @IsOptional()
  @IsUUID()
  branchId?: string;
}

export class ManualEntryDto {
  @ApiProperty() @IsUUID() employeeId!: string;
  @ApiProperty() @IsUUID() branchId!: string;
  @ApiProperty({ description: 'ISO 8601' }) @IsDateString() startedAt!: string;
  @ApiProperty({ description: 'ISO 8601' }) @IsDateString() endedAt!: string;
  @ApiProperty({ description: 'Причина ручной записи (обязательна)' })
  @trim
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class CorrectionDto {
  @ApiPropertyOptional({ description: 'Новое начало (ISO 8601)' })
  @IsOptional()
  @IsDateString()
  startedAt?: string;
  @ApiPropertyOptional({
    description: 'Новое окончание (ISO 8601); для открытой записи — закрытие',
  })
  @IsOptional()
  @IsDateString()
  endedAt?: string;
  @ApiProperty({ description: 'Причина исправления (обязательна)' })
  @trim
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class EntryListQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() employeeId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
  @ApiPropertyOptional({ description: 'Рабочая дата с (YYYY-MM-DD)' })
  @IsOptional()
  @DateOnly()
  from?: string;
  @ApiPropertyOptional({ description: 'Рабочая дата по (YYYY-MM-DD)' })
  @IsOptional()
  @DateOnly()
  to?: string;
  @ApiPropertyOptional({ enum: TIME_ENTRY_STATUSES })
  @IsOptional()
  @IsIn(TIME_ENTRY_STATUSES)
  status?: TimeEntryStatus;
}

export class ReportQueryDto {
  @ApiPropertyOptional({
    description: 'Сотрудник (для отчёта по другому сотруднику, timesheet.read)',
  })
  @IsOptional()
  @IsUUID()
  employeeId?: string;
  @ApiProperty() @DateOnly() from!: string;
  @ApiProperty() @DateOnly() to!: string;
}

export class MyEntriesQueryDto {
  @ApiPropertyOptional() @IsOptional() @DateOnly() from?: string;
  @ApiPropertyOptional() @IsOptional() @DateOnly() to?: string;
}
