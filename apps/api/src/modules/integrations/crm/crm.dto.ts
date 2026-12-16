import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  CRM_ACTION_KINDS,
  CRM_BULK_KINDS,
  CRM_BULK_MAX_RECIPIENTS,
  CRM_EVENT_STATUSES,
  type CrmActionKind,
  type CrmBulkKind,
  type CrmEventStatus,
} from '@izumrud/shared';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  Equals,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';

const trim = Transform(({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value,
);

export class OrganizationQueryDto {
  @ApiProperty() @IsUUID() organizationId: string;
}

/**
 * Настройки подключения AmoCRM. Токен — только запись: не возвращается и не пишется в журнал/аудит.
 * Отсутствующее поле — без изменений.
 */
export class UpdateCrmConnectionDto {
  @ApiProperty() @IsUUID() organizationId: string;

  @ApiPropertyOptional({
    description: 'Адрес аккаунта: https://<поддомен>.amocrm.ru | .amocrm.com | .kommo.com',
    nullable: true,
  })
  @IsOptional()
  @trim
  @IsString()
  @MaxLength(255)
  @Matches(/^https:\/\/[a-z0-9][a-z0-9-]{0,62}\.(amocrm\.ru|amocrm\.com|kommo\.com)$/, {
    message: 'Ожидается адрес вида https://<поддомен>.amocrm.ru',
  })
  baseUrl?: string;

  @ApiPropertyOptional({
    description: 'Долгосрочный токен AmoCRM (только запись)',
    writeOnly: true,
  })
  @IsOptional()
  @IsString()
  @MinLength(20)
  @MaxLength(4000)
  accessToken?: string;

  @ApiPropertyOptional({ description: 'Удалить сохранённые доступы' })
  @IsOptional()
  @IsBoolean()
  clearCredentials?: boolean;

  @ApiPropertyOptional({ description: 'false — отключить интеграцию (события не отправляются)' })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({ description: 'Срок задачи «Связаться» в CRM, часов (1–168)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(168)
  taskDueHours?: number;
}

export class CrmEventsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() childId?: string;
  @ApiPropertyOptional({ enum: CRM_EVENT_STATUSES })
  @IsOptional()
  @IsIn(CRM_EVENT_STATUSES)
  status?: CrmEventStatus;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/^[A-Z_]{3,40}$/)
  kind?: string;
  @ApiPropertyOptional() @IsOptional() @IsISO8601() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsISO8601() to?: string;
}

export class CrmLogQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/^[A-Z_]{3,60}$/)
  action?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/^[A-Z_]{3,30}$/)
  status?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/^[A-Z_]{3,40}$/)
  kind?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() outboxEventId?: string;
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(100) externalId?: string;
  @ApiPropertyOptional() @IsOptional() @IsISO8601() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsISO8601() to?: string;
}

/** «Позвонить» / «Написать» / «Поздравить» (ТЗ 2.4.2, 2.4.5). */
export class CrmActionDto {
  @ApiProperty({ description: 'Ключ идемпотентности запроса (UUID, генерирует клиент)' })
  @IsUUID()
  requestKey: string;
  @ApiPropertyOptional({ description: 'Родитель (адресат) — должен быть связан с ребёнком' })
  @IsOptional()
  @IsUUID()
  parentId?: string;
  @ApiPropertyOptional({ description: 'Связанная задача ребёнка' })
  @IsOptional()
  @IsUUID()
  taskId?: string;
  @ApiPropertyOptional({ description: 'Филиал контекста (из закреплённых за ребёнком)' })
  @IsOptional()
  @IsUUID()
  branchId?: string;
  @ApiPropertyOptional({ description: 'Контекст действия: повод, комментарий для CRM' })
  @IsOptional()
  @trim
  @IsString()
  @MaxLength(1000)
  comment?: string;
}

export const crmActionKindParam = (value: string): CrmActionKind | null => {
  const upper = value.toUpperCase();
  return (CRM_ACTION_KINDS as readonly string[]).includes(upper) ? (upper as CrmActionKind) : null;
};

export class CrmBulkPreviewDto {
  @ApiProperty({ enum: CRM_BULK_KINDS }) @IsIn(CRM_BULK_KINDS) kind: CrmBulkKind;
  @ApiProperty({ type: [String], maxItems: CRM_BULK_MAX_RECIPIENTS })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(CRM_BULK_MAX_RECIPIENTS)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  childIds: string[];
}

export class CrmBulkSendDto extends CrmBulkPreviewDto {
  @ApiProperty() @IsUUID() requestKey: string;
  @ApiProperty({ description: 'Явное подтверждение после предпросмотра получателей' })
  @Equals(true, { message: 'Подтвердите отправку после просмотра списка получателей' })
  confirm: boolean;
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(1000) comment?: string;
}

export class CrmLeadLookupQueryDto {
  @ApiProperty() @IsUUID() organizationId: string;
}

export class CrmLeadLinkDto {
  @ApiProperty({ description: 'ID лида AmoCRM' })
  @trim
  @IsString()
  @Matches(/^\d{1,18}$/, { message: 'ID лида — число' })
  leadExternalId: string;
}
