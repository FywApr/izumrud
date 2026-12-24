import { MineFlag } from '../../../tasks/accounting-scope.js';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  CHILD_CREATE_STATUSES,
  CHILD_STATUSES,
  MEDICAL_STATUSES,
  PAGINATION_DEFAULTS,
  type ChildStatus,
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
  ValidateNested,
} from 'class-validator';
import { ParentFieldsDto } from '../../parents/dto/parent.dto.js';
import { LinkParentDto, RelationAttributesDto } from '../../relations/relation.dto.js';
import {
  DateOnly,
  OptionalPersonName,
  OptionalText,
  PersonName,
  emptyToUndefined,
} from '../../shared/validation.js';

const IIN_FORMAT = /^\d{12}$/;

export const MEDICAL_FILTER_VALUES = [...MEDICAL_STATUSES, 'HAS_CLEARANCE'] as const;
export type MedicalFilter = (typeof MEDICAL_FILTER_VALUES)[number];

export class NewParentWithRelationDto extends RelationAttributesDto {
  @ApiProperty({ type: ParentFieldsDto })
  @ValidateNested()
  @Type(() => ParentFieldsDto)
  parent: ParentFieldsDto;

  @ApiPropertyOptional({ description: 'Подтверждение создания родителя при совпадении телефона' })
  @IsOptional()
  @IsBoolean()
  confirmDuplicate?: boolean;
}

export class CreateChildDto {
  @ApiProperty({ example: 'Тестов' }) @PersonName() lastName: string;
  @ApiProperty({ example: 'Тимур' }) @PersonName() firstName: string;
  @ApiPropertyOptional() @OptionalPersonName() middleName?: string;

  @ApiProperty({ example: '2017-05-14' }) @DateOnly() birthDate: string;

  @ApiPropertyOptional({
    description:
      '12 цифр, проверяется контрольная цифра. Требует children.iin.read. Не возвращается в ответах.',
    writeOnly: true,
  })
  @emptyToUndefined
  @IsOptional()
  @IsString()
  @Matches(IIN_FORMAT, { message: 'ИИН должен состоять из 12 цифр' })
  iin?: string;

  @ApiProperty({
    enum: CHILD_CREATE_STATUSES,
    description:
      'ACTIVE устанавливается только при оформлении услуги. ONBOARDING — «Новый, оформляется» (покупка без пробного)',
  })
  @IsIn(CHILD_CREATE_STATUSES, {
    message:
      'При создании допустимы статусы «Пробное занятие», «Холодная база» и «Новый, оформляется»',
  })
  status: ChildStatus;

  @ApiProperty({
    format: 'uuid',
    description: 'Филиал прикрепления; организация определяется по филиалу на сервере',
  })
  @IsUUID()
  branchId: string;

  @ApiPropertyOptional({ description: 'Дополнительные сведения' })
  @OptionalText(2000)
  notes?: string;

  @ApiPropertyOptional({ description: 'Первый комментарий в карточке' })
  @OptionalText(4000)
  comment?: string;

  @ApiPropertyOptional({
    type: LinkParentDto,
    description:
      'Сценарий A: привязать существующего родителя. Обязателен ровно один из existingParent / newParent (К1)',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => LinkParentDto)
  existingParent?: LinkParentDto;

  @ApiPropertyOptional({
    type: NewParentWithRelationDto,
    description:
      'Сценарий B: создать родителя вместе с ребёнком (ФИО и телефон +7XXXXXXXXXX; 8 701… нормализуется)',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => NewParentWithRelationDto)
  newParent?: NewParentWithRelationDto;

  @ApiPropertyOptional({
    description: 'Подтверждение создания при найденном возможном дубле (ФИО + дата рождения)',
  })
  @IsOptional()
  @IsBoolean()
  confirmDuplicate?: boolean;
}

export class UpdateChildDto {
  @ApiPropertyOptional() @IsOptional() @PersonName() lastName?: string;
  @ApiPropertyOptional() @IsOptional() @PersonName() firstName?: string;
  @ApiPropertyOptional({ nullable: true }) @OptionalPersonName() middleName?: string | null;
  @ApiPropertyOptional() @IsOptional() @DateOnly() birthDate?: string;
  @ApiPropertyOptional({ nullable: true }) @OptionalText(2000) notes?: string | null;

  @ApiPropertyOptional({
    writeOnly: true,
    description: 'Установить/заменить ИИН. Требует children.iin.read',
  })
  @emptyToUndefined
  @IsOptional()
  @IsString()
  @Matches(IIN_FORMAT, { message: 'ИИН должен состоять из 12 цифр' })
  iin?: string;

  @ApiPropertyOptional({ description: 'Удалить ИИН. Требует children.iin.read' })
  @IsOptional()
  @IsBoolean()
  clearIin?: boolean;
}

export class ChangeStatusDto {
  @ApiProperty({ enum: CHILD_STATUSES }) @IsIn(CHILD_STATUSES) status: ChildStatus;

  @ApiProperty({ description: 'Причина изменения (сохраняется в истории)' })
  @IsString()
  @IsNotEmpty({ message: 'Укажите причину' })
  @MaxLength(500)
  reason: string;
}

export class ArchiveChildDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty({ message: 'Укажите причину' })
  @MaxLength(500)
  reason: string;
}

export class IinSearchDto {
  @ApiProperty({ description: 'ИИН передаётся в теле запроса, а не в URL', writeOnly: true })
  @IsString()
  @Matches(IIN_FORMAT, { message: 'ИИН должен состоять из 12 цифр' })
  iin: string;
}

export const CHILD_SORT_FIELDS = ['name', 'birthDate', 'createdAt', 'code', 'status'] as const;
export type ChildSortField = (typeof CHILD_SORT_FIELDS)[number];

const toInt = Transform(({ value }: { value: unknown }) =>
  value === '' || value === undefined ? undefined : Number(value),
);

export class ChildListQueryDto {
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

