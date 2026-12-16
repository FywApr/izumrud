import { Global, Module } from '@nestjs/common';
import { AccessControlController } from './access-control.controller.js';
import { AccessAssignmentsController } from './access-assignments.controller.js';
import { AccessAssignmentsService } from './access-assignments.service.js';
import { AccessControlService } from './access-control.service.js';
import { ManagedUsersService } from './managed-users.service.js';
import { SystemAdminGuardService } from './system-admin-guard.service.js';

@Global()
@Module({
  controllers: [AccessControlController, AccessAssignmentsController],
  providers: [
    AccessControlService,
    ManagedUsersService,
    SystemAdminGuardService,
    AccessAssignmentsService,
  ],
  exports: [AccessControlService, ManagedUsersService, SystemAdminGuardService],
})
export class AccessControlModule {}
