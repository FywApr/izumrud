import { KPI_CODES, type MotivationTemplateVersionView } from '@izumrud/shared';
import type { Messages } from '@/shared/i18n';
import type { TemplateVersionInput } from '@/shared/api/payroll-api';
import {
  decimalError,
  emptyKpiRows,
  MONTH_RE,
  monthOf,
  normalizeDecimal,
  sumEnabledWeights,
  type KpiFormRow,
} from './payroll-validation';

/** Черновик версии шаблона: все значения — строки. */
export interface VersionDraft {
  validFrom: string;
  baseSalary: string;
  plannedWorkHours: string;
  percentBonusRate: string;
  voucherChildBonus: string;
  kpi: KpiFormRow[];
  reason: string;
}

export function emptyDraft(validFrom: string): VersionDraft {
  return {
    validFrom,
    baseSalary: '0',
    plannedWorkHours: '',
    percentBonusRate: '0',
    voucherChildBonus: '0',
    kpi: emptyKpiRows(),
    reason: '',
  };
}

/** Новая версия предзаполняется значениями последней (пользователь правит только нужное). */
export function draftFromVersion(
  v: MotivationTemplateVersionView,
  validFrom: string,
): VersionDraft {
  return {
    validFrom,
    baseSalary: v.baseSalary,
    plannedWorkHours: v.plannedWorkHours ?? '',
    percentBonusRate: v.percentBonusRate,
    voucherChildBonus: v.voucherChildBonus,
    kpi: KPI_CODES.map((code) => {
      const k = v.kpi.find((x) => x.kpi === code);
      return {
        kpi: code,
        enabled: k?.enabled ?? false,
        plan: k?.plan ?? '0',
        weightPercent: k?.weightPercent ?? '0',
        fund: k?.fund ?? '0',
      };
    }),
    reason: '',
  };
}

export interface DraftErrors {
  validFrom?: string;
  baseSalary?: string;
  plannedWorkHours?: string;
  percentBonusRate?: string;
  voucherChildBonus?: string;
  weights?: string;
  kpi: Record<string, { plan?: string; weightPercent?: string; fund?: string }>;
}

/** Возвращает следующий за `month` месяц `ГГГГ-ММ` (строковая арифметика календаря, не денег). */
export function nextMonth(month: string): string {
  const [y = 0, m = 1] = month.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

export function validateDraft(
  d: VersionDraft,
  v: Messages['pay']['validation'],
  lastValidFromMonth?: string,
): DraftErrors {
  const e: DraftErrors = { kpi: {} };
  if (!MONTH_RE.test(d.validFrom)) e.validFrom = v.month;
  else if (lastValidFromMonth && d.validFrom <= lastValidFromMonth)
    e.validFrom = v.afterLast(lastValidFromMonth);
  e.baseSalary = decimalError(d.baseSalary, 'money', v) ?? undefined;
  e.plannedWorkHours = decimalError(d.plannedWorkHours, 'hours', v) ?? undefined;
  e.percentBonusRate = decimalError(d.percentBonusRate, 'percent', v) ?? undefined;
  e.voucherChildBonus = decimalError(d.voucherChildBonus, 'money', v) ?? undefined;
  for (const row of d.kpi) {
    const r = {
      plan: decimalError(row.plan, 'plan', v) ?? undefined,
      weightPercent: decimalError(row.weightPercent, 'weight', v) ?? undefined,
      fund: decimalError(row.fund, 'money', v) ?? undefined,
    };
    if (r.plan || r.weightPercent || r.fund) e.kpi[row.kpi] = r;
  }
  const sum = sumEnabledWeights(d.kpi);
  if (!sum.ok) e.weights = v.weightsSum(sum.total);
  return e;
}

export function hasErrors(e: DraftErrors): boolean {
  return Boolean(
    e.validFrom ||
    e.baseSalary ||
    e.plannedWorkHours ||
    e.percentBonusRate ||
    e.voucherChildBonus ||
    e.weights ||
    Object.keys(e.kpi).length,
  );
}

const orZero = (s: string) => (s.trim() === '' ? '0' : normalizeDecimal(s));

export function draftToInput(d: VersionDraft): TemplateVersionInput {
  return {
    validFrom: d.validFrom,
    baseSalary: orZero(d.baseSalary),
    ...(d.plannedWorkHours.trim()
      ? { plannedWorkHours: normalizeDecimal(d.plannedWorkHours) }
      : {}),
    percentBonusRate: orZero(d.percentBonusRate),
    voucherChildBonus: orZero(d.voucherChildBonus),
    kpi: d.kpi.map((k) => ({
      kpi: k.kpi,
      enabled: k.enabled,
      plan: orZero(k.plan),
      weightPercent: orZero(k.weightPercent),
      fund: orZero(k.fund),
    })),
    ...(d.reason.trim() ? { reason: d.reason.trim() } : {}),
  };
}

export { monthOf };
