/**
 * Движок расчёта зарплаты (ТЗ 2.3.10–2.3.17; docs/employees-payroll-delta.md §5). Чистые функции без БД,
 * только Decimal (никаких float). Не утверждённые денежные правила не проводятся автоматически
 * (ADR-047): строка формируется с суммой 0 и статусом «правило не утверждено» либо с суммой NULL
 * (ставка не задана) и блокирует утверждение периода, пока не исправлена настройками или корректировкой.
 *
 * Реализовано по ТЗ / плану:
 *  - тренер (PERCENT_OF_PAYMENTS): база = фактически поступившая оплата, отнесённая тренеру (domain/attribution.ts),
 *    × ставка по виду занятий (персональная > по должности, версия месяца начисления); дельта-метод по ключу
 *    (распределение, тренер): к начислению сейчас = округл(атрибутировано × ставка) − уже учтено в утверждённых
 *    периодах; закрытые месяцы не пересчитываются (§5.5);
 *  - фикс (FIXED): оклад ± разовые ± налоги по утверждённым правилам (§5.7);
 *  - сдельная (PIECE_KPI): оклад + KPI (фонд × вес × min(факт/план, 1), domain/kpi.ts) + процентная премия +
 *    бонус за ваучерных детей (только при заданном параметре) ± разовые (§5.7).
 * Подготовлено без суммы (статус «правило не утверждено»): удержание за отозванную оплату (Q-PAY-05), замены
 * (Q-HR-04, Q-PAY-04), налоги без утверждённой версии (Q-PAY-06), KPI «возврат клиентов» и «выполнение задач» (Q-PAY-08).
 */
import {
  KPI_CODES,
  PAYROLL_BLOCKING_LINE_STATUSES,
  PAYROLL_LINE_BLOCK_LABELS,
  type KpiCode,
  type PayrollLineBlock,
  type PayrollLineStatus,
  type PayrollWarning,
} from '@izumrud/shared';
import { D, Decimal, ZERO, round2, sum } from '../../finance/domain/money.js';
import { previewMotivation, type EffectiveMotivation } from './motivation.js';

// ---------------------------------------------------------------------------
// Общие типы
// ---------------------------------------------------------------------------
export type CalcPayType = 'FIXED' | 'PIECE_KPI' | 'PERCENT_OF_PAYMENTS';

export interface CalcLine {
  /** Стабильный ключ строки между запусками (на него ссылаются корректировки). */
  key: string;
  block: PayrollLineBlock;
  label: string;
  /** null — сумма не определена; в итог не входит. */
  amount: Decimal | null;
  quantity?: Decimal | null;
  ratePercent?: Decimal | null;
  status: PayrollLineStatus;
  note?: string | null;
  basis?: Record<string, unknown>;
  sourceType?: string | null;
  sourceId?: string | null;
  /** Элементы базиса (трассировка оплата → тренер → заработок), принадлежащие строке. */
  items?: BasisOut[];
  sortOrder?: number;
}

export const isBlockingStatus = (s: PayrollLineStatus): boolean =>
  PAYROLL_BLOCKING_LINE_STATUSES.includes(s);

// ---------------------------------------------------------------------------
// Ставки и виды занятий
// ---------------------------------------------------------------------------
export type CoachBlock = 'MAIN_GROUPS' | 'INDIVIDUAL' | 'ADDITIONAL' | 'STAGING';

/**
 * Вид занятия для ставки по категории тарифа начисления. Сопоставление «категория → вид» очевидно из
 * названий (групповые/ваучерные → основные группы, индивидуальные, дополнительные, постановки);
 * пробные исключены атрибуцией (Q-PAY-05), категория SINGLE не сопоставлена — строка блокирует утверждение.
 */
export function coachBlockOfCategory(category: string): CoachBlock | null {
  switch (category) {
    case 'GROUP':
    case 'VOUCHER':
    case 'VOUCHER_WITH_SURCHARGE':
      return 'MAIN_GROUPS';
    case 'INDIVIDUAL':
      return 'INDIVIDUAL';
    case 'ADDITIONAL':
      return 'ADDITIONAL';
    case 'PROGRAM_STAGING':
      return 'STAGING';
    default:
      return null;
  }
}

export interface RateInfo {
  mode: 'PERCENT' | 'FIXED_AMOUNT';
  percent: Decimal | null;
  amount: Decimal | null;
  source: 'PERSONAL' | 'POSITION';
  versionId?: string;
}

