import type { KpiCode, SalaryForTaxMode } from '@izumrud/shared';
import { KPI_CODES } from '@izumrud/shared';
import { D, Decimal, ZERO, round2, sum } from '../../finance/domain/money.js';
import { computeKpiBonuses, type KpiComponent } from './kpi.js';

/**
 * Эффективные параметры мотивации администратора = версия шаблона + индивидуальные переопределения
 * сотрудника (ТЗ 2.3.13, 2.3.15) + плановые значения периода (kpi_plans). Чистые функции, Decimal.
 */

export interface TemplateKpiParams {
  enabled: boolean;
  plan: Decimal;
  weightPercent: Decimal;
  fund: Decimal;
}

export interface TemplateVersionParams {
  baseSalary: Decimal;
  plannedWorkHours: Decimal | null;
  percentBonusRate: Decimal;
  voucherChildBonus: Decimal;
  salaryForTaxMode: SalaryForTaxMode;
  salaryForTaxValue: Decimal | null;
  kpi: Record<KpiCode, TemplateKpiParams>;
}

export interface MotivationOverrides {
  baseSalary?: Decimal | null;
  plannedWorkHours?: Decimal | null;
  percentBonusRate?: Decimal | null;
  voucherChildBonus?: Decimal | null;
  salaryForTaxMode?: SalaryForTaxMode;
  salaryForTaxValue?: Decimal | null;
  kpi?: Partial<
    Record<KpiCode, { enabled?: boolean; plan?: Decimal; weightPercent?: Decimal; fund?: Decimal }>
  >;
}

export type EffectiveMotivation = TemplateVersionParams;

/** Значение переопределения (не null/undefined) имеет приоритет над шаблоном. */
export function mergeMotivation(
  template: TemplateVersionParams,
  overrides: MotivationOverrides = {},
  monthPlans: Partial<Record<KpiCode, Decimal>> = {},
): EffectiveMotivation {
  const kpi = {} as Record<KpiCode, TemplateKpiParams>;
  for (const code of KPI_CODES) {
    const base = template.kpi[code];
    const o = overrides.kpi?.[code] ?? {};
    kpi[code] = {
      enabled: o.enabled ?? base.enabled,
      plan: monthPlans[code] ?? o.plan ?? base.plan,
      weightPercent: o.weightPercent ?? base.weightPercent,
      fund: o.fund ?? base.fund,
    };
  }
  const taxOverridden = overrides.salaryForTaxMode !== undefined;
  return {
    baseSalary: overrides.baseSalary ?? template.baseSalary,
    plannedWorkHours: overrides.plannedWorkHours ?? template.plannedWorkHours,
    percentBonusRate: overrides.percentBonusRate ?? template.percentBonusRate,
    voucherChildBonus: overrides.voucherChildBonus ?? template.voucherChildBonus,
    salaryForTaxMode: taxOverridden ? overrides.salaryForTaxMode! : template.salaryForTaxMode,
    salaryForTaxValue: taxOverridden
      ? (overrides.salaryForTaxValue ?? null)
      : template.salaryForTaxValue,
    kpi,
  };
}

export interface MotivationFacts {
  /** Факт по каждому KPI (по умолчанию 0). */
  kpiFacts: Partial<Record<KpiCode, Decimal>>;
  /** Фактически полученные оплаты за основные услуги за период. */
  mainServicePayments: Decimal;
  refunds: Decimal;
  voucherChildren: number;
}

export interface MotivationPreviewResult {
  salary: Decimal;
  kpi: KpiComponent[];
  kpiBonusTotal: Decimal;
  percentBonus: { rate: Decimal; base: Decimal; bonus: Decimal };
  voucherBonus: { perChild: Decimal; children: number; bonus: Decimal };
  subtotal: Decimal;
}

/**
 * Предварительный расчёт (ТЗ 2.3.15): оклад + премии по KPI + процентная премия + бонус за ваучерных
 * детей. Разовые доплаты, удержания и налоги относятся к расчёту периода (B8) и здесь не считаются.
 * Процентная премия = ставка% × (оплаты за основные услуги − возвраты), округление до 2 знаков
 * на уровне компонента; отрицательная база не обнуляется (правило не утверждено, Q-PAY-08).
 * Бонус за ваучерных детей = параметр × число детей (трактовка «за ребёнка» не утверждена, Q-PAY-08).
 */
export function previewMotivation(
  config: EffectiveMotivation,
  facts: MotivationFacts,
): MotivationPreviewResult {
  const { components, total } = computeKpiBonuses(
    KPI_CODES.map((kpi) => ({
      kpi,
      ...config.kpi[kpi],
      fact: facts.kpiFacts[kpi] ?? ZERO,
    })),
  );
  const base = D(facts.mainServicePayments).sub(D(facts.refunds));
  const percentBonus = round2(config.percentBonusRate.mul(base).div(100));
  const voucherBonus = round2(config.voucherChildBonus.mul(facts.voucherChildren));
  const salary = round2(config.baseSalary);
  return {
    salary,
    kpi: components,
    kpiBonusTotal: total,
    percentBonus: { rate: config.percentBonusRate, base, bonus: percentBonus },
    voucherBonus: {
      perChild: config.voucherChildBonus,
      children: facts.voucherChildren,
      bonus: voucherBonus,
    },
    subtotal: sum([salary, total, percentBonus, voucherBonus]),
  };
}
