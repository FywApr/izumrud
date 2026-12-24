import { MineFlag } from '../../tasks/accounting-scope.js';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  DISCOUNT_TYPES,
  MAX_DURATION_MONTHS,
  PAGINATION_DEFAULTS,
  SERVICE_PAYMENT_TYPES,
  type DiscountType,
  type ServicePaymentType,
} from '@izumrud/shared';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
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
  ValidateNested,
} from 'class-validator';
import {
  DateOnly,
  OptionalText,
  emptyToUndefined,
  trim,
} from '../../children-parents/shared/validation.js';
import { REQUEST_KEY_PATTERN, SalePaymentDto } from './sale-payment.dto.js';

export class DiscountDto {
  @ApiProperty({ enum: DISCOUNT_TYPES }) @IsIn(DISCOUNT_TYPES) type: DiscountType;
  @ApiPropertyOptional({ example: '10', description: 'Процент (для ставок, не заданных ТЗ)' })
  @IsOptional()
  @Matches(/^\d{1,3}(\.\d{1,2})?$/, { message: 'Процент, до 2 знаков' })
  percent?: string;
  @ApiPropertyOptional({ example: '2027-05-31' }) @IsOptional() @DateOnly() validUntil?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() relativeChildId?: string;
  @ApiPropertyOptional() @OptionalText(500) reason?: string;
  @ApiPropertyOptional({
    description:
      'С1: rootId основания профиля, из которого подставлена скидка (трассировка; параметры берутся из полей выше)',
  })
  @IsOptional()
  @IsUUID()
  basisId?: string;
}

export class ChildTimeDto {
  @ApiProperty() @IsUUID() slotId: string;
  @ApiProperty({
    example: 1050,
    description: 'Начало занятия ребёнка, минуты от полуночи; шаг 15 мин от начала занятия группы',
  })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1439)
  childStartMinute: number;
}

