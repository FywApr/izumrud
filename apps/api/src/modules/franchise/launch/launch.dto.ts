import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  LAUNCH_STAGE_ACTIONS,
  LAUNCH_STAGE_CODES,
  type LaunchStageAction,
  type LaunchStageCode,
} from '@izumrud/shared';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  ValidateNested,
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { DateOnly } from '../../children-parents/shared/validation.js';

const trim = Transform(({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value,
);

export class LaunchStageUpdateDto {
  @ApiPropertyOptional({ nullable: true, description: 'Ответственный (доступ в организации)' })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  responsibleUserId?: string | null;
  @ApiPropertyOptional({ nullable: true, description: 'Плановая дата YYYY-MM-DD' })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @DateOnly()
  plannedDate?: string | null;
  @ApiPropertyOptional({ description: 'Признак обязательности — только головной офис (Q-FR-10)' })
  @IsOptional()
  @IsBoolean()
  mandatory?: boolean;
}

export class LaunchTransitionDto {
  @ApiProperty({ enum: LAUNCH_STAGE_ACTIONS })
  @IsIn(LAUNCH_STAGE_ACTIONS)
  action!: LaunchStageAction;
  @ApiPropertyOptional({ description: 'Комментарий; для возврата в работу обязателен' })
  @IsOptional()
  @trim
  @IsString()
  @MaxLength(2000)
  comment?: string;
}

export class LaunchTaskCreateDto {
  @ApiProperty() @trim @IsString() @IsNotEmpty() @MaxLength(255) title!: string;
  @ApiPropertyOptional() @IsOptional() @trim @IsString() @MaxLength(4000) description?: string;
  @ApiProperty({ description: 'Ответственный по задаче (доступ в организации)' })
  @IsUUID()
  assigneeId!: string;
  @ApiProperty({
    description: 'Срок задачи YYYY-MM-DD: сроки этапа задаются датами задач (ТЗ 2.5.17)',
  })
  @DateOnly()
  dueDate!: string;
}

export class LaunchStageDefaultDto {
  @ApiProperty({ enum: LAUNCH_STAGE_CODES }) @IsIn(LAUNCH_STAGE_CODES) code!: LaunchStageCode;
  @ApiProperty() @IsBoolean() mandatory!: boolean;
}

export class LaunchSettingsUpdateDto {
  @ApiProperty({ type: [LaunchStageDefaultDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(LAUNCH_STAGE_CODES.length)
  @ValidateNested({ each: true })
  @Type(() => LaunchStageDefaultDto)
  stages!: LaunchStageDefaultDto[];
}