// ---------------------------------------------------------------------------
// Тренер: базис и дельта-метод
// ---------------------------------------------------------------------------
export interface BasisInput {
  allocationId: string;
  coachId: string;
  chargeId: string;
  childId: string;
  block: CoachBlock | null;
  /** Первый день месяца начисления (`ГГГГ-ММ-01`). */
  chargePeriod: string;
  /** Атрибутировано тренеру по распределению на cutoff (0 — распределение отозвано/не действует). */
  attributed: Decimal;
  /** Σ (earned_amount + deferred_amount) по ключу в утверждённых периодах. */
  prior: Decimal;
  rate: RateInfo | null;
}

export interface BasisOut {
  allocationId: string | null;
  substitutionId: string | null;
  coachId: string | null;
  chargeId: string | null;
  childId: string | null;
  chargePeriod: string | null;
  attributedAmount: Decimal;
  ratePercent: Decimal | null;
  earnedTotal: Decimal;
  priorIncluded: Decimal;
  earnedAmount: Decimal;
  deferredAmount: Decimal;
  status: PayrollLineStatus;
  block: CoachBlock | null;
}

/**
 * Один элемент дельта-метода. Возвращает null, если нечего показывать (ничего не атрибутировано и не было учтено).
 *  - ставка не задана / способ ставки не поддержан → элемент без суммы (RATE_MISSING / RATE_MODE_UNSUPPORTED);
 *  - дельта > 0 → начисляется (поздняя оплата, оплата текущего месяца);
 *  - дельта < 0 (отзыв распределения после утверждения: перерасчёт, ручное перераспределение) → удержание
 *    в месяце проведения (earned < 0, статус OK); возврат денег из остатка счёта базу не меняет.
 */
export function computeBasisItem(input: BasisInput): BasisOut | null {
  const attributed = input.attributed;
  const prior = input.prior;
  if (attributed.isZero() && prior.isZero()) return null;
  const base = {
    allocationId: input.allocationId,
    substitutionId: null,
    coachId: input.coachId,
    chargeId: input.chargeId,
    childId: input.childId,
    chargePeriod: input.chargePeriod,
    attributedAmount: attributed,
    priorIncluded: prior,
    block: input.block,
  };
  const zeroOut = (status: PayrollLineStatus, rate: Decimal | null): BasisOut => ({
    ...base,
    ratePercent: rate,
    earnedTotal: ZERO,
    earnedAmount: ZERO,
    deferredAmount: ZERO,
    status,
  });
  if (attributed.gt(0)) {
    if (!input.block || !input.rate) return zeroOut('RATE_MISSING', null);
    if (input.rate.mode !== 'PERCENT' || !input.rate.percent)
      return zeroOut('RATE_MODE_UNSUPPORTED', null);
  }
  const percent = input.rate?.mode === 'PERCENT' ? input.rate.percent : null;
  // Полностью отозванное распределение: ставка не нужна, заработок нарастающим итогом = 0.
  const earnedTotal = attributed.isZero() ? ZERO : round2(attributed.mul(percent!).div(100));
  const delta = earnedTotal.sub(prior);
  if (delta.isZero() && !prior.isZero()) return null;
  // З1 (17.12.2026, решение тех. лида): отзыв/перерасчёт уменьшает базу в месяце проведения: отрицательная
  // дельта становится удержанием (earned < 0) в текущей открытой ведомости; утверждённые периоды не
  // переписываются. Ограничение «итог тренера не ниже 0» — `limitReversals` (остаток переносится).
  return {
    ...base,
    ratePercent: percent,
    earnedTotal,
    earnedAmount: delta,
    deferredAmount: ZERO,
    status: 'OK',
  };
}

/**
 * Итог базы тренера за месяц не опускается ниже 0 (Q-FB17-18, безопасное поведение): отрицательные элементы
 * применяются, пока хватает положительных; неприменённый остаток НЕ записывается в `earned/deferred`, поэтому
 * в следующем месяце дельта по тому же ключу снова будет отрицательной (перенос без отдельного механизма).
 * Детерминированно: порядок по (месяц начисления, распределение, тренер).
 */
