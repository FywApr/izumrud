import type {
  ClientWorkMetrics,
  CountMetric,
  MoneyRatioMetric,
  RatioMetric,
  RetentionMetric,
} from '@izumrud/shared';
import { D, Decimal, ZERO, money, sum } from '../../finance/domain/money.js';

/**
 * Чистые функции показателей клиентской работы (ТЗ 2.4.3, 2.3.10; docs/employees-payroll-delta.md §6).
 * Без доступа к БД, только Decimal. Одна реализация правила для аналитики и KPI зарплаты (B8).
 *
 * Общие правила:
 *  - «Клиент» = ребёнок, учитывается ОДИН раз независимо от числа услуг и закреплений (ТЗ 2.4.3);
 *  - нулевая база (знаменатель 0) → статус NO_DATA и null, а не «0 %» (ADR-016);
 *  - процент = числитель / знаменатель × 100, ROUND_HALF_UP до 1 знака (Decimal; как в прочих
 *    показателях проекта — один знак), выводится строкой;
 *  - перевод между группами — не отток: услуга та же, меняется версия условий (ТЗ 2.1.13).
 */

/** Основные услуги: групповые и прежние ваучерные категории (Q-ADM-03, предложение плана §6). */
export const MAIN_SERVICE_CATEGORIES = ['GROUP', 'VOUCHER', 'VOUCHER_WITH_SURCHARGE'] as const;
export type MainServiceCategory = (typeof MAIN_SERVICE_CATEGORIES)[number];

export function isMainServiceCategory(category: string): boolean {
  return (MAIN_SERVICE_CATEGORIES as readonly string[]).includes(category);
}

/**
 * Статусы ребёнка (`child_status`), считающиеся «действующим клиентом»: только ACTIVE.
 * TRIAL, COLD — не клиенты (ещё не купили абонемент); EXPELLED, ARCHIVED — ушли.
 * Паузы/отпуска как статуса ребёнка или услуги нет: рабочие статусы «Отпуск/Болеет» (Замечания 30.11)
 * и отметки посещаемости SICK/VACATION статус не меняют (ТЗ 2.4.2) — отток не создают.
 */
export const ACTIVE_CLIENT_STATUSES = ['ACTIVE'] as const;

export function isActiveClient(childStatus: string | null, hasActiveMainService: boolean): boolean {
  return (
    childStatus !== null &&
    (ACTIVE_CLIENT_STATUSES as readonly string[]).includes(childStatus) &&
    hasActiveMainService
  );
}

const HUNDRED = new Decimal(100);

/** Процент с округлением до 1 знака; знаменатель ≤ 0 → null. */
export function percent(
  numerator: Decimal | number,
  denominator: Decimal | number,
): Decimal | null {
  const den = D(denominator);
  if (den.lte(0)) return null;
  return D(numerator).div(den).mul(HUNDRED).toDecimalPlaces(1, Decimal.ROUND_HALF_UP);
}

export function formatPercent(value: Decimal | null): string | null {
  return value === null ? null : value.toFixed(1);
}

export function ratioMetric(numerator: number, denominator: number): RatioMetric {
  const p = percent(numerator, denominator);
  return p === null
    ? { status: 'NO_DATA', percent: null, numerator: null, denominator: null }
    : { status: 'OK', percent: formatPercent(p), numerator, denominator };
}

export const METHOD_NOT_APPROVED_RATIO: RatioMetric = {
  status: 'METHOD_NOT_APPROVED',
  percent: null,
  numerator: null,
  denominator: null,
};
export const METHOD_NOT_APPROVED_COUNT: CountMetric = {
  status: 'METHOD_NOT_APPROVED',
  value: null,
};

/** Факты по ребёнку в строке закрепления (ребёнок × филиал × администратор). */
export interface ChildFact {
  childId: string;
  adminId: string;
  branchId: string;
  /** Статус ребёнка и наличие действующей основной услуги на начало периода. */
  statusAtStart: string | null;
  mainServiceAtStart: boolean;
  /** …и на конец периода. */
  statusAtEnd: string | null;
  mainServiceAtEnd: boolean;
  /** Основная услуга с плановой датой окончания в периоде (требовалось продление). */
  renewalRequired: boolean;
  /** Основная услуга действует в следующем расчётном периоде после окончания. */
  renewalContinued: boolean;
  /** Есть зафиксированный контакт за период. */
  contacted: boolean;
}

