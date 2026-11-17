import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PARENT_RELATION_TYPES, type ParentRelationType } from '@izumrud/shared';
import { IsBoolean, IsIn, IsOptional, IsUUID } from 'class-validator';

export class RelationAttributesDto {
  @ApiProperty({ enum: PARENT_RELATION_TYPES })
  @IsIn(PARENT_RELATION_TYPES)
  relationshipType: ParentRelationType;

  @ApiPropertyOptional({ default: false }) @IsOptional() @IsBoolean() isPrimaryContact?: boolean;
  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isLegalRepresentative?: boolean;
}

export class LinkParentDto extends RelationAttributesDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() parentId: string;
}

export class LinkChildDto extends RelationAttributesDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() childId: string;
}

export class UpdateRelationDto {
  @ApiPropertyOptional({ enum: PARENT_RELATION_TYPES })
  @IsOptional()
  @IsIn(PARENT_RELATION_TYPES)
  relationshipType?: ParentRelationType;

  @ApiPropertyOptional() @IsOptional() @IsBoolean() isPrimaryContact?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isLegalRepresentative?: boolean;
}
