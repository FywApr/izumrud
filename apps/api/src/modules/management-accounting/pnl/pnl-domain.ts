import {
  PNL_NO_DIRECTION_LABEL,
  type ExpenseAllocationMethod,
  type PnlFigureKey,
  type PnlFigureSet,
  type PnlFixationColumns,
  type PnlFot,
  type PnlRow,
} from '@izumrud/shared';
import { D, ZERO, money, type Decimal } from '../../finance/domain/money.js';

/**
 * Чистая логика ОПиУ (ТЗ 2.5.16): из «фактов» (агрегатов журналов) строится отчёт. Одни и те же факты
 * лежат в снимке фиксации (ADR-062), поэтому отчёт на дату фиксации и «живой» отчёт считаются одним кодом.
 * Деньги — Decimal; в факты и ответы попадают строки с двумя знаками.
 */

/** Классификация видов корректировок начислений (Q-FIN-OPIU-01 — предварительная, не утверждена). */
export const ADJUSTMENT_CLASS = {
  RECALC_SICK: 'RECALC',
  RECALC_VACATION: 'RECALC',
  RECALC_INDIVIDUAL: 'RECALC',
  RECALC_TRANSFER: 'RECALC',
  RECALC_PARTIAL_FIRST_MONTH: 'RECALC',
  CORRECTION: 'OTHER',
  PRICE_CHANGE: 'OTHER',
  TRIAL_CANCEL: 'OTHER',
  TRIAL_OFFSET: 'OTHER',
  WRITE_OFF: 'WRITE_OFF',
} as const satisfies Record<string, 'RECALC' | 'OTHER' | 'WRITE_OFF'>;

export interface IncomeFact {
  branchId: string;
  /** null — тариф без направления (Q-FIN-OPIU-05). */
  directionId: string | null;
  charged: string;
  voucher: string;
  discounts: string;
  recalc: string;
  other: string;
  writeOff: string;
  debt: string;
  /** Корректировки прошлых периодов, внесённые в этом месяце (справочно). */
  prior: string;
}

export interface CashFact {
  /** null — операции без филиала. */
  branchId: string | null;
  paid: string;
  refunds: string;
}

export interface ExpenseFact {
  /** null — общесетевой расход. */
  branchId: string | null;
  isPayroll: boolean;
  /** Нетто: расходы минус сторно. */
  amount: string;
}

export interface PnlFacts {
  schema: 1;
  month: string;
  organizationName: string;
  branches: { id: string; name: string; active: boolean }[];
  directions: { id: string; name: string }[];
  income: IncomeFact[];
  cash: CashFact[];
  expenses: ExpenseFact[];
  fot: PnlFot;
  /** Положительные остатки лицевых счетов (справочно, в доход не входят). */
  positiveBalances: string;
}

export interface FigureViewOptions {
  /** null — вся организация; иначе только эти филиалы. */
  branchIds: string[] | null;
  /** Есть ли право на расходы реестра / ФОТ. */
  canExpenses: boolean;
  canFot: boolean;
  allocation: { method: ExpenseAllocationMethod | null; enabled: boolean };
}

export interface BuiltRow {
  key: string;
  level: PnlRow['level'];
  branchId: string | null;
  branchName: string;
  directionId: string | null;
  directionName: string | null;
  figures: PnlFigureSet;
}

export interface BuiltPnl {
  rows: BuiltRow[];
  totals: PnlFigureSet;
  fot: PnlFot | null;
  positiveBalances: string | null;
  allocation: { branchId: string; branchName: string; amount: string }[];
}

export const FIGURE_KEYS: readonly PnlFigureKey[] = [
  'charged',
  'voucherFunding',
  'discounts',
  'recalculations',
  'otherAdjustments',
  'incomeAfterCorrections',
  'writeOffs',
  'debt',
  'paid',
  'refunds',
  'priorPeriodCorrections',
  'expensesRegistry',
  'expensesPayrollManual',
  'expensesNetworkWide',
  'expensesFot',
  'expensesAllocatedNetwork',
  'expensesTotal',
  'financialResult',
];

const sumOf = (xs: (string | Decimal)[]): Decimal =>
  xs.reduce<Decimal>((a, v) => a.add(D(v)), ZERO);

