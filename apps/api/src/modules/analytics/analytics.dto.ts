import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, IsUUID, Matches } from 'class-validator';

const DATE_MSG = 'Дата в формате ГГГГ-ММ-ДД';
const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export class PeriodQueryDto {
  @ApiProperty({ description: 'Начало периода, ГГГГ-ММ-ДД (включительно, зона филиала)' })
  @Matches(DATE_RE, { message: DATE_MSG })
  from!: string;

  @ApiProperty({ description: 'Конец периода, ГГГГ-ММ-ДД (включительно)' })
  @Matches(DATE_RE, { message: DATE_MSG })
  to!: string;

  @ApiPropertyOptional({ description: 'Организация (обязательна, если доступ шире одной)' })
  @IsOptional()
  @IsUUID()
  organizationId?: string;

  @ApiPropertyOptional({ description: 'Ограничить филиалом' })
  @IsOptional()
  @IsUUID()
  branchId?: string;
}

/** Фильтры сводного дашборда тренеров (ТЗ 2.3.9). */
export class CoachesQueryDto extends PeriodQueryDto {
  @ApiPropertyOptional({
    description:
      'Подразделение: тренеры, у сотрудника которых было назначение в подразделении в периоде',
  })
  @IsOptional()
  @IsUUID()
  departmentId?: string;

  @ApiPropertyOptional({ description: 'Один тренер (coaches.id)' })
  @IsOptional()
  @IsUUID()
  coachId?: string;
}

export class ClientWorkQueryDto extends PeriodQueryDto {
  @ApiPropertyOptional({ description: 'Ответственный администратор (user id)' })
  @IsOptional()
  @IsUUID()
  adminId?: string;
}

export class SeriesQueryDto {
  @ApiProperty({ description: 'Первый месяц, ГГГГ-ММ' })
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'Месяц в формате ГГГГ-ММ' })
  fromMonth!: string;

  @ApiProperty({ description: 'Последний месяц, ГГГГ-ММ (не более 24 месяцев)' })
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'Месяц в формате ГГГГ-ММ' })
  toMonth!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  organizationId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  adminId?: string;
}

export class OrganizationQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  organizationId?: string;
}

export class AnalyticsSettingsDto {
  @ApiPropertyOptional({ description: 'Цель удержания, % (0–100), по умолчанию 95' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{1,3}([.,]\d{1,2})?$/, { message: 'Процент, не более 2 знаков после точки' })
  retentionTargetPercent?: string;

  @ApiPropertyOptional({
    description: 'Включить правило риска «посещаемость ниже порога» (ТЗ 2.4.2)',
  })
  @IsOptional()
  @IsBoolean()
  lowAttendanceRiskEnabled?: boolean;

  @ApiPropertyOptional({
    description: 'Включить правило риска «нет действующего меддопуска» (ТЗ 2.4.2)',
  })
  @IsOptional()
  @IsBoolean()
  noMedicalClearanceRiskEnabled?: boolean;
}
