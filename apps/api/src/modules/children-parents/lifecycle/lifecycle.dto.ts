import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  LEAVE_REASON_SOURCES,
  LIFECYCLE_EVENT_TYPES,
  type LeaveReasonSource,
  type LifecycleEventType,
} from '@izumrud/shared';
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
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';
import { DateOnly, OptionalText, trim } from '../shared/validation.js';

const toBool = Transform(({ value }: { value: unknown }) =>
  value === 'true' || value === true ? true : value === 'false' || value === false ? false : value,
);

export class LifecycleQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'asc' })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  order?: 'asc' | 'desc';

  @ApiPropertyOptional({
    description: 'Типы событий через запятую',
    example: 'TRIAL_BOOKED,SERVICE_SOLD,EXPULSION',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string'
      ? value
          .split(',')
          .map((v) => v.trim())
          .filter(Boolean)
      : value,
  )
  @IsIn(LIFECYCLE_EVENT_TYPES, { each: true })
  types?: LifecycleEventType[];
}

export class RecordLeaveReasonDto {
  @ApiProperty({ description: 'Отчисление ребёнка' }) @IsUUID() expulsionId: string;

  @ApiProperty({ enum: LEAVE_REASON_SOURCES })
  @IsIn(LEAVE_REASON_SOURCES)
  source: LeaveReasonSource;

  @ApiPropertyOptional({
    description: 'Пункт справочника причин организации; для ADMIN обязателен (ТЗ 2.4.1)',
  })
  @IsOptional()
  @IsUUID()
  reasonId?: string;

  @ApiPropertyOptional({ description: 'Комментарий / слова родителя' })
  @OptionalText(2000)
  comment?: string;

  @ApiPropertyOptional({ description: 'Контакт с семьёй, по итогам которого внесена причина' })
  @IsOptional()
  @IsUUID()
  contactId?: string;

  @ApiPropertyOptional({ description: 'Ключ повтора формы (защита от двойной отправки)' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9._:-]{8,80}$/, { message: 'Некорректный ключ запроса' })
  requestKey?: string;
}

export class LeaveReasonListQueryDto {
  @ApiProperty() @IsUUID() organizationId: string;
  @ApiPropertyOptional({ description: 'Включая архивные (только client_work.configure)' })
  @IsOptional()
  @toBool
  @IsBoolean()
  includeInactive?: boolean;
}

export class CreateLeaveReasonDto {
  @ApiProperty() @IsUUID() organizationId: string;
  @ApiProperty({ maxLength: 120 })
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите название' })
  @MaxLength(120)
  name: string;
  @ApiPropertyOptional({ minimum: 0, maximum: 1000 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1000)
  sortOrder?: number;
}

export class UpdateLeaveReasonDto {
  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите название' })
  @MaxLength(120)
  name?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() active?: boolean;
  @ApiPropertyOptional({ minimum: 0, maximum: 1000 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1000)
  sortOrder?: number;
}

export class LeaveReportQueryDto extends PaginationQueryDto {
  @ApiProperty({ example: '2026-12-01' }) @DateOnly() from: string;
  @ApiProperty({ example: '2026-12-31' }) @DateOnly() to: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional({ description: 'Ответственный администратор на момент отчисления' })
  @IsOptional()
  @IsUUID()
  adminId?: string;
  @ApiPropertyOptional({ description: 'Причина (по мнению администратора или со слов родителя)' })
  @IsOptional()
  @IsUUID()
  reasonId?: string;
  @ApiPropertyOptional({ description: 'Только расхождения' })
  @IsOptional()
  @toBool
  @IsBoolean()
  mismatchOnly?: boolean;
}
