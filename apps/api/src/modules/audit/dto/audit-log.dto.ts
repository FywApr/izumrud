import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { AuditLogView, Paginated } from '@izumrud/shared';

class AuditActorDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() fullName: string;
}

export class AuditLogDto implements AuditLogView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'auth.login' }) action: string;
  @ApiProperty({ example: 'User' }) entityType: string;
  @ApiPropertyOptional({ type: String, nullable: true }) entityId: string | null;
  @ApiPropertyOptional({ type: AuditActorDto, nullable: true }) actor: AuditActorDto | null;
  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true }) organizationId:
    string | null;
  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true }) branchId: string | null;
  @ApiPropertyOptional({
    type: Object,
    nullable: true,
    description: 'Безопасный diff без чувствительных данных',
  })
  diff: unknown;
  @ApiPropertyOptional({ type: String, nullable: true }) requestId: string | null;
  @ApiProperty({ format: 'date-time' }) createdAt: string;
}

class PageMetaDto {
  @ApiProperty() page: number;
  @ApiProperty() pageSize: number;
  @ApiProperty() total: number;
  @ApiProperty() totalPages: number;
}

export class AuditLogPageDto implements Paginated<AuditLogView> {
  @ApiProperty({ type: AuditLogDto, isArray: true }) items: AuditLogDto[];
  @ApiProperty({ type: PageMetaDto }) meta: PageMetaDto;
}
