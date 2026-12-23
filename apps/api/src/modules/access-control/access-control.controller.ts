import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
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
import {
  Client,
  CurrentUser,
  type ClientInfo,
  type RequestUser,
} from '../../common/http/request-context.js';
import { RoleDto } from './dto/role.dto.js';
import { RoleCreateDto, RolePermissionsDto, RoleUpdateDto } from './dto/role-editor.dto.js';
import { RoleEditorService } from './role-editor.service.js';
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
  constructor(
    private readonly access: AccessControlService,
    private readonly roleEditor: RoleEditorService,
  ) {}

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

  @Get('permission-catalog')
  @RequirePermissions(PERMISSIONS.ACCESS_READ)
  @ApiOperation({
    summary:
      'Каталог разрешений по модулям с функцией пакета франшизы, которой принадлежит модуль (для матрицы ролей)',
  })
  permissionCatalog() {
    return this.roleEditor.permissionCatalog();
  }

  @Post('roles')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions(PERMISSIONS.ACCESS_MANAGE)
  @ApiOperation({ summary: 'Создать пользовательскую роль без разрешений (только область «Сеть»)' })
  @ApiOkResponse({ type: RoleDto })
  async createRole(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Body() dto: RoleCreateDto,
    @Client() client: ClientInfo,
  ): Promise<RoleView> {
    return this.roleEditor.create(await this.access.getContext(req), user, dto, client);
  }

  @Patch('roles/:id')
  @RequirePermissions(PERMISSIONS.ACCESS_MANAGE)
  @ApiOperation({ summary: 'Изменить название/описание роли (код неизменяем)' })
  @ApiOkResponse({ type: RoleDto })
  async updateRole(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RoleUpdateDto,
    @Client() client: ClientInfo,
  ): Promise<RoleView> {
    return this.roleEditor.update(await this.access.getContext(req), user, id, dto, client);
  }

  @Put('roles/:id/permissions')
  @RequirePermissions(PERMISSIONS.ACCESS_MANAGE)
  @ApiOperation({
    summary:
      'Заменить набор разрешений роли. Нельзя добавлять разрешения, которых нет у исполнителя; набор system_admin неизменяем',
  })
  @ApiOkResponse({ type: RoleDto })
  async replaceRolePermissions(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RolePermissionsDto,
    @Client() client: ClientInfo,
  ): Promise<RoleView> {
    return this.roleEditor.replacePermissions(
      await this.access.getContext(req),
      user,
      id,
      dto,
      client,
    );
  }

  @Delete('roles/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(PERMISSIONS.ACCESS_MANAGE)
  @ApiOperation({
    summary: 'Удалить пользовательскую роль без назначений (системные не удаляются)',
  })
  async deleteRole(
    @Req() req: Request,
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.roleEditor.remove(await this.access.getContext(req), user, id, client);
  }
}