export function limitReversals(outs: readonly BasisOut[]): {
  outs: BasisOut[];
  carried: Decimal;
} {
  let available = sum(
    outs.filter((o) => o.status === 'OK' && o.earnedAmount.gt(0)).map((o) => o.earnedAmount),
  );
  const order = (o: BasisOut) => `${o.chargePeriod}|${o.allocationId}|${o.coachId}`;
  const result = new Map<BasisOut, BasisOut | null>();
  let carried = ZERO;
  for (const o of [...outs].sort((a, b) => order(a).localeCompare(order(b)))) {
    if (!(o.status === 'OK' && o.earnedAmount.lt(0))) continue;
    const want = o.earnedAmount.neg();
    const applied = want.lte(available) ? want : available;
    available = available.sub(applied);
    carried = carried.add(want.sub(applied));
    if (applied.eq(want)) continue;
    result.set(o, applied.isZero() ? null : { ...o, earnedAmount: applied.neg() });
  }
  const out: BasisOut[] = [];
  for (const o of outs) {
    if (result.has(o)) {
      const r = result.get(o);
      if (r) out.push(r);
    } else out.push(o);
  }
  return { outs: out, carried };
}

const KIND_LABEL = (b: CoachBlock | null) => (b ? PAYROLL_LINE_BLOCK_LABELS[b] : 'Вид занятия');

/** Сгруппировать элементы базиса тренера в строки ведомости (месяца и прошлых периодов). */
export function buildCoachLines(month: string, outs: readonly BasisOut[]): CalcLine[] {
  const groups = new Map<string, { line: CalcLine; outs: BasisOut[] }>();
  const sorted = [...outs].sort((a, b) =>
    `${a.chargePeriod}|${a.allocationId}|${a.coachId}`.localeCompare(
      `${b.chargePeriod}|${b.allocationId}|${b.coachId}`,
    ),
  );
  for (const o of sorted) {
    const current = o.chargePeriod === month;
    const prefix = current ? 'BASE' : 'PRIOR';
    const kind = o.block ?? 'UNMAPPED';
    const deduction = o.status === 'OK' && o.earnedAmount.lt(0);
    const suffix = deduction
      ? ':DEDUCTION'
      : o.status === 'OK'
        ? ''
        : o.status === 'RULE_NOT_APPROVED'
          ? ':REVERSAL'
          : `:${o.status}`;
    const key = `${prefix}:${kind}${suffix}`;
    let g = groups.get(key);
    if (!g) {
      const block: PayrollLineBlock = current ? (o.block ?? 'MAIN_GROUPS') : 'PRIOR_PERIOD';
      const prefixLabel = current ? '' : 'Прошлые периоды: ';
      const label = deduction
        ? `${prefixLabel}${KIND_LABEL(o.block)}: удержание за возвраты и перерасчёты`
        : o.status === 'OK'
          ? `${prefixLabel}${KIND_LABEL(o.block)}`
          : o.status === 'RULE_NOT_APPROVED'
            ? `${prefixLabel}${KIND_LABEL(o.block)}: отозванная оплата (удержание не утверждено)`
            : o.status === 'RATE_MISSING'
              ? `${prefixLabel}${KIND_LABEL(o.block)}: ставка не задана`
              : `${prefixLabel}${KIND_LABEL(o.block)}: способ ставки не поддержан`;
      g = {
        line: {
          key,
          block,
          label,
          amount: o.status === 'OK' ? ZERO : o.status === 'RULE_NOT_APPROVED' ? ZERO : null,
          status: o.status,
          note:
            o.status === 'RULE_NOT_APPROVED'
              ? 'Оплата отозвана после утверждения периода: удержание с тренера не утверждено, сумма не удержана'
              : o.status === 'RATE_MISSING'
                ? o.block
                  ? 'Ставка для сотрудника и должности не задана: сумма не определена'
                  : 'Категория тарифа не сопоставлена с видом занятия: сумма не определена'
                : o.status === 'RATE_MODE_UNSUPPORTED'
                  ? 'Для оплаты от поступлений поддержана только процентная ставка'
                  : null,
          sourceType: 'ALLOCATION',
        },
        outs: [],
      };
      groups.set(key, g);
    }
    g.outs.push(o);
  }
  const lines: CalcLine[] = [];
  for (const { line, outs: items } of groups.values()) {
    const attributed = sum(items.map((i) => i.attributedAmount));
    const rates = new Set(items.map((i) => i.ratePercent?.toFixed(4) ?? 'null'));
    const earned = sum(items.map((i) => i.earnedAmount));
    const deferred = sum(items.map((i) => i.deferredAmount));
    lines.push({
      ...line,
      amount: line.status === 'OK' ? earned : line.amount,
      quantity: attributed,
      ratePercent: rates.size === 1 && !rates.has('null') ? items[0]!.ratePercent : null,
      basis: {
        attributed: attributed.toFixed(2),
        items: items.length,
        ...(line.status === 'RULE_NOT_APPROVED' ? { proposedAmount: deferred.toFixed(2) } : {}),
      },
      items,
    });
  }
  return lines;
}

