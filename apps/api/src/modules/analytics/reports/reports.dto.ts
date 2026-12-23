import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { REPORT_LIMITS, REPORT_VISIBILITIES, type ReportVisibility } from '@izumrud/shared';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDefined,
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
  ValidateNested,
} from 'class-validator';

const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const DATE_MSG = 'Дата в формате ГГГГ-ММ-ДД';

export class ReportPeriodDto {
  @ApiProperty({ example: '2026-12-01' })
  @Matches(DATE_RE, { message: DATE_MSG })
  from!: string;

  @ApiProperty({ example: '2026-12-31' })
  @Matches(DATE_RE, { message: DATE_MSG })
  to!: string;
}

export class ReportFilterDto {
  @ApiProperty({ description: 'Ключ измерения из каталога' })
  @IsString()
  @MaxLength(60)
  dimension!: string;

  @ApiProperty({ enum: ['eq', 'in', 'between'] })
  @IsIn(['eq', 'in', 'between'])
  op!: 'eq' | 'in' | 'between';

  @ApiProperty({
    description: 'eq: строка; in: массив; between: [от, до]. Значения только параметризуются',
    oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
  })
  @IsDefined()
  value!: string | string[];
}

/** Запрос конструктора: только ключи каталога и значения фильтров (ADR-064). */
export class ReportQueryDto {
  @ApiProperty({ description: 'Ключ набора данных (GET /reports/catalog)' })
  @IsString()
  @MaxLength(60)
  dataset!: string;

  @ApiProperty({ type: [String], description: `Показатели, 1–${REPORT_LIMITS.maxMeasures}` })
  @IsArray()
  @ArrayMaxSize(REPORT_LIMITS.maxMeasures)
  @IsString({ each: true })
  measures!: string[];

