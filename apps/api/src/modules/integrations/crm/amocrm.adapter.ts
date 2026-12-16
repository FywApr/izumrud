import {
  safeErrorText,
  type CrmAdapter,
  type CrmEventEnvelope,
  type CrmLead,
  type CrmLeadLookup,
  type CrmOutcome,
} from './crm-adapter.js';
import { classifyHttpStatus } from './retry-policy.js';

/**
 * Каркас адаптера AmoCRM (REST API v4) — ТЗ 2.4.4, 2.4.5.
 *
 * НЕ ПРОВЕРЕНО С РЕАЛЬНЫМ АККАУНТОМ (Q-CRM-01): доступов нет. Реализация опирается на
 * документированные понятия API v4 (`/api/v4/account`, `/api/v4/leads/{id}/notes`, `/api/v4/tasks`,
 * `/api/v4/leads/{id}?with=contacts`, `/api/v4/contacts`) и покрыта только контрактными тестами на
 * подставном HTTP-клиенте. Реестр создаёт адаптер только при заданных и расшифрованных доступах;
 * без них используется NotConnectedCrmAdapter.
 *
 * Принятые допущения (до ответа заказчика, Q-CRM-01/02):
 *  - доступ — долгосрочный токен (Bearer); OAuth2-обмен/обновление токена не реализованы;
 *  - события учёта (2.4.4) — примечание (note) в связанном лиде; `request_id` = dedupe-ключ;
 *  - «Позвонить/Написать/Поздравить», напоминания и опросы (2.4.5) — задача «Связаться» по лиду
 *    (каналы чатов/Salesbot не настроены — нужны подключённые каналы заказчика);
 *  - без связанного лида событие не отправляется (постоянная ошибка, видна в журнале).
 */
export interface AmoCrmConfig {
  baseUrl: string;
  accessToken: string;
  timeoutMs?: number;
  /** Срок задачи «Связаться» от момента постановки, часов (настройка подключения). */
  taskDueHours?: number;
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

const BASE_URL_RE = /^https:\/\/[a-z0-9][a-z0-9-]{0,62}\.(amocrm\.ru|amocrm\.com|kommo\.com)$/;
/** Тип задачи AmoCRM «Связаться» (встроенный, id = 1). */
const TASK_TYPE_CONTACT = 1;

export function isValidAmoCrmBaseUrl(value: string): boolean {
  return BASE_URL_RE.test(value);
}

const KIND_TEXT: Record<string, string> = {
  TRIAL_BOOKED: 'IZUMRUD: запись на пробное занятие',
  TRIAL_ATTENDANCE: 'IZUMRUD: посещение пробного занятия',
  TRIAL_FEEDBACK: 'IZUMRUD: обратная связь тренера после пробного',
  FIRST_SALE: 'IZUMRUD: первая продажа',
  CALL: 'IZUMRUD: позвонить клиенту',
  MESSAGE: 'IZUMRUD: написать клиенту',
  CONGRATULATE: 'IZUMRUD: поздравить клиента',
  PAYMENT_REMINDER: 'IZUMRUD: напомнить об оплате',
  LEAVE_REASON_SURVEY: 'IZUMRUD: запросить причину ухода',
  NPS_SURVEY: 'IZUMRUD: опрос NPS (оценка 0–10 и комментарий)',
};

/** Текст для CRM: вид события и несекретные поля payload (без ИИН, контактов, меддокументов). */
export function describeEvent(event: CrmEventEnvelope): string {
  const title = KIND_TEXT[event.kind] ?? `IZUMRUD: ${event.kind}`;
  const allowed = [
    'date',
    'lessonDate',
    'attendanceStatus',
    'attempt',
    'version',
    'saleType',
    'soldAt',
    'comment',
    'recommendations',
  ];
  const details = allowed
    .filter((k) => event.payload[k] !== undefined && event.payload[k] !== null)
    .map((k) => `${k}: ${String(event.payload[k]).slice(0, 1000)}`);
  return [title, ...details, `ref: ${event.dedupeKey}`].join('\n');
}

export class AmoCrmAdapter implements CrmAdapter {
  readonly provider = 'AMOCRM' as const;
  private readonly timeoutMs: number;

