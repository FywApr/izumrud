import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, IsUUID, Matches } from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])-01$/;

export class KpiSnapshotCreateDto {
  @ApiPropertyOptional({ description: 'Организация (обязательна, если доступ шире одной)' })
  @IsOptional()
  @IsUUID()
  organizationId?: string;

  @ApiProperty({ description: 'Первый день месяца (ГГГГ-ММ-01)' })
  @Matches(MONTH, { message: 'Месяц — первый день, ГГГГ-ММ-01' })
  month!: string;

  @ApiProperty({ description: 'Ключ идемпотентности: повтор не создаёт новую версию' })
  @IsString()
  @Matches(/^[A-Za-z0-9._:-]{8,80}$/, { message: 'Ключ: 8–80 символов (буквы, цифры, . _ : -)' })
  requestKey!: string;
}

export class KpiSnapshotListQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
  @ApiPropertyOptional({ description: 'Первый день месяца (ГГГГ-ММ-01)' })
  @IsOptional()
  @Matches(MONTH, { message: 'Месяц — первый день, ГГГГ-ММ-01' })
  month?: string;
}
