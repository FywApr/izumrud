import { ApiPropertyOptional } from '@nestjs/swagger';
import { CHILD_STATUSES, type ChildStatus } from '@izumrud/shared';
import { ArrayMaxSize, IsArray, IsIn, IsOptional, IsUUID } from 'class-validator';

export class AudiencePreviewDto {
  @ApiPropertyOptional({
    enum: CHILD_STATUSES,
    isArray: true,
    description: 'Статусы детей; по умолчанию все, кроме архива',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsIn(CHILD_STATUSES, { each: true })
  childStatuses?: ChildStatus[];

  @ApiPropertyOptional({ type: [String], format: 'uuid' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID('all', { each: true })
  branchIds?: string[];
}