export interface ResolvedFact extends ChildFact {
  activeAtStart: boolean;
  activeAtEnd: boolean;
}

export function resolveFact(f: ChildFact): ResolvedFact {
  return {
    ...f,
    activeAtStart: isActiveClient(f.statusAtStart, f.mainServiceAtStart),
    activeAtEnd: isActiveClient(f.statusAtEnd, f.mainServiceAtEnd),
  };
}

/** Каждый ребёнок — один раз: признаки объединяются по ИЛИ (ребёнок в базах разных администраторов). */
export function uniqueChildren(facts: readonly ResolvedFact[]): ResolvedFact[] {
  const byChild = new Map<string, ResolvedFact>();
  for (const f of facts) {
    const prev = byChild.get(f.childId);
    byChild.set(
      f.childId,
      prev
        ? {
            ...prev,
            activeAtStart: prev.activeAtStart || f.activeAtStart,
            activeAtEnd: prev.activeAtEnd || f.activeAtEnd,
            renewalRequired: prev.renewalRequired || f.renewalRequired,
            renewalContinued: prev.renewalContinued || f.renewalContinued,
            contacted: prev.contacted || f.contacted,
          }
        : f,
    );
  }
  return [...byChild.values()];
}

/** Продление (ТЗ 2.4.3): продолжили основную услугу / кому требовалось продление × 100 %. */
export function renewalMetric(facts: readonly ResolvedFact[]): RatioMetric {
  const required = uniqueChildren(facts).filter((f) => f.renewalRequired);
  return ratioMetric(required.filter((f) => f.renewalContinued).length, required.length);
}

/** Удержание (ТЗ 2.4.3): клиенты базы на начало, действующие на конец / база на начало × 100 %. */
export function retentionMetric(
  facts: readonly ResolvedFact[],
  targetPercent: Decimal | string,
): RetentionMetric {
  const base = uniqueChildren(facts).filter((f) => f.activeAtStart);
  const ratio = ratioMetric(base.filter((f) => f.activeAtEnd).length, base.length);
  const target = D(targetPercent).toDecimalPlaces(1, Decimal.ROUND_HALF_UP);
  return {
    ...ratio,
    targetPercent: target.toFixed(1),
    meetsTarget: ratio.percent === null ? null : D(ratio.percent).gte(target),
  };
}

/** Покрытие базы (ТЗ 2.4.3): дети с контактом за период / закреплённые дети × 100 %. */
export function coverageMetric(facts: readonly ResolvedFact[]): RatioMetric {
  const assigned = uniqueChildren(facts);
  return ratioMetric(assigned.filter((f) => f.contacted).length, assigned.length);
}

/** Отток: клиенты базы на начало периода, не оставшиеся действующими на конец (Q-ADM-03). */
export function churnMetric(facts: readonly ResolvedFact[]): ClientWorkMetrics['churn'] {
  const base = uniqueChildren(facts).filter((f) => f.activeAtStart);
  const count = base.filter((f) => !f.activeAtEnd).length;
  const p = percent(count, base.length);
  return { count, percent: formatPercent(p), status: p === null ? 'NO_DATA' : 'OK' };
}

export interface TimelyPaymentRow {
  /** Чистое начисление основной услуги за расчётный месяц (сумма + корректировки). */
  charged: Decimal | string;
  /** Поступило по этому начислению к 20-му числу (неотозванные распределения). */
  received: Decimal | string;
}

/**
 * Своевременная оплата (ТЗ 2.3.10): фактически поступившие к 20-му числу / начислено за период × 100 %.
 * По каждому начислению зачтённое не превышает начисленное (переплата не покрывает чужой долг);
 * отрицательное чистое начисление считается нулевым. Нулевая сумма начислений → «Нет данных».
 */