export interface ExpectedRow {
  chargePeriod: string;
  /** Доля тренера в чистом начислении месяца. */
  expected: Decimal;
  /** Доля тренера в поступивших оплатах. */
  paid: Decimal;
  rate: RateInfo | null;
}

/**
 * «Долг учеников» тренера за месяц (ТЗ 2.3.16, колонка списка): Σ по начислениям месяца max(доля тренера в
 * начислении − доля тренера в поступивших оплатах, 0) на срез расчёта. Суммы родителей (до ставки),
 * по той же атрибуции B6, что и «Ожидаемо/Факт»; переплата по одному начислению долг по другому не гасит.
 */
export function computeStudentDebt(month: string, rows: readonly ExpectedRow[]): Decimal {
  let debt = ZERO;
  for (const r of rows) {
    if (r.chargePeriod !== month) continue;
    const d = r.expected.sub(r.paid);
    if (d.gt(0)) debt = debt.add(d);
  }
  return round2(debt);
}

/**
 * «Ожидаемо, если оплатят все» / «Факт» / «Разница» (ТЗ 2.3.10) по начислениям месяца: база — суммы родителей,
 * деньги — база × ставка (построчно, round2). Строки без процентной ставки в денежные итоги не входят.
 */
export function computeExpectedSummary(
  month: string,
  rows: readonly ExpectedRow[],
): {
  expectedIfAllPaid: Decimal;
  actualBasis: Decimal;
  difference: Decimal;
  skippedNoRate: number;
} {
  let expected = ZERO;
  let earned = ZERO;
  let basis = ZERO;
  let skipped = 0;
  for (const r of rows) {
    if (r.chargePeriod !== month) continue;
    basis = basis.add(r.paid);
    if (r.rate?.mode !== 'PERCENT' || !r.rate.percent) {
      skipped++;
      continue;
    }
    expected = expected.add(round2(r.expected.mul(r.rate.percent).div(100)));
    earned = earned.add(round2(r.paid.mul(r.rate.percent).div(100)));
  }
  return {
    expectedIfAllPaid: expected,
    actualBasis: basis,
    difference: expected.sub(earned),
    skippedNoRate: skipped,
  };
}

// ---------------------------------------------------------------------------
// Замены (ТЗ 2.3.5; Q-HR-04, Q-PAY-04)
// ---------------------------------------------------------------------------
export interface SubstitutionCalcInput {
  substitutionId: string;
  lessonId: string;
  /** Дата занятия `ГГГГ-ММ-DD`. */
  lessonDate: string;
  role: 'EARNED' | 'LOST';
  /** Ставка вида SUBSTITUTION замещающего; для заменяемого — та же (справочно). */
  rate: RateInfo | null;
  /** Другая сторона замены — тренер (id). */
  counterpartCoachId: string;
  coachId: string;
}

/**
 * Одна подтверждённая замена — одна строка у замещающего (EARNED) и одна справочная у заменяемого (LOST):
 * двойного учёта нет (на занятие — одна замена, частичный UNIQUE). Сумма — только если у замещающего есть
 * ставка SUBSTITUTION с фиксированной суммой за занятие; иначе 0 и «правило не утверждено» (Q-HR-04).
 * У заменяемого строка всегда 0: удержание не утверждено (Q-PAY-04); справочно — сумма замещающему.
 */
