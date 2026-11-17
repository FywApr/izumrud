import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PAGINATION_DEFAULTS } from '@izumrud/shared';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  OptionalPersonName,
  OptionalText,
  PersonName,
  emptyToUndefined,
} from '../../shared/validation.js';

const toBool = Transform(({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value,
);

/** Поля родителя (используются и при создании ребёнка вместе с новым родителем). */
export class ParentFieldsDto {
  @ApiProperty({ example: 'Тестова' }) @PersonName() lastName: string;
  @ApiProperty({ example: 'Анна' }) @PersonName() firstName: string;
  @ApiPropertyOptional() @OptionalPersonName() middleName?: string;

  @ApiProperty({ example: '+7 701 000 00 00', description: 'Нормализуется к +7XXXXXXXXXX' })
  @IsString()
  @MaxLength(30)
  phone: string;

  @ApiPropertyOptional({ example: '+7 701 000 00 00' })
  @emptyToUndefined
  @IsOptional()
  @IsString()
  @MaxLength(30)
  whatsappPhone?: string;

  @ApiPropertyOptional({ example: 'parent@example.test' })
  @emptyToUndefined
  @IsOptional()
  @IsEmail({}, { message: 'Укажите корректный email' })
  @MaxLength(320)
  email?: string;

  @ApiPropertyOptional() @OptionalText(2000) notes?: string;
}

export class CreateParentDto extends ParentFieldsDto {
  @ApiProperty({
    format: 'uuid',
    description: 'Филиал регистрации; организация определяется по филиалу на сервере',
  })
  @IsUUID()
  branchId: string;

  @ApiPropertyOptional({ description: 'Подтверждение создания при найденном совпадении телефона' })
  @IsOptional()
  @IsBoolean()
  confirmDuplicate?: boolean;
}

export class UpdateParentDto {
  @ApiPropertyOptional() @IsOptional() @PersonName() lastName?: string;
  @ApiPropertyOptional() @IsOptional() @PersonName() firstName?: string;
  @ApiPropertyOptional({ nullable: true }) @OptionalPersonName() middleName?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(30) phone?: string;
  @ApiPropertyOptional({ nullable: true }) @OptionalText(30) whatsappPhone?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @emptyToUndefined
  @IsOptional()
  @IsEmail({}, { message: 'Укажите корректный email' })
  email?: string | null;
  @ApiPropertyOptional({ nullable: true }) @OptionalText(2000) notes?: string | null;
}

export class ParentListQueryDto {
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
    description: 'ФИО родителя, ФИО/код ребёнка; телефон — при праве parents.contacts.read',
  })
  @emptyToUndefined
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({
    description: 'Точный поиск по телефону (проверка дублей). Требует parents.contacts.read',
  })
  @emptyToUndefined
  @IsOptional()
  @IsString()
  @MaxLength(30)
  phone?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @emptyToUndefined
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @ApiPropertyOptional({ enum: ['name', 'createdAt'], default: 'name' })
  @IsOptional()
  @IsIn(['name', 'createdAt'])
  sortBy: 'name' | 'createdAt' = 'name';

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'asc' })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortOrder: 'asc' | 'desc' = 'asc';

  @ApiPropertyOptional({ default: false })
  @toBool
  @IsOptional()
  @IsBoolean()
  includeArchived?: boolean;
}