export function emptyFacts(month: string, organizationName = ''): PnlFacts {
  return {
    schema: 1,
    month,
    organizationName,
    branches: [],
    directions: [],
    income: [],
    cash: [],
    expenses: [],
    fot: {
      status: 'NO_PERIOD',
      periodStatus: null,
      accrued: '0.00',
      employerTaxes: '0.00',
      total: '0.00',
      approvedAt: null,
    },
    positiveBalances: '0.00',
  };
}

function incomeFigures(
  rows: IncomeFact[],
): Pick<
  PnlFigureSet,
  | 'charged'
  | 'voucherFunding'
  | 'discounts'
  | 'recalculations'
  | 'otherAdjustments'
  | 'incomeAfterCorrections'
  | 'writeOffs'
  | 'debt'
  | 'priorPeriodCorrections'
> {
  const charged = sumOf(rows.map((r) => r.charged));
  const recalc = sumOf(rows.map((r) => r.recalc));
  const other = sumOf(rows.map((r) => r.other));
  return {
    charged: money(charged),
    voucherFunding: money(sumOf(rows.map((r) => r.voucher))),
    discounts: money(sumOf(rows.map((r) => r.discounts))),
    recalculations: money(recalc),
    otherAdjustments: money(other),
    // Доход после корректировок = начислено + перерасчёты + прочие корректировки (суммы корректировок
    // хранятся со знаком; WRITE_OFF и ваучер в доход не входят — Q-FIN-OPIU-01).
    incomeAfterCorrections: money(charged.add(recalc).add(other)),
    writeOffs: money(sumOf(rows.map((r) => r.writeOff))),
    debt: money(sumOf(rows.map((r) => r.debt))),
    priorPeriodCorrections: money(sumOf(rows.map((r) => r.prior))),
  };
}

const NULL_EXPENSES = {
  expensesRegistry: null,
  expensesPayrollManual: null,
  expensesNetworkWide: null,
  expensesFot: null,
  expensesAllocatedNetwork: null,
  expensesTotal: null,
  financialResult: null,
} as const;

/** Равномерное/пропорциональное распределение с остатком копеек наибольшим остаткам (детерминированно). */
export function allocateAmount(
  total: Decimal,
  weights: { id: string; weight: Decimal }[],
): Map<string, Decimal> {
  const result = new Map<string, Decimal>();
  const positive = weights.filter((w) => w.weight.gt(0)).sort((a, b) => a.id.localeCompare(b.id));
  const sumW = sumOf(positive.map((w) => w.weight));
  if (positive.length === 0 || sumW.lte(0)) return result;
  const cents = total.mul(100).toDecimalPlaces(0);
  const raw = positive.map((w) => ({ id: w.id, exact: cents.mul(w.weight).div(sumW) }));
  const floors = raw.map((r) => ({
    id: r.id,
    floor: r.exact.floor(),
    rem: r.exact.sub(r.exact.floor()),
  }));
  let left = cents.sub(sumOf(floors.map((f) => f.floor)));
  const order = [...floors].sort((a, b) => b.rem.comparedTo(a.rem) || a.id.localeCompare(b.id));
  const extra = new Map<string, number>();
  for (const f of order) {
    if (left.lte(0)) break;
    extra.set(f.id, 1);
    left = left.sub(1);
  }
  for (const f of floors) result.set(f.id, f.floor.add(extra.get(f.id) ?? 0).div(100));
  return result;
}

