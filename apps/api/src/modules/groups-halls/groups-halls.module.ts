import { Module } from '@nestjs/common';
import { ChildrenParentsModule } from '../children-parents/children-parents.module.js';
import { ScheduleModule } from '../schedule/schedule.module.js';
import { GroupsCatalogController } from './groups-catalog.controller.js';
import { GroupsCatalogService } from './groups-catalog.service.js';
import { GroupsRegistryController } from './groups-registry.controller.js';
import { GroupsRegistryService } from './groups-registry.service.js';

/** Минимальные справочники «Группы и залы» для зачисления (ТЗ 2.1.18–2.1.20). */
@Module({
  imports: [ChildrenParentsModule, ScheduleModule],
  controllers: [GroupsCatalogController, GroupsRegistryController],
  providers: [GroupsCatalogService, GroupsRegistryService],
  exports: [GroupsCatalogService],
})
export class GroupsHallsModule {}
