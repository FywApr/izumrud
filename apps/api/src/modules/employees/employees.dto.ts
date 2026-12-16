import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  EMPLOYEE_ABSENCE_KINDS,
  EMPLOYEE_ACHIEVEMENT_KINDS,
  EMPLOYEE_DOCUMENT_STATUSES,
  EMPLOYEE_DOCUMENT_TYPES,
  EMPLOYEE_SORT_FIELDS,
  EMPLOYEE_STATUSES,
  EMPLOYEE_WORK_FORMATS,
  type EmployeeAbsenceKind,
  type EmployeeAchievementKind,
  type EmployeeDocumentStatus,
  type EmployeeDocumentType,
  type EmployeeSortField,
  type EmployeeStatus,
  type EmployeeWorkFormat,
} from '@izumrud/shared';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEmail,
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
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto.js';
import { WeeklyDayDto } from '../branches/branches.dto.js';
import {
  DATE_ONLY_PATTERN,
  DateOnly,
  OptionalPersonName,
  OptionalText,
  PersonName,
  emptyToUndefined,
  trim,
} from '../children-parents/shared/validation.js';

const nullable = Transform(({ value }: { value: unknown }) => (value === '' ? null : value));
const queryBool = Transform(({ value }: { value: unknown }) =>
  value === 'true' || value === true ? true : value === 'false' || value === false ? false : value,
);
const PHONE = /^\+?[\d\s()-]{10,20}$/;
const PERSONNEL_NUMBER = /^[\p{L}\p{N}][\p{L}\p{N}\-_/.]{0,31}$/u;
const HOURS = /^\d{1,3}(\.\d{1,2})?$/;

// ---------------------------------------------------------------------------
// Сотрудники
// ---------------------------------------------------------------------------

export class EmployeeListQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ description: 'Поиск по ФИО или табельному номеру' })
  @emptyToUndefined
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() departmentId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() positionId?: string;
  @ApiPropertyOptional({ description: 'Руководитель (employee id) по открытому назначению' })
  @IsOptional()
  @IsUUID()
  managerId?: string;
  @ApiPropertyOptional({ description: 'Роль доступа (код роли), отдельно от должности' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  roleCode?: string;
  @ApiPropertyOptional({ enum: EMPLOYEE_STATUSES })
  @IsOptional()
  @IsIn(EMPLOYEE_STATUSES)
  status?: EmployeeStatus;
  @ApiPropertyOptional({ enum: EMPLOYEE_WORK_FORMATS })
  @IsOptional()
  @IsIn(EMPLOYEE_WORK_FORMATS)
  workFormat?: EmployeeWorkFormat;
  @ApiPropertyOptional({ description: 'Задан ли плановый график работы (действующая версия)' })
  @queryBool
  @IsOptional()
  @IsBoolean()
  hasSchedule?: boolean;
  @ApiPropertyOptional({
    enum: EMPLOYEE_DOCUMENT_STATUSES,
    description: 'Статус документов (нужны права на документы)',
  })
  @IsOptional()
  @IsIn(EMPLOYEE_DOCUMENT_STATUSES)
  documentStatus?: EmployeeDocumentStatus;
  @ApiPropertyOptional({ description: 'Доступ в системе: есть активная учётная запись' })
  @queryBool
  @IsOptional()
  @IsBoolean()
  hasAccess?: boolean;
  @ApiPropertyOptional({ enum: EMPLOYEE_SORT_FIELDS, default: 'name' })
  @IsOptional()
  @IsIn(EMPLOYEE_SORT_FIELDS)
  sort?: EmployeeSortField;
  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'asc' })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  order?: 'asc' | 'desc';
}

