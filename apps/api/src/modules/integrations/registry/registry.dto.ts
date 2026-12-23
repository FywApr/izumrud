import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { REGISTRY_PROVIDERS, type RegistryProvider } from '@izumrud/shared';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsISO8601,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';

export class RegistryOrganizationQueryDto {
  @ApiProperty() @IsUUID() organizationId!: string;
}

export class RegistryProviderParamDto {
  @ApiProperty({ enum: REGISTRY_PROVIDERS })
  @IsIn(REGISTRY_PROVIDERS)
  provider!: RegistryProvider;
}

export class RegistryUpdateDto {
  @ApiProperty() @IsUUID() organizationId!: string;
  @ApiPropertyOptional({ description: 'https-адрес аккаунта/API провайдера' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  baseUrl?: string | null;
  @ApiPropertyOptional({
    description: 'Несекретные настройки (плоский объект, заменяет прежние). Секреты сюда нельзя.',
  })
  @IsOptional()
  @IsObject()
  settings?: Record<string, unknown>;
  @ApiPropertyOptional({
    description: 'Секреты: имя → значение (только запись, шифруются, не возвращаются)',
    writeOnly: true,
  })
  @IsOptional()
  @IsObject()
  secrets?: Record<string, unknown>;
  @ApiPropertyOptional({ description: 'Имена секретов, которые нужно удалить', type: [String] })
  @IsOptional()
  clearSecretKeys?: string[];
  @ApiPropertyOptional({ description: 'false — отключить; true — снова включить' })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

export class RegistryLogQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
  @ApiPropertyOptional({ enum: REGISTRY_PROVIDERS })
  @IsOptional()
  @IsIn(REGISTRY_PROVIDERS)
  provider?: RegistryProvider;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/^[A-Z_]{3,30}$/)
  status?: string;
  @ApiPropertyOptional() @IsOptional() @IsISO8601() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsISO8601() to?: string;
}

export class QueueJobParamDto {
  @ApiProperty()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value : ''))
  @IsString()
  @Matches(/^[a-z0-9-]{2,40}$/)
  queue!: string;
  @ApiProperty() @IsString() @Matches(/^[A-Za-z0-9:_-]{1,100}$/) jobId!: string;
}
