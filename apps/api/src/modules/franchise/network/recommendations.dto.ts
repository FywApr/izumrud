import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  APPEAL_STATUSES,
  RECOMMENDATION_STATUSES,
  type AppealStatus,
  type RecommendationStatus,
} from '@izumrud/shared';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';

const trim = Transform(({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value,
);

export class RecommendationCreateDto {
  @ApiProperty() @IsUUID() organizationId!: string;
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(255) title!: string;
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(20000) body!: string;
  @ApiPropertyOptional({ description: 'Желаемый срок ответа (ISO 8601); ТЗ срок не задаёт' })
  @IsOptional()
  @IsISO8601()
  dueAt?: string;
  @ApiPropertyOptional({ description: 'Ключ повтора: повторная отправка не создаёт вторую запись' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  requestKey?: string;
}

export class RecommendationRespondDto {
  @ApiProperty({
    enum: RECOMMENDATION_STATUSES.filter((s) => s !== 'NOT_ANSWERED'),
    description: 'Принято / Отклонено / Принято с корректировками',
  })
  @IsIn(RECOMMENDATION_STATUSES.filter((s) => s !== 'NOT_ANSWERED'))
  status!: Exclude<RecommendationStatus, 'NOT_ANSWERED'>;
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(4000) comment?: string;
}

export class RecommendationWithdrawDto {
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(4000) comment?: string;
}

export class RecommendationListQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
  @ApiPropertyOptional({ enum: RECOMMENDATION_STATUSES })
  @IsOptional()
  @IsIn(RECOMMENDATION_STATUSES)
  status?: RecommendationStatus;
}

export class AppealCreateDto {
  @ApiProperty({ description: 'Организация франчайзи (для сотрудника с доступом к нескольким)' })
  @IsUUID()
  organizationId!: string;
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(255) subject!: string;
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(20000) body!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) requestKey?: string;
}

export class AppealMessageDto {
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(20000) body?: string;
  @ApiPropertyOptional({
    enum: APPEAL_STATUSES,
    description: 'Только для ГО: IN_PROGRESS / ANSWERED / CLOSED',
  })
  @IsOptional()
  @IsIn(APPEAL_STATUSES)
  status?: AppealStatus;
}

export class AppealListQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
  @ApiPropertyOptional({ enum: APPEAL_STATUSES })
  @IsOptional()
  @IsIn(APPEAL_STATUSES)
  status?: AppealStatus;
}
