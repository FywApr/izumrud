import {
  Body,
  Controller,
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
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@izumrud/shared';
import type { Request } from 'express';
import {
  Client,
  CurrentUser,
  type ClientInfo,
  type RequestUser,
} from '../../../common/http/request-context.js';
import { AccessControlService } from '../../access-control/access-control.service.js';
import { RequirePermissions } from '../../access-control/require-permissions.decorator.js';
import { DictionariesService } from './dictionaries.service.js';
import { MotivationService } from './motivation.service.js';
import { PayTermsService } from './pay-terms.service.js';
import {
  CoachRateListQueryDto,
  CreateCoachRateDto,
  CreateItemTypeDto,
  CreatePayTermDto,
  CreateTaxRuleDto,
  CreateTemplateDto,
  EffectiveRatesQueryDto,
  ItemTypeListQueryDto,
  KpiPlanQueryDto,
  MotivationPreviewDto,
  OrganizationQueryDto,
  PayTermListQueryDto,
  SetKpiPlanDto,
  TaxRuleVersionInputDto,
  TemplateListQueryDto,
  TemplateVersionInputDto,
  UpdateItemTypeDto,
  UpdateTaxRuleDto,
  UpdateTemplateDto,
} from './payroll-settings.dto.js';
import { RatesService } from './rates.service.js';

const P = PERMISSIONS;

/**
 * Настройки зарплаты (ТЗ 2.3.10–2.3.15, фаза B5). Зарплатные данные чувствительны: область
 * (организация) проверяется в сервисах для каждого запроса; чтение — payroll.settings.read или
 * payroll.settings.manage, запись — payroll.settings.manage, утверждение налогов — payroll.taxes.approve.
 */
@ApiTags('payroll-settings')
@ApiBearerAuth()
@Controller('payroll')
export class PayrollSettingsController {
  constructor(
    private readonly payTerms: PayTermsService,
    private readonly rates: RatesService,
    private readonly dictionaries: DictionariesService,
    private readonly motivation: MotivationService,
    private readonly access: AccessControlService,
  ) {}

  private ctx(req: Request) {
    return this.access.getContext(req);
  }

  // ---------------------------------------------------------- условия оплаты

  @Get('pay-terms')
  @ApiOperation({
    summary:
      'Сотрудники с текущими условиями оплаты; фильтры 2.3.12 (тип оплаты, отдел, должность, статус)',
  })
  async listPayTerms(@Req() req: Request, @Query() q: PayTermListQueryDto) {
    return this.payTerms.list(await this.ctx(req), q);
  }

  @Get('pay-terms/:employeeId')
  @ApiOperation({ summary: 'История версий условий оплаты сотрудника' })
  async payTermHistory(
    @Req() req: Request,
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
  ) {
    return this.payTerms.history(await this.ctx(req), employeeId);
  }

  @Post('pay-terms/:employeeId')
  @RequirePermissions(P.PAYROLL_SETTINGS_MANAGE)
  @ApiOperation({
    summary: 'Новая версия условий оплаты с месяца validFrom (предыдущая закрывается)',
  })
  async createPayTerm(
    @Req() req: Request,
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Body() dto: CreatePayTermDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.payTerms.create(await this.ctx(req), user, employeeId, dto, client);
  }

  // ------------------------------------------------------------------ ставки

  @Get('coach-rates')
  @ApiOperation({ summary: 'Версии ставок (персональные и по должностям)' })
  async listRates(@Req() req: Request, @Query() q: CoachRateListQueryDto) {
    return this.rates.list(await this.ctx(req), q);
  }

  @Get('coach-rates/effective')
  @ApiOperation({
    summary: 'Действующие ставки сотрудника на месяц по видам занятий (нет ставки — rate=null)',
  })
  async effectiveRates(@Req() req: Request, @Query() q: EffectiveRatesQueryDto) {
    return this.rates.effective(await this.ctx(req), q.employeeId, q.month);
  }

  @Post('coach-rates')
  @RequirePermissions(P.PAYROLL_SETTINGS_MANAGE)
  @ApiOperation({ summary: 'Новая версия ставки с месяца validFrom' })
  async createRate(
    @Req() req: Request,
    @Body() dto: CreateCoachRateDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.rates.create(await this.ctx(req), user, dto, client);
  }

  // ----------------------------------------------------- бонусы и удержания

  @Get('item-types')
  @ApiOperation({ summary: 'Справочник бонусов и удержаний' })
  async listItemTypes(@Req() req: Request, @Query() q: ItemTypeListQueryDto) {
    return this.dictionaries.listItemTypes(await this.ctx(req), q);
  }

  @Post('item-types')
  @RequirePermissions(P.PAYROLL_SETTINGS_MANAGE)
  @ApiOperation({ summary: 'Добавить статью (создаётся «не утверждено»)' })
  async createItemType(
    @Req() req: Request,
    @Body() dto: CreateItemTypeDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.dictionaries.createItemType(await this.ctx(req), user, dto, client);
  }

  @Patch('item-types/:id')
  @RequirePermissions(P.PAYROLL_SETTINGS_MANAGE)
  @ApiOperation({ summary: 'Изменить статью; изменение значения сбрасывает утверждение' })
  async updateItemType(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateItemTypeDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.dictionaries.updateItemType(await this.ctx(req), user, id, dto, client);
  }

  @Post('item-types/:id/approve')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.PAYROLL_TAXES_APPROVE)
  @ApiOperation({ summary: 'Утвердить значение статьи (расчёт может применять автоматически)' })
  async approveItemType(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.dictionaries.setItemTypeApproval(await this.ctx(req), user, id, true, client);
  }

  @Post('item-types/:id/revoke-approval')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.PAYROLL_TAXES_APPROVE)
  @ApiOperation({ summary: 'Снять утверждение статьи' })
  async revokeItemType(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.dictionaries.setItemTypeApproval(await this.ctx(req), user, id, false, client);
  }

  // ----------------------------------------------------------------- налоги

  @Get('tax-rules')
  @ApiOperation({ summary: 'Справочник налогов и отчислений с версиями' })
  async listTaxRules(@Req() req: Request, @Query() q: OrganizationQueryDto) {
    return this.dictionaries.listTaxRules(await this.ctx(req), q);
  }

  @Post('tax-rules')
  @RequirePermissions(P.PAYROLL_SETTINGS_MANAGE)
  @ApiOperation({ summary: 'Добавить налог с первой версией (не утверждена)' })
  async createTaxRule(
    @Req() req: Request,
    @Body() dto: CreateTaxRuleDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.dictionaries.createTaxRule(await this.ctx(req), user, dto, client);
  }

  @Patch('tax-rules/:id')
  @RequirePermissions(P.PAYROLL_SETTINGS_MANAGE)
  @ApiOperation({ summary: 'Переименовать / архивировать налог' })
  async updateTaxRule(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTaxRuleDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.dictionaries.updateTaxRule(await this.ctx(req), user, id, dto, client);
  }

  @Post('tax-rules/:id/versions')
  @RequirePermissions(P.PAYROLL_SETTINGS_MANAGE)
  @ApiOperation({ summary: 'Новая версия налога с месяца validFrom (не утверждена)' })
  async addTaxVersion(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TaxRuleVersionInputDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.dictionaries.addTaxRuleVersion(await this.ctx(req), user, id, dto, client);
  }

  @Post('tax-rules/:id/versions/:versionId/approve')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.PAYROLL_TAXES_APPROVE)
  @ApiOperation({ summary: 'Утвердить версию налога' })
  async approveTaxVersion(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('versionId', ParseUUIDPipe) versionId: string,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.dictionaries.setTaxVersionApproval(
      await this.ctx(req),
      user,
      id,
      versionId,
      true,
      client,
    );
  }

  @Post('tax-rules/:id/versions/:versionId/revoke-approval')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(P.PAYROLL_TAXES_APPROVE)
  @ApiOperation({ summary: 'Снять утверждение версии налога' })
  async revokeTaxVersion(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('versionId', ParseUUIDPipe) versionId: string,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.dictionaries.setTaxVersionApproval(
      await this.ctx(req),
      user,
      id,
      versionId,
      false,
      client,
    );
  }

  // ------------------------------------------------------ шаблоны мотивации

  @Get('motivation-templates')
  @ApiOperation({ summary: 'Шаблоны мотивации с версиями и KPI-настройками' })
  async listTemplates(@Req() req: Request, @Query() q: TemplateListQueryDto) {
    return this.motivation.list(await this.ctx(req), q);
  }

  @Post('motivation-templates/preview')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Предварительный расчёт мотивации по явным фактам (без записи, ТЗ 2.3.15)',
  })
  async preview(@Req() req: Request, @Body() dto: MotivationPreviewDto) {
    return this.motivation.preview(await this.ctx(req), dto);
  }

  @Get('motivation-templates/:id')
  @ApiOperation({ summary: 'Шаблон мотивации с историей версий' })
  async getTemplate(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.motivation.get(await this.ctx(req), id);
  }

  @Post('motivation-templates')
  @RequirePermissions(P.PAYROLL_SETTINGS_MANAGE)
  @ApiOperation({ summary: 'Создать шаблон с первой версией (Σ весов включённых KPI = 100 %)' })
  async createTemplate(
    @Req() req: Request,
    @Body() dto: CreateTemplateDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.motivation.create(await this.ctx(req), user, dto, client);
  }

  @Patch('motivation-templates/:id')
  @RequirePermissions(P.PAYROLL_SETTINGS_MANAGE)
  @ApiOperation({ summary: 'Переименовать / архивировать шаблон' })
  async updateTemplate(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTemplateDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.motivation.update(await this.ctx(req), user, id, dto, client);
  }

  @Post('motivation-templates/:id/versions')
  @RequirePermissions(P.PAYROLL_SETTINGS_MANAGE)
  @ApiOperation({
    summary: 'Новая версия шаблона с месяца validFrom (не пересчитывает закрытые месяцы)',
  })
  async addTemplateVersion(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TemplateVersionInputDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.motivation.addVersion(await this.ctx(req), user, id, dto, client);
  }

  // --------------------------------------------------------------- KPI-планы

  @Get('kpi-plans')
  @ApiOperation({ summary: 'Планы KPI сотрудника по месяцам' })
  async listKpiPlans(@Req() req: Request, @Query() q: KpiPlanQueryDto) {
    return this.motivation.listKpiPlans(await this.ctx(req), q);
  }

  @Put('kpi-plans')
  @RequirePermissions(P.PAYROLL_SETTINGS_MANAGE)
  @ApiOperation({ summary: 'Задать/изменить план KPI сотрудника на месяц (в открытом периоде)' })
  async setKpiPlan(
    @Req() req: Request,
    @Body() dto: SetKpiPlanDto,
    @CurrentUser() user: RequestUser,
    @Client() client: ClientInfo,
  ) {
    return this.motivation.setKpiPlan(await this.ctx(req), user, dto, client);
  }
}
