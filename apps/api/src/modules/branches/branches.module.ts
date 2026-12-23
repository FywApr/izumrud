import { Module } from '@nestjs/common';
import { ChildrenParentsModule } from '../children-parents/children-parents.module.js';
import { FranchiseRestrictionsModule } from '../franchise/restrictions/franchise-restrictions.module.js';
import { BranchAccess } from './branch-access.js';
import { BranchFinanceRegistry } from './branch-finance.registry.js';
import { BranchProfileService } from './branch-profile.service.js';
import {
  BranchesController,
  EquipmentCategoriesController,
  EquipmentController,
} from './branches.controller.js';
import { BranchesService } from './branches.service.js';
import { CapacityService } from './capacity.service.js';
import { EquipmentService } from './equipment.service.js';

/** Модуль «Филиалы» (ТЗ 2.1.14–2.1.17): реестр, карточка, характеристика, мощность, оснащение. */
@Module({
  imports: [ChildrenParentsModule, FranchiseRestrictionsModule],
  controllers: [BranchesController, EquipmentController, EquipmentCategoriesController],
  providers: [
    BranchAccess,
    BranchesService,
    BranchProfileService,
    CapacityService,
    EquipmentService,
    BranchFinanceRegistry,
  ],
  exports: [BranchFinanceRegistry, CapacityService],
})
export class BranchesModule {}
