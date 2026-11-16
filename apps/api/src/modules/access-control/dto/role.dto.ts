import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ALL_PERMISSION_CODES,
  type PermissionCode,
  type RoleView,
  SCOPE_TYPES,
  type ScopeType,
} from '@izumrud/shared';

export class RoleDto implements RoleView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'branch_manager' }) code: string;
  @ApiProperty({ example: 'Руководитель филиала' }) name: string;
  @ApiPropertyOptional({ type: String, nullable: true }) description: string | null;
  @ApiProperty() isSystem: boolean;
  @ApiProperty({ enum: ALL_PERMISSION_CODES, isArray: true }) permissions: PermissionCode[];
}

class RoleRefDto {
  @ApiProperty() code: string;
  @ApiProperty() name: string;
}

class OrganizationRefDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() name: string;
  @ApiProperty({ enum: ['OWN', 'FRANCHISE'] }) type: 'OWN' | 'FRANCHISE';
}

class BranchRefDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() name: string;
}

export class AccessAssignmentDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ type: RoleRefDto }) role: RoleRefDto;
  @ApiProperty({ enum: SCOPE_TYPES }) scopeType: ScopeType;
  @ApiPropertyOptional({ type: OrganizationRefDto, nullable: true })
  organization: OrganizationRefDto | null;
  @ApiPropertyOptional({ type: BranchRefDto, nullable: true }) branch: BranchRefDto | null;
  @ApiProperty({ format: 'date-time' }) validFrom: string;
  @ApiPropertyOptional({ type: String, format: 'date-time', nullable: true }) validTo:
    string | null;
}
