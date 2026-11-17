import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  CHILD_DOCUMENT_TYPES,
  DOCUMENT_STATUSES,
  type ChildDocumentType,
  type DocumentStatus,
} from '@izumrud/shared';
import { IsIn, IsOptional, IsString, Matches, MaxLength, ValidateIf } from 'class-validator';
import { DATE_ONLY_PATTERN, emptyToUndefined } from '../../shared/validation.js';

/** Поля multipart-формы загрузки документа (файл — в поле `file`). */
export class UploadDocumentDto {
  @ApiProperty({ enum: CHILD_DOCUMENT_TYPES })
  @IsIn(CHILD_DOCUMENT_TYPES)
  documentType: ChildDocumentType;

  @ApiPropertyOptional({ maxLength: 255 })
  @emptyToUndefined
  @IsOptional()
  @IsString()
  @MaxLength(255)
  title?: string;

  @ApiPropertyOptional({ example: '2026-09-01' })
  @emptyToUndefined
  @IsOptional()
  @Matches(DATE_ONLY_PATTERN, { message: 'Дата в формате ГГГГ-ММ-ДД' })
  issuedAt?: string;

  @ApiPropertyOptional({ example: '2027-09-01' })
  @emptyToUndefined
  @IsOptional()
  @Matches(DATE_ONLY_PATTERN, { message: 'Дата в формате ГГГГ-ММ-ДД' })
  expiresAt?: string;
}

export class UploadDocumentFormDto extends UploadDocumentDto {
  @ApiProperty({
    type: 'string',
    format: 'binary',
    description: 'PDF, JPEG, PNG или WEBP, до 10 МБ',
  })
  file: unknown;
}

export class UpdateDocumentDto {
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() @MaxLength(255) title?:
    string | null;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @Matches(DATE_ONLY_PATTERN, { message: 'Дата в формате ГГГГ-ММ-ДД' })
  issuedAt?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @Matches(DATE_ONLY_PATTERN, { message: 'Дата в формате ГГГГ-ММ-ДД' })
  expiresAt?: string | null;

  @ApiPropertyOptional({ enum: DOCUMENT_STATUSES })
  @IsOptional()
  @IsIn(DOCUMENT_STATUSES)
  status?: DocumentStatus;
}
