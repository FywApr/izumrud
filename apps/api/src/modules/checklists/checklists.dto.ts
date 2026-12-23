import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  CHECKLIST_ANSWER_TYPES,
  CHECKLIST_ASSIGNMENT_TARGETS,
  CHECKLIST_FILE_KINDS,
  CHECKLIST_PURPOSES,
  CHECKLIST_RUN_STATUSES,
  AUDIT_RATING_FORMULAS,
  CHECKLIST_VERDICTS,
  FINDING_SEVERITIES,
  FINDING_STATUSES,
  type AuditRatingFormula,
  type ChecklistAnswerType,
  type ChecklistAssignmentTarget,
  type ChecklistFileKind,
  type ChecklistPurpose,
  type ChecklistRunStatus,
  type ChecklistVerdict,
  type FindingSeverity,
  type FindingStatus,
} from '@izumrud/shared';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  Matches,
  Max,
  Min,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto.js';
import { DateOnly } from '../children-parents/shared/validation.js';

const trim = Transform(({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value,
);
const toBool = Transform(({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value,
);

export class ChecklistItemDto {
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(500) title!: string;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(4000)
  description?: string | null;
  @ApiProperty({ enum: CHECKLIST_ANSWER_TYPES })
  @IsIn(CHECKLIST_ANSWER_TYPES)
  answerType!: ChecklistAnswerType;
  @ApiProperty() @IsBoolean() required!: boolean;
  @ApiPropertyOptional({ type: [String], description: 'Варианты (только для SELECT)' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  options?: string[];
  @ApiPropertyOptional({
    nullable: true,
    description: 'Вес пункта (хранится; рейтинг не вычисляется до утверждения методики, Q-FR-11)',
  })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(10)
  weight?: string | null;
}

export class ChecklistSectionDto {
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(255) title!: string;
  @ApiProperty({ type: [ChecklistItemDto], description: 'Порядок пунктов = порядок массива' })
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => ChecklistItemDto)
  items!: ChecklistItemDto[];
}

export class TemplateCreateDto {
  @ApiPropertyOptional({
    nullable: true,
    description: 'Организация-владелец; null — сетевой шаблон (только область «Сеть»)',
  })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  organizationId?: string | null;
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(255) title!: string;
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(4000) description?: string;
  @ApiProperty({ enum: CHECKLIST_PURPOSES })
  @IsIn(CHECKLIST_PURPOSES)
  purpose!: ChecklistPurpose;
  @ApiPropertyOptional({
    description: 'Стандарт, проверяемый аудитом (только для purpose = AUDIT)',
  })
  @IsOptional()
  @IsUUID()
  standardId?: string;
  @ApiProperty({ type: [ChecklistSectionDto], description: 'Порядок разделов = порядок массива' })
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ChecklistSectionDto)
  sections!: ChecklistSectionDto[];
}

export class DraftUpdateDto {
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(255) title!: string;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(4000)
  description?: string | null;
  @ApiProperty({ type: [ChecklistSectionDto] })
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ChecklistSectionDto)
  sections!: ChecklistSectionDto[];
}

export class TemplateListQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: CHECKLIST_PURPOSES })
  @IsOptional()
  @IsIn(CHECKLIST_PURPOSES)
  purpose?: ChecklistPurpose;
  @ApiPropertyOptional() @IsOptional() @toBool @IsBoolean() archived?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(100) q?: string;
}

export class AssignmentCreateDto {
  @ApiProperty({ enum: CHECKLIST_ASSIGNMENT_TARGETS })
  @IsIn(CHECKLIST_ASSIGNMENT_TARGETS)
  targetType!: ChecklistAssignmentTarget;
  @ApiProperty({ description: 'Организация, в рамках которой действует назначение' })
  @IsUUID()
  organizationId!: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional({ description: 'Роль (для ROLE)' }) @IsOptional() @IsUUID() roleId?: string;
  @ApiPropertyOptional({ description: 'Сотрудник (для EMPLOYEE)' })
  @IsOptional()
  @IsUUID()
  userId?: string;
}

export class EmployeeCandidatesQueryDto {
  @ApiProperty({ description: 'Организация назначения' }) @IsUUID() organizationId!: string;
  @ApiPropertyOptional({ description: 'Ограничить сотрудниками филиала' })
  @IsOptional()
  @IsUUID()
  branchId?: string;
  @ApiPropertyOptional({ description: 'Поиск по ФИО' })
  @IsOptional()
  @trim
  @IsString()
  @MaxLength(100)
  q?: string;
}

