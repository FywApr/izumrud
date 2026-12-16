import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsISO8601, IsOptional, IsUUID, Matches } from 'class-validator';

export class AttributionQueryDto {
  @ApiPropertyOptional({ description: 'Месяц начислений, ГГГГ-ММ (по умолчанию текущий)' })
  @IsOptional()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'Месяц в формате ГГГГ-ММ' })
  month?: string;

  @ApiPropertyOptional({
    description:
      'Момент среза (ISO 8601): оплаты и отзывы известные на него; по умолчанию — сейчас',
  })
  @IsOptional()
  @IsISO8601()
  cutoff?: string;
}

export class AttributionListQueryDto extends AttributionQueryDto {
  @ApiPropertyOptional({ description: 'Ограничить филиалом' })
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @ApiPropertyOptional({
    description: 'Организация (обязательна, если доступ шире одной организации)',
  })
  @IsOptional()
  @IsUUID()
  organizationId?: string;
}
