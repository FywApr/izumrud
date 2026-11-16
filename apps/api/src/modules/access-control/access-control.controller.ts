import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS, type RoleView } from '@izumrud/shared';
import { AccessControlService } from './access-control.service.js';
import { RoleDto } from './dto/role.dto.js';
import { RequirePermissions } from './require-permissions.decorator.js';

@ApiTags('access')
@ApiBearerAuth()
@Controller('access')
export class AccessControlController {
  constructor(private readonly access: AccessControlService) {}

  @Get('roles')
  @RequirePermissions(PERMISSIONS.ACCESS_READ)
  @ApiOperation({ summary: 'Справочник ролей и их разрешений' })
  @ApiOkResponse({ type: RoleDto, isArray: true })
  listRoles(): Promise<RoleView[]> {
    return this.access.listRoles();
  }
}
