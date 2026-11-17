import { Controller, Get, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  ALL_PERMISSION_CODES,
  PERMISSIONS,
  type PermissionCode,
  type RoleView,
} from '@izumrud/shared';
import { IsIn } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import type { Request } from 'express';
import { AccessControlService } from './access-control.service.js';
import { RoleDto } from './dto/role.dto.js';
import { RequirePermissions } from './require-permissions.decorator.js';

class BranchesQueryDto {
  @ApiProperty({
    enum: ALL_PERMISSION_CODES,
    description: 'Разрешение, для которого нужны филиалы',
  })
  @IsIn(ALL_PERMISSION_CODES)
  permission: PermissionCode;
}

@ApiTags('access')
@ApiBearerAuth()
@Controller('access')
export class AccessControlController {
  constructor(private readonly access: AccessControlService) {}

  @Get('branches')
  @ApiOperation({ summary: 'Филиалы, в которых у текущего пользователя есть указанное разрешение' })
  async branches(@Req() req: Request, @Query() query: BranchesQueryDto) {
    return this.access.listBranches(await this.access.getContext(req), query.permission);
  }

  @Get('roles')
  @RequirePermissions(PERMISSIONS.ACCESS_READ)
  @ApiOperation({ summary: 'Справочник ролей и их разрешений' })
  @ApiOkResponse({ type: RoleDto, isArray: true })
  listRoles(): Promise<RoleView[]> {
    return this.access.listRoles();
  }
}
