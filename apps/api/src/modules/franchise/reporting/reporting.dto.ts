import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  FRANCHISE_REPORT_PERIODICITIES,
  FRANCHISE_REPORT_STATUSES,
  type FranchiseReportPeriodicity,
  type FranchiseReportStatus,
} from '@izumrud/shared';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDate,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';
import { DateOnly } from '../../children-parents/shared/validation.js';

const trim = Transform(({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value,
);
const bool = Transform(({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value,
);

export class ReportTypeCreateDto {
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(255) name!: string;
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(2000) description?:
    string | null;
  @ApiProperty({ enum: FRANCHISE_REPORT_PERIODICITIES })
  @IsIn(FRANCHISE_REPORT_PERIODICITIES)
  periodicity!: FranchiseReportPeriodicity;
  @ApiPropertyOptional({
    description:
      'День месяца, следующего за периодом (1–28); по умолчанию — из настроек (5); для разового не задаётся',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(28)
  dueDay?: number | null;
  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() mandatory?: boolean;
  @ApiPropertyOptional({ default: 1, description: 'Минимум вложений для отправки (комплектность)' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(30)
  minFiles?: number;
}

export class ReportTypeUpdateDto {
  @ApiPropertyOptional()
  @IsOptional()
  @trim
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name?: string;
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(2000) description?:
    string | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(28) dueDay?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() mandatory?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(30) minFiles?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() active?: boolean;
}

export class ReportCreateDto {
  @ApiProperty() @IsUUID() organizationId!: string;
  @ApiProperty() @IsUUID() typeId!: string;
  @ApiProperty({ description: 'Первый день месяца/квартала; для разового — любая дата периода' })
  @DateOnly()
  periodStart!: string;
  @ApiPropertyOptional({ description: 'Дата срока (обязательна для разового отчёта)' })
  @IsOptional()
  @DateOnly()
  dueDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() responsibleUserId?: string | null;
}

export class ReportUpdateDto {
  @ApiPropertyOptional({ description: 'null — снять ответственного' })
  @IsOptional()
  @IsUUID()
  responsibleUserId?: string | null;
}

export class ReportListQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() typeId?: string;
  @ApiPropertyOptional({ enum: FRANCHISE_REPORT_STATUSES })
  @IsOptional()
  @IsIn(FRANCHISE_REPORT_STATUSES)
  status?: FranchiseReportStatus;
  @ApiPropertyOptional({ description: 'Только просроченные (DRAFT/NEEDS_REVISION и срок истёк)' })
  @IsOptional()
  @bool
  @IsBoolean()
  overdue?: boolean;
  @ApiPropertyOptional({ description: 'Только с просроченным ответом ГО' })
  @IsOptional()
  @bool
  @IsBoolean()
  hqOverdue?: boolean;
  @ApiPropertyOptional() @IsOptional() @DateOnly() periodFrom?: string;
  @ApiPropertyOptional() @IsOptional() @DateOnly() periodTo?: string;
}

export class SummaryQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
}

export class CommentDto {
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(4000) comment!: string;
}

export class ReturnDto extends CommentDto {}

export class SettingsUpdateDto {
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(28) defaultMonthlyDueDay?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(30) revisionWorkingDays?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(30) hqAnswerWorkingDays?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(30) hqEscalationWorkingDays?: number;
  @ApiPropertyOptional({ type: [Number] })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(5)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(60, { each: true })
  reminderDaysBefore?: number[];
  @ApiPropertyOptional() @IsOptional() @IsUUID() hqDefaultResponsibleUserId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsUUID() hqEscalationUserId?: string | null;
}

export class OverrideCreateDto {
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(2000) reason!: string;
  @ApiProperty({ description: 'ISO 8601; срок обязателен и должен быть в будущем' })
  @Type(() => Date)
  @IsDate()
  validUntil!: Date;
}

export class OverrideRevokeDto {
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(2000) reason!: string;
}

export class AcceptDto {
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(4000) comment?: string;
}
