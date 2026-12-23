import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsNumber, IsOptional, IsUUID, Matches, Max, Min } from 'class-validator';
import { EMPLOYEE_CATEGORIES, type EmployeeCategory } from '@izumrud/shared';
import { PeriodQueryDto } from '../analytics.dto.js';

const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/** Период и область панели KPI (ТЗ 2.5.2): организация обязательна, если доступ шире одной. */
export class KpiQueryDto extends PeriodQueryDto {}

export class KpiPagedQueryDto extends KpiQueryDto {
  @ApiPropertyOptional({ minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 200, description: 'По умолчанию 50' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  pageSize?: number;
}

export class BranchAnalyticsQueryDto extends KpiQueryDto {
  @ApiPropertyOptional({
    description: 'Минимальная длина свободного окна зала, минут (по умолчанию 60)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1440)
  minWindowMinutes?: number;
}

export class CapacityRankingQueryDto {
  @ApiPropertyOptional({ description: 'Организация (обязательна, если доступ шире одной)' })
  @IsOptional()
  @IsUUID()
  organizationId?: string;

  @ApiPropertyOptional({ description: 'Начало периода; по умолчанию — текущий месяц' })
  @IsOptional()
  @Matches(DATE_RE, { message: 'Дата в формате ГГГГ-ММ-ДД' })
  from?: string;

  @ApiPropertyOptional({ description: 'Конец периода; по умолчанию — конец месяца' })
  @IsOptional()
  @Matches(DATE_RE, { message: 'Дата в формате ГГГГ-ММ-ДД' })
  to?: string;

  @ApiPropertyOptional({
    description:
      'Порог загрузки залов, % — пользовательский параметр сравнения; порог «некуда расти» не утверждён (Q-AN-06)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  loadThresholdPercent?: number;

  @ApiPropertyOptional({
    description: 'Минимальная длина свободного окна зала, минут (по умолчанию 60)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1440)
  minWindowMinutes?: number;
}

export class EmployeesQueryDto extends KpiQueryDto {
  @ApiPropertyOptional({ enum: EMPLOYEE_CATEGORIES, description: 'Одна вкладка' })
  @IsOptional()
  @IsIn([...EMPLOYEE_CATEGORIES])
  category?: EmployeeCategory;
}
