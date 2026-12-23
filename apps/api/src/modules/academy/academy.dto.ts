import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ACADEMY_ASSIGNMENT_STATUSES,
  ACADEMY_ASSIGNMENT_TARGETS,
  ACADEMY_COURSE_STATUSES,
  ACADEMY_LIMITS,
  ACADEMY_QUESTION_KINDS,
  ATTESTATION_RESULTS,
  type AcademyAssignmentStatus,
  type AcademyAssignmentTarget,
  type AcademyCourseStatus,
  type AcademyQuestionKind,
  type AttestationResult,
} from '@izumrud/shared';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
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

export class TestOptionDto {
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(500) text!: string;
  @ApiProperty() @IsBoolean() isCorrect!: boolean;
}

export class TestQuestionDto {
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(1000) text!: string;
  @ApiProperty({ enum: ACADEMY_QUESTION_KINDS })
  @IsIn(ACADEMY_QUESTION_KINDS)
  kind!: AcademyQuestionKind;
  @ApiProperty({ type: [TestOptionDto], description: 'Порядок вариантов = порядок массива' })
  @IsArray()
  @ArrayMaxSize(ACADEMY_LIMITS.optionsPerQuestion)
  @ValidateNested({ each: true })
  @Type(() => TestOptionDto)
  options!: TestOptionDto[];
}

export class TestDto {
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(255) title!: string;
  @ApiPropertyOptional({
    nullable: true,
    minimum: 1,
    maximum: 100,
    description:
      'Порог прохождения, %, задаёт администратор. Не задан — тест информационный (без «сдал/не сдал»)',
  })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsInt()
  @Min(1)
  @Max(100)
  passingPercent?: number | null;
  @ApiPropertyOptional({ nullable: true, description: 'Лимит попыток; не задан — без лимита' })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsInt()
  @Min(1)
  @Max(100)
  maxAttempts?: number | null;
  @ApiProperty({ type: [TestQuestionDto] })
  @IsArray()
  @ArrayMaxSize(ACADEMY_LIMITS.questionsPerTest)
  @ValidateNested({ each: true })
  @Type(() => TestQuestionDto)
  questions!: TestQuestionDto[];
}

export class CourseCreateDto {
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(255) title!: string;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(2000)
  description?: string | null;
  @ApiPropertyOptional({
    nullable: true,
    description: 'Не указана — сетевой курс (только область «Сеть»)',
  })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  organizationId?: string | null;
  @ApiPropertyOptional({ type: [String], description: 'Материалы библиотеки по порядку' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(ACADEMY_LIMITS.itemsPerCourse)
  @IsUUID('all', { each: true })
  materialIds?: string[];
  @ApiPropertyOptional({ type: TestDto, nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @ValidateNested()
  @Type(() => TestDto)
  test?: TestDto | null;
}

/** Правка только DRAFT: переданные поля заменяются целиком (материалы, тест). `test: null` — убрать тест. */
export class CourseUpdateDto {
  @ApiPropertyOptional()
  @IsOptional()
  @trim
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  title?: string;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(2000)
  description?: string | null;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(ACADEMY_LIMITS.itemsPerCourse)
  @IsUUID('all', { each: true })
  materialIds?: string[];
  @ApiPropertyOptional({ type: TestDto, nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @ValidateNested()
  @Type(() => TestDto)
  test?: TestDto | null;
}

export class CourseListQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(100) q?: string;
  @ApiPropertyOptional({ enum: ACADEMY_COURSE_STATUSES })
  @IsOptional()
  @IsIn(ACADEMY_COURSE_STATUSES)
  status?: AcademyCourseStatus;
  @ApiPropertyOptional({ enum: ['NETWORK', 'ORGANIZATION'] })
  @IsOptional()
  @IsIn(['NETWORK', 'ORGANIZATION'])
  scope?: 'NETWORK' | 'ORGANIZATION';
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
}

export class AssignDto {
  @ApiProperty() @IsUUID() courseId!: string;
  @ApiProperty({ enum: ACADEMY_ASSIGNMENT_TARGETS })
  @IsIn(ACADEMY_ASSIGNMENT_TARGETS)
  targetType!: AcademyAssignmentTarget;
  @ApiPropertyOptional({ type: [String], description: 'EMPLOYEE: сотрудники' })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(ACADEMY_LIMITS.assignmentTargetsMax)
  @IsUUID('all', { each: true })
  employeeIds?: string[];
  @ApiPropertyOptional({ description: 'ROLE: код роли доступа (например coach)' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  roleCode?: string;
  @ApiPropertyOptional({ description: 'BRANCH — цель; ROLE — ограничение филиалом' })
  @IsOptional()
  @IsUUID()
  branchId?: string;
  @ApiPropertyOptional({ description: 'ORGANIZATION — цель; ROLE — ограничение организацией' })
  @IsOptional()
  @IsUUID()
  organizationId?: string;
  @ApiPropertyOptional({ nullable: true, description: 'Срок прохождения (ISO 8601)' })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsDateString()
  dueAt?: string | null;
}

export class AssignmentListQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() courseId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() employeeId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional({ enum: ACADEMY_ASSIGNMENT_STATUSES })
  @IsOptional()
  @IsIn(ACADEMY_ASSIGNMENT_STATUSES)
  status?: AcademyAssignmentStatus;
  @ApiPropertyOptional({ description: 'Только просроченные (срок прошёл, не завершено)' })
  @IsOptional()
  @toBool
  @IsBoolean()
  overdue?: boolean;
  @ApiPropertyOptional({ description: 'Включая отменённые' })
  @IsOptional()
  @toBool
  @IsBoolean()
  includeCancelled?: boolean;
}

export class AttemptAnswerDto {
  @ApiProperty() @IsUUID() questionId!: string;
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMaxSize(ACADEMY_LIMITS.optionsPerQuestion)
  @IsUUID('all', { each: true })
  optionIds!: string[];
}

export class AttemptSubmitDto {
  @ApiProperty({ type: [AttemptAnswerDto] })
  @IsArray()
  @ArrayMaxSize(ACADEMY_LIMITS.questionsPerTest)
  @ValidateNested({ each: true })
  @Type(() => AttemptAnswerDto)
  answers!: AttemptAnswerDto[];
}

export class AttestationCreateDto {
  @ApiProperty() @IsUUID() employeeId!: string;
  @ApiPropertyOptional({
    nullable: true,
    description: 'Курс, по которому проводится аттестация (необязательно)',
  })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  courseId?: string | null;
  @ApiProperty({ enum: ATTESTATION_RESULTS }) @IsIn(ATTESTATION_RESULTS) result!: AttestationResult;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @trim
  @IsString()
  @MaxLength(2000)
  comment?: string | null;
  @ApiProperty({ description: 'Дата аттестации YYYY-MM-DD' }) @DateOnly() attestedOn!: string;
}

export class AttestationListQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() employeeId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
}

export class SummaryQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() courseId?: string;
}

export class CertificateListQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() employeeId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
}
