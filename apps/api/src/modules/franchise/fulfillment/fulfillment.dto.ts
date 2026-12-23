import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';
import { DateOnly } from '../../children-parents/shared/validation.js';
import { QUANTITY } from '../franchise.dto.js';

const trim = Transform(({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value,
);

export const SIGNED_QUANTITY = /^-?\d{1,9}([.,]\d{1,3})?$/;

export class DeliveryCreateDto {
  @ApiProperty() @IsUUID() itemId!: string;
  @ApiProperty({ description: 'NUMERIC(12,3), строка, больше нуля' })
  @trim
  @Matches(QUANTITY, { message: 'Количество: до 3 знаков после запятой' })
  quantity!: string;
  @ApiProperty({ description: 'Дата передачи YYYY-MM-DD' }) @DateOnly() deliveredOn!: string;
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(255) senderName!: string;
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(255) recipientName!: string;
  @ApiProperty({ description: 'Основание передачи' })
  @trim
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  basis!: string;
  @ApiPropertyOptional({
    description: 'Ключ идемпотентности: повтор с тем же ключом не создаёт дубль',
  })
  @IsOptional()
  @trim
  @IsString()
  @MaxLength(100)
  requestKey?: string;
}

export class DeliveryConfirmDto {
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(2000) comment?: string;
  @ApiPropertyOptional({
    description:
      'Для цифрового доступа обязательно true: получением считается подтверждённая активация',
  })
  @IsOptional()
  @IsBoolean()
  activationConfirmed?: boolean;
}

export class DeliveryVoidDto {
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(2000) reason!: string;
}

export class EntitlementChangeDto {
  @ApiProperty() @IsUUID() itemId!: string;
  @ApiProperty({ description: 'Изменение положенного, строка со знаком, NUMERIC(12,3), не ноль' })
  @trim
  @Matches(SIGNED_QUANTITY, { message: 'Изменение: число до 3 знаков после запятой' })
  delta!: string;
  @ApiProperty({ description: 'Причина / основание изменения пакета' })
  @trim
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  reason!: string;
}

export class TransferActCreateDto {
  @ApiProperty({ type: [String], description: 'Передачи организации (не аннулированные)' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  deliveryIds!: string[];

  @ApiPropertyOptional({
    description:
      'Ключ идемпотентности: повтор с тем же ключом и тем же набором передач вернёт уже созданный акт',
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  requestKey?: string;
}

export class DeliveryListQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() itemId?: string;
}

export class ActTemplateUpdateDto {
  @ApiProperty({
    description:
      'Текст: «# » заголовок, «## » подзаголовок, {{поле}}, [[таблица позиций]], [[таблица передач]], [[подпись]], [[печать]]',
  })
  @IsString()
  @IsNotEmpty({ message: 'Пустой шаблон' })
  @MaxLength(50_000)
  content!: string;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @trim
  @IsString()
  @MaxLength(255)
  signatureLabel?: string | null;
  @ApiPropertyOptional({ description: 'Что изменено' })
  @IsOptional()
  @trim
  @IsString()
  @MaxLength(500)
  comment?: string;
}

export class ActTemplateApprovalDto {
  @ApiProperty({ description: 'Форма утверждена заказчиком (false — образец)' })
  @IsBoolean()
  isOfficial!: boolean;
}
