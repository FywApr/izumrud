import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ATTENDANCE_STATUSES,
  CANCEL_KINDS,
  LESSON_KINDS,
  LESSON_STATUSES,
  ONE_OFF_LESSON_KINDS,
  TRANSFER_REQUEST_STATUSES,
  TRIAL_STATUSES,
  type AttendanceStatus,
  type CancelKind,
  type LessonKind,
  type LessonStatus,
  type OneOffLessonKind,
  type TransferRequestStatus,
  type TrialStatus,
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
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import {
  REQUEST_KEY_PATTERN,
  SalePaymentDto,
} from '../enrollments-services/services/sale-payment.dto.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const trim = Transform(({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value,
);
const toBool = Transform(({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value,
);
const emptyToNull = Transform(({ value }: { value: unknown }) => (value === '' ? null : value));

export class ScheduleQueryDto {
  @ApiProperty({ example: '2026-12-01' }) @Matches(DATE) from: string;
  @ApiProperty({ example: '2026-12-07' }) @Matches(DATE) to: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() hallId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() coachId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() groupId?: string;
  @ApiPropertyOptional({ enum: LESSON_KINDS }) @IsOptional() @IsIn(LESSON_KINDS) kind?: LessonKind;
  @ApiPropertyOptional({ enum: LESSON_STATUSES })
  @IsOptional()
  @IsIn(LESSON_STATUSES)
  status?: LessonStatus;
  @ApiPropertyOptional({ description: 'Только свои занятия (тренер)' })
  @IsOptional()
  @toBool
  @IsBoolean()
  mine?: boolean;
}

export class PeriodDto {
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) from?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) to?: string;
}

class LessonTimeDto {
  @ApiProperty({ example: '2026-12-02' })
  @Matches(DATE, { message: 'Дата ГГГГ-ММ-ДД' })
  date: string;
  @ApiProperty({ example: '16:00' }) @Matches(TIME, { message: 'Время ЧЧ:ММ' }) startTime: string;
  @ApiProperty({ example: '17:30' }) @Matches(TIME, { message: 'Время ЧЧ:ММ' }) endTime: string;
}

export class OneOffLessonDto extends LessonTimeDto {
  @ApiProperty({ enum: ONE_OFF_LESSON_KINDS })
  @IsIn(ONE_OFF_LESSON_KINDS)
  kind: OneOffLessonKind;
  @ApiProperty() @IsUUID() branchId: string;
  @ApiProperty() @IsUUID() hallId: string;
  @ApiProperty() @IsUUID() coachId: string;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @emptyToNull
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  groupId?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @emptyToNull
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  childId?: string | null;
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(200) title?: string;
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(2000) comment?: string;
}

export class ConflictCheckDto extends LessonTimeDto {
  @ApiProperty() @IsUUID() hallId: string;
  @ApiProperty() @IsUUID() coachId: string;
  @ApiPropertyOptional({ description: 'Не считать конфликтом это занятие (перенос)' })
  @IsOptional()
  @IsUUID()
  excludeLessonId?: string;
}

export class CancelLessonDto {
  @ApiProperty({ enum: CANCEL_KINDS }) @IsIn(CANCEL_KINDS) kind: CancelKind;
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите причину' })
  @MaxLength(1000)
  reason: string;
}

export class ReasonDto {
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите причину' })
  @MaxLength(1000)
  reason: string;
}

export class RescheduleDto extends LessonTimeDto {
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @emptyToNull
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  hallId?: string | null;
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите причину' })
  @MaxLength(1000)
  reason: string;
}

export class TransferDecisionDto {
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(1000) comment?: string;
}

export class TransferListQueryDto {
  @ApiPropertyOptional({ enum: TRANSFER_REQUEST_STATUSES })
  @IsOptional()
  @IsIn(TRANSFER_REQUEST_STATUSES)
  status?: TransferRequestStatus;
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional() @IsOptional() @toBool @IsBoolean() mine?: boolean;
}

export class HolidayDto {
  @ApiProperty() @IsUUID() organizationId: string;
  @ApiProperty() @Matches(DATE) date: string;
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(200) name: string;
}

export class HolidayQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  year?: number;
}

