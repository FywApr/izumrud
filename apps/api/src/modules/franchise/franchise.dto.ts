import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  FEATURE_CODES,
  FULFILLMENT_ITEM_KINDS,
  type FulfillmentItemKind,
  FRANCHISE_DOCUMENT_KINDS,
  FRANCHISE_LEGAL_FORMS,
  FRANCHISE_REGISTRATION_STATUSES,
  FRANCHISE_STATUSES,
  ROYALTY_MODELS,
  type FeatureCode,
  type FranchiseDocumentKind,
  type FranchiseLegalForm,
  type FranchiseRegistrationStatus,
  type FranchiseStatus,
  type RoyaltyModel,
} from '@izumrud/shared';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  Equals,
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
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto.js';
import { DateOnly } from '../children-parents/shared/validation.js';

const trim = Transform(({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value,
);
const PHONE = /^[+0-9()\s-]{5,20}$/;
const BIN = /^[0-9]{12}$/;
const MONEY = /^\d{1,12}([.,]\d{1,2})?$/;
const PERCENT = /^\d{1,3}([.,]\d{1,4})?$/;
const CODE = /^[a-z0-9][a-z0-9_-]{1,59}$/;

export class ContactPersonDto {
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(200) fullName!: string;
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(120) position?: string | null;
  @ApiPropertyOptional()
  @IsOptional()
  @trim
  @Matches(PHONE, { message: 'Некорректный телефон' })
  phone?: string | null;
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(255) email?: string | null;
}

export class CompanyDto {
  @ApiPropertyOptional({ enum: FRANCHISE_LEGAL_FORMS })
  @IsOptional()
  @IsIn(FRANCHISE_LEGAL_FORMS)
  legalForm?: FranchiseLegalForm;
  @ApiPropertyOptional()
  @IsOptional()
  @trim
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  legalName?: string;
  @ApiPropertyOptional({ description: '12 цифр' })
  @IsOptional()
  @trim
  @Matches(BIN, { message: 'БИН: 12 цифр' })
  bin?: string;
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(120) city?: string;
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(500) address?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @trim
  @Matches(PHONE, { message: 'Некорректный телефон' })
  phone?: string;
}

export class BranchDraftDto {
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(255) name!: string;
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(120) city!: string;
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(500) address!: string;
  @ApiPropertyOptional()
  @IsOptional()
  @trim
  @Matches(PHONE, { message: 'Некорректный телефон' })
  phone?: string | null;
  @ApiPropertyOptional({ example: 'Asia/Almaty' })
  @IsOptional()
  @trim
  @IsString()
  @MaxLength(64)
  timeZone?: string | null;
}

export class BankDto {
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(255) bankName!: string;
  @ApiProperty()
  @trim
  @IsString()
  @Matches(/^[A-Z0-9]{8,11}$/, { message: 'БИК: 8–11 символов A–Z, 0–9' })
  bik!: string;
  @ApiProperty()
  @trim
  @IsString()
  @Matches(/^[A-Z]{2}[0-9A-Z]{14,32}$/, { message: 'IBAN: код страны и 14–32 символа' })
  iban!: string;
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(4) kbe?: string | null;
}

export class LicenseDto {
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(255) name!: string;
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(100) number?: string | null;
  @ApiPropertyOptional() @IsOptional() @DateOnly() issuedAt?: string | null;
  @ApiPropertyOptional() @IsOptional() @DateOnly() validUntil?: string | null;
}

export class ContractDto {
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(100) number?: string | null;
  @ApiPropertyOptional() @IsOptional() @DateOnly() date?: string | null;
}

/** Любое подмножество шагов регистрации; обновляются только переданные разделы. */
export class RegistrationUpdateDto {
  @ApiPropertyOptional({ type: CompanyDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => CompanyDto)
  company?: CompanyDto;
  @ApiPropertyOptional({ type: ContactPersonDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ContactPersonDto)
  head?: ContactPersonDto;
  @ApiPropertyOptional({ type: [ContactPersonDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => ContactPersonDto)
  contacts?: ContactPersonDto[];
  @ApiPropertyOptional({ type: [BranchDraftDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => BranchDraftDto)
  branches?: BranchDraftDto[];
  @ApiPropertyOptional({ type: BankDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => BankDto)
  bank?: BankDto;
  @ApiPropertyOptional({ type: [LicenseDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => LicenseDto)
  licenses?: LicenseDto[];
  @ApiPropertyOptional({ type: ContractDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ContractDto)
  contract?: ContractDto;
  @ApiPropertyOptional() @IsOptional() @IsUUID() packageVersionId?: string;
}

export class RegistrationListQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: FRANCHISE_REGISTRATION_STATUSES })
  @IsOptional()
  @IsIn(FRANCHISE_REGISTRATION_STATUSES)
  status?: FranchiseRegistrationStatus;
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(100) search?: string;
}

export class RegistrationApproveDto {
  @ApiProperty({ description: 'Подтверждение, что головной офис проверил документы (ТЗ 2.5.9)' })
  @IsBoolean()
  @Equals(true, { message: 'Подтвердите проверку документов' })
  documentsChecked!: boolean;
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(2000) comment?: string;
}

export class RegistrationRejectDto {
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(2000) reason!: string;
}

export class RegistrationDocumentBodyDto {
  @ApiProperty({ enum: FRANCHISE_DOCUMENT_KINDS })
  @IsIn(FRANCHISE_DOCUMENT_KINDS)
  kind!: FranchiseDocumentKind;
}

export class ProfileUpdateDto {
  @ApiPropertyOptional({ enum: FRANCHISE_LEGAL_FORMS })
  @IsOptional()
  @IsIn(FRANCHISE_LEGAL_FORMS)
  legalForm?: FranchiseLegalForm;
  @ApiPropertyOptional()
  @IsOptional()
  @trim
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  legalName?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @trim
  @Matches(BIN, { message: 'БИН: 12 цифр' })
  bin?: string;
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(120) city?: string | null;
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(500) address?: string | null;
  @ApiPropertyOptional()
  @IsOptional()
  @trim
  @Matches(PHONE, { message: 'Некорректный телефон' })
  phone?: string | null;
  @ApiPropertyOptional({ description: 'Часы работы (ТЗ 2.5.13), свободный текст' })
  @IsOptional()
  @trim
  @IsString()
  @MaxLength(255)
  workingHours?: string | null;
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(100) contractNumber?:
    string | null;
  @ApiPropertyOptional() @IsOptional() @DateOnly() contractDate?: string | null;
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(2000) territory?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() exclusiveZone?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsUUID() responsibleAdminUserId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsUUID() logoFileId?: string | null;
  @ApiPropertyOptional({ type: BankDto, nullable: true, description: 'Банковские реквизиты' })
  @IsOptional()
  @ValidateNested()
  @Type(() => BankDto)
  bank?: BankDto | null;
  @ApiPropertyOptional({ type: [LicenseDto], description: 'Полная замена перечня лицензий' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => LicenseDto)
  licenses?: LicenseDto[];
  @ApiPropertyOptional({ type: ContactPersonDto, nullable: true, description: 'Руководитель' })
  @IsOptional()
  @ValidateNested()
  @Type(() => ContactPersonDto)
  head?: ContactPersonDto | null;
  @ApiPropertyOptional({ type: [ContactPersonDto], description: 'Полная замена контактов' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => ContactPersonDto)
  contacts?: ContactPersonDto[];
}

export class StatusChangeDto {
  @ApiProperty({ enum: FRANCHISE_STATUSES }) @IsIn(FRANCHISE_STATUSES) status!: FranchiseStatus;
  @ApiProperty({ description: 'Причина обязательна' })
  @trim
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  reason!: string;
}

export class OrganizationListQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: FRANCHISE_STATUSES })
  @IsOptional()
  @IsIn(FRANCHISE_STATUSES)
  status?: FranchiseStatus;
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(100) search?: string;
}

export class PackageCreateDto {
  @ApiProperty()
  @trim
  @IsString()
  @Matches(CODE, { message: 'Код: a–z, 0–9, _ и -; 2–60 символов' })
  code!: string;
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(255) name!: string;
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(2000) description?: string;
}

export class PackageUpdateDto {
  @ApiPropertyOptional()
  @IsOptional()
  @trim
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name?: string;
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(2000) description?:
    string | null;
  @ApiPropertyOptional({ enum: ['ACTIVE', 'ARCHIVED'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'ARCHIVED'])
  status?: 'ACTIVE' | 'ARCHIVED';
}

export const QUANTITY = /^\d{1,9}([.,]\d{1,3})?$/;

/** Положенная позиция пакета (ТЗ 2.5.17): входит в новую версию и после создания не меняется. */
export class PackageItemDto {
  @ApiProperty({ enum: FULFILLMENT_ITEM_KINDS })
  @IsIn(FULFILLMENT_ITEM_KINDS)
  kind!: FulfillmentItemKind;
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(255) name!: string;
  @ApiProperty({ description: 'Единица измерения, например «шт.»' })
  @trim
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  unit!: string;
  @ApiProperty({ description: 'NUMERIC(12,3), строка, больше нуля' })
  @trim
  @Matches(QUANTITY, { message: 'Количество: до 3 знаков после запятой' })
  quantity!: string;
  @ApiPropertyOptional({ description: 'Срок: дней от начала действия назначения пакета (0–3650)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(3650)
  dueOffsetDays?: number;
  @ApiPropertyOptional({ description: 'Ответственный (роль или должность, текст)' })
  @IsOptional()
  @trim
  @IsString()
  @MaxLength(255)
  responsible?: string;
}

export class PackageVersionCreateDto {
  @ApiPropertyOptional({
    type: [PackageItemDto],
    description: 'Положенные материалы, оборудование, услуги и доступы (ТЗ 2.5.17); не более 200',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => PackageItemDto)
  items?: PackageItemDto[];

  @ApiProperty({ enum: FEATURE_CODES, isArray: true })
  @IsArray()
  @ArrayUnique()
  @IsIn(FEATURE_CODES, { each: true })
  features!: FeatureCode[];
  @ApiProperty({
    enum: ROYALTY_MODELS,
    description: 'Ставок по умолчанию нет; NONE — начисления нет',
  })
  @IsIn(ROYALTY_MODELS)
  royaltyModel!: RoyaltyModel;
  @ApiPropertyOptional({ description: 'NUMERIC(14,2), строка' })
  @IsOptional()
  @trim
  @Matches(MONEY, { message: 'Сумма: до 2 знаков' })
  fixedAmount?: string;
  @ApiPropertyOptional({ description: 'Процент, до 4 знаков' })
  @IsOptional()
  @trim
  @Matches(PERCENT, { message: 'Процент: до 4 знаков' })
  percent?: string;
  @ApiPropertyOptional() @IsOptional() @DateOnly() royaltyStartDate?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(365)
  paymentTermDays?: number;
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(2000) comment?: string;
}

export class PackageReassignDto {
  @ApiProperty({ description: 'Исходная версия (организации, сейчас назначенные на неё)' })
  @IsUUID()
  fromVersionId!: string;
  @ApiProperty({ description: 'Целевая версия того же пакета (новее исходной)' })
  @IsUUID()
  toVersionId!: string;
  @ApiPropertyOptional({
    type: [String],
    description: 'Подмножество организаций; без списка — все на исходной версии',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  organizationIds?: string[];
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(2000) reason?: string;
}

export class PackageAssignDto {
  @ApiProperty() @IsUUID() packageVersionId!: string;
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(2000) reason?: string;
}