  @ApiPropertyOptional({ type: [String], description: 'Измерения строк, до 3' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(REPORT_LIMITS.maxRowDimensions)
  @IsString({ each: true })
  rows?: string[];

  @ApiPropertyOptional({ type: [String], description: 'Измерение столбцов (сводная), до 1' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(REPORT_LIMITS.maxColumnDimensions)
  @IsString({ each: true })
  columns?: string[];

  @ApiPropertyOptional({ type: [ReportFilterDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(REPORT_LIMITS.maxFilters)
  @ValidateNested({ each: true })
  @Type(() => ReportFilterDto)
  filters?: ReportFilterDto[];

  @ApiPropertyOptional({ type: ReportPeriodDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ReportPeriodDto)
  period?: ReportPeriodDto;

  @ApiPropertyOptional({ description: 'Сузить до одной организации' })
  @IsOptional()
  @IsUUID()
  organizationId?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: REPORT_LIMITS.defaultPageSize })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(REPORT_LIMITS.maxPageSize)
  pageSize?: number;
}

export class ReportDrillDto {
  @ApiProperty({ type: ReportQueryDto })
  @ValidateNested()
  @Type(() => ReportQueryDto)
  query!: ReportQueryDto;

  @ApiProperty({
    description: '`rows[].keys` выбранной строки; пустой объект — итоговая строка',
    type: 'object',
    additionalProperties: { type: 'string', nullable: true },
  })
  @IsObject()
  rowKeys!: Record<string, string | null>;

  @ApiPropertyOptional({
    description: 'Для сводной таблицы: `columnValue` столбца',
    nullable: true,
  })
  @IsOptional()
  columnValue?: string | null;

  @ApiProperty({ description: 'Ключ показателя ячейки' })
  @IsString()
  @MaxLength(60)
  measure!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(REPORT_LIMITS.maxDrillPageSize)
  pageSize?: number;
}

export class BaseReportRunDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  organizationId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @ApiPropertyOptional({
    description: 'Начало периода ГГГГ-ММ-ДД (по умолчанию — начало текущего месяца)',
  })
  @IsOptional()
  @Matches(DATE_RE, { message: DATE_MSG })
  from?: string;

  @ApiPropertyOptional({ description: 'Конец периода / дата среза (по умолчанию — сегодня)' })
  @IsOptional()
  @Matches(DATE_RE, { message: DATE_MSG })
  to?: string;

  @ApiPropertyOptional({ type: [ReportFilterDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(REPORT_LIMITS.maxFilters)
  @ValidateNested({ each: true })
  @Type(() => ReportFilterDto)
  filters?: ReportFilterDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(REPORT_LIMITS.maxPageSize)
  pageSize?: number;
}

export class BaseReportExportDto extends BaseReportRunDto {
  @ApiProperty({ description: 'Ключ базового отчёта (GET /reports/base)' })
  @IsString()
  @MaxLength(60)
  key!: string;
}

/** Конфиг шаблона: запрос без организации/пагинации. */
export class TemplateConfigDto {
  @ApiProperty()
  @IsString()
  @MaxLength(60)
  dataset!: string;

  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMaxSize(REPORT_LIMITS.maxMeasures)
  @IsString({ each: true })
  measures!: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(REPORT_LIMITS.maxRowDimensions)
  @IsString({ each: true })
  rows?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(REPORT_LIMITS.maxColumnDimensions)
  @IsString({ each: true })
  columns?: string[];

  @ApiPropertyOptional({ type: [ReportFilterDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(REPORT_LIMITS.maxFilters)
  @ValidateNested({ each: true })
  @Type(() => ReportFilterDto)
  filters?: ReportFilterDto[];

  @ApiPropertyOptional({ type: ReportPeriodDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ReportPeriodDto)
  period?: ReportPeriodDto;
}

export class CreateTemplateDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name!: string;

  @ApiPropertyOptional({
    description: 'Краткое описание шаблона (до 500 символов; пусто — очистить)',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string | null;

  @ApiPropertyOptional({ description: 'Организация шаблона (обязательна, если доступ шире одной)' })
  @IsOptional()
  @IsUUID()
  organizationId?: string;

  @ApiProperty({ type: TemplateConfigDto })
  @ValidateNested()
  @Type(() => TemplateConfigDto)
  config!: TemplateConfigDto;

  @ApiPropertyOptional({
    enum: REPORT_VISIBILITIES,
    default: 'PRIVATE',
    description: 'До решения Q-AN-02 допускается только PRIVATE',
  })
  @IsOptional()
  @IsIn(REPORT_VISIBILITIES)
  visibility?: ReportVisibility;
}

export class UpdateTemplateDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name?: string;

  @ApiPropertyOptional({
    description: 'Краткое описание шаблона (до 500 символов; пусто — очистить)',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string | null;

  @ApiPropertyOptional({ type: TemplateConfigDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => TemplateConfigDto)
  config?: TemplateConfigDto;
}

export class RunTemplateDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Matches(DATE_RE, { message: DATE_MSG })
  from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(DATE_RE, { message: DATE_MSG })
  to?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(REPORT_LIMITS.maxPageSize)
  pageSize?: number;
}

export class ExportRequestDto {
  @ApiProperty({
    description: 'Ключ идемпотентности (≤ 80 символов): повтор не создаёт дубль выгрузки',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  requestKey!: string;

  @ApiPropertyOptional({
    description: 'Организация выгрузки (обязательна, если доступ шире одной)',
  })
  @IsOptional()
  @IsUUID()
  organizationId?: string;

  @ApiPropertyOptional({ type: ReportQueryDto, description: 'Источник 1: запрос конструктора' })
  @IsOptional()
  @ValidateNested()
  @Type(() => ReportQueryDto)
  query?: ReportQueryDto;

  @ApiPropertyOptional({ type: BaseReportExportDto, description: 'Источник 2: базовый отчёт' })
  @IsOptional()
  @ValidateNested()
  @Type(() => BaseReportExportDto)
  baseReport?: BaseReportExportDto;

  @ApiPropertyOptional({ description: 'Источник 3: сохранённый шаблон' })
  @IsOptional()
  @IsUUID()
  templateId?: string;

  @ApiPropertyOptional({ description: 'Для шаблона: период запуска' })
  @IsOptional()
  @Matches(DATE_RE, { message: DATE_MSG })
  from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(DATE_RE, { message: DATE_MSG })
  to?: string;
}
