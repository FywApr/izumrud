import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  BITRIX24_CHILD_STATUSES,
  BITRIX24_EVENT_TYPES,
  BITRIX24_INBOUND_STATUSES,
  PRIMARY_CRM_PROVIDERS,
  type Bitrix24ChildStatus,
  type Bitrix24EventType,
  type Bitrix24InboundStatus,
  type PrimaryCrmProvider,
} from '@izumrud/shared';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  Equals,
  IsArray,
  IsBoolean,
  IsIn,
  IsISO8601,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';
import { BITRIX24_FIELD_CODE } from './bitrix24.settings.js';

const trim = Transform(({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value,
);
const FIELD_CODE_MESSAGE = 'Код поля Битрикс24: латиница, цифры, «_» (допустим префикс contact.)';

export class Bitrix24OrganizationQueryDto {
  @ApiProperty() @IsUUID() organizationId: string;
}

/** Соответствие полей. Отсутствующий ключ — без изменений; null/пустая строка — поле не используется. */
export class Bitrix24MappingDto {
  @ApiPropertyOptional({ nullable: true, example: 'UF_CRM_CHILD_FIO' })
  @IsOptional()
  @trim
  @Matches(BITRIX24_FIELD_CODE, { message: FIELD_CODE_MESSAGE })
  childFullName?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @trim
  @Matches(BITRIX24_FIELD_CODE, { message: FIELD_CODE_MESSAGE })
  childLastName?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @trim
  @Matches(BITRIX24_FIELD_CODE, { message: FIELD_CODE_MESSAGE })
  childFirstName?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @trim
  @Matches(BITRIX24_FIELD_CODE, { message: FIELD_CODE_MESSAGE })
  childMiddleName?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @trim
  @Matches(BITRIX24_FIELD_CODE, { message: FIELD_CODE_MESSAGE })
  childBirthDate?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @trim
  @Matches(BITRIX24_FIELD_CODE, { message: FIELD_CODE_MESSAGE })
  childIin?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @trim
  @Matches(BITRIX24_FIELD_CODE, { message: FIELD_CODE_MESSAGE })
  parentFullName?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @trim
  @Matches(BITRIX24_FIELD_CODE, { message: FIELD_CODE_MESSAGE })
  parentLastName?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @trim
  @Matches(BITRIX24_FIELD_CODE, { message: FIELD_CODE_MESSAGE })
  parentFirstName?: string | null;
  @ApiPropertyOptional({ nullable: true, example: 'contact.PHONE' })
  @IsOptional()
  @trim
  @Matches(BITRIX24_FIELD_CODE, { message: FIELD_CODE_MESSAGE })
  parentPhone?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @trim
  @Matches(BITRIX24_FIELD_CODE, { message: FIELD_CODE_MESSAGE })
  comment?: string | null;
}

export class Bitrix24BranchDto {
  @ApiPropertyOptional({
    nullable: true,
    description: 'Поле Битрикс24, по значению которого выбирается филиал',
  })
  @IsOptional()
  @trim
  @Matches(BITRIX24_FIELD_CODE, { message: FIELD_CODE_MESSAGE })
  field?: string | null;

  @ApiPropertyOptional({
    description: 'Значение поля Битрикс24 → id филиала этой организации',
    type: 'object',
    additionalProperties: { type: 'string', format: 'uuid' },
  })
  @IsOptional()
  @IsObject()
  map?: Record<string, string>;

  @ApiPropertyOptional({ nullable: true, format: 'uuid' })
  @IsOptional()
  @IsUUID()
  defaultBranchId?: string | null;
}

export class Bitrix24SettingsDto {
  @ApiPropertyOptional({ enum: BITRIX24_EVENT_TYPES, isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(BITRIX24_EVENT_TYPES.length)
  @IsIn(BITRIX24_EVENT_TYPES, { each: true })
  eventTypes?: Bitrix24EventType[];

  @ApiPropertyOptional({ type: Bitrix24MappingDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => Bitrix24MappingDto)
  mapping?: Bitrix24MappingDto;

  @ApiPropertyOptional({ type: Bitrix24BranchDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => Bitrix24BranchDto)
  branch?: Bitrix24BranchDto;

  @ApiPropertyOptional({ enum: BITRIX24_CHILD_STATUSES, default: 'TRIAL' })
  @IsOptional()
  @IsIn(BITRIX24_CHILD_STATUSES)
  childDefaultStatus?: Bitrix24ChildStatus;
}

/** Секреты — только запись: не возвращаются, не попадают в журнал и аудит. Отсутствующее поле — без изменений. */
export class UpdateBitrix24ConnectionDto {
  @ApiProperty() @IsUUID() organizationId: string;

  @ApiPropertyOptional({
    description:
      'Входящий REST-вебхук портала: https://<портал>.bitrix24.<домен>/rest/<id>/<код>/ (секрет, только запись)',
    writeOnly: true,
  })
  @IsOptional()
  @trim
  @IsString()
  @MaxLength(300)
  restWebhookUrl?: string;

  @ApiPropertyOptional({ writeOnly: true, description: 'Удалить сохранённый REST-вебхук' })
  @IsOptional()
  @IsBoolean()
  clearRestWebhookUrl?: boolean;

  @ApiPropertyOptional({
    description:
      'application_token исходящего вебхука Битрикс24 (или собственный секрет 32–128 символов [A-Za-z0-9_-], передаваемый как ?token=). Хранится только хэш.',
    writeOnly: true,
  })
  @IsOptional()
  @trim
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{32,128}$/, {
    message: 'Токен: 32–128 символов, латиница, цифры, «_» и «-»',
  })
  applicationToken?: string;

  @ApiPropertyOptional({ writeOnly: true, description: 'Удалить токен приёма событий' })
  @IsOptional()
  @IsBoolean()
  clearApplicationToken?: boolean;

  @ApiPropertyOptional({ description: 'false — отключить приём событий (DISABLED)' })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({ type: Bitrix24SettingsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => Bitrix24SettingsDto)
  settings?: Bitrix24SettingsDto;
}

export class Bitrix24PrimaryProviderDto {
  @ApiProperty() @IsUUID() organizationId: string;
  @ApiProperty({ enum: PRIMARY_CRM_PROVIDERS })
  @IsIn(PRIMARY_CRM_PROVIDERS)
  provider: PrimaryCrmProvider;
  @ApiProperty({ description: 'Явное подтверждение смены основного CRM-провайдера' })
  @Equals(true, { message: 'Подтвердите смену основного CRM-провайдера' })
  confirm: true;
}

export class Bitrix24SampleEntityDto {
  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description:
      'Поля сущности как в ответе crm.lead.get / crm.deal.get / crm.contact.get (поле result)',
  })
  @IsObject()
  fields: Record<string, unknown>;

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: true,
    nullable: true,
    description: 'Поля связанного контакта (crm.contact.get) — доступны по префиксу contact.',
  })
  @IsOptional()
  @IsObject()
  contact?: Record<string, unknown> | null;
}

export class Bitrix24DryRunDto {
  @ApiProperty() @IsUUID() organizationId: string;

  @ApiProperty({ enum: ['LEAD', 'DEAL', 'CONTACT'] })
  @IsIn(['LEAD', 'DEAL', 'CONTACT'])
  entityType: 'LEAD' | 'DEAL' | 'CONTACT';

  @ApiPropertyOptional({ description: 'ID сущности (для поиска сохранённой связи); необязательно' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{1,18}$/)
  entityId?: string;

  @ApiProperty({ type: Bitrix24SampleEntityDto })
  @ValidateNested()
  @Type(() => Bitrix24SampleEntityDto)
  sample: Bitrix24SampleEntityDto;

  @ApiPropertyOptional({
    type: Bitrix24SettingsDto,
    description:
      'Проверить несохранённое соответствие; без поля — используются сохранённые настройки',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => Bitrix24SettingsDto)
  settings?: Bitrix24SettingsDto;
}

export class Bitrix24EventsQueryDto extends PaginationQueryDto {
  @ApiProperty() @IsUUID() organizationId: string;

  @ApiPropertyOptional({ enum: BITRIX24_INBOUND_STATUSES })
  @IsOptional()
  @IsIn(BITRIX24_INBOUND_STATUSES)
  status?: Bitrix24InboundStatus;

  @ApiPropertyOptional({ description: 'ID сущности Битрикс24' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{1,18}$/)
  entityId?: string;

  @ApiPropertyOptional({ format: 'date-time' }) @IsOptional() @IsISO8601() from?: string;
  @ApiPropertyOptional({ format: 'date-time' }) @IsOptional() @IsISO8601() to?: string;
}

export class Bitrix24JournalQueryDto extends PaginationQueryDto {
  @ApiProperty() @IsUUID() organizationId: string;

  @ApiPropertyOptional({ description: 'Шаг журнала, например BITRIX24_FAILED' })
  @IsOptional()
  @IsString()
  @Matches(/^BITRIX24_[A-Z_]{2,40}$/)
  action?: string;

  @ApiPropertyOptional({ description: 'Статус записи журнала' })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  status?: string;

  @ApiPropertyOptional({ description: 'Запись входящего события' })
  @IsOptional()
  @IsUUID()
  inboundEventId?: string;

  @ApiPropertyOptional({ format: 'date-time' }) @IsOptional() @IsISO8601() from?: string;
  @ApiPropertyOptional({ format: 'date-time' }) @IsOptional() @IsISO8601() to?: string;
}
