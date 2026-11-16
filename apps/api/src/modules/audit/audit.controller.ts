import { Controller, Get, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS, type AuditLogView, type Paginated } from '@izumrud/shared';
import type { Request } from 'express';
import { AccessControlService } from '../access-control/access-control.service.js';
import { RequirePermissions } from '../access-control/require-permissions.decorator.js';
import { AuditService } from './audit.service.js';
import { AuditLogPageDto } from './dto/audit-log.dto.js';
import { AuditLogQueryDto } from './dto/audit-log-query.dto.js';

@ApiTags('audit')
@ApiBearerAuth()
@Controller('audit-logs')
export class AuditController {
  constructor(
    private readonly audit: AuditService,
    private readonly access: AccessControlService,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.AUDIT_READ)
  @ApiOperation({ summary: 'Журнал аудита в пределах области доступа пользователя' })
  @ApiOkResponse({ type: AuditLogPageDto })
  async list(
    @Req() request: Request,
    @Query() query: AuditLogQueryDto,
  ): Promise<Paginated<AuditLogView>> {
    const context = await this.access.getContext(request);
    return this.audit.list(context, query);
  }
}
