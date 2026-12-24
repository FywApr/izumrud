import type {
  Bitrix24ChildStatus,
  Bitrix24EntityType,
  Bitrix24ReasonCode,
  Bitrix24Settings,
} from '@izumrud/shared';
import { isValidIin } from '../../children-parents/shared/iin.js';
import { normalizePhone, todayIso } from '../../children-parents/shared/normalize.js';
import { isRealDate } from '../../children-parents/shared/validation.js';

/** Сущность Битрикс24, полученная адаптером (поля как в ответе crm.*.get). Не сохраняется и не логируется. */
export interface Bitrix24Entity {
  entityType: Bitrix24EntityType;
  id: string;
  fields: Record<string, unknown>;
  /** Связанный контакт (поля — по префиксу `contact.`); null — контакта нет. */
  contact: Record<string, unknown> | null;
}

export interface MappedCard {
  child: {
    lastName: string;
    firstName: string;
    middleName: string | null;
    birthDate: string;
    iin: string | null;
    comment: string | null;
  };
  parent: { lastName: string; firstName: string; middleName: string | null; phone: string };
  branchId: string;
  status: Bitrix24ChildStatus;
}

export type MapResult =
  { ok: true; card: MappedCard } | { ok: false; code: Bitrix24ReasonCode; reason: string };

/** Телефон родителя — только +7XXXXXXXXXX (К1, доработки 17.12.2026; та же проверка, что при ручном создании). */
const KZ_PHONE = /^\+7\d{10}$/;
export const NO_PARENT_PHONE_REASON = 'Нет телефона родителя в формате +7';
const MIN_BIRTH_DATE = '1990-01-01';

export function readField(entity: Bitrix24Entity, code: string | null): unknown {
  if (!code) return undefined;
  if (code.startsWith('contact.')) return entity.contact?.[code.slice('contact.'.length)];
  return entity.fields[code];
}

/** Строковое значение поля: строка/число, либо первый непустой элемент мультиполя `[{VALUE}]`. */
export function scalarValue(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') return v.trim() === '' ? null : v.trim();
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (Array.isArray(v)) {
    for (const item of v) {
      const s = scalarValue(item);
      if (s) return s;
    }
    return null;
  }
  if (typeof v === 'object' && 'VALUE' in v) return scalarValue((v as { VALUE: unknown }).VALUE);
  return null;
}

/** Все значения мультиполя (например, несколько телефонов). */
export function listValues(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(scalarValue).filter((x): x is string => !!x);
  const s = scalarValue(v);
  return s ? [s] : [];
}

/** Первый телефон, пригодный как телефон родителя (+7XXXXXXXXXX после нормализации). */
export function pickKzPhone(v: unknown): string | null {
  for (const raw of listValues(v)) {
    const n = normalizePhone(raw);
    if (n && KZ_PHONE.test(n)) return n;
  }
  return null;
}

/** `YYYY-MM-DD…` (ISO Битрикс24), `DD.MM.YYYY` или `DD/MM/YYYY` → `YYYY-MM-DD`; иначе null. */
export function parseBitrixDate(raw: string | null): string | null {
  if (!raw) return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dmy = /^(\d{1,2})[./](\d{1,2})[./](\d{4})/.exec(raw);
  if (dmy) return `${dmy[3]}-${dmy[2]!.padStart(2, '0')}-${dmy[1]!.padStart(2, '0')}`;
  return null;
}

function splitFullName(
  full: string,
): { lastName: string; firstName: string; middleName: string | null } | null {
  const parts = full.trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return null;
  return {
    lastName: parts[0]!,
    firstName: parts[1]!,
    middleName: parts.length > 2 ? parts.slice(2).join(' ') : null,
  };
}

function personName(
  entity: Bitrix24Entity,
  codes: { full: string | null; last: string | null; first: string | null; middle?: string | null },
): { lastName: string; firstName: string; middleName: string | null } | null {
  const last = scalarValue(readField(entity, codes.last));
  const first = scalarValue(readField(entity, codes.first));
  if (last && first) {
    const middle = scalarValue(readField(entity, codes.middle ?? null));
    return { lastName: last, firstName: first, middleName: middle };
  }
  const full = scalarValue(readField(entity, codes.full));
  return full ? splitFullName(full) : null;
}

/**
 * Преобразование сущности Битрикс24 в данные карточки по настройкам соответствия. Чистая функция:
 * ни БД, ни сети. Любая неоднозначность — отказ с кодом причины (ручная проверка), а не догадка.
 * Принадлежность филиала организации проверяет вызывающий код.
 */
