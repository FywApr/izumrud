/**
 * Чистые правила модуля «Зачисление и услуги» (без БД). Каждое правило ссылается на пункт ТЗ;
 * неоднозначности — в docs/open-questions.md (Q-B4…Q-B8, Q-E*).
 */
import {
  DISCOUNT_RULES,
  GROUP_CATEGORIES,
  RENEWAL_GAP_MONTHS,
  SALE_CLASSIFIED_CATEGORIES,
  VOUCHER_CATEGORIES,
  type DiscountInput,
  type PriceScope,
  type SaleType,
  type TariffCategory,
  type TrainingLevel,
} from '@izumrud/shared';
import { Prisma } from '../../../generated/prisma/client.js';

const Decimal = Prisma.Decimal;
type Decimal = Prisma.Decimal;

/** Ошибка бизнес-правила: сообщение показывается пользователю (400). */
export class RuleViolation extends Error {}

// ---------------------------------------------------------------------------
// Даты (YYYY-MM-DD, календарные)
// ---------------------------------------------------------------------------
function parts(date: string): [number, number, number] {
  return date.split('-').map(Number) as [number, number, number];
}
function fmt(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Прибавление календарных месяцев; 31.01 + 1 мес → 28/29.02 (последний день месяца). */
export function addMonths(date: string, months: number): string {
  const [y, m, d] = parts(date);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return fmt(target);
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = parts(date);
  return fmt(new Date(Date.UTC(y, m - 1, d + days)));
}

/** Плановая дата окончания абонемента: начало + N месяцев − 1 день (ТЗ 2.1.7 «Длительность»). */
export function plannedEndDate(startDate: string, durationMonths: number): string {
  return addDays(addMonths(startDate, durationMonths), -1);
}

// ---------------------------------------------------------------------------
// Версия цены (ТЗ 2.2.1)
// ---------------------------------------------------------------------------
export interface PriceVersionCandidate {
  id: string;
  amount: Decimal;
  surchargeAmount: Decimal | null;
  effectiveFrom: string;
  scope: PriceScope;
  city: string | null;
  branchIds: string[];
  createdAt: Date;
  /** Категория тренера версии цены (ТЗ 2.2.3); null — цена без категории. */
  coachCategoryId?: string | null;
}

/**
 * ТЗ 2.2.3: стоимость индивидуального/дополнительного занятия задаётся по категории тренера
 * внутри одного тарифа. Для такого тарифа применяются только версии категории тренера
 * (без подстановки «общей» цены — правило не утверждено); для остальных — версии без категории.
 */
export function versionsForCoachCategory<T extends PriceVersionCandidate>(
  versions: readonly T[],
  priceByCoachCategory: boolean,
  coachCategoryId: string | null,
): T[] {
  if (!priceByCoachCategory) return versions.filter((v) => !v.coachCategoryId);
  if (!coachCategoryId)
    throw new RuleViolation(
      'Цена тарифа зависит от категории тренера: у тренера не задана категория',
    );
  return versions.filter((v) => v.coachCategoryId === coachCategoryId);
}

const SCOPE_SPECIFICITY: Record<PriceScope, number> = { BRANCHES: 3, CITY: 2, NETWORK: 1 };

function appliesTo(
  version: PriceVersionCandidate,
  branch: { id: string; city: string | null },
): boolean {
  if (version.scope === 'NETWORK') return true;
  if (version.scope === 'CITY') return branch.city !== null && version.city === branch.city;
  return version.branchIds.includes(branch.id);
}

/**
 * Цена, действующая на дату оформления для филиала: из версий с датой начала ≤ даты выбирается
 * самая конкретная область (филиал → город → сеть), внутри неё — самая поздняя дата начала.
 * Порядок приоритета областей — ADR-020 / вопрос Q-E1.
 */
export function selectPriceVersion(
  versions: readonly PriceVersionCandidate[],
  branch: { id: string; city: string | null },
  date: string,
): PriceVersionCandidate | null {
  const applicable = versions.filter((v) => v.effectiveFrom <= date && appliesTo(v, branch));
  applicable.sort(
    (a, b) =>
      SCOPE_SPECIFICITY[b.scope] - SCOPE_SPECIFICITY[a.scope] ||
      b.effectiveFrom.localeCompare(a.effectiveFrom) ||
      b.createdAt.getTime() - a.createdAt.getTime(),
  );
  return applicable[0] ?? null;
}

/** Действует ли тариф на территории филиала (ТЗ 2.2.1: сеть / город / филиалы). */
export function tariffAvailableInBranch(
  tariff: { territory: PriceScope; territoryCity: string | null; branchIds: string[] },
  branch: { id: string; city: string | null },
): boolean {
  if (tariff.territory === 'NETWORK') return true;
  if (tariff.territory === 'CITY')
    return branch.city !== null && branch.city === tariff.territoryCity;
  return tariff.branchIds.includes(branch.id);
}

// ---------------------------------------------------------------------------
// Совместимость тарифа и группы, выбор дней (ТЗ 2.1.7, 2.1.19)
// ---------------------------------------------------------------------------
export interface TariffShape {
  category: TariffCategory;
  directionId: string | null;
  level: TrainingLevel | null;
  lessonsPerWeek: number | null;
  lessonDurationMinutes: number | null;
}

export interface SlotShape {
  id: string;
  dayOfWeek: number;
  startMinute: number;
  endMinute: number;
}

export interface GroupShape {
  directionId: string;
  level: TrainingLevel;
  /** Согласованные дополнительные уровни смешанной группы (ТЗ 2.1.19; Q-G1). */
  additionalLevels?: readonly TrainingLevel[];
  slots: readonly SlotShape[];
}

/** Уровни подготовки, которые принимает группа: основной + согласованные дополнительные. */
export function groupLevels(
  group: Pick<GroupShape, 'level' | 'additionalLevels'>,
): TrainingLevel[] {
  return [...new Set([group.level, ...(group.additionalLevels ?? [])])];
}

export function requiresGroup(category: TariffCategory): boolean {
  return GROUP_CATEGORIES.includes(category);
}

/**
 * ТЗ 2.1.19: тариф доступен группе, если совпадают направление, уровень подготовки и
 * длительность занятия, а занятий в неделю не больше, чем дней в расписании группы.
 * Возвращает причину несовместимости или null.
 */
export function groupIncompatibility(tariff: TariffShape, group: GroupShape): string | null {
  if (!requiresGroup(tariff.category)) return 'Тариф этой категории оформляется без группы';
  if (tariff.directionId && tariff.directionId !== group.directionId)
    return 'Направление тарифа не совпадает с направлением группы';
  // ТЗ 2.1.19 + пометка заказчика: дети начальной подготовки и спортивной группы иногда
  // занимаются вместе — допускаются только уровни, явно разрешённые группе.
  if (tariff.level && !groupLevels(group).includes(tariff.level))
    return 'Уровень подготовки тарифа не допускается в группе';
  const fitting = group.slots.filter(
    (s) =>
      tariff.lessonDurationMinutes === null ||
      s.endMinute - s.startMinute === tariff.lessonDurationMinutes,
  );
  if (fitting.length === 0) return 'В расписании группы нет занятий длительностью, как в тарифе';
  const days = new Set(fitting.map((s) => s.dayOfWeek)).size;
  if (tariff.lessonsPerWeek !== null && tariff.lessonsPerWeek > days)
    return `Тариф предусматривает ${tariff.lessonsPerWeek} занят. в неделю, а в расписании группы ${days}`;
  return null;
}

/** Ручное исключение подбора тарифов группы (ТЗ 2.1.19). */
export interface TariffOverrideShape {
  tariffId: string;
  mode: 'ALLOW' | 'EXCLUDE';
}

/**
 * Доступность тарифа группе с учётом ручных исключений (ТЗ 2.1.19):
 *  - EXCLUDE — тариф недоступен группе, даже если подходит автоматически;
 *  - ALLOW — снимает несовпадение направления и уровня подготовки, но не отменяет ограничения,
 *    от которых зависит оформление: категорию тарифа, длительность занятия и число занятий в неделю.
 * Оформленные услуги исключения не меняют — у них снимок условий.
 */
export function groupTariffAvailability(
  tariff: TariffShape & { id: string },
  group: GroupShape & { tariffOverrides?: readonly TariffOverrideShape[] },
): string | null {
  const override = group.tariffOverrides?.find((o) => o.tariffId === tariff.id);
  if (override?.mode === 'EXCLUDE') return 'Тариф исключён для группы вручную';
  const auto = groupIncompatibility(tariff, group);
  if (auto === null || override?.mode !== 'ALLOW') return auto;
  return groupIncompatibility({ ...tariff, directionId: null, level: null }, group);
}

/**
 * Проверка выбранных дней (ТЗ 2.1.7): только слоты расписания группы, разные дни, их число равно
 * количеству занятий в неделю по тарифу, длительность совпадает с тарифом.
 */
export function validateSelectedSlots(
  tariff: TariffShape,
  groupSlots: readonly SlotShape[],
  slotIds: readonly string[],
): SlotShape[] {
  if (!requiresGroup(tariff.category)) {
    if (slotIds.length > 0)
      throw new RuleViolation('Для тарифа без группы дни занятий согласуются отдельно');
    return [];
  }
  if (new Set(slotIds).size !== slotIds.length) throw new RuleViolation('Дни занятий повторяются');
  const byId = new Map(groupSlots.map((s) => [s.id, s]));
  const selected = slotIds.map((id) => {
    const slot = byId.get(id);
    if (!slot) throw new RuleViolation('Выбранный день отсутствует в расписании группы');
    return slot;
  });
  if (selected.length === 0) throw new RuleViolation('Выберите дни занятий из расписания группы');
  if (new Set(selected.map((s) => s.dayOfWeek)).size !== selected.length)
    throw new RuleViolation('Выберите разные дни недели');
  if (tariff.lessonsPerWeek !== null && selected.length !== tariff.lessonsPerWeek)
    throw new RuleViolation(
      `По тарифу ${tariff.lessonsPerWeek} занят. в неделю: выберите ровно столько дней`,
    );
  if (
    tariff.lessonDurationMinutes !== null &&
    selected.some((s) => s.endMinute - s.startMinute !== tariff.lessonDurationMinutes)
  )
    throw new RuleViolation('Длительность выбранного занятия не совпадает с тарифом');
  return selected.sort((a, b) => a.dayOfWeek - b.dayOfWeek);
}

// ---------------------------------------------------------------------------
// Классификация продажи (ТЗ 2.1.10)
// ---------------------------------------------------------------------------
export interface PreviousService {
  id: string;
  category: TariffCategory;
  status: 'ACTIVE' | 'ENDED';
  endedOn: string | null;
}

export interface SaleClassification {
  saleType: SaleType | null;
  previousServiceId: string | null;
  gapReferenceDate: string | null;
  attribution: 'SALES' | 'RENEWAL' | 'SALES_OR_RENEWAL' | null;
}

/**
 * «Первая продажа» — нет прошлого платного абонемента; «Продление» — разрыв от окончания
 * последнего абонемента/отчисления меньше 3 календарных месяцев; «Возврат клиента» — 3 месяца
 * и больше. Действующий абонемент даёт нулевой разрыв. Пробное и разовое не классифицируются.
 * Интерпретация «месяца» и точки отсчёта — Q-B5.
 */
export function classifySale(
  category: TariffCategory,
  startDate: string,
  previous: readonly PreviousService[],
): SaleClassification {
  if (!SALE_CLASSIFIED_CATEGORIES.includes(category))
    return { saleType: null, previousServiceId: null, gapReferenceDate: null, attribution: null };
  const paid = previous.filter((p) => SALE_CLASSIFIED_CATEGORIES.includes(p.category));
  if (paid.length === 0)
    return {
      saleType: 'FIRST_SALE',
      previousServiceId: null,
      gapReferenceDate: null,
      attribution: 'SALES',
    };
  let latest: { id: string; ref: string } | null = null;
  for (const p of paid) {
    const ref = p.status === 'ACTIVE' || !p.endedOn ? startDate : p.endedOn;
    if (!latest || ref > latest.ref) latest = { id: p.id, ref };
  }
  const reference = latest as { id: string; ref: string };
  const renewal = startDate < addMonths(reference.ref, RENEWAL_GAP_MONTHS);
  return {
    saleType: renewal ? 'RENEWAL' : 'RETURNING_CLIENT',
    previousServiceId: reference.id,
    gapReferenceDate: reference.ref,
    attribution: renewal ? 'RENEWAL' : 'SALES_OR_RENEWAL',
  };
}

// ---------------------------------------------------------------------------
// Скидки и стоимость (ТЗ 2.1.11, 2.1.13)
// ---------------------------------------------------------------------------
export interface ResolvedDiscount {
  type: DiscountInput['type'];
  percent: Decimal;
  validUntil: string | null;
  relativeChildId: string | null;
  reason: string | null;
}

export interface DiscountContext {
  category: TariffCategory;
  saleType: SaleType | null;
  durationMonths: number;
  startDate: string;
  canGrantSpecial: boolean;
}

const PERCENT_PATTERN = /^\d{1,3}(\.\d{1,2})?$/;

/**
 * Проверяет скидку по правилам ТЗ 2.1.11 и возвращает применяемые параметры.
 * Суммирование нескольких скидок не определено в ТЗ — допускается одна скидка (Q-E4).
 */
export function resolveDiscount(input: DiscountInput, ctx: DiscountContext): ResolvedDiscount {
  const rule = DISCOUNT_RULES[input.type];
  if (!rule) throw new RuleViolation('Неизвестный вид скидки');
  if (input.type !== 'NONE' && VOUCHER_CATEGORIES.includes(ctx.category))
    throw new RuleViolation('Скидки к ваучерным тарифам не применяются до решения Q-E6');
  if (rule.special && !ctx.canGrantSpecial)
    throw new RuleViolation('Индивидуальное спецусловие доступно только руководству');
  if (rule.firstSaleOnly && ctx.saleType !== 'FIRST_SALE')
    throw new RuleViolation('Скидка «Предоплата 3–6 месяцев» действует только для первой продажи');
  if (
    rule.durationMonths &&
    (ctx.durationMonths < rule.durationMonths.min || ctx.durationMonths > rule.durationMonths.max)
  )
    throw new RuleViolation(
      rule.durationMonths.min === rule.durationMonths.max
        ? `Скидка требует длительность ${rule.durationMonths.min} мес.`
        : `Скидка требует длительность ${rule.durationMonths.min}–${rule.durationMonths.max} мес.`,
    );

  let percent = new Decimal(0);
  if (rule.fixedPercent !== null) percent = new Decimal(rule.fixedPercent);
  else if (rule.requiresPercent) {
    const raw = input.percent?.trim() ?? '';
    if (!PERCENT_PATTERN.test(raw)) throw new RuleViolation('Укажите процент скидки');
    percent = new Decimal(raw);
    if (percent.lte(0) || percent.gt(100))
      throw new RuleViolation('Процент скидки — от 0,01 до 100');
  }

  let validUntil: string | null = null;
  if (rule.requiresValidUntil) {
    if (!input.validUntil) throw new RuleViolation('Укажите срок окончания скидки');
    if (input.validUntil < ctx.startDate)
      throw new RuleViolation('Срок окончания скидки раньше даты начала');
    validUntil = input.validUntil;
  } else if (rule.autoValidMonths !== null) {
    // ТЗ 2.1.11: акция автоматически истекает через 1 месяц (отсчёт от даты начала — Q-B6).
    validUntil = plannedEndDate(ctx.startDate, rule.autoValidMonths);
  }

  const reason = input.reason?.trim() || null;
  if (rule.requiresReason && !reason) throw new RuleViolation('Укажите причину скидки');
  if (rule.requiresRelative && !input.relativeChildId)
    throw new RuleViolation('Выберите родственника для семейной скидки');

  return {
    type: input.type,
    percent,
    validUntil,
    relativeChildId: rule.requiresRelative ? (input.relativeChildId ?? null) : null,
    reason: rule.requiresReason || input.type === 'NONE' ? reason : null,
  };
}

export interface PriceBreakdown {
  basePrice: Decimal;
  discountPercent: Decimal;
  discountAmount: Decimal;
  surchargeAmount: Decimal;
  finalPrice: Decimal;
  voucherFundingAmount: Decimal;
  parentAmount: Decimal;
}

/**
 * Стоимость периода: итог = база − скидка + доплата. Для ваучерных тарифов база — ваучерное
 * финансирование, доплата — оплата родителя; потоки хранятся раздельно (ТЗ 2.1.13).
 * Округление скидки — до тиына, половина вверх.
 */
export function computePrice(
  category: TariffCategory,
  basePrice: Decimal,
  surcharge: Decimal | null,
  discountPercent: Decimal,
): PriceBreakdown {
  if (category === 'VOUCHER_WITH_SURCHARGE' && surcharge === null)
    throw new RuleViolation('Для тарифа «Ваучер с доплатой» не задана сумма доплаты');
  const surchargeAmount =
    category === 'VOUCHER_WITH_SURCHARGE' ? (surcharge as Decimal) : new Decimal(0);
  const discountAmount = basePrice
    .mul(discountPercent)
    .div(100)
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const net = basePrice.sub(discountAmount);
  const voucher = VOUCHER_CATEGORIES.includes(category);
  return {
    basePrice,
    discountPercent,
    discountAmount,
    surchargeAmount,
    finalPrice: net.add(surchargeAmount),
    voucherFundingAmount: voucher ? net : new Decimal(0),
    parentAmount: voucher ? surchargeAmount : net,
  };
}

// ---------------------------------------------------------------------------
// Перевод: две части расчётного месяца (ТЗ 2.1.13)
// ---------------------------------------------------------------------------
export interface TransferSide {
  validFrom: string;
  monthlyPrice: Decimal;
  tariffName: string;
  lessonsPerWeek: number | null;
  lessonsPerMonth: number | null;
}

export interface TransferSplit {
  month: string;
  before: { from: string; to: string; monthlyPrice: Decimal; tariff: string } | null;
  after: { from: string; to: string; monthlyPrice: Decimal; tariff: string };
  /**
   * Нужна финансовая развязка: месяц делится, а стоимость или количество занятий различаются.
   * Правило ограничения итоговой суммы не утверждено (Q-E10: варианты A/B/C) — суммы частей не
   * рассчитываются и начисления не создаются.
   */
  financeDecisionRequired: boolean;
}

/** Последний день месяца даты. */
export function monthEnd(date: string): string {
  return addDays(addMonths(`${date.slice(0, 7)}-01`, 1), -1);
}

export function transferSplit(
  transferDate: string,
  before: TransferSide,
  after: TransferSide,
): TransferSplit {
  const monthStart = `${transferDate.slice(0, 7)}-01`;
  const end = monthEnd(transferDate);
  const hasBefore = transferDate > monthStart && before.validFrom < transferDate;
  const beforePart = hasBefore
    ? {
        from: before.validFrom > monthStart ? before.validFrom : monthStart,
        to: addDays(transferDate, -1),
        monthlyPrice: before.monthlyPrice,
        tariff: before.tariffName,
      }
    : null;
  const differs =
    !before.monthlyPrice.eq(after.monthlyPrice) ||
    before.lessonsPerWeek !== after.lessonsPerWeek ||
    before.lessonsPerMonth !== after.lessonsPerMonth;
  return {
    month: transferDate.slice(0, 7),
    before: beforePart,
    after: {
      from: transferDate,
      to: end,
      monthlyPrice: after.monthlyPrice,
      tariff: after.tariffName,
    },
    financeDecisionRequired: beforePart !== null && differs,
  };
}
