import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  LIBRARY_AUDIENCES,
  LIBRARY_LIMITS,
  LIBRARY_MATERIAL_KINDS,
  type LibraryAudience,
  type LibraryMaterialKind,
} from '@izumrud/shared';
import { Transform } from 'class-transformer';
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
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto.js';

const trim = Transform(({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value,
);
const toBool = Transform(({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value,
);

export class CategoryCreateDto {
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(255) title!: string;
  @ApiPropertyOptional({
    nullable: true,
    description: 'Не указана — сетевой раздел (только область «Сеть»)',
  })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  organizationId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(10000) sortOrder?: number;
}

export class CategoryUpdateDto {
  @ApiPropertyOptional()
  @IsOptional()
  @trim
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  title?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(10000) sortOrder?: number;
}

export class CategoryListQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
  @ApiPropertyOptional() @IsOptional() @toBool @IsBoolean() archived?: boolean;
}

export class MaterialCreateDto {
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(LIBRARY_LIMITS.titleMax) title!: string;
  @ApiProperty({ enum: LIBRARY_MATERIAL_KINDS })
  @IsIn(LIBRARY_MATERIAL_KINDS)
  kind!: LibraryMaterialKind;
  @ApiPropertyOptional({
    nullable: true,
    description: 'Не указана — сетевой материал (только область «Сеть»)',
  })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  organizationId?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  categoryId?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(LIBRARY_LIMITS.descriptionMax)
  description?: string | null;
  @ApiPropertyOptional({
    enum: LIBRARY_AUDIENCES,
    isArray: true,
    description: 'Пусто — виден всем с library.read',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(LIBRARY_AUDIENCES.length)
  @IsIn(LIBRARY_AUDIENCES, { each: true })
  audiences?: LibraryAudience[];
}

export class MaterialUpdateDto {
  @ApiPropertyOptional()
  @IsOptional()
  @trim
  @IsString()
  @IsNotEmpty()
  @MaxLength(LIBRARY_LIMITS.titleMax)
  title?: string;
  @ApiPropertyOptional({ enum: LIBRARY_MATERIAL_KINDS })
  @IsOptional()
  @IsIn(LIBRARY_MATERIAL_KINDS)
  kind?: LibraryMaterialKind;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  categoryId?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(LIBRARY_LIMITS.descriptionMax)
  description?: string | null;
  @ApiPropertyOptional({ enum: LIBRARY_AUDIENCES, isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(LIBRARY_AUDIENCES.length)
  @IsIn(LIBRARY_AUDIENCES, { each: true })
  audiences?: LibraryAudience[];
}

/** multipart: поле `file` ИЛИ `externalUrl` (ровно одно). */
export class VersionCreateDto {
  @ApiPropertyOptional({ description: 'Внешняя ссылка https (видео и пр.); вместо файла' })
  @IsOptional()
  @trim
  @IsString()
  @MaxLength(LIBRARY_LIMITS.externalUrlMax)
  externalUrl?: string;
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(1000) changeNote?: string;
}

export class MaterialListQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ description: 'Поиск по названию и описанию' })
  @IsOptional()
  @trim
  @IsString()
  @MaxLength(100)
  q?: string;
  @ApiPropertyOptional({ enum: LIBRARY_MATERIAL_KINDS })
  @IsOptional()
  @IsIn(LIBRARY_MATERIAL_KINDS)
  kind?: LibraryMaterialKind;
  @ApiPropertyOptional() @IsOptional() @IsUUID() categoryId?: string;
  @ApiPropertyOptional({ enum: LIBRARY_AUDIENCES, description: 'Раздел по аудитории' })
  @IsOptional()
  @IsIn(LIBRARY_AUDIENCES)
  audience?: LibraryAudience;
  @ApiPropertyOptional({ enum: ['NETWORK', 'ORGANIZATION'] })
  @IsOptional()
  @IsIn(['NETWORK', 'ORGANIZATION'])
  scope?: 'NETWORK' | 'ORGANIZATION';
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
  @ApiPropertyOptional({ description: 'Архивные (только library.manage)' })
  @IsOptional()
  @toBool
  @IsBoolean()
  archived?: boolean;
}
