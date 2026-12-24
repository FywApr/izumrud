import {
  BITRIX24_EVENT_ENTITY,
  BITRIX24_EVENT_TYPES,
  type Bitrix24EntityType,
  type Bitrix24EventType,
} from '@izumrud/shared';

export interface ParsedBitrix24Event {
  /** Имя события в верхнем регистре, как прислал портал. */
  eventName: string;
  /** Известное событие (иначе null — такое событие не обрабатывается). */
  eventType: Bitrix24EventType | null;
  entityType: Bitrix24EntityType | null;
  entityId: string | null;
  /** Метка времени события Битрикс24 (секунды), если есть. */
  ts: number | null;
  /** application_token из тела события (если портал прислал его так). */
  applicationToken: string | null;
}

const ENTITY_ID_RE = /^\d{1,18}$/;

function str(v: unknown): string | null {
  return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : null;
}

/**
 * Разбор тела исходящего вебхука Битрикс24 (`application/x-www-form-urlencoded`: `event`,
 * `data[FIELDS][ID]`, `ts`, `auth[application_token]` — после разбора qs это вложенные объекты; JSON тоже принимается).
 * Хранятся только идентификаторы; токен нигде не записывается.
 */
export function parseBitrix24Webhook(body: unknown): ParsedBitrix24Event {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const eventName = (str(b.event) ?? '').trim().toUpperCase().slice(0, 60);
  const eventType = (BITRIX24_EVENT_TYPES as readonly string[]).includes(eventName)
    ? (eventName as Bitrix24EventType)
    : null;
  const data = (b.data && typeof b.data === 'object' ? b.data : {}) as Record<string, unknown>;
  const fields = (data.FIELDS && typeof data.FIELDS === 'object' ? data.FIELDS : {}) as Record<
    string,
    unknown
  >;
  const id = str(fields.ID) ?? str(data.ID);
  const tsRaw = Number(str(b.ts));
  const auth = (b.auth && typeof b.auth === 'object' ? b.auth : {}) as Record<string, unknown>;
  return {
    eventName,
    eventType,
    entityType: eventType ? BITRIX24_EVENT_ENTITY[eventType] : null,
    entityId: id && ENTITY_ID_RE.test(id) ? id : null,
    ts: Number.isFinite(tsRaw) && tsRaw > 0 ? Math.floor(tsRaw) : null,
    applicationToken: str(auth.application_token),
  };
}

/** Тело без блока авторизации — для дайджеста (токен не должен влиять на ключ и не сохраняется). */
export function withoutAuth(body: unknown): unknown {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return body;
  const { auth: _auth, ...rest } = body as Record<string, unknown>;
  return rest;
}

/**
 * Ключ идемпотентности: провайдер + событие + ID сущности + метка времени события. Повторная доставка
 * того же события даёт тот же ключ (второй задачи и карточки не будет); следующее изменение сущности
 * приходит с новой меткой — это новое событие. Без `ts` метка заменяется дайджестом тела без авторизации.
 */
export function inboundEventKey(
  parsed: Pick<ParsedBitrix24Event, 'eventName' | 'entityId' | 'ts'>,
  body: unknown,
  digestOf: (v: unknown) => string,
): string {
  const version =
    parsed.ts !== null ? String(parsed.ts) : `d${digestOf(withoutAuth(body)).slice(0, 16)}`;
  return `BITRIX24:${parsed.eventName}:${parsed.entityId ?? '-'}:${version}`.slice(0, 200);
}

/** Событие слишком старое для приёма (защита от воспроизведения перехваченных запросов). */
export const BITRIX24_MAX_EVENT_AGE_SEC = 7 * 24 * 3600;
export const BITRIX24_MAX_EVENT_FUTURE_SEC = 3600;

export function isStaleTimestamp(ts: number | null, nowMs: number): boolean {
  if (ts === null) return false;
  const now = Math.floor(nowMs / 1000);
  return now - ts > BITRIX24_MAX_EVENT_AGE_SEC || ts - now > BITRIX24_MAX_EVENT_FUTURE_SEC;
}