export function buildSubstitutionLine(
  month: string,
  input: SubstitutionCalcInput,
  referenceAmount: Decimal | null,
): CalcLine {
  const earned = input.role === 'EARNED';
  const fixed =
    input.rate?.mode === 'FIXED_AMOUNT' && input.rate.amount ? round2(input.rate.amount) : null;
  const priorMonth = input.lessonDate.slice(0, 7) !== month.slice(0, 7);
  const label = `${earned ? 'Замена' : 'Занятие заменено'} ${input.lessonDate}${
    priorMonth ? ' (прошлый период)' : ''
  }`;
  const amount = earned && fixed ? fixed : ZERO;
  const status: PayrollLineStatus = earned && fixed ? 'OK' : 'RULE_NOT_APPROVED';
  const item: BasisOut = {
    allocationId: null,
    substitutionId: input.substitutionId,
    coachId: input.coachId,
    chargeId: null,
    childId: null,
    chargePeriod: null,
    attributedAmount: ZERO,
    ratePercent: null,
    earnedTotal: amount,
    priorIncluded: ZERO,
    earnedAmount: amount,
    deferredAmount: ZERO,
    status,
    block: null,
  };
  return {
    key: `SUBST:${input.role}:${input.substitutionId}`,
    block: earned ? 'SUBSTITUTION_EARNED' : 'SUBSTITUTION_LOST',
    label,
    amount,
    quantity: D(1),
    status,
    note:
      status === 'OK'
        ? null
        : earned
          ? 'Правило оплаты замены не утверждено: у замещающего нет ставки «Замены» с суммой за занятие'
          : 'Удержание у заменяемого тренера не утверждено: сумма не удерживается',
    basis: {
      substitutionId: input.substitutionId,
      lessonId: input.lessonId,
      lessonDate: input.lessonDate,
      counterpartCoachId: input.counterpartCoachId,
      ...(referenceAmount ? { referenceAmount: referenceAmount.toFixed(2) } : {}),
    },
    sourceType: 'SUBSTITUTION',
    sourceId: input.substitutionId,
    items: [item],
  };
}

// ---------------------------------------------------------------------------
// Фикс и сдельная (KPI)
// ---------------------------------------------------------------------------
export function buildFixedLines(baseSalary: Decimal | null): CalcLine[] {
  if (baseSalary === null)
    return [
      {
        key: 'SALARY',
        block: 'SALARY',
        label: PAYROLL_LINE_BLOCK_LABELS.SALARY,
        amount: null,
        status: 'SALARY_MISSING',
        note: 'В условиях оплаты не задан оклад: сумма не определена',
      },
    ];
  return [
    {
      key: 'SALARY',
      block: 'SALARY',
      label: PAYROLL_LINE_BLOCK_LABELS.SALARY,
      amount: round2(baseSalary),
      status: 'OK',
      note: null,
      basis: { baseSalary: round2(baseSalary).toFixed(2) },
    },
  ];
}

export type KpiFactState = 'OK' | 'NO_DATA' | 'METHOD_NOT_APPROVED';
export interface PieceKpiInput {
  motivation: EffectiveMotivation;
  kpi: Record<KpiCode, { fact: Decimal; state: KpiFactState }>;
  /** Оплаты за основные услуги по базе администратора за период, минус возвраты (раздельно). */
  mainServicePayments: Decimal;
  refunds: Decimal;
  voucherChildren: number;
}

/**
 * Сдельная оплата администратора (ТЗ 2.3.13, 2.3.15): оклад + KPI + процентная премия + бонус за ваучерных детей.
 * Формулы — `previewMotivation` (одна реализация с предпросмотром B5). KPI без утверждённой методики или без данных
 * — премия 0 с пометкой; нулевой план — показатель не участвует. Веса не перераспределяются (Q-PAY-08).
 */