/** Построение отчёта из фактов в области пользователя. */
export function buildPnl(facts: PnlFacts, opts: FigureViewOptions): BuiltPnl {
  const orgLevel = opts.branchIds === null;
  const inScope = (id: string | null) =>
    id === null ? orgLevel : orgLevel || (opts.branchIds as string[]).includes(id);
  const branchName = new Map(facts.branches.map((b) => [b.id, b.name]));
  const directionName = new Map(facts.directions.map((d) => [d.id, d.name]));

  const income = facts.income.filter((r) => inScope(r.branchId));
  const cash = facts.cash.filter((r) => inScope(r.branchId));
  const expenses = facts.expenses.filter((r) => inScope(r.branchId));

  const branchKeys = new Set<string | null>();
  for (const b of facts.branches) if (b.active && inScope(b.id)) branchKeys.add(b.id);
  for (const r of income) branchKeys.add(r.branchId);
  for (const r of cash) branchKeys.add(r.branchId);
  for (const r of expenses) if (r.branchId !== null) branchKeys.add(r.branchId);

  const rows: BuiltRow[] = [];
  const orderedBranches = [...branchKeys].sort((a, b) => {
    if (a === null) return 1;
    if (b === null) return -1;
    return (branchName.get(a) ?? '').localeCompare(branchName.get(b) ?? '', 'ru');
  });
  const branchRowsFigures: PnlFigureSet[] = [];
  for (const branchId of orderedBranches) {
    const bIncome = income.filter((r) => r.branchId === branchId);
    const bCash = cash.filter((r) => r.branchId === branchId);
    const bExp = expenses.filter((r) => r.branchId === branchId);
    const inc = incomeFigures(bIncome);
    let registry: string | null = null;
    let manual: string | null = null;
    let direct: string | null = null;
    let result: string | null = null;
    if (opts.canExpenses) {
      const reg = sumOf(bExp.filter((e) => !e.isPayroll).map((e) => e.amount));
      const man = sumOf(bExp.filter((e) => e.isPayroll).map((e) => e.amount));
      registry = money(reg);
      manual = money(man);
      direct = money(reg.add(man));
      result = money(D(inc.incomeAfterCorrections).sub(reg).sub(man));
    }
    const figures: PnlFigureSet = {
      ...inc,
      paid: money(sumOf(bCash.map((c) => c.paid))),
      refunds: money(sumOf(bCash.map((c) => c.refunds))),
      expensesRegistry: registry,
      expensesPayrollManual: manual,
      expensesNetworkWide: null,
      expensesFot: null,
      expensesAllocatedNetwork: null,
      expensesTotal: direct,
      financialResult: result,
    };
    const name = branchId === null ? 'Без филиала' : (branchName.get(branchId) ?? branchId);
    rows.push({
      key: `B:${branchId ?? '-'}`,
      level: 'BRANCH',
      branchId,
      branchName: name,
      directionId: null,
      directionName: null,
      figures,
    });
    branchRowsFigures.push(figures);
    const dirs = new Map<string | null, IncomeFact[]>();
    for (const r of bIncome) {
      const list = dirs.get(r.directionId) ?? [];
      list.push(r);
      dirs.set(r.directionId, list);
    }
    const dirIds = [...dirs.keys()].sort((a, b) => {
      if (a === null) return 1;
      if (b === null) return -1;
      return (directionName.get(a) ?? '').localeCompare(directionName.get(b) ?? '', 'ru');
    });
    for (const d of dirIds) {
      rows.push({
        key: `D:${branchId ?? '-'}:${d ?? '-'}`,
        level: 'DIRECTION',
        branchId,
        branchName: name,
        directionId: d,
        directionName: d === null ? PNL_NO_DIRECTION_LABEL : (directionName.get(d) ?? d),
        figures: {
          ...incomeFigures(dirs.get(d) ?? []),
          paid: null,
          refunds: null,
          ...NULL_EXPENSES,
        },
      });
    }
  }

  // ------------------------------------------------------------ итог / организация
  const totalsInc = incomeFigures(income);
  const showFot = orgLevel && opts.canFot;
  const fot = showFot ? facts.fot : null;
  const networkWide =
    orgLevel && opts.canExpenses
      ? sumOf(facts.expenses.filter((e) => e.branchId === null).map((e) => e.amount))
      : null;
  const registryTotal = opts.canExpenses
    ? sumOf(expenses.filter((e) => e.branchId !== null && !e.isPayroll).map((e) => e.amount))
    : null;
  const manualTotal = opts.canExpenses
    ? sumOf(expenses.filter((e) => e.branchId !== null && e.isPayroll).map((e) => e.amount))
    : null;
  // Сетевые зарплатные записи без филиала входят в общесетевые расходы.
  let expensesTotal: Decimal | null = null;
  if (registryTotal && manualTotal && networkWide && fot) {
    expensesTotal = registryTotal.add(manualTotal).add(networkWide).add(D(fot.total));
  }

  // ------------------------------------------------------------ распределение (Q-FIN-OPIU-03)
  const allocation: BuiltPnl['allocation'] = [];
  let allocatedMap: Map<string, Decimal> | null = null;
  if (orgLevel && opts.allocation.enabled && opts.allocation.method && networkWide) {
    const candidates = rows.filter((r) => r.level === 'BRANCH' && r.branchId !== null);
    const weights = candidates.map((r) => ({
      id: r.branchId as string,
      weight:
        opts.allocation.method === 'EQUAL'
          ? D(1)
          : D(r.figures.incomeAfterCorrections).gt(0)
            ? D(r.figures.incomeAfterCorrections)
            : ZERO,
    }));
    allocatedMap = allocateAmount(networkWide, weights);
    for (const r of candidates) {
      const amount = allocatedMap.get(r.branchId as string);
      if (amount) {
        r.figures.expensesAllocatedNetwork = money(amount);
        allocation.push({
          branchId: r.branchId as string,
          branchName: r.branchName,
          amount: money(amount),
        });
      } else r.figures.expensesAllocatedNetwork = '0.00';
    }
  }

  const totals: PnlFigureSet = {
    ...totalsInc,
    paid: money(sumOf(cash.map((c) => c.paid))),
    refunds: money(sumOf(cash.map((c) => c.refunds))),
    expensesRegistry: registryTotal ? money(registryTotal) : null,
    expensesPayrollManual: manualTotal ? money(manualTotal) : null,
    expensesNetworkWide: networkWide ? money(networkWide) : null,
    expensesFot: fot ? money(fot.total) : null,
    expensesAllocatedNetwork: allocatedMap ? money(sumOf([...allocatedMap.values()])) : null,
    expensesTotal: expensesTotal ? money(expensesTotal) : null,
    financialResult: expensesTotal
      ? money(D(totalsInc.incomeAfterCorrections).sub(expensesTotal))
      : null,
  };

  return {
    rows,
    totals,
    fot,
    positiveBalances: orgLevel ? money(facts.positiveBalances) : null,
    allocation,
  };
}

