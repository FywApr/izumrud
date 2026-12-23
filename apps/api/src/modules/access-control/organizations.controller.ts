import { Controller, Get, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  ALL_PERMISSION_CODES,
  type AccessibleOrganizationView,
  type PermissionCode,
} from '@izumrud/shared';
import { ApiProperty } from '@nestjs/swagger';
import { IsIn } from 'class-validator';
import type { Request } from 'express';
import { AccessControlService } from './access-control.service.js';

class AccessibleOrganizationsQueryDto {
  @ApiProperty({
    enum: ALL_PERMISSION_CODES,
    description: 'Разрешение, по которому ищутся организации',
  })
  @IsIn(ALL_PERMISSION_CODES)
  permission: PermissionCode;
}

@ApiTags('access')
@ApiBearerAuth()
@Controller('organizations')
export class OrganizationsController {
  constructor(private readonly access: AccessControlService) {}

  @Get('accessible')
  @ApiOperation({
    summary:
      'Активные организации, в которых у пользователя есть разрешение (область «Сеть» — все; иначе организации грантов и организации доступных филиалов)',
  })
  async accessible(
    @Req() req: Request,
    @Query() query: AccessibleOrganizationsQueryDto,
  ): Promise<AccessibleOrganizationView[]> {
    return this.access.listOrganizations(await this.access.getContext(req), query.permission);
  }
}
