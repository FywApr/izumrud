import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ALL_PERMISSION_CODES, ROLE_CODE_PATTERN, type PermissionCode } from '@izumrud/shared';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

const trim = Transform(({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value,
);

export class RoleCreateDto {
  @ApiProperty({ example: 'franchise_manager', description: 'a–z, 0–9, _; 3–64 символа' })
  @trim
  @IsString()
  @Matches(ROLE_CODE_PATTERN, {
    message: 'Код роли: a–z, 0–9, _; начинается с буквы; 3–64 символа',
  })
  code!: string;
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(255) name!: string;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @trim
  @IsString()
  @MaxLength(2000)
  description?: string | null;
}

export class RoleUpdateDto {
  @ApiPropertyOptional()
  @IsOptional()
  @trim
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name?: string;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @trim
  @IsString()
  @MaxLength(2000)
  description?: string | null;
}

export class RolePermissionsDto {
  @ApiProperty({ enum: ALL_PERMISSION_CODES, isArray: true, description: 'Полный новый набор' })
  @IsArray()
  @ArrayMaxSize(1000)
  @ArrayUnique()
  @IsIn(ALL_PERMISSION_CODES, { each: true, message: 'Неизвестный код разрешения' })
  permissions!: PermissionCode[];
}
