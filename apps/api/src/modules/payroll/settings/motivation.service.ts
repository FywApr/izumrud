import { Injectable } from '@nestjs/common';
import {
  KPI_CODES,
  PAYROLL_AUDIT_ACTIONS,
  type KpiCode,
  type KpiPlanView,
  type KpiPreviewComponent,
  type MotivationPreview,
  type MotivationTemplateView,
  type SalaryForTaxMode,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AuditService } from '../../audit/audit.service.js';
import { Decimal, ZERO, money } from '../../finance/domain/money.js';
import { KpiCalculationError, validateKpiWeights } from '../domain/kpi.js';
import {
  mergeMotivation,
  previewMotivation,
  type MotivationOverrides,
  type TemplateKpiParams,
  type TemplateVersionParams,
} from '../domain/motivation.js';
import type {
  CreateTemplateDto,
  KpiPlanQueryDto,
  MotivationPreviewDto,
  SetKpiPlanDto,
  TemplateListQueryDto,
  TemplateVersionInputDto,
  UpdateTemplateDto,
} from './payroll-settings.dto.js';
import { PayTermsService, normalizeKpiOverrides } from './pay-terms.service.js';
import { PayrollPeriodGuard } from './period-guard.service.js';
import {
  asDate,
  assertAppendOnly,
  assertCanManage,
  assertCanRead,
  dayBefore,
  issue,
  lockKey,
  mapDbError,
  optionalDecimal,
  parseDecimal,
  parseMonth,
} from './settings-common.js';
import { templateVersionView } from './settings-views.js';

export type VersionRow = Prisma.PayrollMotivationTemplateVersionGetPayload<{
  include: { kpi: true };
}>;

export function toParams(v: VersionRow): TemplateVersionParams {
  const kpi = {} as Record<KpiCode, TemplateKpiParams>;
  for (const code of KPI_CODES) {
    const row = v.kpi.find((k) => k.kpi === code);
    kpi[code] = {
      enabled: row?.enabled ?? false,
      plan: row?.plan ?? ZERO,
      weightPercent: row?.weightPercent ?? ZERO,
      fund: row?.fund ?? ZERO,
    };
  }
  return {
    baseSalary: v.baseSalary,
    plannedWorkHours: v.plannedWorkHours,
    percentBonusRate: v.percentBonusRate,
    voucherChildBonus: v.voucherChildBonus,
    salaryForTaxMode: v.salaryForTaxMode,
    salaryForTaxValue:
      v.salaryForTaxMode === 'FIXED'
        ? v.salaryForTaxAmount
        : v.salaryForTaxMode === 'PERCENT'
          ? v.salaryForTaxPercent
          : null,
    kpi,
  };
}

