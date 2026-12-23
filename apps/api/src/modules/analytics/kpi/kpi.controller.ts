import { Controller, Get, Param, ParseUUIDPipe, Req } from '@nestjs/common';
import { Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { KPI_CHILD_DRILL_CARDS, PERMISSIONS, type KpiChildDrillCard } from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import { AccessControlService } from '../../access-control/access-control.service.js';
import { RequirePermissions } from '../../access-control/require-permissions.decorator.js';
import { CapacityRankingService } from './capacity-ranking.service.js';
import { KpiChildDrillService } from './child-drill.service.js';
import { KpiDashboardService } from './dashboard.service.js';
import { EmployeesAnalyticsService } from './employees-analytics.service.js';
import { KpiFinanceBlockService } from './finance-block.service.js';
import {
  BranchAnalyticsQueryDto,
  CapacityRankingQueryDto,
  EmployeesQueryDto,
  KpiPagedQueryDto,
  KpiQueryDto,
} from './kpi.dto.js';
import { TrialsAnalyticsService } from './trials-analytics.service.js';

const P = PERMISSIONS;

/**
 * Управленческая аналитика (ТЗ 2.5.2–2.5.7). Каждая карточка отдаёт значение, период, единицу, источник,
 * методику (ID/текст/вопрос), значение предыдущего периода и цель детализации. Права источников проверяются
 * внутри сервисов; область (организация → филиал) — на сервере.
 */
@ApiTags('analytics-dashboard')
@ApiBearerAuth()
@Controller('analytics')
export class KpiController {
  constructor(
    private readonly access: AccessControlService,
    private readonly dashboard: KpiDashboardService,
    private readonly finance: KpiFinanceBlockService,
    private readonly drills: KpiChildDrillService,
    private readonly ranking: CapacityRankingService,
    private readonly employees: EmployeesAnalyticsService,
    private readonly trials: TrialsAnalyticsService,
  ) {}

  @Get('dashboard')
  @RequirePermissions(P.ANALYTICS_KPI_READ)
  @ApiOperation({
    summary:
      'Ключевые показатели (ТЗ 2.5.2): 10 карточек — значение, динамика, источник, методика, детализация; методика не утверждена → METHODOLOGY_PENDING без числа',
  })
  async cards(@Req() req: Request, @Query() q: KpiQueryDto) {
    return this.dashboard.dashboard(await this.access.getContext(req), q);
  }

  @Get('dashboard/branches')
  @RequirePermissions(P.ANALYTICS_KPI_READ)
  @ApiOperation({
    summary:
      'Таблица филиалов (ТЗ 2.5.2): дети, группы, средняя загрузка, оборот, продление, удержание, посещаемость, долг; переход — analyticsPath',
  })
  async branches(@Req() req: Request, @Query() q: KpiQueryDto) {
    return this.dashboard.branchTable(await this.access.getContext(req), q);
  }

  @Get('dashboard/groups')
  @RequirePermissions(P.ANALYTICS_KPI_READ)
  @ApiOperation({
    summary:
      'Таблица групп (ТЗ 2.5.2): группа, тренер, филиал, дети, лимит, пиковая загрузка, посещаемость, продление, оборот, свободные места',
  })
  async groups(@Req() req: Request, @Query() q: KpiPagedQueryDto) {
    return this.dashboard.groupTable(await this.access.getContext(req), q);
  }

  @Get('dashboard/finance')
  @RequirePermissions(P.ANALYTICS_KPI_READ)
  @ApiOperation({
    summary:
      'Финансовый блок (ТЗ 2.5.4): начислено, оплачено, оборот, задолженность — раздельно; положительные остатки счетов отдельно; ФОТ (analytics.fot.read)',
  })
  async financeBlock(@Req() req: Request, @Query() q: KpiQueryDto) {
    return this.finance.finance(await this.access.getContext(req), q);
  }

  @Get('dashboard/drill/:card')
  @RequirePermissions(P.ANALYTICS_KPI_READ)
  @ApiOperation({
    summary:
      'Детализация карточек «действующие дети», «продление», «удержание», «отток»: список детей (коды) — число строк равно значению карточки',
  })
  async drill(@Req() req: Request, @Param('card') card: string, @Query() q: KpiPagedQueryDto) {
    if (!(KPI_CHILD_DRILL_CARDS as readonly string[]).includes(card))
      throw AppException.notFound('Неизвестная карточка');
    return this.drills.drill(await this.access.getContext(req), card as KpiChildDrillCard, q);
  }

  @Get('branches/capacity-ranking')
  @RequirePermissions(P.ANALYTICS_KPI_READ)
  @ApiOperation({
    summary:
      'Рейтинги мощности (ТЗ 2.5.5): «наибольший резерв», «рост ограничен залами/временем», рекомендации из измеримых данных (свободные окна залов, группы)',
  })
  async capacityRanking(@Req() req: Request, @Query() q: CapacityRankingQueryDto) {
    return this.ranking.ranking(await this.access.getContext(req), q);
  }

  @Get('branches/:id')
  @RequirePermissions(P.ANALYTICS_KPI_READ)
  @ApiOperation({
    summary:
      'Аналитика филиала (ТЗ 2.5.2, 2.5.5): карточки, мощность, таблица групп, рекомендации; чужой филиал → 404',
  })
  async branchAnalytics(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() q: BranchAnalyticsQueryDto,
  ) {
    return this.ranking.branchAnalytics(await this.access.getContext(req), id, q);
  }

  @Get('employees')
  @RequirePermissions(P.ANALYTICS_EMPLOYEES_READ)
  @ApiOperation({
    summary:
      'Сотрудники по категориям Тренеры/Администраторы/МОПы/Другие (ТЗ 2.5.6): показатели из существующих сервисов; ФОТ — только с analytics.fot.read',
  })
  async employeesView(@Req() req: Request, @Query() q: EmployeesQueryDto) {
    return this.employees.view(await this.access.getContext(req), q);
  }

  @Get('trials')
  @RequirePermissions(P.TRIALS_ANALYTICS_READ)
  @ApiOperation({
    summary:
      'Пробные и первые продажи (ТЗ 2.5.7): конверсия по дню/филиалу/тренеру/группе/направлению, платные пробные, показатели администраторов; без CRM-воронки',
  })
  async trialsView(@Req() req: Request, @Query() q: KpiQueryDto) {
    return this.trials.view(await this.access.getContext(req), q);
  }
}