export class CreateEmployeeDto {
  @ApiProperty() @PersonName() lastName: string;
  @ApiProperty() @PersonName() firstName: string;
  @ApiPropertyOptional() @OptionalPersonName() middleName?: string;
  @ApiPropertyOptional({
    description: 'Табельный номер; по умолчанию присваивается автоматически (Q-HR-06)',
  })
  @emptyToUndefined
  @IsOptional()
  @Matches(PERSONNEL_NUMBER, { message: 'Табельный номер: буквы, цифры, - _ / .' })
  personnelNumber?: string;
  @ApiPropertyOptional({ example: '+77010000000' })
  @emptyToUndefined
  @IsOptional()
  @Matches(PHONE, { message: 'Некорректный телефон' })
  phone?: string;
  @ApiPropertyOptional()
  @emptyToUndefined
  @IsOptional()
  @IsEmail({}, { message: 'Некорректный email' })
  @MaxLength(320)
  email?: string;
  @ApiPropertyOptional({ example: '1990-01-31' })
  @emptyToUndefined
  @IsOptional()
  @Matches(DATE_ONLY_PATTERN, { message: 'Дата в формате ГГГГ-ММ-ДД' })
  birthDate?: string;
  @ApiPropertyOptional({ enum: EMPLOYEE_WORK_FORMATS })
  @IsOptional()
  @IsIn(EMPLOYEE_WORK_FORMATS)
  workFormat?: EmployeeWorkFormat;
  @ApiProperty({ example: '2026-12-01', description: 'Дата приёма (начало первого назначения)' })
  @DateOnly()
  hiredOn: string;
  @ApiProperty({ description: 'Филиал первого назначения (организация берётся из филиала)' })
  @IsUUID()
  branchId: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() departmentId?: string;
  @ApiProperty({ description: 'Должность (кадровое название); прав доступа не даёт' })
  @IsUUID()
  positionId: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() managerEmployeeId?: string;
}

