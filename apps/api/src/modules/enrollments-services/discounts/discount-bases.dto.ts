import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { DISCOUNT_BASIS_TYPES, type DiscountBasisType } from '@izumrud/shared';
import { IsIn, IsOptional, IsUUID, Matches } from 'class-validator';
import { DateOnly, OptionalText } from '../../children-parents/shared/validation.js';

const PERCENT = /^\d{1,3}(\.\d{1,2})?$/;

export class CreateDiscountBasisDto {
  @ApiProperty({
    enum: DISCOUNT_BASIS_TYPES,
    description: '«Семейная» в профиле не хранится (С2).',
  })
  @IsIn(DISCOUNT_BASIS_TYPES)
  type: DiscountBasisType;
  @ApiPropertyOptional({
    example: '10',
    description: 'Процент как введён пользователем (ставки не утверждены, Q-E3); можно не вводить',
  })
  @IsOptional()
  @Matches(PERCENT, { message: 'Процент, до 2 знаков' })
  percent?: string;
  @ApiProperty({ example: '2026-12-23' }) @DateOnly() validFrom: string;
  @ApiPropertyOptional({
    example: '2027-09-01',
    description: 'Для «Многодетной» срок берётся из удостоверения (меньший из двух)',
  })
  @IsOptional()
  @DateOnly()
  validUntil?: string;
  @ApiPropertyOptional({
    description: 'Документ ребёнка из «Документов» (для «Многодетной» — удостоверение)',
  })
  @IsOptional()
  @IsUUID()
  documentId?: string;
  @ApiPropertyOptional({ description: 'Причина (обязательна для «Другое» и «Спецусловие»)' })
  @OptionalText(500)
  reason?: string;
  @ApiPropertyOptional() @OptionalText(1000) comment?: string;
}

export class UpdateDiscountBasisDto {
  @ApiPropertyOptional({ enum: DISCOUNT_BASIS_TYPES })
  @IsOptional()
  @IsIn(DISCOUNT_BASIS_TYPES)
  type?: DiscountBasisType;
  @ApiPropertyOptional({ nullable: true, description: 'null — очистить' })
  @IsOptional()
  @Matches(PERCENT, { message: 'Процент, до 2 знаков' })
  percent?: string | null;
  @ApiPropertyOptional() @IsOptional() @DateOnly() validFrom?: string;
  @ApiPropertyOptional({ nullable: true, description: 'null — очистить' })
  @IsOptional()
  @DateOnly()
  validUntil?: string | null;
  @ApiPropertyOptional({ nullable: true, description: 'null — отвязать документ' })
  @IsOptional()
  @IsUUID()
  documentId?: string | null;
  @ApiPropertyOptional({ nullable: true }) @OptionalText(500) reason?: string | null;
  @ApiPropertyOptional({ nullable: true }) @OptionalText(1000) comment?: string | null;
  @ApiPropertyOptional({ description: 'Причина правки — в историю версий' })
  @OptionalText(500)
  changeReason?: string;
}

export class ArchiveDiscountBasisDto {
  @ApiPropertyOptional({ description: 'Причина архивирования — в историю версий' })
  @OptionalText(500)
  changeReason?: string;
}

export class DiscountBasisQueryDto {
  @ApiPropertyOptional({ description: 'Включить архивные основания' })
  @IsOptional()
  @Matches(/^(true|false)$/)
  includeArchived?: string;
}
