import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { RANK_APPLICATION_STATUSES, type RankApplicationStatus } from '@izumrud/shared';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto.js';
import { DateOnly, OptionalText, trim } from '../children-parents/shared/validation.js';

const queryBool = Transform(({ value }: { value: unknown }) =>
  value === 'true' || value === true ? true : value === 'false' || value === false ? false : value,
);

export const MAX_RANK_ITEMS = 100;

export class RankItemInputDto {
  @ApiProperty() @IsUUID() childId: string;
  @ApiPropertyOptional() @OptionalText(300) competitionName?: string;
  @ApiPropertyOptional({ description: 'ГГГГ-ММ-ДД' })
  @Transform(({ value }: { value: unknown }) => (value === '' ? undefined : value))
  @IsOptional()
  @DateOnly()
  competitionDate?: string;
  @ApiPropertyOptional() @OptionalText(300) result?: string;
  @ApiPropertyOptional() @OptionalText(100) requestedRank?: string;
  @ApiPropertyOptional({ description: 'Дополнительные подтверждения и примечания' })
  @OptionalText(2000)
  notes?: string;
}

export class CreateRankApplicationDto {
  @ApiPropertyOptional({ description: 'Филиал; если у тренера один филиал — подставляется' })
  @IsOptional()
  @IsUUID()
  branchId?: string;
  @ApiPropertyOptional() @OptionalText(2000) note?: string;
  @ApiPropertyOptional({ type: [RankItemInputDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_RANK_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => RankItemInputDto)
  items?: RankItemInputDto[];
  @ApiPropertyOptional({
    description: 'Ключ идемпотентности создания (повтор вернёт ту же заявку)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  requestKey?: string;
}

export class UpdateRankApplicationDto {
  @ApiPropertyOptional({ description: 'Пустая строка очищает примечание' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
  @ApiPropertyOptional({
    type: [RankItemInputDto],
    description: 'Полный список позиций: отсутствующие дети удаляются из черновика',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_RANK_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => RankItemInputDto)
  items?: RankItemInputDto[];
}

export class ReturnRankApplicationDto {
  @ApiProperty({ description: 'Причина возврата в черновик (сохраняется в истории)' })
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите причину' })
  @MaxLength(1000)
  reason: string;
}

export class RankItemFieldsDto {
  @ApiProperty({
    description: 'Ключ — из белого списка RANK_OVERRIDE_KEYS; пустая строка снимает значение',
  })
  @IsObject()
  fields: Record<string, unknown>;
}

export class DocumentFieldsDto {
  @ApiPropertyOptional({ description: 'Реквизиты уровня заявки (адресат, школа, руководитель)' })
  @IsOptional()
  @IsObject()
  application?: Record<string, unknown>;
  @ApiPropertyOptional({ type: 'object', additionalProperties: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_RANK_ITEMS)
  items?: { itemId: string; fields: Record<string, unknown> }[];
}

export class GenerateRankDocumentsDto {
  @ApiPropertyOptional({
    description: 'Ручные значения по ребёнку: сохраняются и применяются сразу',
  })
  @IsOptional()
  @IsObject()
  fields?: Record<string, unknown>;
  @ApiPropertyOptional({
    description: 'Сформировать, даже если часть полей не заполнена (будут «—»)',
  })
  @IsOptional()
  @IsBoolean()
  allowMissing?: boolean;
}

export class PreviewRankDocumentsDto {
  @ApiPropertyOptional({ description: 'Ручные значения для предпросмотра (не сохраняются)' })
  @IsOptional()
  @IsObject()
  fields?: Record<string, unknown>;
}

export class RankDecisionDto {
  @ApiProperty({ enum: ['RANK_ASSIGNED', 'REJECTED'] })
  @IsIn(['RANK_ASSIGNED', 'REJECTED'])
  outcome: 'RANK_ASSIGNED' | 'REJECTED';
  @ApiPropertyOptional({ description: 'Присвоенный разряд; по умолчанию — запрошенный' })
  @OptionalText(100)
  assignedRank?: string;
  @ApiPropertyOptional({ description: 'Дата присвоения ГГГГ-ММ-ДД; по умолчанию — сегодня' })
  @IsOptional()
  @DateOnly()
  decidedOn?: string;
  @ApiPropertyOptional({ description: 'Для отказа обязателен' })
  @OptionalText(1000)
  comment?: string;
}

export class RankApplicationListQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: RANK_APPLICATION_STATUSES })
  @IsOptional()
  @IsIn(RANK_APPLICATION_STATUSES)
  status?: RankApplicationStatus;
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() coachId?: string;
  @ApiPropertyOptional({ description: 'Только мои заявки (тренер)' })
  @IsOptional()
  @queryBool
  @IsBoolean()
  mine?: boolean;
}

export class RankChildSearchQueryDto {
  @ApiPropertyOptional({ enum: ['own', 'all'], default: 'own' })
  @IsOptional()
  @IsIn(['own', 'all'])
  scope?: 'own' | 'all';
  @ApiPropertyOptional({ description: 'ФИО или код ребёнка' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
  @ApiPropertyOptional({ default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}