export class RunCreateDto {
  @ApiProperty() @IsUUID() templateId!: string;
  @ApiProperty() @IsUUID() branchId!: string;
  @ApiPropertyOptional({
    description: 'Дата проведения YYYY-MM-DD (по умолчанию сегодня, Asia/Almaty)',
  })
  @IsOptional()
  @DateOnly()
  performedOn?: string;
  @ApiPropertyOptional({
    description:
      'Исполнитель; по умолчанию текущий. Другой — только при checklists.templates.manage',
  })
  @IsOptional()
  @IsUUID()
  executorId?: string;
}

export class AnswerDto {
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsBoolean()
  valueBool?: boolean | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(4000)
  valueText?: string | null;
  @ApiPropertyOptional({ nullable: true, description: 'YYYY-MM-DD' })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(10)
  valueDate?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(255)
  valueOption?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(4000)
  comment?: string | null;
  @ApiPropertyOptional({ enum: CHECKLIST_VERDICTS, nullable: true, description: 'Только в аудите' })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsIn(CHECKLIST_VERDICTS)
  verdict?: ChecklistVerdict | null;
  @ApiPropertyOptional({
    enum: ['ACKNOWLEDGEMENT'],
    nullable: true,
    description:
      'SIGNATURE: отметка «подтверждаю» с автором и временем. НЕ электронная цифровая подпись, юридической значимости не имеет. Изображение росчерка — через POST files (kind=SIGNATURE)',
  })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsIn(['ACKNOWLEDGEMENT'])
  signature?: 'ACKNOWLEDGEMENT' | null;
}

export class RunListQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() templateId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() executorId?: string;
  @ApiPropertyOptional({ enum: CHECKLIST_RUN_STATUSES })
  @IsOptional()
  @IsIn(CHECKLIST_RUN_STATUSES)
  status?: ChecklistRunStatus;
  @ApiPropertyOptional({ description: 'YYYY-MM-DD' }) @IsOptional() @DateOnly() dateFrom?: string;
  @ApiPropertyOptional({ description: 'YYYY-MM-DD' }) @IsOptional() @DateOnly() dateTo?: string;
  @ApiPropertyOptional({ description: 'Только аудиты с открытыми критическими нарушениями' })
  @IsOptional()
  @toBool
  @IsBoolean()
  hasOpenCritical?: boolean;
}

export class CancelDto {
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(2000) reason!: string;
}

export class FileUploadDto {
  @ApiProperty({ enum: CHECKLIST_FILE_KINDS }) @IsIn(CHECKLIST_FILE_KINDS) kind!: ChecklistFileKind;
  @ApiPropertyOptional({ description: 'Пункт (для PHOTO, SIGNATURE и вложения к ответу)' })
  @IsOptional()
  @IsUUID()
  itemId?: string;
  @ApiPropertyOptional({ description: 'Замечание аудита (подтверждающий файл)' })
  @IsOptional()
  @IsUUID()
  findingId?: string;
}

export class FindingCreateDto {
  @ApiPropertyOptional({ description: 'Пункт аудита' }) @IsOptional() @IsUUID() itemId?: string;
  @ApiProperty({ enum: FINDING_SEVERITIES }) @IsIn(FINDING_SEVERITIES) severity!: FindingSeverity;
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(4000) description!: string;
}

export class FindingUpdateDto {
  @ApiPropertyOptional({ enum: FINDING_SEVERITIES })
  @IsOptional()
  @IsIn(FINDING_SEVERITIES)
  severity?: FindingSeverity;
  @ApiPropertyOptional()
  @IsOptional()
  @trim
  @IsString()
  @IsNotEmpty()
  @MaxLength(4000)
  description?: string;
}

export class FindingStatusDto {
  @ApiProperty({ enum: FINDING_STATUSES }) @IsIn(FINDING_STATUSES) status!: FindingStatus;
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(2000) comment?: string;
}

export class FindingListQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional({ enum: FINDING_SEVERITIES })
  @IsOptional()
  @IsIn(FINDING_SEVERITIES)
  severity?: FindingSeverity;
  @ApiPropertyOptional({ enum: FINDING_STATUSES })
  @IsOptional()
  @IsIn(FINDING_STATUSES)
  status?: FindingStatus;
  @ApiPropertyOptional() @IsOptional() @DateOnly() dateFrom?: string;
  @ApiPropertyOptional() @IsOptional() @DateOnly() dateTo?: string;
}

export class SummaryQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional() @IsOptional() @DateOnly() dateFrom?: string;
  @ApiPropertyOptional() @IsOptional() @DateOnly() dateTo?: string;
}

