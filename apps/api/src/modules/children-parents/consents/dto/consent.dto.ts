import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  CONSENT_ACTIONS,
  CONSENT_SOURCES,
  CONSENT_TYPES,
  type ConsentAction,
  type ConsentSource,
  type ConsentType,
} from '@izumrud/shared';
import { IsIn, IsISO8601, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class RecordConsentDto {
  @ApiProperty({ enum: CONSENT_TYPES }) @IsIn(CONSENT_TYPES) consentType: ConsentType;
  @ApiProperty({ enum: CONSENT_ACTIONS }) @IsIn(CONSENT_ACTIONS) action: ConsentAction;

  @ApiProperty({
    example: 'ПДн-2026-1',
    description: 'Версия текста согласия, которую подписал родитель',
  })
  @IsString()
  @IsNotEmpty({ message: 'Укажите версию текста согласия' })
  @MaxLength(50)
  textVersion: string;

  @ApiProperty({ enum: CONSENT_SOURCES }) @IsIn(CONSENT_SOURCES) source: ConsentSource;

  @ApiPropertyOptional({
    format: 'date-time',
    description: 'Момент подписания/отзыва; по умолчанию — сейчас',
  })
  @IsOptional()
  @IsISO8601({ strict: true })
  effectiveAt?: string;

  @ApiPropertyOptional({ maxLength: 500 }) @IsOptional() @IsString() @MaxLength(500) note?: string;
}
