import {
  DISCOUNT_RULES,
  type DiscountBasisStatus,
  type DiscountBasisType,
  type DiscountField,
  type DiscountType,
  type UnavailableDiscount,
} from '@izumrud/shared';

/**
 * Чистые правила основания скидки (С1, С3, С4; Доработки 17.12.2026). Без БД: даты — строки YYYY-MM-DD.
 * Ставки не утверждены (Q-E3): процент вводит сотрудник, здесь ничего не подставляется.
 */
export interface BasisFacts {
  type: DiscountBasisType;
  percent: string | null;
  validFrom: string;
  validUntil: string | null;
  reason: string | null;
  archived: boolean;
}

/** Подтверждающий документ: действующий (ACTIVE) и срок (для удостоверения обязателен). */
export interface DocumentFacts {
  id: string;
  expiresAt: string | null;
  active: boolean;
}

const min = (a: string | null, b: string | null): string | null =>
  a === null ? b : b === null ? a : a < b ? a : b;

/** Лучшее удостоверение: действующие, с наибольшим сроком (продление — новое удостоверение). */
export function pickCertificate(docs: readonly DocumentFacts[]): DocumentFacts | null {
  const active = docs.filter((d) => d.active);
  if (active.length === 0) return null;
  return [...active].sort((a, b) => (b.expiresAt ?? '').localeCompare(a.expiresAt ?? ''))[0]!;
}

/** Эффективный срок: «Многодетная» — меньший из срока основания и срока удостоверения. */
export function effectiveUntil(basis: BasisFacts, doc: DocumentFacts | null): string | null {
  return basis.type === 'LARGE_FAMILY'
    ? min(basis.validUntil, doc?.expiresAt ?? null)
    : basis.validUntil;
}

export type Availability =
  | { ok: true; validUntil: string | null }
  | { ok: false; code: Exclude<UnavailableDiscount['code'], 'SPECIAL_FORBIDDEN'>; message: string };

const ru = (iso: string) => iso.split('-').reverse().join('.');

/** Можно ли предлагать/применять основание на дату `on` (дата начала услуги). */
export function availability(
  basis: BasisFacts,
  doc: DocumentFacts | null,
  on: string,
): Availability {
  if (basis.validFrom > on)
    return {
      ok: false,
      code: 'BASIS_NOT_STARTED',
      message: `Основание скидки действует с ${ru(basis.validFrom)}`,
    };
  if (basis.type === 'LARGE_FAMILY') {
    // С3: без загруженного удостоверения со сроком скидка не предлагается и не применяется.
    if (!doc || !doc.active || doc.expiresAt === null)
      return {
        ok: false,
        code: 'DOCUMENT_MISSING',
        message: 'Загрузите удостоверение многодетной семьи (со сроком действия) в «Документы»',
      };
    if (doc.expiresAt < on)
      return {
        ok: false,
        code: 'DOCUMENT_EXPIRED',
        message: `Удостоверение многодетной семьи просрочено (до ${ru(doc.expiresAt)}). Загрузите новое`,
      };
  }
  const until = effectiveUntil(basis, doc);
  if (until !== null && until < on)
    return {
      ok: false,
      code: 'BASIS_EXPIRED',
      message: `Срок основания скидки истёк ${ru(until)}`,
    };
  return { ok: true, validUntil: until };
}

/**
 * С3: текст ошибки, если для оформления «Многодетной» на дату `on` нет действующего удостоверения со сроком
 * (нет документа, нет срока, просрочено); null — удостоверение подходит.
 */
export function largeFamilyDocumentProblem(
  docs: readonly DocumentFacts[],
  on: string,
): string | null {
  const best = pickCertificate(docs);
  if (!best)
    return 'Скидка «Многодетная семья» применяется только при загруженном удостоверении многодетной семьи. Загрузите его в «Документы» ребёнка (с указанием срока действия)';
  if (best.expiresAt === null)
    return 'У удостоверения многодетной семьи не указан срок действия. Укажите срок в «Документах» ребёнка';
  if (best.expiresAt < on)
    return `Удостоверение многодетной семьи просрочено (до ${ru(best.expiresAt)}). Загрузите действующее удостоверение`;
  return null;
}

/** Состояние основания на сегодня для списка в профиле. */
export function basisStatus(
  basis: BasisFacts,
  doc: DocumentFacts | null,
  today: string,
): DiscountBasisStatus {
  if (basis.archived) return 'ARCHIVED';
  const a = availability(basis, doc, today);
  if (a.ok) return 'ACTIVE';
  return a.code === 'DOCUMENT_MISSING'
    ? 'DOCUMENT_MISSING'
    : a.code === 'DOCUMENT_EXPIRED'
      ? 'DOCUMENT_EXPIRED'
      : a.code === 'BASIS_NOT_STARTED'
        ? 'NOT_STARTED'
        : 'EXPIRED';
}

/** Поля формы скидки, которые профиль не заполнил (подсветка в форме оформления, С5). */
export function missingFields(input: {
  type: DiscountType;
  percent: string | null;
  validUntil: string | null;
  relativeChildId: string | null;
  reason: string | null;
}): DiscountField[] {
  const rule = DISCOUNT_RULES[input.type];
  const out: DiscountField[] = [];
  if (rule.requiresPercent && rule.fixedPercent === null && !input.percent) out.push('percent');
  if (rule.requiresValidUntil && !input.validUntil) out.push('validUntil');
  if (rule.requiresRelative && !input.relativeChildId) out.push('relativeChildId');
  if (rule.requiresReason && !input.reason?.trim()) out.push('reason');
  return out;
}

/** Дней до даты (целых), отрицательное — в прошлом. */
export function daysBetween(from: string, to: string): number {
  const f = Date.parse(`${from}T00:00:00Z`);
  const t = Date.parse(`${to}T00:00:00Z`);
  return Math.round((t - f) / 86_400_000);
}

/** Напоминание о сроке (С4): за столько дней до окончания. */
export const BASIS_EXPIRY_REMINDER_DAYS = 30;

/** Первое число следующего месяца относительно даты (YYYY-MM-DD). */
export function firstOfNextMonth(date: string): string {
  const [y, m] = date.split('-').map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
}

const MONTHS_GENITIVE = [
  'января',
  'февраля',
  'марта',
  'апреля',
  'мая',
  'июня',
  'июля',
  'августа',
  'сентября',
  'октября',
  'ноября',
  'декабря',
];

/** «января 2027» — месяц вступления снятия скидки для текста задачи. */
export function monthLabel(date: string): string {
  const [y, m] = date.split('-').map(Number) as [number, number];
  return `${MONTHS_GENITIVE[m - 1]} ${y}`;
}
