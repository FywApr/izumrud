import type { CrmProvider } from '@izumrud/shared';

/**
 * Порт адаптера внешней CRM (ТЗ 2.4.4, 2.4.5; ADR B12). Адаптер не пишет в БД и не бросает исключений
 * наружу: любой исход — значение `CrmOutcome`. Классификация ошибок определяет политику повторов:
 * TRANSIENT — автоматический повтор с backoff, PERMANENT — только ручной повтор, NOT_CONNECTED —
 * интеграция не подключена (никогда не «отправлено»).
 */
export type CrmOutcome =
  | { outcome: 'SENT'; externalId: string | null }
  | { outcome: 'NOT_CONNECTED'; message: string }
  | {
      outcome: 'TRANSIENT_ERROR';
      error: string;
      retryAfterMs?: number;
      connectionFailure?: boolean;
    }
  | { outcome: 'PERMANENT_ERROR'; error: string; connectionFailure?: boolean };

/** Событие outbox в виде, передаваемом адаптеру. Без ИИН, контактов и медицинских данных. */
export interface CrmEventEnvelope {
  id: string;
  kind: string;
  dedupeKey: string;
  organizationId: string;
  entityType: string;
  entityId: string | null;
  childId: string | null;
  payload: Record<string, unknown>;
  /** Лид CRM, связанный с ребёнком (external_references); null — связи нет. */
  leadExternalId: string | null;
}

export interface CrmLead {
  externalId: string;
  name: string | null;
  contacts: { name: string | null; phones: string[] }[];
}

export type CrmLeadLookup =
  | { outcome: 'FOUND'; lead: CrmLead }
  | { outcome: 'NOT_FOUND' }
  | { outcome: 'NOT_CONNECTED'; message: string }
  | { outcome: 'ERROR'; error: string };

export interface CrmAdapter {
  /** null — адаптер-заглушка «не подключено». */
  readonly provider: CrmProvider | null;
  checkConnection(): Promise<CrmOutcome>;
  /** События учёта: запись, посещение, обратная связь тренера, первая продажа (ТЗ 2.4.4). */
  pushEvent(event: CrmEventEnvelope): Promise<CrmOutcome>;
  /** «Позвонить» (ТЗ 2.4.5): действие передаётся в CRM, собственной телефонии нет. */
  initiateCall(event: CrmEventEnvelope): Promise<CrmOutcome>;
  /** «Написать», «Поздравить», напоминание об оплате, запрос причины ухода — через каналы CRM. */
  sendMessage(event: CrmEventEnvelope, template: string): Promise<CrmOutcome>;
  /** Данные лида для записи на пробное — только показ, системой не сохраняются. */
  fetchLead(externalId: string): Promise<CrmLeadLookup>;
}

export const NOT_CONNECTED_MESSAGE = 'Интеграция не подключена';

const DOMAIN_KINDS = new Set(['TRIAL_BOOKED', 'TRIAL_ATTENDANCE', 'TRIAL_FEEDBACK', 'FIRST_SALE']);
const MESSAGE_KINDS = new Set([
  'MESSAGE',
  'CONGRATULATE',
  'PAYMENT_REMINDER',
  'LEAVE_REASON_SURVEY',
  'NPS_SURVEY',
]);

/** Маршрутизация события outbox к операции порта. Неизвестный вид — постоянная ошибка. */
export async function deliver(adapter: CrmAdapter, event: CrmEventEnvelope): Promise<CrmOutcome> {
  try {
    if (DOMAIN_KINDS.has(event.kind)) return await adapter.pushEvent(event);
    if (event.kind === 'CALL') return await adapter.initiateCall(event);
    if (MESSAGE_KINDS.has(event.kind)) return await adapter.sendMessage(event, event.kind);
    return { outcome: 'PERMANENT_ERROR', error: `Неизвестный вид события: ${event.kind}` };
  } catch (error) {
    // Адаптер не должен бросать; если бросил — считаем ошибку временной (сеть, баг клиента).
    return { outcome: 'TRANSIENT_ERROR', error: safeErrorText(error), connectionFailure: true };
  }
}

/** Текст ошибки без секретов: только сообщение, обрезанное; заголовки/токены сюда не попадают. */
export function safeErrorText(error: unknown, max = 500): string {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : 'Ошибка';
  return redactSecrets(raw).slice(0, max);
}

/** Маскирует похожие на токены последовательности (Bearer, длинные base64/hex). */
export function redactSecrets(text: string): string {
  return text
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer ***')
    .replace(/[A-Za-z0-9._~+/=-]{40,}/g, '***');
}
