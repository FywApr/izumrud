import { Global, Module } from '@nestjs/common';
import { AccessControlController } from './access-control.controller.js';
import { AccessAssignmentsController } from './access-assignments.controller.js';
import { AccessAssignmentsService } from './access-assignments.service.js';
import { RoleEditorService } from './role-editor.service.js';
import { AccessControlService } from './access-control.service.js';
import { OrganizationsController } from './organizations.controller.js';
import { ManagedUsersService } from './managed-users.service.js';
import { SystemAdminGuardService } from './system-admin-guard.service.js';

@Global()
@Module({
  controllers: [AccessControlController, AccessAssignmentsController, OrganizationsController],
  providers: [
    AccessControlService,
    ManagedUsersService,
    SystemAdminGuardService,
    AccessAssignmentsService,
    RoleEditorService,
  ],
  exports: [AccessControlService, ManagedUsersService, SystemAdminGuardService],
})
export class AccessControlModule {}