export function timelyPaymentMetric(rows: readonly TimelyPaymentRow[]): MoneyRatioMetric {
  let charged = ZERO;
  let received = ZERO;
  for (const r of rows) {
    const c = D(r.charged).lt(0) ? ZERO : D(r.charged);
    const got = D(r.received).lt(0) ? ZERO : D(r.received);
    charged = charged.add(c);
    received = received.add(got.gt(c) ? c : got);
  }
  const p = percent(received, charged);
  if (p === null) return { status: 'NO_DATA', percent: null, numerator: null, denominator: null };
  return {
    status: 'OK',
    percent: formatPercent(p),
    numerator: money(received),
    denominator: money(charged),
  };
}

/** Сумма нескольких месяцев своевременной оплаты в один показатель. */
export function combineTimelyPayment(parts: readonly MoneyRatioMetric[]): MoneyRatioMetric {
  const ok = parts.filter((p) => p.status === 'OK');
  return timelyPaymentMetric([
    {
      charged: sum(ok.map((p) => p.denominator)),
      received: sum(ok.map((p) => p.numerator)),
    },
  ]);
}

export interface RiskSnapshotRow {
  childId: string;
  /** YYYY-MM-DD */
  date: string;
  reasons: readonly string[];
}

/**
 * Риски и устранённые риски (ТЗ 2.4.3) по ежедневным снимкам за период:
 *  - риски за период — дети, у которых хотя бы в одном снимке есть причина;
 *  - риски на конец — по последнему снимку периода;
 *  - устранённый риск — причина была в периоде и отсутствует в последнем снимке.
 * Нет снимков за период → «Нет данных» (риск не рассчитывался, а не «0»).
 */
export function riskMetrics(
  snapshots: readonly RiskSnapshotRow[],
): Pick<ClientWorkMetrics, 'risks' | 'resolvedRisks'> {
  if (snapshots.length === 0)
    return {
      risks: { status: 'NO_DATA', inPeriod: null, atEnd: null },
      resolvedRisks: { status: 'NO_DATA', value: null },
    };
  const byChild = new Map<string, { any: boolean; lastDate: string; lastHas: boolean }>();
  for (const s of snapshots) {
    const has = s.reasons.length > 0;
    const prev = byChild.get(s.childId);
    if (!prev) byChild.set(s.childId, { any: has, lastDate: s.date, lastHas: has });
    else {
      prev.any = prev.any || has;
      if (s.date >= prev.lastDate) {
        prev.lastDate = s.date;
        prev.lastHas = has;
      }
    }
  }
  const all = [...byChild.values()];
  return {
    risks: {
      status: 'OK',
      inPeriod: all.filter((c) => c.any).length,
      atEnd: all.filter((c) => c.lastHas).length,
    },
    resolvedRisks: {
      status: 'OK',
      value: all.filter((c) => c.any && !c.lastHas).length,
    },
  };
}

/** Показатели одного среза (администратор / филиал / всего). */
export function buildClientWorkMetrics(input: {
  facts: readonly ChildFact[];
  timelyRows: readonly TimelyPaymentRow[];
  snapshots: readonly RiskSnapshotRow[];
  retentionTargetPercent: Decimal | string;
}): ClientWorkMetrics {
  const facts = input.facts.map(resolveFact);
  const unique = uniqueChildren(facts);
  return {
    assignedChildren: unique.length,
    activeClients: unique.filter((f) => f.activeAtStart).length,
    renewal: renewalMetric(facts),
    retention: retentionMetric(facts, input.retentionTargetPercent),
    timelyPayment: timelyPaymentMetric(input.timelyRows),
    coverage: coverageMetric(facts),
    churn: churnMetric(facts),
    ...riskMetrics(input.snapshots),
    // ТЗ 2.3.13 перечисляет KPI «возврат клиентов» и «выполнение задач», но не определяет методику (Q-PAY-08).
    returningClients: METHOD_NOT_APPROVED_COUNT,
    taskCompletion: METHOD_NOT_APPROVED_RATIO,
  };
}
