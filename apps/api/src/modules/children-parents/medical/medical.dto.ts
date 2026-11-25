import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { DateOnly, trim } from '../shared/validation.js';

export class SuspendDto {
  @ApiProperty({ example: '2026-11-20' }) @DateOnly() startsOn: string;
  @ApiPropertyOptional({ example: '2026-12-05', description: 'Пусто — до отмены' })
  @IsOptional()
  @DateOnly()
  endsOn?: string;
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите основание' })
  @MaxLength(1000)
  reason: string;
}

export class LiftSuspensionDto {
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите основание' })
  @MaxLength(1000)
  reason: string;
}
