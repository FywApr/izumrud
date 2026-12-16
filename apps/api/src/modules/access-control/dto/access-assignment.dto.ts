import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ROLE_CODES, SCOPE_TYPES, type ScopeType } from '@izumrud/shared';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

const queryBool = Transform(({ value }: { value: unknown }) =>
  value === 'true' || value === true ? true : value === 'false' || value === false ? false : value,
);

export class CreateAccessAssignmentDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  userId: string;

  @ApiProperty({ description: 'Код роли', enum: ROLE_CODES })
  @IsString()
  @MaxLength(64)
  roleCode: string;

  @ApiProperty({ enum: SCOPE_TYPES })
  @IsIn(SCOPE_TYPES)
  scopeType: ScopeType;

  @ApiPropertyOptional({ format: 'uuid', description: 'Обязательна для области «Организация»' })
  @IsOptional()
  @IsUUID()
  organizationId?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'Обязателен для области «Филиал»' })
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @ApiPropertyOptional({ description: 'ISO 8601; по умолчанию — сейчас' })
  @IsOptional()
  @IsDateString()
  validFrom?: string;

  @ApiPropertyOptional({ description: 'ISO 8601; не задано — бессрочно' })
  @IsOptional()
  @IsDateString()
  validTo?: string;
}

export class EndAccessAssignmentDto {
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class AccessAssignmentsQueryDto {
  @ApiPropertyOptional({ description: 'Включая закрытые и будущие назначения', default: false })
  @IsOptional()
  @queryBool
  @IsBoolean()
  includeClosed?: boolean;
}