export function buildPieceKpiLines(input: PieceKpiInput): CalcLine[] {
  const facts: Partial<Record<KpiCode, Decimal>> = {};
  for (const code of KPI_CODES)
    facts[code] = input.kpi[code].state === 'OK' ? input.kpi[code].fact : ZERO;
  const preview = previewMotivation(input.motivation, {
    kpiFacts: facts,
    mainServicePayments: input.mainServicePayments,
    refunds: input.refunds,
    voucherChildren: input.voucherChildren,
  });
  const lines: CalcLine[] = [
    {
      key: 'SALARY',
      block: 'SALARY',
      label: PAYROLL_LINE_BLOCK_LABELS.SALARY,
      amount: preview.salary,
      status: 'OK',
      basis: { baseSalary: preview.salary.toFixed(2) },
    },
  ];
  for (const c of preview.kpi) {
    if (c.status === 'EXCLUDED_DISABLED') continue;
    const state = input.kpi[c.kpi].state;
    const status: PayrollLineStatus =
      c.status === 'EXCLUDED_ZERO_PLAN'
        ? 'EXCLUDED'
        : state === 'METHOD_NOT_APPROVED'
          ? 'METHOD_NOT_APPROVED'
          : state === 'NO_DATA'
            ? 'NO_DATA'
            : 'OK';
    lines.push({
      key: `KPI:${c.kpi}`,
      block: 'KPI_BONUS',
      label: `Премия KPI: ${c.kpi}`,
      amount: status === 'OK' ? c.bonus : ZERO,
      status,
      note:
        status === 'METHOD_NOT_APPROVED'
          ? 'Методика показателя не утверждена: премия 0'
          : status === 'NO_DATA'
            ? 'Нет данных для показателя: премия 0'
            : status === 'EXCLUDED'
              ? 'Плановое значение равно 0: показатель не участвует (ТЗ 2.3.13)'
              : null,
      basis: {
        kpi: c.kpi,
        plan: c.plan.toFixed(4),
        fact: c.fact.toFixed(4),
        weightPercent: c.weightPercent.toFixed(2),
        fund: c.fund.toFixed(2),
        achievement: c.achievement ? c.achievement.toFixed(6) : null,
        factState: state,
      },
    });
  }
  if (input.motivation.percentBonusRate.gt(0)) {
    lines.push({
      key: 'PERCENT_BONUS',
      block: 'PERCENT_BONUS',
      label: PAYROLL_LINE_BLOCK_LABELS.PERCENT_BONUS,
      amount: preview.percentBonus.bonus,
      ratePercent: preview.percentBonus.rate,
      status: 'OK',
      note: 'База: оплаты за основные услуги по закреплённой базе минус возвраты (трактовка требует решения руководства)',
      basis: {
        base: preview.percentBonus.base.toFixed(2),
        payments: input.mainServicePayments.toFixed(2),
        refunds: input.refunds.toFixed(2),
      },
    });
  }
  if (input.motivation.voucherChildBonus.gt(0)) {
    lines.push({
      key: 'VOUCHER_BONUS',
      block: 'VOUCHER_BONUS',
      label: PAYROLL_LINE_BLOCK_LABELS.VOUCHER_BONUS,
      amount: preview.voucherBonus.bonus,
      quantity: D(preview.voucherBonus.children),
      status: 'OK',
      note: 'Параметр задан в настройках; определение «ваучерный ребёнок» и трактовка суммы требуют решения руководства',
      basis: {
        perChild: preview.voucherBonus.perChild.toFixed(2),
        children: preview.voucherBonus.children,
      },
    });
  }
  return lines;
}

// ---------------------------------------------------------------------------
// Разовые доплаты и удержания (ТЗ 2.3.11)
// ---------------------------------------------------------------------------
export interface OneOffCalcInput {
  id: string;
  kind: 'BONUS' | 'DEDUCTION';
  amount: Decimal;
  reason: string;
  itemTypeName: string | null;
  /** Тип справочника утверждён (или тип не указан). */
  approved: boolean;
}

export function buildOneOffLine(input: OneOffCalcInput): CalcLine {
  const bonus = input.kind === 'BONUS';
  const base = input.itemTypeName ?? (bonus ? 'Разовая доплата' : 'Разовое удержание');
  return {
    key: `ONEOFF:${input.id}`,
    block: bonus ? 'EXTRA_PAY' : 'DEDUCTION',
    label: base,
    amount: input.approved ? (bonus ? input.amount : input.amount.neg()) : ZERO,
    status: input.approved ? 'OK' : 'RULE_NOT_APPROVED',
    note: input.approved ? null : 'Тип доплаты/удержания не утверждён: сумма не применена',
    basis: { reason: input.reason, enteredAmount: input.amount.toFixed(2) },
    sourceType: 'ONE_OFF',
    sourceId: input.id,
  };
}

// ---------------------------------------------------------------------------
// Налоги (ТЗ 2.3.11, 2.3.15; Q-PAY-05, Q-PAY-06)
// ---------------------------------------------------------------------------
export interface TaxRuleCalcInput {
  ruleId: string;
  name: string;
  /** Версия, действующая в месяце; null — нет версии. */
  versionId: string | null;
  approved: boolean;
  baseRef: 'SALARY' | 'SALARY_FOR_TAX' | 'TOTAL_ACCRUED';
  valueMode: 'NONE' | 'FIXED' | 'PERCENT';
  amount: Decimal | null;
  percent: Decimal | null;
  payer: 'EMPLOYEE' | 'EMPLOYER';
}

