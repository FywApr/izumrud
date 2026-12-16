/** Контракты атрибуции оплат тренеру (ТЗ 2.3.10, фаза B6). Деньги — строки с 2 знаками. */

export const ATTRIBUTION_BASES = [
  'SEGMENT',
  'CONDITION_COACH',
  'SERVICE_COACH',
  'GROUP_HISTORY',
  'TRIAL_COACH',
] as const;
export type AttributionBasisCode = (typeof ATTRIBUTION_BASES)[number];

export interface AttributionCoachSummary {
  coachId: string;
  coachName: string;
  expected: string;
  actual: string;
  difference: string;
  /** Часть факта, распределённая из остатка лицевого счёта (источник BALANCE, Q-PAY-02). */
  actualFromBalance: string;
  unpaidChildren: number;
  /** Филиалы тренера (id и название) — для фильтров и колонки «Филиал». */
  branches: { id: string; name: string }[];
}

export interface AttributionChildLine {
  chargeId: string;
  chargeNumber: string;
  childId: string;
  childName: string;
  serviceId: string | null;
  serviceName: string;
  chargePeriod: string;
  charged: string;
  paid: string;
  debt: string;
}

export interface AttributionCoachReport {
  month: string;
  cutoff: string;
  summary: AttributionCoachSummary;
  children: AttributionChildLine[];
}

export interface AttributionListResponse {
  month: string;
  cutoff: string;
  coaches: AttributionCoachSummary[];
}

export interface AttributionUnattributedItem {
  kind: 'ALLOCATION' | 'REFUND_REVERSAL' | 'CHARGE_EXPECTED';
  sourceId: string;
  chargeId: string;
  chargeNumber: string;
  childId: string;
  amount: string;
  reason: 'NO_COACH' | 'TRIAL_EXCLUDED';
}

export interface AttributionReconciliation {
  month: string;
  cutoff: string;
  /** Независимая сумма активных распределений (SQL-агрегат). */
  allocationsTotal: string;
  attributed: string;
  unattributable: string;
  excludedTrial: string;
  /** allocationsTotal − (attributed + unattributable + excludedTrial); должно быть 0.00. */
  allocationsDelta: string;
  expectedNet: string;
  expectedAttributed: string;
  expectedUnattributable: string;
  expectedExcludedTrial: string;
  attributedFromBalance: string;
  /** Выполненные возвраты месяца — справочно, базу не уменьшают (берутся из нераспределённого остатка). */
  refundsDoneInfo: string;
  uncertainHistoryGroupIds: string[];
  unattributedItems: AttributionUnattributedItem[];
}