export class UpdateEmployeeDto {
  @ApiPropertyOptional() @IsOptional() @PersonName() lastName?: string;
  @ApiPropertyOptional() @IsOptional() @PersonName() firstName?: string;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @nullable
  @OptionalPersonName()
  middleName?: string | null;
  @ApiPropertyOptional()
  @emptyToUndefined
  @IsOptional()
  @Matches(PERSONNEL_NUMBER, { message: 'Табельный номер: буквы, цифры, - _ / .' })
  personnelNumber?: string;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @nullable
  @ValidateIf((_, v) => v !== null)
  @Matches(PHONE, { message: 'Некорректный телефон' })
  phone?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @nullable
  @ValidateIf((_, v) => v !== null)
  @IsEmail({}, { message: 'Некорректный email' })
  @MaxLength(320)
  email?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @nullable
  @ValidateIf((_, v) => v !== null)
  @Matches(DATE_ONLY_PATTERN, { message: 'Дата в формате ГГГГ-ММ-ДД' })
  birthDate?: string | null;
  @ApiPropertyOptional({ enum: EMPLOYEE_WORK_FORMATS, nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsIn(EMPLOYEE_WORK_FORMATS)
  workFormat?: EmployeeWorkFormat | null;
  @ApiPropertyOptional({
    enum: ['ACTIVE', 'ON_LEAVE'],
    description: 'Увольнение — отдельная операция',
  })
  @IsOptional()
  @IsIn(['ACTIVE', 'ON_LEAVE'])
  status?: 'ACTIVE' | 'ON_LEAVE';
  @ApiPropertyOptional() @IsOptional() @DateOnly() hiredOn?: string;
}

export class DismissEmployeeDto {
  @ApiProperty({ example: '2026-12-10' }) @DateOnly() dismissedOn: string;
  @ApiPropertyOptional() @OptionalText(500) reason?: string;
}

export class PhotoFormDto {
  @ApiProperty({ type: 'string', format: 'binary', description: 'JPEG, PNG или WEBP' })
  file: unknown;
}

// ---------------------------------------------------------------------------
// Назначения
// ---------------------------------------------------------------------------

export class CreateAssignmentDto {
  @ApiProperty() @IsUUID() branchId: string;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @nullable
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  departmentId?: string | null;
  @ApiProperty() @IsUUID() positionId: string;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @nullable
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  managerEmployeeId?: string | null;
  @ApiPropertyOptional({
    default: true,
    description: 'Основное назначение: прежнее основное закрывается датой начала нового',
  })
  @IsOptional()
  @IsBoolean()
  isPrimary?: boolean;
  @ApiProperty({ example: '2026-12-10' }) @DateOnly() validFrom: string;
  @ApiPropertyOptional() @OptionalText(500) reason?: string;
}

export class EndAssignmentDto {
  @ApiProperty({ example: '2026-12-31' }) @DateOnly() validTo: string;
  @ApiPropertyOptional() @OptionalText(500) reason?: string;
}

// ---------------------------------------------------------------------------
// Документы
// ---------------------------------------------------------------------------

export class UploadEmployeeDocumentDto {
  @ApiProperty({ enum: EMPLOYEE_DOCUMENT_TYPES })
  @IsIn(EMPLOYEE_DOCUMENT_TYPES)
  type: EmployeeDocumentType;
  @ApiPropertyOptional({ maxLength: 255 }) @OptionalText(255) title?: string;
  @ApiPropertyOptional({ example: '2026-09-01' })
  @emptyToUndefined
  @IsOptional()
  @Matches(DATE_ONLY_PATTERN, { message: 'Дата в формате ГГГГ-ММ-ДД' })
  issuedOn?: string;
  @ApiPropertyOptional({ example: '2027-09-01', description: 'Срок действия; пусто — бессрочно' })
  @emptyToUndefined
  @IsOptional()
  @Matches(DATE_ONLY_PATTERN, { message: 'Дата в формате ГГГГ-ММ-ДД' })
  validUntil?: string;
}

export class UploadEmployeeDocumentFormDto extends UploadEmployeeDocumentDto {
  @ApiProperty({ type: 'string', format: 'binary', description: 'PDF, JPEG, PNG, WEBP до 20 МБ' })
  file: unknown;
}

export class UpdateEmployeeDocumentDto {
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @nullable @OptionalText(255) title?:
    string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @nullable
  @ValidateIf((_, v) => v !== null)
  @Matches(DATE_ONLY_PATTERN, { message: 'Дата в формате ГГГГ-ММ-ДД' })
  issuedOn?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @nullable
  @ValidateIf((_, v) => v !== null)
  @Matches(DATE_ONLY_PATTERN, { message: 'Дата в формате ГГГГ-ММ-ДД' })
  validUntil?: string | null;
}

export class VerifyEmployeeDocumentDto {
  @ApiProperty({ enum: ['VERIFIED', 'REJECTED'] })
  @IsIn(['VERIFIED', 'REJECTED'])
  status: 'VERIFIED' | 'REJECTED';
}

export class EmployeeDocumentListQueryDto {
  @ApiPropertyOptional({ description: 'Показать архивные версии документов' })
  @queryBool
  @IsOptional()
  @IsBoolean()
  includeArchived?: boolean;
}

// ---------------------------------------------------------------------------
// Отсутствия
// ---------------------------------------------------------------------------

export class CreateAbsenceDto {
  @ApiProperty({ enum: EMPLOYEE_ABSENCE_KINDS })
  @IsIn(EMPLOYEE_ABSENCE_KINDS)
  kind: EmployeeAbsenceKind;
  @ApiProperty({ example: '2026-12-15' }) @DateOnly() dateFrom: string;
  @ApiProperty({ example: '2026-12-28' }) @DateOnly() dateTo: string;
  @ApiPropertyOptional({ description: 'Основание (приказ, заявление)' })
  @OptionalText(500)
  basis?: string;
  @ApiPropertyOptional() @OptionalText(2000) comment?: string;
}

export class AbsenceDecisionDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] })
  @IsIn(['APPROVED', 'REJECTED'])
  decision: 'APPROVED' | 'REJECTED';
  @ApiPropertyOptional({ description: 'Обязателен при отклонении' })
  @OptionalText(1000)
  comment?: string;
}

export class CancelAbsenceDto {
  @ApiPropertyOptional() @OptionalText(1000) comment?: string;
}