export interface TaxContext {
  salary: Decimal;
  totalAccrued: Decimal;
  /** «Оклад к вычету» сотрудника (ТЗ 2.3.15): фикс или процент от общей суммы. */
  salaryForTax: { mode: 'NONE' | 'FIXED' | 'PERCENT'; value: Decimal | null };
}

/** Налог только по утверждённой версии правила; иначе — строка 0 «правило не утверждено». */
export function buildTaxLines(rules: readonly TaxRuleCalcInput[], ctx: TaxContext): CalcLine[] {
  const lines: CalcLine[] = [];
  for (const r of [...rules].sort((a, b) => a.ruleId.localeCompare(b.ruleId))) {
    const key = `TAX:${r.payer}:${r.ruleId}`;
    const common = {
      key,
      block: 'TAX' as const,
      label: `Налог по утверждённому правилу: ${r.name}`,
      sourceType: 'TAX_RULE',
      sourceId: r.ruleId,
    };
    if (!r.approved || !r.versionId) {
      lines.push({
        ...common,
        label: `Налог: ${r.name}`,
        amount: ZERO,
        status: 'RULE_NOT_APPROVED',
        note: 'Правило расчёта налога не утверждено: налог не начислен',
        basis: { payer: r.payer },
      });
      continue;
    }
    let base: Decimal | null;
    if (r.baseRef === 'SALARY') base = ctx.salary;
    else if (r.baseRef === 'TOTAL_ACCRUED') base = ctx.totalAccrued;
    else if (ctx.salaryForTax.mode === 'FIXED') base = ctx.salaryForTax.value;
    else if (ctx.salaryForTax.mode === 'PERCENT' && ctx.salaryForTax.value)
      base = round2(ctx.totalAccrued.mul(ctx.salaryForTax.value).div(100));
    else base = null;
    if (base === null) {
      lines.push({
        ...common,
        amount: ZERO,
        status: 'NO_DATA',
        note: 'Не задан «оклад к вычету» сотрудника: база налога не определена, налог 0',
        basis: { payer: r.payer, baseRef: r.baseRef, versionId: r.versionId },
      });
      continue;
    }
    if (base.lt(0)) base = ZERO;
    let amount = ZERO;
    if (r.valueMode === 'PERCENT' && r.percent) amount = round2(base.mul(r.percent).div(100));
    else if (r.valueMode === 'FIXED' && r.amount) amount = round2(r.amount);
    lines.push({
      ...common,
      amount,
      ratePercent: r.valueMode === 'PERCENT' ? r.percent : null,
      status: 'OK',
      note:
        r.payer === 'EMPLOYER'
          ? 'Отчисление за счёт работодателя: показано, из выплаты не вычитается'
          : 'Формула налога — по утверждённому правилу; применимость к должностям не определена',
      basis: {
        payer: r.payer,
        baseRef: r.baseRef,
        base: base.toFixed(2),
        versionId: r.versionId,
        valueMode: r.valueMode,
      },
    });
  }
  return lines;
}

// ---------------------------------------------------------------------------
// Корректировки (ТЗ 2.3.13)
// ---------------------------------------------------------------------------
export interface AdjustmentCalcInput {
  id: string;
  lineKey: string;
  sourceMonth: string;
  targetMonth: string;
  oldValue: Decimal;
  newValue: Decimal;
  delta: Decimal;
  reason: string;
}

export function buildCorrectionLine(a: AdjustmentCalcInput): CalcLine {
  return {
    key: `CORR:${a.id}`,
    block: 'CORRECTION',
    label: `Корректировка: ${a.lineKey}`,
    amount: a.delta,
    status: 'OK',
    note: a.sourceMonth !== a.targetMonth ? `Исходный период: ${a.sourceMonth.slice(0, 7)}` : null,
    basis: {
      lineKey: a.lineKey,
      oldValue: a.oldValue.toFixed(2),
      newValue: a.newValue.toFixed(2),
      sourceMonth: a.sourceMonth,
      reason: a.reason,
    },
    sourceType: 'ADJUSTMENT',
    sourceId: a.id,
  };
}

