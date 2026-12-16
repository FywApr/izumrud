import { Module } from '@nestjs/common';
import { AnalyticsModule } from '../../../analytics/analytics.module.js';
import { IntegrationsModule } from '../../../integrations/integrations.module.js';
import { TasksModule } from '../../../tasks/tasks.module.js';
import { ChildrenParentsModule } from '../../children-parents.module.js';
import { ClientCareSettingsService } from './care-settings.service.js';
import { ClientWorkEventsService } from './client-work-events.service.js';
import { MyBaseController } from './my-base.controller.js';
import { MyBaseService } from './my-base.service.js';

/**
 * «Моя база» (ТЗ 2.4.2, фаза B10). Отдельный модуль поверх «Дети и родители», чтобы использовать
 * пакетный оценщик риска (B7), системные задачи (ADR-042) и действия CRM (B12) без циклических импортов.
 */
@Module({
  imports: [ChildrenParentsModule, AnalyticsModule, TasksModule, IntegrationsModule],
  controllers: [MyBaseController],
  providers: [ClientCareSettingsService, ClientWorkEventsService, MyBaseService],
  exports: [ClientWorkEventsService],
})
export class MyBaseModule {}
