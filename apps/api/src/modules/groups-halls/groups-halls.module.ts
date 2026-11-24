import { Module } from '@nestjs/common';
import { ChildrenParentsModule } from '../children-parents/children-parents.module.js';
import { GroupsCatalogController } from './groups-catalog.controller.js';
import { GroupsCatalogService } from './groups-catalog.service.js';

/** Минимальные справочники «Группы и залы» для зачисления (ТЗ 2.1.18–2.1.20). */
@Module({
  imports: [ChildrenParentsModule],
  controllers: [GroupsCatalogController],
  providers: [GroupsCatalogService],
  exports: [GroupsCatalogService],
})
export class GroupsHallsModule {}
