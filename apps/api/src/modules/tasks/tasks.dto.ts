import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ACCOUNTING_REQUEST_TYPES,
  REQUEST_FIELDS,
  TASK_ACTIONS,
  TASK_ATTACHMENT_KINDS,
  MANUAL_TASK_KINDS,
  TASK_KINDS,
  type ManualTaskKind,
  TASK_STATUSES,
  MEDICAL_DOCUMENT_TYPES,
  type ChildDocumentType,
  type AccountingRequestType,
  type RequestField,
  type TaskAction,
  type TaskAttachmentKind,
  type TaskKind,
  type TaskStatus,
} from '@izumrud/shared';
import { Transform, Type } from 'class-transformer';
import {
  ArrayUnique,
  IsArray,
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
import { DateOnly, OptionalText, trim } from '../children-parents/shared/validation.js';

const MONEY = /^\d{1,12}(\.\d{1,2})?$/;

const toBool = Transform(({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value,
);

export class CreateTaskDto {
  @ApiProperty({ enum: MANUAL_TASK_KINDS }) @IsIn(MANUAL_TASK_KINDS) kind: ManualTaskKind;
  @ApiPropertyOptional({ enum: ACCOUNTING_REQUEST_TYPES })
  @IsOptional()
  @IsIn(ACCOUNTING_REQUEST_TYPES)
  requestType?: AccountingRequestType;
  @ApiPropertyOptional() @IsOptional() @IsUUID() childId?: string;
  @ApiProperty() @IsUUID() branchId: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() serviceId?: string;
  @ApiPropertyOptional() @OptionalText(255) title?: string;
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите основание' })
  @MaxLength(2000)
  basis: string;
  @ApiPropertyOptional() @OptionalText(5000) description?: string;
  @ApiPropertyOptional({
    description:
      'Ответственный. Не указан — подставляется по закреплению «учёт ↔ тренеры» (ваучерные дети — ' +
      'ответственный по ваучерам); если определить нельзя — ошибка «выберите ответственного».',
  })
  @IsOptional()
  @IsUUID()
  assigneeId?: string;
  @ApiPropertyOptional({
    description:
      'Справка из медицинских документов ребёнка: существующий документ прикладывается как ' +
      'подтверждающий без повторной загрузки',
  })
  @IsOptional()
  @IsUUID()
  supportingChildDocumentId?: string;
  @ApiPropertyOptional({
    description:
      'multipart: файл поля supportingDocument сохранить также в медицинские документы ребёнка ' +
      '(кнопка «Загрузить новую»); нужны права documents.upload и documents.medical.read',
  })
  @IsOptional()
  @toBool
  @IsBoolean()
  saveToMedicalDocuments?: boolean;
  @ApiPropertyOptional({
    enum: MEDICAL_DOCUMENT_TYPES,
    default: 'SICK_NOTE',
    description: 'Тип медицинского документа при saveToMedicalDocuments',
  })
  @IsOptional()
  @IsIn(MEDICAL_DOCUMENT_TYPES)
  medicalDocumentType?: ChildDocumentType;
  @ApiPropertyOptional({ description: 'Период освобождения справки, начало' })
  @IsOptional()
  @DateOnly()
  exemptionFrom?: string;
  @ApiPropertyOptional({ description: 'Период освобождения справки, окончание' })
  @IsOptional()
  @DateOnly()
  exemptionTo?: string;
  @ApiPropertyOptional({ description: 'Дата выдачи справки' })
  @IsOptional()
  @DateOnly()
  issuedAt?: string;
  @ApiPropertyOptional() @IsOptional() @DateOnly() periodFrom?: string;
  @ApiPropertyOptional() @IsOptional() @DateOnly() periodTo?: string;
  @ApiPropertyOptional({ example: '12000.00' })
  @IsOptional()
  @Matches(MONEY, { message: 'Сумма в тенге, до 2 знаков' })
  amount?: string;
  @ApiPropertyOptional({ description: 'Ссылка на операцию/оплату модуля «Финансы»' })
  @OptionalText(100)
  paymentRef?: string;
  @ApiPropertyOptional({ description: 'Ссылка на задолженность модуля «Финансы»' })
  @OptionalText(100)
  debtRef?: string;
  @ApiPropertyOptional({ description: 'Сразу отправить (иначе — черновик)' })
  @IsOptional()
  @toBool
  @IsBoolean()
  submit?: boolean;
}

export class UpdateDraftDto {
  @ApiPropertyOptional() @OptionalText(255) title?: string;
  @ApiPropertyOptional() @OptionalText(2000) basis?: string;
  @ApiPropertyOptional() @OptionalText(5000) description?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() assigneeId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() serviceId?: string;
  @ApiPropertyOptional() @IsOptional() @DateOnly() periodFrom?: string;
  @ApiPropertyOptional() @IsOptional() @DateOnly() periodTo?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(MONEY) amount?: string;
  @ApiPropertyOptional() @OptionalText(100) paymentRef?: string;
  @ApiPropertyOptional() @OptionalText(100) debtRef?: string;
}

export class TransitionDto {
  @ApiProperty({ enum: TASK_ACTIONS }) @IsIn(TASK_ACTIONS) action: TaskAction;
  @ApiPropertyOptional() @OptionalText(2000) comment?: string;
  @ApiPropertyOptional({
    description: 'ID проведённой операции модуля «Финансы» (для выполнения финансового запроса)',
  })
  @OptionalText(100)
  financialOperationId?: string;
}

export class CommentDto {
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Пустой комментарий' })
  @MaxLength(2000)
  text: string;
}

export class AttachDto {
  @ApiProperty({ enum: TASK_ATTACHMENT_KINDS })
  @IsIn(TASK_ATTACHMENT_KINDS)
  kind: TaskAttachmentKind;
  @ApiPropertyOptional({ description: 'Существующий документ ребёнка (без повторной загрузки)' })
  @IsOptional()
  @IsUUID()
  childDocumentId?: string;
  @ApiPropertyOptional({ description: 'Сформированный документ' })
  @IsOptional()
  @IsUUID()
  generatedDocumentId?: string;
}

export class TasksQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() childId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional({ enum: TASK_KINDS }) @IsOptional() @IsIn(TASK_KINDS) kind?: TaskKind;
  @ApiPropertyOptional({ enum: ACCOUNTING_REQUEST_TYPES })
  @IsOptional()
  @IsIn(ACCOUNTING_REQUEST_TYPES)
  requestType?: AccountingRequestType;
  @ApiPropertyOptional({ enum: TASK_STATUSES })
  @IsOptional()
  @IsIn(TASK_STATUSES)
  status?: TaskStatus;
  @ApiPropertyOptional() @IsOptional() @IsUUID() assigneeId?: string;
  @ApiPropertyOptional() @IsOptional() @toBool @IsBoolean() overdue?: boolean;
  @ApiPropertyOptional() @IsOptional() @toBool @IsBoolean() mine?: boolean;
  @ApiPropertyOptional({
    description:
      'true — задачи по детям моих тренеров (закрепления отдела учёта, У1); фильтр, не граница доступа',
  })
  @IsOptional()
  @toBool
  @IsBoolean()
  myGroups?: boolean;
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize = 20;
}

export class TypeConfigDto {
  @ApiProperty({ enum: REQUEST_FIELDS, isArray: true })
  @IsArray()
  @ArrayUnique()
  @IsIn(REQUEST_FIELDS, { each: true })
  requiredFields: RequestField[];
}

export class TaskSettingsDto {
  @ApiProperty({ default: 2 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(30)
  dueBusinessDays: number;
  @ApiProperty({ default: 2 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(30)
  needsInfoReminderBusinessDays: number;
  @ApiProperty({ default: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(30)
  headEscalationBusinessDays: number;
  @ApiPropertyOptional({ nullable: true, description: '«Руководитель ответственного» (Q-T1)' })
  @IsOptional()
  @IsUUID()
  supervisorUserId?: string | null;
  @ApiPropertyOptional({ nullable: true, description: 'Руководитель отдела учёта' })
  @IsOptional()
  @IsUUID()
  accountingHeadUserId?: string | null;
  @ApiPropertyOptional({
    nullable: true,
    description: 'Ответственный по ваучерам для запросов в отдел учёта; не передано — не меняется',
  })
  @IsOptional()
  @IsUUID()
  voucherAccountantUserId?: string | null;
  @ApiPropertyOptional({
    description: 'Окно зачёта оплаты пробного, календарных дней после дня пробного (Q-CF-07)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(60)
  trialOffsetWindowDays?: number;
  @ApiPropertyOptional({
    description: 'Перевод в «Холодную базу» через N дней после пробного без абонемента (Q-CF-07)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(365)
  trialColdAfterDays?: number;
}

export class AccountingAssignmentDto {
  @ApiProperty({ description: 'Тренер организации' }) @IsUUID() coachId: string;
  @ApiProperty({ description: 'Сотрудник отдела учёта' }) @IsUUID() userId: string;
}

export class SuggestedAssigneeQueryDto {
  @ApiProperty() @IsUUID() childId: string;
  @ApiProperty() @IsUUID() branchId: string;
  @ApiPropertyOptional({ enum: ACCOUNTING_REQUEST_TYPES })
  @IsOptional()
  @IsIn(ACCOUNTING_REQUEST_TYPES)
  requestType?: AccountingRequestType;
  @ApiPropertyOptional({ description: 'Услуга запроса; иначе — все действующие услуги в филиале' })
  @IsOptional()
  @IsUUID()
  serviceId?: string;
}

export class CalendarDayDto {
  @ApiProperty({ example: '2026-12-16' }) @DateOnly() date: string;
  @ApiProperty() @IsBoolean() isWorkingDay: boolean;
  @ApiPropertyOptional() @OptionalText(255) note?: string;
}

export class AssigneesQueryDto {
  @ApiProperty() @IsUUID() branchId: string;
  @ApiProperty({ enum: MANUAL_TASK_KINDS }) @IsIn(MANUAL_TASK_KINDS) kind: ManualTaskKind;
}
