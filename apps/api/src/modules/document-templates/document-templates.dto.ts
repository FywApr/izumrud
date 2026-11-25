import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { DOCUMENT_TEMPLATE_TYPES, type DocumentTemplateType } from '@izumrud/shared';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { OptionalText, trim } from '../children-parents/shared/validation.js';

export class CreateTemplateDto {
  @ApiProperty({ enum: DOCUMENT_TEMPLATE_TYPES })
  @IsIn(DOCUMENT_TEMPLATE_TYPES)
  type: DocumentTemplateType;
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(255) name: string;
  @ApiProperty({
    description: 'Текст: «# » заголовок, «## » подзаголовок, {{поле}}, [[подпись]], [[печать]]',
  })
  @IsString()
  @IsNotEmpty({ message: 'Пустой шаблон' })
  @MaxLength(50_000)
  content: string;
  @ApiPropertyOptional() @OptionalText(255) signatureLabel?: string;
  @ApiPropertyOptional() @OptionalText(500) comment?: string;
  @ApiPropertyOptional({ description: 'Организация; пусто — шаблон сети' })
  @IsOptional()
  @IsUUID()
  organizationId?: string;
}

export class NewVersionDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty({ message: 'Пустой шаблон' })
  @MaxLength(50_000)
  content: string;
  @ApiPropertyOptional() @OptionalText(255) signatureLabel?: string;
  @ApiPropertyOptional({ description: 'Что изменено' }) @OptionalText(500) comment?: string;
}

export class UpdateTemplateDto {
  @ApiPropertyOptional()
  @IsOptional()
  @trim
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name?: string;
  @ApiPropertyOptional({ enum: ['ACTIVE', 'ARCHIVED'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'ARCHIVED'])
  status?: 'ACTIVE' | 'ARCHIVED';
  @ApiPropertyOptional({ description: 'Форма утверждена заказчиком' })
  @IsOptional()
  @IsBoolean()
  isOfficial?: boolean;
}

export class MemoDto {
  @ApiProperty({ description: 'Адресат (сотрудник)' }) @IsUUID() addresseeId: string;
  @ApiProperty()
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Опишите событие' })
  @MaxLength(5000)
  event: string;
  @ApiPropertyOptional() @OptionalText(5000) proposals?: string;
}

export class GenerateDocumentDto {
  @ApiProperty() @IsUUID() templateId: string;
  @ApiProperty() @IsUUID() childId: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional() @OptionalText(2000) basis?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() relatedTaskId?: string;
  @ApiPropertyOptional({ description: 'Услуга (например, закрытая отчислением)' })
  @IsOptional()
  @IsUUID()
  relatedServiceId?: string;
  @ApiPropertyOptional() @OptionalText(100) relatedOperationRef?: string;
  @ApiPropertyOptional({ type: MemoDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => MemoDto)
  memo?: MemoDto;
}

export class DocumentStageDto {
  @ApiProperty({ enum: ['READY_TO_PRINT', 'SIGNED'] })
  @IsIn(['READY_TO_PRINT', 'SIGNED'])
  stage: 'READY_TO_PRINT' | 'SIGNED';
  @ApiPropertyOptional({ description: 'Для «Подписан»: кем подписан, где хранится оригинал' })
  @OptionalText(1000)
  note?: string;
}