export class StandardCreateDto {
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(64) code!: string;
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(255) title!: string;
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(4000) description?: string;
  @ApiProperty({ description: 'Текст первой версии' })
  @trim
  @IsString()
  @IsNotEmpty()
  @MaxLength(100000)
  body!: string;
  @ApiPropertyOptional({ description: 'Дата вступления в силу YYYY-MM-DD' })
  @IsOptional()
  @DateOnly()
  effectiveFrom?: string;
}

export class StandardVersionCreateDto {
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(100000) body!: string;
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(2000) changeNote?: string;
  @ApiPropertyOptional() @IsOptional() @DateOnly() effectiveFrom?: string;
}

export class StandardListQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional() @IsOptional() @toBool @IsBoolean() archived?: boolean;
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(100) q?: string;
}

const DECIMAL_STRING = /^\d{1,9}(\.\d{1,4})?$/;

export class AuditCorrectionDto {
  @ApiProperty() @IsUUID() findingId!: string;
  @ApiPropertyOptional({ nullable: true, description: 'Исполнитель задачи на исправление' })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  assigneeId?: string | null;
  @ApiPropertyOptional({ nullable: true, description: 'Срок исправления YYYY-MM-DD (Asia/Almaty)' })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @DateOnly()
  dueOn?: string | null;
}

export class AuditCompleteDto {
  @ApiPropertyOptional({
    type: [AuditCorrectionDto],
    description: 'Исполнитель и срок по замечаниям',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => AuditCorrectionDto)
  corrections?: AuditCorrectionDto[];
}

export class AuditAssignmentCreateDto {
  @ApiProperty({ description: 'Шаблон аудита (purpose = AUDIT, есть опубликованная версия)' })
  @IsUUID()
  templateId!: string;
  @ApiProperty() @IsUUID() organizationId!: string;
  @ApiPropertyOptional({ description: 'Филиал; пусто — вся организация' })
  @IsOptional()
  @IsUUID()
  branchId?: string;
  @ApiProperty({ description: 'Срок проведения YYYY-MM-DD' }) @DateOnly() dueOn!: string;
  @ApiPropertyOptional({ description: 'Аудитор (право audits.conduct в области назначения)' })
  @IsOptional()
  @IsUUID()
  auditorUserId?: string;
}

export class AuditAssignmentListQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() auditorUserId?: string;
  @ApiPropertyOptional({ description: 'Только просроченные' })
  @IsOptional()
  @toBool
  @IsBoolean()
  overdue?: boolean;
  @ApiPropertyOptional({ enum: ['PENDING', 'COMPLETED', 'REVOKED'] })
  @IsOptional()
  @IsIn(['PENDING', 'COMPLETED', 'REVOKED'])
  status?: 'PENDING' | 'COMPLETED' | 'REVOKED';
}

export class WeightedPassShareParamsDto {
  @ApiProperty({ example: '100' })
  @Matches(DECIMAL_STRING, { message: 'Число до 4 знаков после точки' })
  scale!: string;
  @ApiProperty({ example: '1' })
  @Matches(DECIMAL_STRING, { message: 'Число до 4 знаков после точки' })
  defaultItemWeight!: string;
  @ApiProperty({ minimum: 0, maximum: 4 }) @IsInt() @Min(0) @Max(4) decimals!: number;
  @ApiPropertyOptional({
    nullable: true,
    description: '{ maxValue } — потолок при критическом нарушении',
  })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @ValidateNested()
  @Type(() => CriticalCapDto)
  criticalCap?: CriticalCapDto | null;
}

export class CriticalCapDto {
  @ApiProperty()
  @Matches(DECIMAL_STRING, { message: 'Число до 4 знаков после точки' })
  maxValue!: string;
}

export class RatingThresholdDto {
  @ApiProperty()
  @Matches(DECIMAL_STRING, { message: 'Число до 4 знаков после точки' })
  min!: string;
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(100) label!: string;
}

export class AuditMethodologyCreateDto {
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(255) name!: string;
  @ApiProperty({ enum: AUDIT_RATING_FORMULAS })
  @IsIn(AUDIT_RATING_FORMULAS)
  formula!: AuditRatingFormula;
  @ApiProperty({ type: WeightedPassShareParamsDto })
  @ValidateNested()
  @Type(() => WeightedPassShareParamsDto)
  params!: WeightedPassShareParamsDto;
  @ApiPropertyOptional({ type: [RatingThresholdDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => RatingThresholdDto)
  thresholds?: RatingThresholdDto[];
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @trim
  @IsString()
  @MaxLength(2000)
  comment?: string | null;
}
