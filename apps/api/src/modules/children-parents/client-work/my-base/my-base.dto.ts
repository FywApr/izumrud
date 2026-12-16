import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  CHILD_STATUSES,
  CLIENT_WORK_EVENT_STATUSES,
  CONTACT_TYPES,
  MY_BASE_SECTIONS,
  RISK_REASONS,
  type ChildStatus,
  type ClientWorkEventStatus,
  type ContactType,
  type MyBaseSection,
  type RiskReason,
} from '@izumrud/shared';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { PaginationQueryDto } from '../../../../common/dto/pagination-query.dto.js';
import { DateOnly, OptionalText, trim } from '../../shared/validation.js';

const UUID_OR_ALL = /^(all|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

export class MyBaseScopeQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ description: 'Организация (обязательна, если доступ шире одной)' })
  @IsOptional()
  @IsUUID()
  organizationId?: string;

  @ApiPropertyOptional({ description: 'Филиал' })
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @ApiPropertyOptional({
    description:
      'Администратор (user id) или `all`. По умолчанию — текущий пользователь. Другой администратор и `all` — только с client_work.analytics.read',
  })
  @IsOptional()
  @Matches(UUID_OR_ALL, { message: 'UUID администратора или all' })
  adminId?: string;
}

const toBool = ({ value }: { value: unknown }) =>
  value === true || value === 'true' || value === '1'
    ? true
    : value === false || value === 'false' || value === '0'
      ? false
      : value;

export class MyBaseQueryDto extends MyBaseScopeQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() groupId?: string;

  @ApiPropertyOptional({ enum: CHILD_STATUSES })
  @IsOptional()
  @IsIn(CHILD_STATUSES)
  childStatus?: ChildStatus;

  @ApiPropertyOptional({ enum: RISK_REASONS, description: 'Причина риска; `ANY` — любая' })
  @IsOptional()
  @IsIn([...RISK_REASONS, 'ANY'])
  riskReason?: RiskReason | 'ANY';

  @ApiPropertyOptional({ description: 'Текущий рабочий статус (id справочника)' })
  @IsOptional()
  @IsUUID()
  workStatusId?: string;

  @ApiPropertyOptional({ description: 'Только с просроченным следующим действием' })
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  overdueAction?: boolean;

  @ApiPropertyOptional({ description: 'Поиск по ФИО' })
  @IsOptional()
  @trim
  @IsString()
  @MaxLength(100)
  q?: string;
}

export class MyBaseEventsQueryDto extends MyBaseScopeQueryDto {
  @ApiProperty({ enum: MY_BASE_SECTIONS }) @IsIn(MY_BASE_SECTIONS) section: MyBaseSection;

  @ApiPropertyOptional({ enum: [...CLIENT_WORK_EVENT_STATUSES, 'ALL'], default: 'OPEN' })
  @IsOptional()
  @IsIn([...CLIENT_WORK_EVENT_STATUSES, 'ALL'])
  status?: ClientWorkEventStatus | 'ALL';
}

export class CompleteEventDto {
  @ApiProperty({ enum: CONTACT_TYPES }) @IsIn(CONTACT_TYPES) type: ContactType;
  @ApiProperty({ example: '2026-12-14T10:30:00+05:00' }) @IsISO8601() contactedAt: string;
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите результат' })
  @MaxLength(500)
  result: string;
  @ApiPropertyOptional() @OptionalText(2000) comment?: string;
  @ApiPropertyOptional() @OptionalText(500) nextAction?: string;
  @ApiPropertyOptional({ example: '2026-12-20' }) @IsOptional() @DateOnly() nextActionAt?: string;
}

export class EventCrmActionDto {
  @ApiProperty({ description: 'Ключ идемпотентности (UUID, генерирует клиент)' })
  @IsUUID()
  requestKey: string;
  @ApiPropertyOptional({ description: 'Родитель-адресат, связанный с ребёнком' })
  @IsOptional()
  @IsUUID()
  parentId?: string;
  @ApiPropertyOptional() @OptionalText(1000) comment?: string;
}

export class NpsDto {
  @ApiProperty({ description: 'Ключ идемпотентности формы (UUID)' })
  @IsUUID()
  requestKey: string;
  @ApiProperty({ minimum: 0, maximum: 10 })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10)
  score: number;
  @ApiPropertyOptional() @OptionalText(2000) comment?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() parentId?: string;
  @ApiPropertyOptional({ description: 'Завершённое событие плановой заботы' })
  @IsOptional()
  @IsUUID()
  eventId?: string;
}

export class ClientCareSettingsDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() day3Enabled?: boolean;
  @ApiPropertyOptional({ minimum: 1, maximum: 7 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(7)
  day3Day?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() week2Enabled?: boolean;
  @ApiPropertyOptional({ minimum: 8, maximum: 14 })
  @IsOptional()
  @IsInt()
  @Min(8)
  @Max(14)
  week2Day?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() beforeRenewalEnabled?: boolean;
  @ApiPropertyOptional({ minimum: 1, maximum: 60 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(60)
  beforeRenewalDays?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() paymentReminderEnabled?: boolean;
  @ApiPropertyOptional({ minimum: 1, maximum: 15 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(15)
  paymentReminderDays?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() quarterlyEnabled?: boolean;
  @ApiPropertyOptional({ minimum: 0, maximum: 10, nullable: true, description: 'null — выключить' })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsInt()
  @Min(0)
  @Max(10)
  npsPositiveThreshold?: number | null;
}