@Injectable()
export class MotivationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly periodGuard: PayrollPeriodGuard,
    private readonly payTerms: PayTermsService,
  ) {}

  // ---------------------------------------------------------------- templates

  private async view(id: string): Promise<MotivationTemplateView> {
    const t = await this.prisma.payrollMotivationTemplate.findUniqueOrThrow({
      where: { id },
      include: { versions: { orderBy: { validFrom: 'desc' }, include: { kpi: true } } },
    });
    return {
      id: t.id,
      organizationId: t.organizationId,
      name: t.name,
      positionId: t.positionId,
      roleCode: t.roleCode,
      status: t.status,
      versions: t.versions.map(templateVersionView),
    };
  }

  async list(ctx: AccessContext, q: TemplateListQueryDto): Promise<MotivationTemplateView[]> {
    assertCanRead(ctx, q.organizationId);
    const rows = await this.prisma.payrollMotivationTemplate.findMany({
      where: {
        organizationId: q.organizationId,
        ...(q.includeArchived ? {} : { status: 'ACTIVE' }),
      },
      orderBy: { name: 'asc' },
      include: { versions: { orderBy: { validFrom: 'desc' }, include: { kpi: true } } },
    });
    return rows.map((t) => ({
      id: t.id,
      organizationId: t.organizationId,
      name: t.name,
      positionId: t.positionId,
      roleCode: t.roleCode,
      status: t.status,
      versions: t.versions.map(templateVersionView),
    }));
  }

  private async load(ctx: AccessContext, id: string) {
    const t = await this.prisma.payrollMotivationTemplate.findUnique({ where: { id } });
    if (!t) throw AppException.notFound('Шаблон не найден');
    try {
      assertCanRead(ctx, t.organizationId);
    } catch {
      throw AppException.notFound('Шаблон не найден');
    }
    return t;
  }

  async get(ctx: AccessContext, id: string): Promise<MotivationTemplateView> {
    await this.load(ctx, id);
    return this.view(id);
  }

  async create(
    ctx: AccessContext,
    user: RequestUser,
    dto: CreateTemplateDto,
    client: ClientInfo,
  ): Promise<MotivationTemplateView> {
    assertCanManage(ctx, dto.organizationId);
    try {
      const id = await this.prisma.$transaction(async (tx) => {
        if (dto.positionId) {
          const p = await tx.position.findFirst({
            where: { id: dto.positionId, organizationId: dto.organizationId },
            select: { id: true },
          });
          if (!p) issue('positionId', 'Должность не найдена');
        }
        const template = await tx.payrollMotivationTemplate.create({
          data: {
            organizationId: dto.organizationId,
            name: dto.name,
            positionId: dto.positionId ?? null,
            roleCode: dto.roleCode ?? null,
            createdById: user.id,
          },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: PAYROLL_AUDIT_ACTIONS.TEMPLATE_CREATED,
            entityType: 'PayrollMotivationTemplate',
            entityId: template.id,
            organizationId: dto.organizationId,
            after: {
              name: template.name,
              positionId: template.positionId,
              roleCode: template.roleCode,
            },
            client,
          },
          tx,
        );
        await this.appendVersion(tx, user, dto.organizationId, template.id, dto, client);
        return template.id;
      });
      return await this.view(id);
    } catch (error) {
      if (error instanceof AppException) throw error;
      return mapDbError(error);
    }
  }

  async update(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: UpdateTemplateDto,
    client: ClientInfo,
  ): Promise<MotivationTemplateView> {
    const t = await this.load(ctx, id);
    assertCanManage(ctx, t.organizationId);
    try {
      await this.prisma.$transaction(async (tx) => {
        const updated = await tx.payrollMotivationTemplate.update({
          where: { id },
          data: {
            ...(dto.name !== undefined ? { name: dto.name } : {}),
            ...(dto.status !== undefined ? { status: dto.status } : {}),
          },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: PAYROLL_AUDIT_ACTIONS.TEMPLATE_UPDATED,
            entityType: 'PayrollMotivationTemplate',
            entityId: id,
            organizationId: t.organizationId,
            before: { name: t.name, status: t.status },
            after: { name: updated.name, status: updated.status },
            client,
          },
          tx,
        );
      });
    } catch (error) {
      if (error instanceof AppException) throw error;
      return mapDbError(error);
    }
    return this.view(id);
  }

  async addVersion(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: TemplateVersionInputDto,
    client: ClientInfo,
  ): Promise<MotivationTemplateView> {
    const t = await this.load(ctx, id);
    assertCanManage(ctx, t.organizationId);
    if (t.status !== 'ACTIVE') throw AppException.conflict('Шаблон в архиве');
    try {
      await this.prisma.$transaction((tx) =>
        this.appendVersion(tx, user, t.organizationId, id, dto, client),
      );
    } catch (error) {
      if (error instanceof AppException) throw error;
      return mapDbError(error);
    }
    return this.view(id);
  }

  private async appendVersion(
    tx: Prisma.TransactionClient,
    user: RequestUser,
    organizationId: string,
    templateId: string,
    dto: TemplateVersionInputDto,
    client: ClientInfo,
  ): Promise<void> {
    const validFrom = parseMonth(dto.validFrom);
    await this.periodGuard.assertEditable(organizationId, validFrom, tx);
    const baseSalary = optionalDecimal(dto.baseSalary, 'money', 'baseSalary') ?? ZERO;
    const hours = optionalDecimal(dto.plannedWorkHours, 'hours', 'plannedWorkHours');
    const percentRate =
      optionalDecimal(dto.percentBonusRate, 'percent', 'percentBonusRate') ?? ZERO;
    const voucher = optionalDecimal(dto.voucherChildBonus, 'money', 'voucherChildBonus') ?? ZERO;

    const mode: SalaryForTaxMode = dto.salaryForTaxMode ?? 'NONE';
    let taxAmount: Decimal | null = null;
    let taxPercent: Decimal | null = null;
    if (mode === 'NONE') {
      if (dto.salaryForTaxValue !== undefined)
        issue('salaryForTaxValue', 'Значение не нужно при режиме «Нет»');
    } else if (mode === 'FIXED')
      taxAmount = parseDecimal(dto.salaryForTaxValue, 'money', 'salaryForTaxValue');
    else taxPercent = parseDecimal(dto.salaryForTaxValue, 'percent', 'salaryForTaxValue');

    // Все 5 KPI всегда присутствуют; по умолчанию выключены, план/вес/фонд = 0 (ТЗ 2.3.13).
    const seen = new Set<KpiCode>();
    const kpiRows = KPI_CODES.map((code) => {
      const input = (dto.kpi ?? []).find((k) => k.kpi === code);
      return {
        kpi: code,
        enabled: input?.enabled ?? false,
        plan: optionalDecimal(input?.plan, 'plan', `kpi.${code}.plan`) ?? ZERO,
        weightPercent:
          optionalDecimal(input?.weightPercent, 'weight', `kpi.${code}.weightPercent`) ?? ZERO,
        fund: optionalDecimal(input?.fund, 'money', `kpi.${code}.fund`) ?? ZERO,
      };
    });
    for (const k of dto.kpi ?? []) {
      if (seen.has(k.kpi)) issue('kpi', `KPI ${k.kpi} указан дважды`);
      seen.add(k.kpi);
    }
    const weightsError = validateKpiWeights(kpiRows);
    if (weightsError) issue('kpi', weightsError);

    await lockKey(tx, `payroll:template:${templateId}`);
    const latest = await tx.payrollMotivationTemplateVersion.findFirst({
      where: { templateId },
      orderBy: { validFrom: 'desc' },
    });
    assertAppendOnly(latest?.validFrom ?? null, validFrom);
    if (latest && latest.validTo === null) {
      await tx.payrollMotivationTemplateVersion.update({
        where: { id: latest.id },
        data: { validTo: asDate(dayBefore(validFrom)) },
      });
    }
    const created = await tx.payrollMotivationTemplateVersion.create({
      data: {
        organizationId,
        templateId,
        versionNo: (latest?.versionNo ?? 0) + 1,
        validFrom: asDate(validFrom),
        baseSalary,
        plannedWorkHours: hours,
        percentBonusRate: percentRate,
        voucherChildBonus: voucher,
        salaryForTaxMode: mode,
        salaryForTaxAmount: taxAmount,
        salaryForTaxPercent: taxPercent,
        reason: dto.reason?.trim() || null,
        createdById: user.id,
        kpi: { create: kpiRows },
      },
    });
    await this.audit.record(
      {
        actorUserId: user.id,
        action: PAYROLL_AUDIT_ACTIONS.TEMPLATE_VERSION_CREATED,
        entityType: 'PayrollMotivationTemplateVersion',
        entityId: created.id,
        organizationId,
        before: latest
          ? {
              versionNo: latest.versionNo,
              baseSalary: latest.baseSalary.toFixed(2),
              percentBonusRate: latest.percentBonusRate.toFixed(4),
              voucherChildBonus: latest.voucherChildBonus.toFixed(2),
            }
          : null,
        after: {
          templateId,
          versionNo: created.versionNo,
          validFrom,
          baseSalary: baseSalary.toFixed(2),
          percentBonusRate: percentRate.toFixed(4),
          voucherChildBonus: voucher.toFixed(2),
          salaryForTaxMode: mode,
          kpi: kpiRows.map((k) => ({
            kpi: k.kpi,
            enabled: k.enabled,
            plan: k.plan.toFixed(4),
            weightPercent: k.weightPercent.toFixed(2),
            fund: k.fund.toFixed(2),
          })),
          reason: created.reason,
        },
        client,
      },
      tx,
    );
  }

  // ---------------------------------------------------------------- KPI plans

  async listKpiPlans(ctx: AccessContext, q: KpiPlanQueryDto): Promise<KpiPlanView[]> {
    await this.payTerms.employeeInScope(ctx, q.employeeId, 'read');
    const rows = await this.prisma.payrollKpiPlan.findMany({
      where: {
        employeeId: q.employeeId,
        ...(q.month ? { period: asDate(parseMonth(q.month, 'month')) } : {}),
      },
      orderBy: [{ period: 'desc' }, { kpi: 'asc' }],
      take: 500,
    });
    return rows.map((r) => ({
      id: r.id,
      employeeId: r.employeeId,
      period: r.period.toISOString().slice(0, 7),
      kpi: r.kpi,
      plan: r.plan.toFixed(4),
    }));
  }

  async setKpiPlan(
    ctx: AccessContext,
    user: RequestUser,
    dto: SetKpiPlanDto,
    client: ClientInfo,
  ): Promise<KpiPlanView> {
    const employee = await this.payTerms.employeeInScope(ctx, dto.employeeId, 'manage');
    const month = parseMonth(dto.month, 'month');
    const plan = parseDecimal(dto.plan, 'plan', 'plan');
    await this.periodGuard.assertEditable(employee.organizationId, month);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const key = {
          employeeId_period_kpi: {
            employeeId: dto.employeeId,
            period: asDate(month),
            kpi: dto.kpi,
          },
        };
        const prev = await tx.payrollKpiPlan.findUnique({ where: key });
        const saved = await tx.payrollKpiPlan.upsert({
          where: key,
          create: {
            organizationId: employee.organizationId,
            employeeId: dto.employeeId,
            period: asDate(month),
            kpi: dto.kpi,
            plan,
            createdById: user.id,
            updatedById: user.id,
          },
          update: { plan, updatedById: user.id },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: PAYROLL_AUDIT_ACTIONS.KPI_PLAN_SET,
            entityType: 'PayrollKpiPlan',
            entityId: saved.id,
            organizationId: employee.organizationId,
            before: prev ? { plan: prev.plan.toFixed(4) } : null,
            after: {
              employeeId: dto.employeeId,
              period: month.slice(0, 7),
              kpi: dto.kpi,
              plan: plan.toFixed(4),
            },
            client,
          },
          tx,
        );
        return saved;
      });
      return {
        id: row.id,
        employeeId: row.employeeId,
        period: row.period.toISOString().slice(0, 7),
        kpi: row.kpi,
        plan: row.plan.toFixed(4),
      };
    } catch (error) {
      if (error instanceof AppException) throw error;
      return mapDbError(error);
    }
  }

  // ------------------------------------------------------------------ preview

  /**
   * Предварительный расчёт (ТЗ 2.3.15): исходные показатели и каждая составляющая. Факты передаются
   * явно (фактические данные — B7/B8); запись в БД не выполняется. Формула — domain/kpi.ts.
   */
  async preview(ctx: AccessContext, dto: MotivationPreviewDto): Promise<MotivationPreview> {
    if ((dto.employeeId ? 1 : 0) + (dto.templateId ? 1 : 0) !== 1)
      issue('employeeId', 'Укажите ровно одно: сотрудника или шаблон');
    const month = parseMonth(dto.month, 'month');
    const monthDate = asDate(month);
    const covers = {
      validFrom: { lte: monthDate },
      OR: [{ validTo: null }, { validTo: { gte: monthDate } }],
    } satisfies Prisma.PayrollMotivationTemplateVersionWhereInput;

    let version: VersionRow | null;
    let overrides: MotivationOverrides = {};
    const monthPlans: Partial<Record<KpiCode, Decimal>> = {};
    if (dto.employeeId) {
      const employee = await this.payTerms.employeeInScope(ctx, dto.employeeId, 'read');
      const term = await this.prisma.payrollPayTerm.findFirst({
        where: {
          employeeId: dto.employeeId,
          validFrom: { lte: monthDate },
          OR: [{ validTo: null }, { validTo: { gte: monthDate } }],
        },
      });
      if (!term || term.payType !== 'PIECE_KPI' || !term.motivationTemplateId)
        throw AppException.conflict(
          'На этот месяц у сотрудника нет условий «Сдельная (KPI)» с шаблоном мотивации',
        );
      version = await this.prisma.payrollMotivationTemplateVersion.findFirst({
        where: {
          templateId: term.motivationTemplateId,
          organizationId: employee.organizationId,
          ...covers,
        },
        include: { kpi: true },
      });
      const o = normalizeKpiOverrides(term.kpiOverrides);
      overrides = {
        baseSalary: term.baseSalary,
        plannedWorkHours: term.plannedWorkHours,
        percentBonusRate: term.percentBonusRate,
        voucherChildBonus: term.voucherChildBonus,
        ...(term.salaryForTaxMode !== 'NONE'
          ? {
              salaryForTaxMode: term.salaryForTaxMode,
              salaryForTaxValue:
                term.salaryForTaxMode === 'FIXED'
                  ? term.salaryForTaxAmount
                  : term.salaryForTaxPercent,
            }
          : {}),
        kpi: Object.fromEntries(
          Object.entries(o).map(([k, v]) => [
            k,
            {
              ...(v.enabled !== undefined ? { enabled: v.enabled } : {}),
              ...(v.plan !== undefined ? { plan: new Decimal(v.plan) } : {}),
              ...(v.weightPercent !== undefined
                ? { weightPercent: new Decimal(v.weightPercent) }
                : {}),
              ...(v.fund !== undefined ? { fund: new Decimal(v.fund) } : {}),
            },
          ]),
        ),
      };
      const plans = await this.prisma.payrollKpiPlan.findMany({
        where: { employeeId: dto.employeeId, period: monthDate },
      });
      for (const p of plans) monthPlans[p.kpi] = p.plan;
    } else {
      if (!dto.organizationId) issue('organizationId', 'Для шаблона укажите организацию');
      assertCanRead(ctx, dto.organizationId);
      version = await this.prisma.payrollMotivationTemplateVersion.findFirst({
        where: { templateId: dto.templateId, organizationId: dto.organizationId, ...covers },
        include: { kpi: true },
      });
    }
    if (!version) throw AppException.conflict('У шаблона нет версии, действующей в этом месяце');

    // Явные факты и планы из запроса.
    const kpiFacts: Partial<Record<KpiCode, Decimal>> = {};
    const config = mergeMotivation(toParams(version), overrides, monthPlans);
    for (const [key, value] of Object.entries(dto.kpiFacts ?? {})) {
      if (!(KPI_CODES as readonly string[]).includes(key))
        issue(`kpiFacts.${key}`, 'Неизвестный KPI');
      const code = key as KpiCode;
      kpiFacts[code] = parseDecimal(value?.fact, 'plan', `kpiFacts.${key}.fact`);
      if (value?.plan !== undefined)
        config.kpi[code].plan = parseDecimal(value.plan, 'plan', `kpiFacts.${key}.plan`);
    }
    const payments =
      optionalDecimal(dto.mainServicePayments, 'money', 'mainServicePayments') ?? ZERO;
    const refunds = optionalDecimal(dto.refunds, 'money', 'refunds') ?? ZERO;
    const voucherChildren = dto.voucherChildren ?? 0;

    const weightsError = validateKpiWeights(
      KPI_CODES.map((c) => ({
        enabled: config.kpi[c].enabled,
        weightPercent: config.kpi[c].weightPercent,
      })),
    );
    if (weightsError) throw AppException.conflict(weightsError);

    let result;
    try {
      result = previewMotivation(config, {
        kpiFacts,
        mainServicePayments: payments,
        refunds,
        voucherChildren,
      });
    } catch (error) {
      if (error instanceof KpiCalculationError) issue('kpiFacts', error.message);
      throw error;
    }
    const kpi: KpiPreviewComponent[] = result.kpi.map((c) => ({
      kpi: c.kpi,
      status: c.status,
      plan: c.plan.toFixed(4),
      fact: c.fact.toFixed(4),
      weightPercent: c.weightPercent.toFixed(2),
      fund: money(c.fund),
      achievement: c.achievement ? c.achievement.toFixed(6) : null,
      bonus: money(c.bonus),
    }));
    return {
      inputs: { mainServicePayments: money(payments), refunds: money(refunds), voucherChildren },
      salary: money(result.salary),
      kpi,
      kpiBonusTotal: money(result.kpiBonusTotal),
      percentBonus: {
        rate: result.percentBonus.rate.toFixed(4),
        base: money(result.percentBonus.base),
        bonus: money(result.percentBonus.bonus),
      },
      voucherBonus: {
        perChild: money(result.voucherBonus.perChild),
        children: result.voucherBonus.children,
        bonus: money(result.voucherBonus.bonus),
      },
      subtotal: money(result.subtotal),
      salaryForTax: {
        mode: config.salaryForTaxMode,
        value: config.salaryForTaxValue
          ? config.salaryForTaxValue.toFixed(config.salaryForTaxMode === 'PERCENT' ? 4 : 2)
          : null,
      },
      notes: [
        'Разовые доплаты, удержания и налоги в предпросмотр не входят: они считаются в расчёте периода.',
        'Оклад при неполном месяце не пропорционируется.',
        'Веса не перераспределяются, если у KPI нулевой план.',
        'Бонус за ваучерных детей трактуется как сумма за одного ребёнка (не утверждено).',
        'Налоги и «оклад к вычету»: формула не утверждена.',
      ],
    };
  }
}
