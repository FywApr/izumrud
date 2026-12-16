import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SUBSTITUTION_DISPLAY_STATUSES, type SubstitutionDisplayStatus } from '@izumrud/shared';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const trim = Transform(({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value,
);
const toBool = Transform(({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value,
);

/** Назначение замены на занятие (ТЗ 2.3.5). Сумма замены не передаётся: правило не утверждено (Q-PAY-04). */
export class CreateSubstitutionDto {
  @ApiProperty({ description: 'Замещающий тренер' })
  @IsUUID()
  substituteCoachId: string;

  @ApiProperty({ description: 'Основание замены' })
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите основание замены' })
  @MaxLength(500)
  basis: string;

  @ApiPropertyOptional({ description: 'Ключ идемпотентности: повтор вернёт ту же замену' })
  @IsOptional()
  @trim
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  requestKey?: string;
}

export class CancelSubstitutionDto {
  @ApiProperty({ description: 'Причина отмены (обязательна)' })
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Укажите причину отмены' })
  @MaxLength(1000)
  reason: string;
}

export class SubstitutionListQueryDto {
  @ApiPropertyOptional({ enum: SUBSTITUTION_DISPLAY_STATUSES })
  @IsOptional()
  @IsIn(SUBSTITUTION_DISPLAY_STATUSES)
  status?: SubstitutionDisplayStatus;
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional({ description: 'Заменяемый или замещающий тренер' })
  @IsOptional()
  @IsUUID()
  coachId?: string;
  @ApiPropertyOptional({ description: 'Дата занятия, с (YYYY-MM-DD)' })
  @IsOptional()
  @Matches(DATE)
  from?: string;
  @ApiPropertyOptional({ description: 'Дата занятия, по (YYYY-MM-DD)' })
  @IsOptional()
  @Matches(DATE)
  to?: string;
  @ApiPropertyOptional({ description: 'Только мои замены (как заменяемый или замещающий)' })
  @IsOptional()
  @toBool
  @IsBoolean()
  mine?: boolean;
  @ApiPropertyOptional({ description: 'Только готовые к учёту в зарплате' })
  @IsOptional()
  @toBool
  @IsBoolean()
  payrollEligible?: boolean;
  @ApiPropertyOptional({ description: 'Замены конкретного занятия' })
  @IsOptional()
  @IsUUID()
  lessonId?: string;
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;
  @ApiPropertyOptional({ default: 20, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}