export function mapEntity(
  entity: Bitrix24Entity,
  settings: Bitrix24Settings,
  today = todayIso(),
): MapResult {
  const m = settings.mapping;
  const parentPhone = pickKzPhone(readField(entity, m.parentPhone));
  if (!parentPhone) return { ok: false, code: 'NO_PARENT_PHONE', reason: NO_PARENT_PHONE_REASON };

  const parent = personName(entity, {
    full: m.parentFullName,
    last: m.parentLastName,
    first: m.parentFirstName,
  });
  if (!parent)
    return {
      ok: false,
      code: 'NO_PARENT_NAME',
      reason: 'Нет фамилии и имени родителя в данных Битрикс24',
    };

  const child = personName(entity, {
    full: m.childFullName,
    last: m.childLastName,
    first: m.childFirstName,
    middle: m.childMiddleName,
  });
  if (!child)
    return {
      ok: false,
      code: 'NO_CHILD_NAME',
      reason: 'Нет фамилии и имени ребёнка в данных Битрикс24',
    };

  const birthRaw = scalarValue(readField(entity, m.childBirthDate));
  if (!birthRaw) return { ok: false, code: 'NO_BIRTH_DATE', reason: 'Нет даты рождения ребёнка' };
  const birthDate = parseBitrixDate(birthRaw);
  if (!birthDate || !isRealDate(birthDate) || birthDate > today || birthDate < MIN_BIRTH_DATE)
    return { ok: false, code: 'BAD_BIRTH_DATE', reason: 'Некорректная дата рождения ребёнка' };

  // ИИН необязателен (пробная карточка); указанный, но некорректный — не отбрасывается молча.
  const iinRaw = scalarValue(readField(entity, m.childIin));
  let iin: string | null = null;
  if (iinRaw) {
    const digits = iinRaw.replace(/\s+/g, '');
    if (!/^\d{12}$/.test(digits) || !isValidIin(digits))
      return { ok: false, code: 'BAD_IIN', reason: 'Некорректный ИИН ребёнка (проверьте вручную)' };
    iin = digits;
  }

  const branchValue = scalarValue(readField(entity, settings.branch.field));
  let branchId: string | null = null;
  if (branchValue) {
    const wanted = branchValue.toLowerCase();
    const hit = Object.entries(settings.branch.map).find(
      ([k]) => k.trim().toLowerCase() === wanted,
    );
    branchId = hit ? hit[1] : null;
  }
  branchId ??= settings.branch.defaultBranchId;
  if (!branchId)
    return {
      ok: false,
      code: 'NO_BRANCH',
      reason: 'Не удалось определить филиал по данным Битрикс24',
    };

  const comment = scalarValue(readField(entity, m.comment));
  return {
    ok: true,
    card: {
      child: { ...child, birthDate, iin, comment },
      parent: { ...parent, phone: parentPhone },
      branchId,
      status: settings.childDefaultStatus,
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Дедупликация (решение по уже найденным совпадениям)
// ---------------------------------------------------------------------------------------------

export interface DedupMatches {
  /** Ребёнок по сохранённой связи «сущность Битрикс24 → карточка». */
  linkedChildId: string | null;
  /** Ребёнок с тем же ИИН в организации. */
  iinChildId: string | null;
  /** Ребёнок того же родителя (по телефону) с теми же ФИО и датой рождения. */
  phoneNameChildId: string | null;
  /** Дети организации с теми же ФИО и датой рождения (без совпадения родителя). */
  nameBirthChildIds: string[];
}

export type DedupDecision =
  | { action: 'UPDATE'; childId: string; via: 'EXTERNAL_LINK' }
  | { action: 'LINK'; childId: string; via: 'IIN' | 'PARENT_PHONE_NAME' }
  | { action: 'REVIEW'; childId: string; via: 'NAME_BIRTHDATE' }
  | { action: 'CREATE' };

/**
 * Порядок поиска (Q-FB17-27, сводка Б2): сохранённая связь → ИИН → телефон родителя + ФИО/дата рождения.
 * Совпадение одних ФИО и даты рождения без родителя — «возможный дубль» (как при ручном создании):
 * автоматически не создаём и не объединяем, карточка уходит на ручную проверку.
 */
export function decideDedup(m: DedupMatches): DedupDecision {
  if (m.linkedChildId) return { action: 'UPDATE', childId: m.linkedChildId, via: 'EXTERNAL_LINK' };
  if (m.iinChildId) return { action: 'LINK', childId: m.iinChildId, via: 'IIN' };
  if (m.phoneNameChildId)
    return { action: 'LINK', childId: m.phoneNameChildId, via: 'PARENT_PHONE_NAME' };
  const first = m.nameBirthChildIds[0];
  if (first) return { action: 'REVIEW', childId: first, via: 'NAME_BIRTHDATE' };
  return { action: 'CREATE' };
}
