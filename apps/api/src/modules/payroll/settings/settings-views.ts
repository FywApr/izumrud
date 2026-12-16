import type {
  CoachRateView,
  KpiCode,
  KpiOverrideView,
  KpiSettingView,
  MotivationTemplateVersionView,
  PayTermView,
  PayrollItemTypeView,
  PayrollBaseRef,
  PayrollValueMode,
  RateLessonKind,
  RateMode,
  SalaryForTaxMode,
  TaxRuleVersionView,
} from '@izumrud/shared';
import { KPI_CODES } from '@izumrud/shared';
import type {
  PayrollItemType,
  PayrollMotivationKpiSetting,
  PayrollMotivationTemplateVersion,
  PayrollPayTerm,
  PayrollRateVersion,
  PayrollTaxRuleVersion,
} from '../../../generated/prisma/client.js';
import { dateOnly, fixed, moneyStr } from './settings-common.js';

type KpiOverridesJson = Partial<Record<KpiCode, KpiOverrideView>>;

export function taxValue(
  mode: SalaryForTaxMode,
  amount: { toFixed(n: number): string } | null,
  percent: { toFixed(n: number): string } | null,
): string | null {
  return mode === 'FIXED'
    ? (amount?.toFixed(2) ?? null)
    : mode === 'PERCENT'
      ? (percent?.toFixed(4) ?? null)
      : null;
}

export function payTermView(r: PayrollPayTerm): PayTermView {
  return {
    id: r.id,
    organizationId: r.organizationId,
    employeeId: r.employeeId,
    payType: r.payType,
    baseSalary: moneyStr(r.baseSalary),
    salaryForTaxMode: r.salaryForTaxMode,
    salaryForTaxValue: taxValue(r.salaryForTaxMode, r.salaryForTaxAmount, r.salaryForTaxPercent),
    motivationTemplateId: r.motivationTemplateId,
    plannedWorkHours: fixed(r.plannedWorkHours, 2),
    percentBonusRate: fixed(r.percentBonusRate, 4),
    voucherChildBonus: moneyStr(r.voucherChildBonus),
    kpiOverrides: (r.kpiOverrides ?? {}) as KpiOverridesJson,
    validFrom: dateOnly(r.validFrom),
    validTo: r.validTo ? dateOnly(r.validTo) : null,
    reason: r.reason,
    createdById: r.createdById,
    createdAt: r.createdAt.toISOString(),
  };
}

export function rateView(r: PayrollRateVersion): CoachRateView {
  return {
    id: r.id,
    organizationId: r.organizationId,
    employeeId: r.employeeId,
    positionId: r.positionId,
    lessonKind: r.lessonKind as RateLessonKind,
    rateMode: r.rateMode as RateMode,
    percentValue: fixed(r.percentValue, 4),
    amountValue: moneyStr(r.amountValue),
    validFrom: dateOnly(r.validFrom),
    validTo: r.validTo ? dateOnly(r.validTo) : null,
    reason: r.reason,
    createdById: r.createdById,
    createdAt: r.createdAt.toISOString(),
  };
}

export function itemTypeView(r: PayrollItemType): PayrollItemTypeView {
  return {
    id: r.id,
    organizationId: r.organizationId,
    kind: r.kind,
    name: r.name,
    status: r.status,
    valueMode: r.valueMode as PayrollValueMode,
    amountValue: moneyStr(r.amountValue),
    percentValue: fixed(r.percentValue, 4),
    baseRef: (r.baseRef as PayrollBaseRef | null) ?? null,
    approved: r.approvedAt !== null,
    approvedAt: r.approvedAt?.toISOString() ?? null,
    approvedById: r.approvedById,
  };
}

export function taxVersionView(r: PayrollTaxRuleVersion): TaxRuleVersionView {
  return {
    id: r.id,
    ruleId: r.ruleId,
    baseRef: r.baseRef,
    valueMode: r.valueMode as 'FIXED' | 'PERCENT',
    amountValue: moneyStr(r.amountValue),
    percentValue: fixed(r.percentValue, 4),
    payer: r.payer,
    validFrom: dateOnly(r.validFrom),
    validTo: r.validTo ? dateOnly(r.validTo) : null,
    approved: r.approvedAt !== null,
    approvedAt: r.approvedAt?.toISOString() ?? null,
    approvedById: r.approvedById,
    reason: r.reason,
    createdAt: r.createdAt.toISOString(),
  };
}

export function kpiSettingView(r: PayrollMotivationKpiSetting): KpiSettingView {
  return {
    kpi: r.kpi,
    enabled: r.enabled,
    plan: r.plan.toFixed(4),
    weightPercent: r.weightPercent.toFixed(2),
    fund: r.fund.toFixed(2),
  };
}

export function templateVersionView(
  r: PayrollMotivationTemplateVersion & { kpi: PayrollMotivationKpiSetting[] },
): MotivationTemplateVersionView {
  return {
    id: r.id,
    templateId: r.templateId,
    versionNo: r.versionNo,
    validFrom: dateOnly(r.validFrom),
    validTo: r.validTo ? dateOnly(r.validTo) : null,
    baseSalary: r.baseSalary.toFixed(2),
    plannedWorkHours: fixed(r.plannedWorkHours, 2),
    percentBonusRate: r.percentBonusRate.toFixed(4),
    voucherChildBonus: r.voucherChildBonus.toFixed(2),
    salaryForTaxMode: r.salaryForTaxMode,
    salaryForTaxValue: taxValue(r.salaryForTaxMode, r.salaryForTaxAmount, r.salaryForTaxPercent),
    kpi: [...r.kpi]
      .sort((a, b) => KPI_CODES.indexOf(a.kpi) - KPI_CODES.indexOf(b.kpi))
      .map(kpiSettingView),
    reason: r.reason,
    createdById: r.createdById,
    createdAt: r.createdAt.toISOString(),
  };
}