  @ApiPropertyOptional({
    description:
      'ФИО или код ребёнка, ФИО родителя; телефон родителя — при праве parents.contacts.read. ИИН не принимается — см. POST /children/search/iin',
  })
  @emptyToUndefined
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({
    enum: CHILD_STATUSES,
    description: 'По умолчанию архив скрыт; ARCHIVED показывает архив',
  })
  @emptyToUndefined
  @IsOptional()
  @IsIn(CHILD_STATUSES)
  status?: ChildStatus;

  @ApiPropertyOptional({ format: 'uuid' })
  @emptyToUndefined
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @ApiPropertyOptional({ minimum: 0, maximum: 30 })
  @toInt
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(30)
  ageFrom?: number;
  @ApiPropertyOptional({ minimum: 0, maximum: 30 })
  @toInt
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(30)
  ageTo?: number;

  @ApiPropertyOptional({
    enum: MEDICAL_FILTER_VALUES,
    description:
      'Медицинский допуск (ТЗ 2.1.28). HAS_CLEARANCE — «Допущен» или «Истекает». Прежние значения ' +
      'VALID/EXPIRED/MISSING из сохранённых ссылок преобразуются автоматически.',
  })
  @Transform(({ value }: { value: unknown }) =>
    value === 'VALID'
      ? 'HAS_CLEARANCE'
      : value === 'EXPIRED' || value === 'MISSING'
        ? 'NONE'
        : value === ''
          ? undefined
          : value,
  )
  @IsOptional()
  @IsIn(MEDICAL_FILTER_VALUES)
  medical?: MedicalFilter;

  @ApiPropertyOptional({
    enum: ['UPCOMING', 'ANY'],
    description:
      'Фильтр «Пробное занятие» (ТЗ 2.1.25): UPCOMING — есть действующая запись на предстоящее пробное, ANY — любая неотменённая запись',
  })
  @IsOptional()
  @IsIn(['UPCOMING', 'ANY'])
  trial?: 'UPCOMING' | 'ANY';

  @ApiPropertyOptional({
    description:
      'Фильтр «Не записаны» (Д4): статус «Пробное занятие», но нет действующей записи на пробное. Статусы детей не меняются',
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
  trialWithoutBooking?: boolean;

  @ApiPropertyOptional({
    description:
      'true — только мои: тренеры из закреплений отдела учёта (У1; фильтр, не граница доступа — область прав не расширяется)',
  })
  @MineFlag
  @IsOptional()
  @IsBoolean()
  mine?: boolean;

  @ApiPropertyOptional({
    enum: ['WITH_DEBT'],
    description:
      'Фильтр «Задолженность» (ТЗ 2.1.1): дети с неоплаченными начислениями (модуль «Финансы»)',
  })
  @IsOptional()
  @IsIn(['WITH_DEBT'])
  debt?: 'WITH_DEBT';

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Фильтр по текущему рабочему статусу (последняя запись истории), id из GET /work-statuses',
  })
  @emptyToUndefined
  @IsOptional()
  @IsUUID()
  workStatusId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Текущий ответственный администратор (user id): закрепление без даты окончания в филиале области ' +
      'доступа (ТЗ 2.4.1, переход из аналитики клиентской работы 2.4.3). Область доступа не расширяет',
  })
  @emptyToUndefined
  @IsOptional()
  @IsUUID()
  responsibleAdminId?: string;

  @ApiPropertyOptional({ enum: CHILD_SORT_FIELDS, default: 'name' })
  @IsOptional()
  @IsIn(CHILD_SORT_FIELDS)
  sortBy: ChildSortField = 'name';

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'asc' })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortOrder: 'asc' | 'desc' = 'asc';
}