class ConditionCoreDto {
  @ApiProperty() @IsUUID() tariffId: string;
  @ApiProperty({ type: [String], description: 'Слоты расписания группы (дни занятий)' })
  @IsArray()
  @ArrayMaxSize(7)
  @IsUUID('all', { each: true })
  slotIds: string[];
  @ApiPropertyOptional({
    type: [ChildTimeDto],
    description:
      'Время ребёнка по дням (Замечания 1.4); день без записи — с начала занятия группы. ' +
      'Общее время для всех дней и правка отдельного дня собираются клиентом в этот список.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(7)
  @ValidateNested({ each: true })
  @Type(() => ChildTimeDto)
  childTimes?: ChildTimeDto[];
  @ApiProperty({ minimum: 1, maximum: MAX_DURATION_MONTHS })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_DURATION_MONTHS)
  durationMonths: number;
  @ApiProperty({ type: DiscountDto })
  @ValidateNested()
  @Type(() => DiscountDto)
  discount: DiscountDto;
}

export class QuoteDto extends ConditionCoreDto {
  @ApiPropertyOptional({
    enum: SERVICE_PAYMENT_TYPES,
    default: 'REGULAR',
    description: 'Тип оплаты; ваучер — только для групповых тарифов (Замечания 1.6)',
  })
  @IsOptional()
  @IsIn(SERVICE_PAYMENT_TYPES)
  paymentType?: ServicePaymentType;
  @ApiPropertyOptional({
    description: 'Сумма доплаты из справочника — обязательна для «Ваучер с доплатой»',
  })
  @IsOptional()
  @IsUUID()
  surchargeOptionId?: string;
  @ApiProperty() @IsUUID() childId: string;
  @ApiProperty() @IsUUID() branchId: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() groupId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() coachId?: string;
  @ApiProperty({ example: '2026-12-01' }) @DateOnly() startDate: string;
}

export class CreateEnrollmentDto extends QuoteDto {
  @ApiPropertyOptional({ description: 'Номер заявки — обязателен для ваучерных типов оплаты' })
  @OptionalText(64)
  voucherApplicationNumber?: string;
  @ApiPropertyOptional() @OptionalText(2000) comment?: string;
  @ApiPropertyOptional({
    description: 'А1: ключ повтора формы (8–64 символа); повтор возвращает ту же услугу',
    example: 'enr-2f9c1a7e4b',
  })
  @IsOptional()
  @IsString()
  @Matches(REQUEST_KEY_PATTERN, { message: 'Ключ повтора: 8–64 символа (буквы, цифры, _ -)' })
  requestKey?: string;
  @ApiPropertyOptional({
    type: SalePaymentDto,
    description: 'А1: «Принять оплату сейчас» — обрабатывается после оформления и начисления',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => SalePaymentDto)
  payment?: SalePaymentDto;
}

export class OptionsQueryDto {
  @ApiProperty() @IsUUID() branchId: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() coachId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() groupId?: string;
  @ApiPropertyOptional({
    type: [String],
    description:
      'Выбранные дни (через запятую): тарифы, не подходящие по числу дней и длительности, получат compatible=false',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? (value === '' ? [] : value.split(',')) : value,
  )
  @IsArray()
  @ArrayMaxSize(7)
  @IsUUID('all', { each: true })
  slotIds?: string[];
}

export class ChangeConditionsDto extends ConditionCoreDto {
  @ApiProperty({ example: '2026-12-01' }) @DateOnly() effectiveFrom: string;
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите основание' })
  @MaxLength(1000)
  reason: string;
  @ApiPropertyOptional() @OptionalText(2000) comment?: string;
}

export class RequestActionDto {
  @ApiPropertyOptional() @OptionalText(1000) comment?: string;
}

export class RejectDto {
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите причину' })
  @MaxLength(1000)
  comment: string;
}

export class EndServiceDto {
  @ApiProperty({ example: '2026-12-31' }) @DateOnly() endDate: string;
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите причину' })
  @MaxLength(1000)
  reason: string;
}

export class ExpelDto extends EndServiceDto {}

export class TransferDto {
  @ApiProperty() @IsUUID() branchId: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() groupId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() coachId?: string;
  @ApiPropertyOptional({ description: 'Новый тариф, если прежний несовместим с новой группой' })
  @IsOptional()
  @IsUUID()
  tariffId?: string;
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMaxSize(7)
  @IsUUID('all', { each: true })
  slotIds: string[];
  @ApiPropertyOptional({ type: [ChildTimeDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(7)
  @ValidateNested({ each: true })
  @Type(() => ChildTimeDto)
  childTimes?: ChildTimeDto[];
  @ApiProperty({ example: '2026-12-15' }) @DateOnly() transferDate: string;
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите причину' })
  @MaxLength(1000)
  reason: string;
  @ApiPropertyOptional({
    description: 'Ключ запроса (UUID формы): повтор возвращает уже выполненный перевод',
  })
  @IsOptional()
  @IsUUID()
  requestKey?: string;
}

/** Предпросмотр перевода (ПР3, ПР4): те же поля, что у перевода; тариф и дни можно не указывать. */
export class TransferPreviewDto {
  @ApiProperty() @IsUUID() branchId: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() groupId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() coachId?: string;
  @ApiPropertyOptional({
    description:
      'Не указан — подставляется текущий тариф, если он совместим с новой группой, иначе первый совместимый',
  })
  @IsOptional()
  @IsUUID()
  tariffId?: string;
  @ApiPropertyOptional({
    type: [String],
    description: 'Не указаны — подставляются дни группы по числу занятий в неделю тарифа',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(7)
  @IsUUID('all', { each: true })
  slotIds?: string[];
  @ApiPropertyOptional({ type: [ChildTimeDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(7)
  @ValidateNested({ each: true })
  @Type(() => ChildTimeDto)
  childTimes?: ChildTimeDto[];
  @ApiProperty({ example: '2026-12-28' }) @DateOnly() transferDate: string;
}

const REGISTRY_STATUSES = ['ACTIVE', 'ENDED', 'ALL'] as const;

/** Реестр выданных абонементов (Р3): фильтры и пагинация; область — services.read и children.read. */
export class ServiceRegistryQueryDto {
  @ApiPropertyOptional({ default: 1 }) @Type(() => Number) @IsInt() @Min(1) page: number = 1;
  @ApiPropertyOptional({
    default: PAGINATION_DEFAULTS.pageSize,
    maximum: PAGINATION_DEFAULTS.maxPageSize,
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(PAGINATION_DEFAULTS.maxPageSize)
  pageSize: number = PAGINATION_DEFAULTS.pageSize;
  @ApiPropertyOptional({ format: 'uuid' })
  @emptyToUndefined
  @IsOptional()
  @IsUUID()
  branchId?: string;
  @ApiPropertyOptional({ format: 'uuid' })
  @emptyToUndefined
  @IsOptional()
  @IsUUID()
  groupId?: string;
  @ApiPropertyOptional({ format: 'uuid', description: 'Тренер (coaches.id) услуги' })
  @emptyToUndefined
  @IsOptional()
  @IsUUID()
  coachId?: string;
  @ApiPropertyOptional({ enum: SERVICE_PAYMENT_TYPES })
  @emptyToUndefined
  @IsOptional()
  @IsIn(SERVICE_PAYMENT_TYPES)
  paymentType?: ServicePaymentType;
  @ApiPropertyOptional({
    enum: REGISTRY_STATUSES,
    default: 'ACTIVE',
    description: 'Действующие (по умолчанию), завершённые или все',
  })
  @emptyToUndefined
  @IsOptional()
  @IsIn(REGISTRY_STATUSES)
  status?: (typeof REGISTRY_STATUSES)[number];
  @ApiPropertyOptional({
    description: 'true — плановая дата окончания в текущем месяце (зона сети)',
  })
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' || value === true
      ? true
      : value === 'false' || value === false
        ? false
        : undefined,
  )
  @IsOptional()
  @IsBoolean()
  endingThisMonth?: boolean;
  @ApiPropertyOptional({
    example: '2027-01',
    description: 'Плановая дата окончания в месяце YYYY-MM',
  })
  @emptyToUndefined
  @IsOptional()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'Месяц в формате ГГГГ-ММ' })
  endingMonth?: string;
  @ApiPropertyOptional({
    description:
      'true — только мои: тренеры из закреплений отдела учёта (У1; фильтр, не граница доступа — область прав не расширяется)',
  })
  @MineFlag
  @IsOptional()
  @IsBoolean()
  mine?: boolean;

  @ApiPropertyOptional({ description: 'ФИО или код ребёнка' })
  @emptyToUndefined
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}
export class ServiceTransfersQueryDto {
  @ApiPropertyOptional({ default: 1 }) @Type(() => Number) @IsInt() @Min(1) page: number = 1;
  @ApiPropertyOptional({
    default: PAGINATION_DEFAULTS.pageSize,
    maximum: PAGINATION_DEFAULTS.maxPageSize,
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(PAGINATION_DEFAULTS.maxPageSize)
  pageSize: number = PAGINATION_DEFAULTS.pageSize;
  @ApiPropertyOptional({ format: 'uuid', description: 'Филиал: прежний или новый' })
  @emptyToUndefined
  @IsOptional()
  @IsUUID()
  branchId?: string;
  @ApiPropertyOptional({ example: '2026-12-01', description: 'Дата перевода с (включительно)' })
  @emptyToUndefined
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Дата в формате ГГГГ-ММ-ДД' })
  from?: string;
  @ApiPropertyOptional({ example: '2026-12-31', description: 'Дата перевода по (включительно)' })
  @emptyToUndefined
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Дата в формате ГГГГ-ММ-ДД' })
  to?: string;
  @ApiPropertyOptional({
    description:
      'true — только мои: тренеры из закреплений отдела учёта (У1; фильтр, не граница доступа — область прав не расширяется)',
  })
  @MineFlag
  @IsOptional()
  @IsBoolean()
  mine?: boolean;
}