export class AttendanceMarkDto {
  @ApiProperty() @IsUUID() childId: string;
  @ApiProperty({ enum: ATTENDANCE_STATUSES })
  @IsIn(ATTENDANCE_STATUSES)
  status: AttendanceStatus;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @trim
  @IsString()
  @MaxLength(1000)
  comment?: string | null;
  @ApiPropertyOptional({ nullable: true, description: 'Причина изменения существующей отметки' })
  @IsOptional()
  @trim
  @IsString()
  @MaxLength(1000)
  reason?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  expectedVersion?: number | null;
}

export class TimesheetQueryDto {
  @ApiProperty() @Matches(DATE) from: string;
  @ApiProperty() @Matches(DATE) to: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() groupId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() coachId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() childId?: string;
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;
  @ApiPropertyOptional({ default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  pageSize: number = 50;
}

export class VoucherReportQueryDto {
  @ApiProperty({ example: '2026-12', description: 'Месяц отчёта YYYY-MM' })
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'Месяц в формате ГГГГ-ММ' })
  month: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
}

export class AttendanceHistoryQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() lessonId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() childId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) from?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) to?: string;
}

export class TrialBookingDto {
  @ApiProperty() @IsUUID() childId: string;
  @ApiPropertyOptional({
    description: 'П2: ключ повтора формы (8–64 символа); повтор возвращает ту же запись',
  })
  @IsOptional()
  @IsString()
  @Matches(REQUEST_KEY_PATTERN, { message: 'Ключ повтора: 8–64 символа (буквы, цифры, _ -)' })
  requestKey?: string;
  @ApiPropertyOptional({
    type: SalePaymentDto,
    description: 'П2: оплата платного пробного в конце формы (необязательна — Q-FB17-08)',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => SalePaymentDto)
  payment?: SalePaymentDto;
  @ApiPropertyOptional({
    nullable: true,
    description: 'Тариф «Пробное»; если единственный подходящий — подставляется автоматически',
  })
  @IsOptional()
  @emptyToNull
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  tariffId?: string | null;
  @ApiPropertyOptional({ nullable: true, description: 'Занятие группы' })
  @IsOptional()
  @emptyToNull
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  lessonId?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @emptyToNull
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  branchId?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @emptyToNull
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  coachId?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @emptyToNull
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  hallId?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @emptyToNull
  @ValidateIf((_, v) => v !== null)
  @Matches(DATE)
  date?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @emptyToNull
  @ValidateIf((_, v) => v !== null)
  @Matches(TIME)
  startTime?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @emptyToNull
  @ValidateIf((_, v) => v !== null)
  @Matches(TIME)
  endTime?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @emptyToNull
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  responsibleUserId?: string | null;
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(2000) comment?: string;
}

export class TrialListQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() childId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() coachId?: string;
  @ApiPropertyOptional({ enum: TRIAL_STATUSES })
  @IsOptional()
  @IsIn(TRIAL_STATUSES)
  status?: TrialStatus;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) from?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) to?: string;
}

export class TrialFeedbackDto {
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Заполните комментарий тренера' })
  @MaxLength(4000)
  comment: string;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @trim
  @IsString()
  @MaxLength(4000)
  recommendations?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @trim
  @IsString()
  @MaxLength(1000)
  reason?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  expectedVersion?: number | null;
}

export class TrialAnalyticsQueryDto {
  @ApiProperty() @Matches(DATE) from: string;
  @ApiProperty() @Matches(DATE) to: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() coachId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() groupId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() directionId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() responsibleUserId?: string;
}

export class TrialCancelDto extends ReasonDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() keepLesson?: boolean;
}

export class TrialSlotsQueryDto {
  @ApiProperty() @IsUUID() branchId: string;
  @ApiProperty({ example: '2027-01-01' }) @Matches(DATE) from: string;
  @ApiProperty({ example: '2027-01-14' }) @Matches(DATE) to: string;
  @ApiPropertyOptional({ description: 'Только занятия этой группы' })
  @IsOptional()
  @IsUUID()
  groupId?: string;
}

export class NextLessonQueryDto {
  @ApiPropertyOptional({
    example: '2027-01-11',
    description: 'С какой даты искать (по умолчанию сегодня)',
  })
  @IsOptional()
  @Matches(DATE)
  from?: string;
}