/** Разность наборов (live − снимок) по денежным ключам; null, если хотя бы одна сторона не определена. */
export function subtractFigures(a: PnlFigureSet, b: PnlFigureSet): PnlFigureSet {
  const out: Record<string, string | null> = {};
  for (const k of FIGURE_KEYS) {
    const x = a[k];
    const y = b[k];
    out[k] = x === null || y === null ? null : money(D(x).sub(D(y)));
  }
  return out as unknown as PnlFigureSet;
}

export function zeroFigures(like: PnlFigureSet): PnlFigureSet {
  const out: Record<string, string | null> = {};
  for (const k of FIGURE_KEYS) out[k] = like[k] === null ? null : '0.00';
  return out as unknown as PnlFigureSet;
}

/**
 * Три колонки (ТЗ 2.5.16): «На дату фиксации» — построено из снимка, «Итого с учётом корректировок» —
 * текущие данные, «Корректировки после фиксации» — разность. Строки сопоставляются по ключу.
 */
export function withFixationColumns(
  live: BuiltPnl,
  snapshot: BuiltPnl,
): {
  rows: (BuiltRow & { fixation: PnlFixationColumns })[];
  totals: PnlFixationColumns;
} {
  const snapByKey = new Map(snapshot.rows.map((r) => [r.key, r]));
  const liveByKey = new Map(live.rows.map((r) => [r.key, r]));
  const keys: BuiltRow[] = [...live.rows];
  for (const r of snapshot.rows) if (!liveByKey.has(r.key)) keys.push(r);
  const rows = keys.map((r) => {
    const l = liveByKey.get(r.key)?.figures;
    const s = snapByKey.get(r.key)?.figures;
    const base = (l ?? s) as PnlFigureSet;
    const total = l ?? zeroFigures(base);
    const atFixation = s ?? zeroFigures(base);
    return {
      ...r,
      figures: total,
      fixation: { atFixation, afterFixation: subtractFigures(total, atFixation), total },
    };
  });
  return {
    rows,
    totals: {
      atFixation: snapshot.totals,
      afterFixation: subtractFigures(live.totals, snapshot.totals),
      total: live.totals,
    },
  };
}