export class AbsenceDocumentFormDto {
  @ApiProperty({ type: 'string', format: 'binary' }) file: unknown;
}

// ---------------------------------------------------------------------------
// График, комментарии, регалии
// ---------------------------------------------------------------------------

export class CreateWorkScheduleDto {
  @ApiProperty({
    example: '2026-12-10',
    description: 'С какой даты действует; прежняя версия закрывается',
  })
  @DateOnly()
  validFrom: string;
  @ApiProperty({ type: [WeeklyDayDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(7)
  @ValidateNested({ each: true })
  @Type(() => WeeklyDayDto)
  weeklyPattern: WeeklyDayDto[];
  @ApiPropertyOptional({ example: '168', description: 'Плановые часы в месяц' })
  @emptyToUndefined
  @IsOptional()
  @Matches(HOURS, { message: 'Часы: число до 2 знаков' })
  plannedHoursPerMonth?: string;
}

export class CreateEmployeeCommentDto {
  @ApiProperty({ maxLength: 4000 })
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Введите текст комментария' })
  @MaxLength(4000)
  text: string;
}

export class CreateAchievementDto {
  @ApiProperty({ enum: EMPLOYEE_ACHIEVEMENT_KINDS })
  @IsIn(EMPLOYEE_ACHIEVEMENT_KINDS)
  kind: EmployeeAchievementKind;
  @ApiProperty({ maxLength: 255 })
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Обязательное поле' })
  @MaxLength(255)
  title: string;
  @ApiPropertyOptional({ minimum: 1900, maximum: 2100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1900)
  @Max(2100)
  year?: number;
  @ApiPropertyOptional() @OptionalText(1000) description?: string;
}

// ---------------------------------------------------------------------------
// Справочники, настройки, сводка
// ---------------------------------------------------------------------------

export class DirectoryQueryDto {
  @ApiPropertyOptional({
    description: 'Организация (для пользователей с несколькими организациями)',
  })
  @IsOptional()
  @IsUUID()
  organizationId?: string;
  @ApiPropertyOptional({ enum: ['ACTIVE', 'ARCHIVED'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'ARCHIVED'])
  status?: 'ACTIVE' | 'ARCHIVED';
}

export class CreateDepartmentDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Обязательное поле' })
  @MaxLength(255)
  name: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() parentId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() headEmployeeId?: string;
}

export class UpdateDepartmentDto {
  @ApiPropertyOptional()
  @IsOptional()
  @trim
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name?: string;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  parentId?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  headEmployeeId?: string | null;
  @ApiPropertyOptional({ enum: ['ACTIVE', 'ARCHIVED'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'ARCHIVED'])
  status?: 'ACTIVE' | 'ARCHIVED';
}

export class CreatePositionDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Обязательное поле' })
  @MaxLength(255)
  name: string;
}

export class UpdatePositionDto {
  @ApiPropertyOptional()
  @IsOptional()
  @trim
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name?: string;
  @ApiPropertyOptional({ enum: ['ACTIVE', 'ARCHIVED'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'ARCHIVED'])
  status?: 'ACTIVE' | 'ARCHIVED';
}

export class HrSettingsQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
}

export class UpdateHrSettingsDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
  @ApiProperty({
    minimum: 1,
    maximum: 365,
    description: 'За сколько дней до окончания документ «истекает» (Q-HR-02)',
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(365)
  documentExpiringDays: number;
}

export class EmployeesAnalyticsQueryDto {
  @ApiPropertyOptional({ example: '2026-11-11', description: 'По умолчанию — последние 30 дней' })
  @emptyToUndefined
  @IsOptional()
  @Matches(DATE_ONLY_PATTERN, { message: 'Дата в формате ГГГГ-ММ-ДД' })
  from?: string;
  @ApiPropertyOptional({ example: '2026-12-10' })
  @emptyToUndefined
  @IsOptional()
  @Matches(DATE_ONLY_PATTERN, { message: 'Дата в формате ГГГГ-ММ-ДД' })
  to?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
}