// ---------------------------------------------------------------------------
// Сборка ведомости
// ---------------------------------------------------------------------------
export interface StatementInput {
  month: string;
  employeeId: string;
  payType: CalcPayType | null;
  /** Строки типа оплаты (оклад / база тренера / KPI). */
  payLines: CalcLine[];
  substitutionLines: CalcLine[];
  oneOffs: CalcLine[];
  adjustments: AdjustmentCalcInput[];
  taxRules: TaxRuleCalcInput[];
  salaryForTax: TaxContext['salaryForTax'];
}

export interface StatementResult {
  lines: CalcLine[];
  accrued: Decimal;
  taxes: Decimal;
  net: Decimal;
  unresolvedCount: number;
  warnings: PayrollWarning[];
}

const isEmployeeTax = (l: CalcLine) => l.block === 'TAX' && l.basis?.payer !== 'EMPLOYER';

export function assembleStatement(input: StatementInput): StatementResult {
  const warnings: PayrollWarning[] = [];
  let lines: CalcLine[] = [];
  if (input.payType === null) {
    lines.push({
      key: 'NO_PAY_TERMS',
      block: 'SALARY',
      label: 'Условия оплаты',
      amount: null,
      status: 'NO_PAY_TERMS',
      note: 'На месяц у сотрудника нет условий оплаты, но есть данные для расчёта: сумма не определена',
    });
  } else lines.push(...input.payLines);
  lines.push(...input.substitutionLines, ...input.oneOffs);

  // Корректировки месяца: связь по ключу строки.
  const correctedKeys = new Set<string>();
  const sameMonth = new Map<string, AdjustmentCalcInput[]>();
  for (const a of [...input.adjustments].sort((x, y) => x.id.localeCompare(y.id))) {
    lines.push(buildCorrectionLine(a));
    correctedKeys.add(a.lineKey);
    if (a.sourceMonth === input.month) {
      const list = sameMonth.get(a.lineKey) ?? [];
      list.push(a);
      sameMonth.set(a.lineKey, list);
    }
  }
  const byKey = new Map(lines.map((l) => [l.key, l]));
  for (const l of lines) {
    if (isBlockingStatus(l.status) && correctedKeys.has(l.key)) l.status = 'CORRECTED';
  }
  // Корректировка того же месяца относится к строке, которая обязана существовать и не измениться.
  for (const [key, list] of sameMonth) {
    const line = byKey.get(key);
    const first = list[0]!;
    if (!line) {
      warnings.push({
        code: 'CORRECTION_ORPHAN',
        severity: 'BLOCKING',
        employeeId: input.employeeId,
        message: `Корректировка относится к строке «${key}», которой больше нет в расчёте: отмените её встречной корректировкой`,
        params: { lineKey: key },
      });
    } else if ((line.amount ?? ZERO).comparedTo(first.oldValue) !== 0) {
      warnings.push({
        code: 'CORRECTION_STALE',
        severity: 'BLOCKING',
        employeeId: input.employeeId,
        // Суммы — только в params: без payroll.read они не возвращаются (security review M3).
        message: `Строка «${key}» изменилась после корректировки: отмените корректировку встречной`,
        params: {
          lineKey: key,
          oldValue: first.oldValue.toFixed(2),
          newValue: (line.amount ?? ZERO).toFixed(2),
        },
      });
    }
  }

  const accruedBeforeTax = sum(lines.filter((l) => l.block !== 'TAX').map((l) => l.amount));
  const salary = sum(lines.filter((l) => l.block === 'SALARY').map((l) => l.amount));
  const taxLines = buildTaxLines(input.taxRules, {
    salary,
    totalAccrued: accruedBeforeTax,
    salaryForTax: input.salaryForTax,
  });
  lines.push(...taxLines);
  lines = lines.map((l, i) => ({ ...l, sortOrder: i }));

  const taxes = sum(lines.filter(isEmployeeTax).map((l) => l.amount));
  const unresolved =
    lines.filter((l) => isBlockingStatus(l.status)).length +
    warnings.filter((w) => w.severity === 'BLOCKING').length;
  return {
    lines,
    accrued: accruedBeforeTax,
    taxes,
    net: accruedBeforeTax.sub(taxes),
    unresolvedCount: unresolved,
    warnings,
  };
}

/** Денежная строка Decimal → строка с 2 знаками; null остаётся null. */
export const moneyOrNull = (v: Decimal | null | undefined): string | null =>
  v === null || v === undefined ? null : round2(v).toFixed(2);
