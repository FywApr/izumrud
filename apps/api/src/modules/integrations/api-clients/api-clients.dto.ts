import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { API_CLIENT_SCOPES, type ApiClientScope } from '@izumrud/shared';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

const trim = Transform(({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value,
);

export class ApiClientsQueryDto {
  @ApiProperty() @IsUUID() organizationId!: string;
}

export class IssueApiClientDto {
  @ApiProperty() @IsUUID() organizationId!: string;
  @ApiProperty({ description: 'Название клиента (например, «CRM франчайзи»)' })
  @trim
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;
  @ApiProperty({ enum: API_CLIENT_SCOPES, isArray: true })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(API_CLIENT_SCOPES.length)
  @IsIn(API_CLIENT_SCOPES, { each: true })
  scopes!: ApiClientScope[];
  @ApiPropertyOptional({ description: 'Срок действия (ISO 8601); без срока — бессрочно до отзыва' })
  @IsOptional()
  @IsISO8601()
  expiresAt?: string;
}

export class ExternalListQueryDto {
  @ApiPropertyOptional({ description: 'Непрозрачный курсор предыдущей страницы' })
  @IsOptional()
  @IsString()
  @MaxLength(400)
  cursor?: string;
  @ApiPropertyOptional({ default: 100, description: '1–200' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (value === undefined ? undefined : Number(value)))
  limit?: number;
  @ApiPropertyOptional({ description: 'Только изменённые после (ISO 8601)' })
  @IsOptional()
  @IsISO8601()
  updatedSince?: string;
  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Только записи филиала организации ключа (чужой/несуществующий филиал — пустой список)',
  })
  @IsOptional()
  @IsUUID()
  branchId?: string;
}

export class ExternalChangesQueryDto {
  @ApiPropertyOptional({ description: 'Курсор из предыдущего ответа' })
  @IsOptional()
  @IsString()
  @MaxLength(400)
  after?: string;
  @ApiPropertyOptional({ description: 'Начало ленты, если курсора нет (ISO 8601)' })
  @IsOptional()
  @IsISO8601()
  since?: string;
  @ApiPropertyOptional({ default: 100, description: '1–200' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (value === undefined ? undefined : Number(value)))
  limit?: number;
}
