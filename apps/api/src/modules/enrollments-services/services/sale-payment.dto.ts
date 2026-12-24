import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsString, IsUUID, Matches, MaxLength } from 'class-validator';
import { OptionalText, trim } from '../../children-parents/shared/validation.js';

/** Блок «Принять оплату сейчас» (А1, П2): сумма и способ обязательны, если блок передан. */
export class SalePaymentDto {
  @ApiProperty({ example: '24000.00', description: 'Сумма, до 2 знаков после точки' })
  @trim
  @IsString({ message: 'Укажите сумму оплаты' })
  @IsNotEmpty({ message: 'Укажите сумму оплаты' })
  @Matches(/^\d{1,12}([.,]\d{1,2})?$/, { message: 'Сумма: число, до 2 знаков после точки' })
  amount: string;
  @ApiProperty({ description: 'Способ оплаты (справочник организации)' })
  @IsUUID('all', { message: 'Выберите способ оплаты' })
  methodId: string;
  @ApiPropertyOptional({
    description: 'Номер чека/перевода; обязателен, если у способа оплаты requiresReference',
    maxLength: 100,
  })
  @OptionalText(100)
  @MaxLength(100)
  externalReference?: string;
}

export const REQUEST_KEY_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