  constructor(
    private readonly config: AmoCrmConfig,
    private readonly fetchImpl: FetchLike = (url, init) => fetch(url, init),
    private readonly now: () => Date = () => new Date(),
  ) {
    if (!isValidAmoCrmBaseUrl(config.baseUrl))
      throw new Error('Некорректный адрес аккаунта AmoCRM');
    if (!config.accessToken) throw new Error('Не задан токен AmoCRM');
    this.timeoutMs = config.timeoutMs ?? 10_000;
  }

  private async request(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
  ): Promise<{ kind: 'OK'; status: number; json: unknown } | { kind: 'ERR'; outcome: CrmOutcome }> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.config.baseUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.config.accessToken}`,
          Accept: 'application/json',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        redirect: 'manual',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      return {
        kind: 'ERR',
        outcome: {
          outcome: 'TRANSIENT_ERROR',
          error: `AmoCRM недоступна: ${safeErrorText(error)}`,
          connectionFailure: true,
        },
      };
    }
    const cls = classifyHttpStatus(response.status);
    if (cls === 'OK') {
      const json: unknown =
        response.status === 204 ? null : await response.json().catch(() => null);
      return { kind: 'OK', status: response.status, json };
    }
    const message = `AmoCRM ответила ${response.status}`;
    if (cls === 'TRANSIENT') {
      const retryAfter = Number(response.headers.get('retry-after'));
      return {
        kind: 'ERR',
        outcome: {
          outcome: 'TRANSIENT_ERROR',
          error: message,
          connectionFailure: response.status >= 500,
          ...(Number.isFinite(retryAfter) && retryAfter > 0
            ? { retryAfterMs: retryAfter * 1000 }
            : {}),
        },
      };
    }
    const hint =
      response.status === 401 || response.status === 403
        ? ' — доступ отклонён, проверьте токен'
        : response.status === 404
          ? ' — объект не найден'
          : '';
    return {
      kind: 'ERR',
      outcome: {
        outcome: 'PERMANENT_ERROR',
        error: `${message}${hint}`,
        connectionFailure: response.status === 401 || response.status === 403,
      },
    };
  }

  async checkConnection(): Promise<CrmOutcome> {
    const res = await this.request('GET', '/api/v4/account');
    if (res.kind === 'ERR') return res.outcome;
    const id = (res.json as { id?: unknown } | null)?.id;
    return { outcome: 'SENT', externalId: id === undefined || id === null ? null : String(id) };
  }

  private noLead(): CrmOutcome {
    return {
      outcome: 'PERMANENT_ERROR',
      error: 'Ребёнок не связан с лидом AmoCRM — событие не передано',
    };
  }

  async pushEvent(event: CrmEventEnvelope): Promise<CrmOutcome> {
    if (!event.leadExternalId) return this.noLead();
    const res = await this.request(
      'POST',
      `/api/v4/leads/${encodeURIComponent(event.leadExternalId)}/notes`,
      [
        {
          note_type: 'common',
          params: { text: describeEvent(event) },
          request_id: event.dedupeKey,
        },
      ],
    );
    if (res.kind === 'ERR') return res.outcome;
    return { outcome: 'SENT', externalId: embeddedId(res.json, 'notes') };
  }

  private async createTask(event: CrmEventEnvelope): Promise<CrmOutcome> {
    if (!event.leadExternalId) return this.noLead();
    const leadId = Number(event.leadExternalId);
    if (!Number.isSafeInteger(leadId))
      return { outcome: 'PERMANENT_ERROR', error: 'Некорректный идентификатор лида AmoCRM' };
    const due = Math.floor(
      (this.now().getTime() + (this.config.taskDueHours ?? 24) * 3_600_000) / 1000,
    );
    const res = await this.request('POST', '/api/v4/tasks', [
      {
        task_type_id: TASK_TYPE_CONTACT,
        text: describeEvent(event),
        complete_till: due,
        entity_id: leadId,
        entity_type: 'leads',
        request_id: event.dedupeKey,
      },
    ]);
    if (res.kind === 'ERR') return res.outcome;
    return { outcome: 'SENT', externalId: embeddedId(res.json, 'tasks') };
  }

  initiateCall(event: CrmEventEnvelope): Promise<CrmOutcome> {
    return this.createTask(event);
  }

  sendMessage(event: CrmEventEnvelope): Promise<CrmOutcome> {
    return this.createTask(event);
  }

  async fetchLead(externalId: string): Promise<CrmLeadLookup> {
    if (!/^\d{1,18}$/.test(externalId))
      return { outcome: 'ERROR', error: 'Некорректный идентификатор лида' };
    const res = await this.request('GET', `/api/v4/leads/${externalId}?with=contacts`);
    if (res.kind === 'ERR') {
      if (res.outcome.outcome === 'PERMANENT_ERROR' && /\b404\b/.test(res.outcome.error))
        return { outcome: 'NOT_FOUND' };
      const o = res.outcome;
      return {
        outcome: 'ERROR',
        error: 'error' in o ? o.error : 'message' in o ? o.message : 'Ошибка AmoCRM',
      };
    }
    if (res.status === 204 || !res.json) return { outcome: 'NOT_FOUND' };
    const lead = res.json as {
      id?: number;
      name?: string;
      _embedded?: { contacts?: { id?: number }[] };
    };
    const contactIds = (lead._embedded?.contacts ?? [])
      .map((c) => c.id)
      .filter((id): id is number => typeof id === 'number')
      .slice(0, 10);
    const result: CrmLead = { externalId, name: lead.name ?? null, contacts: [] };
    if (contactIds.length > 0) {
      const query = contactIds.map((id) => `filter[id][]=${id}`).join('&');
      const contacts = await this.request('GET', `/api/v4/contacts?${query}`);
      if (contacts.kind === 'OK') result.contacts = parseContacts(contacts.json);
    }
    return { outcome: 'FOUND', lead: result };
  }
}

function embeddedId(json: unknown, key: string): string | null {
  const list = (json as { _embedded?: Record<string, { id?: unknown }[]> } | null)?._embedded?.[
    key
  ];
  const id = list?.[0]?.id;
  return id === undefined || id === null ? null : String(id);
}

function parseContacts(json: unknown): CrmLead['contacts'] {
  const list =
    (
      json as {
        _embedded?: {
          contacts?: {
            name?: string;
            custom_fields_values?: { field_code?: string; values?: { value?: unknown }[] }[] | null;
          }[];
        };
      } | null
    )?._embedded?.contacts ?? [];
  return list.map((c) => ({
    name: c.name ?? null,
    phones: (c.custom_fields_values ?? [])
      .filter((f) => f.field_code === 'PHONE')
      .flatMap((f) => (f.values ?? []).map((v) => String(v.value ?? '')))
      .filter(Boolean)
      .slice(0, 5),
  }));
}

// ---------------------------------------------------------------------------
// Входящие webhooks AmoCRM (form-urlencoded: leads[add][0][id]=…, leads[status][0][id]=…)
// ---------------------------------------------------------------------------

export interface ParsedInboundEvent {
  externalEventId: string;
  eventType: string;
  leadExternalId: string | null;
}

const LEAD_ACTIONS = ['add', 'update', 'status', 'responsible', 'delete', 'restore'] as const;
const MAX_INBOUND_EVENTS = 100;

/** Разбор тела webhook AmoCRM. Сохраняются только идентификаторы, не персональные данные. */
export function parseAmoCrmWebhook(body: unknown): ParsedInboundEvent[] {
  if (!body || typeof body !== 'object') return [];
  const leads = (body as { leads?: unknown }).leads;
  if (!leads || typeof leads !== 'object') return [];
  const result: ParsedInboundEvent[] = [];
  for (const action of LEAD_ACTIONS) {
    const raw = (leads as Record<string, unknown>)[action];
    const items = Array.isArray(raw)
      ? raw
      : raw && typeof raw === 'object'
        ? Object.values(raw)
        : [];
    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const id = String(rec.id ?? '');
      if (!/^\d{1,18}$/.test(id)) continue;
      const version = String(rec.last_modified ?? rec.updated_at ?? rec.status_id ?? '').slice(
        0,
        40,
      );
      result.push({
        externalEventId: `lead.${action}:${id}:${version}`.slice(0, 200),
        eventType: `lead.${action}`,
        leadExternalId: id,
      });
      if (result.length >= MAX_INBOUND_EVENTS) return result;
    }
  }
  return result;
}
