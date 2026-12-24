import type { Bitrix24EntityType } from '@izumrud/shared';
import { describeEvent } from '../crm/amocrm.adapter.js';
import {
  safeErrorText,
  type CrmAdapter,
  type CrmEventEnvelope,
  type CrmLead,
  type CrmLeadLookup,
  type CrmOutcome,
} from '../crm/crm-adapter.js';
import { classifyHttpStatus } from '../crm/retry-policy.js';
import { listValues, type Bitrix24Entity } from './bitrix24.mapping.js';
import { guardedFetch } from './bitrix24.net.js';

/**
 * Адаптер Битрикс24 (REST через входящий вебхук портала) — Б1/Б2, Q-FB17-27.
 *
 * НЕ ПРОВЕРЕН С РЕАЛЬНЫМ ПОРТАЛОМ: доступов нет. Реализация опирается на документированные методы REST
 * (`profile`, `crm.lead.get`, `crm.deal.get`, `crm.contact.get`, `crm.timeline.comment.add`, `tasks.task.add`) и
 * покрыта контрактными тестами на подставном HTTP-клиенте. Реестр создаёт адаптер только при заданном
 * и расшифрованном REST-вебхуке; иначе используется NotConnectedCrmAdapter.
 *
 * Допущения (до ответа заказчика): доступ — входящий вебхук вида `https://<портал>/rest/<userId>/<код>/`
 * (OAuth-приложение не реализовано); события учёта — комментарий в таймлайне связанной сущности;
 * «Позвонить/Написать/…» — задача ответственному (`tasks.task.add`, привязка к CRM-сущности).
 */
export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/** Результат получения сущности (контракт порта обработки входящих событий). */
export type Bitrix24FetchResult =
  | { outcome: 'FOUND'; entity: Bitrix24Entity }
  | { outcome: 'NOT_FOUND' }
  | { outcome: 'NOT_CONNECTED'; message: string }
  | { outcome: 'TRANSIENT_ERROR'; error: string; connectionFailure?: boolean }
  | { outcome: 'PERMANENT_ERROR'; error: string; connectionFailure?: boolean };

/** Порт, который нужен обработчику входящих событий (в тестах подменяется подставным объектом). */
export interface Bitrix24Port {
  fetchEntity(entityType: Bitrix24EntityType, id: string): Promise<Bitrix24FetchResult>;
}

export function isBitrix24Port(adapter: unknown): adapter is Bitrix24Port {
  return !!adapter && typeof (adapter as Bitrix24Port).fetchEntity === 'function';
}

/** `https://<портал>.bitrix24.<tld>/rest/<числовой id>/<код вебхука>/` — без логина, порта и параметров. */
/** Официальные зоны Битрикс24 (облако). Любая другая зона (и произвольный домен) отклоняется. */
export const BITRIX24_ZONES = [
  'kz',
  'ru',
  'com',
  'by',
  'ua',
  'de',
  'eu',
  'es',
  'fr',
  'it',
  'pl',
  'uk',
  'in',
  'com.br',
  'co',
  'jp',
  'cn',
  'id',
  'vn',
  'tr',
] as const;
const ZONE_ALTERNATION = [...BITRIX24_ZONES]
  .sort((a, b) => b.length - a.length)
  .map((z) => z.replace('.', '\\.'))
  .join('|');
const REST_URL_RE = new RegExp(
  `^https://[a-z0-9][a-z0-9-]{0,62}(\\.[a-z0-9][a-z0-9-]{0,62})*\\.bitrix24\\.(${ZONE_ALTERNATION})/rest/\\d{1,10}/[A-Za-z0-9]{8,64}/$`,
);

export function isValidBitrix24RestUrl(value: string): boolean {
  return REST_URL_RE.test(value);
}

/** Адрес портала (без секретной части): https://portal.bitrix24.kz */
export function portalOrigin(restUrl: string): string {
  return new URL(restUrl).origin;
}

const ENTITY_METHOD: Record<Bitrix24EntityType, string> = {
  LEAD: 'crm.lead.get',
  DEAL: 'crm.deal.get',
  CONTACT: 'crm.contact.get',
};
const TIMELINE_TYPE: Record<Bitrix24EntityType, string> = {
  LEAD: 'lead',
  DEAL: 'deal',
  CONTACT: 'contact',
};
const TASK_PREFIX: Record<Bitrix24EntityType, string> = { LEAD: 'L', DEAL: 'D', CONTACT: 'C' };

type RestResult =
  | { kind: 'OK'; result: unknown }
  | { kind: 'NOT_FOUND' }
  | { kind: 'ERR'; transient: boolean; message: string; connectionFailure: boolean };

/** Ссылка на сущность CRM в конверте события: `LEAD:123` (формирует outbox при провайдере Битрикс24). */
export function parseEntityRef(
  ref: string | null,
): { type: Bitrix24EntityType; id: string } | null {
  const m = /^(LEAD|DEAL|CONTACT):(\d{1,18})$/.exec(ref ?? '');
  return m ? { type: m[1] as Bitrix24EntityType, id: m[2]! } : null;
}

export class Bitrix24Adapter implements CrmAdapter, Bitrix24Port {
  readonly provider = 'BITRIX24' as const;
  private readonly timeoutMs: number;

  constructor(
    private readonly config: { restUrl: string; timeoutMs?: number },
    private readonly fetchImpl: FetchLike = (url, init) => guardedFetch(url, init),
  ) {
    if (!isValidBitrix24RestUrl(config.restUrl))
      throw new Error('Некорректный адрес REST-вебхука Битрикс24');
    this.timeoutMs = config.timeoutMs ?? 10_000;
  }

  private async call(method: string, params: Record<string, unknown>): Promise<RestResult> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.config.restUrl}${method}.json`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(params),
        redirect: 'manual',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      // Текст ошибки сети может содержать адрес с секретной частью — очищаем.
      return {
        kind: 'ERR',
        transient: true,
        connectionFailure: true,
        message: `Битрикс24 недоступен: ${scrubUrl(safeErrorText(error), this.config.restUrl)}`,
      };
    }
    const json = (await response.json().catch(() => null)) as {
      result?: unknown;
      error?: string;
      error_description?: string;
    } | null;
    const code = (json?.error ?? '').toString();
    const description = (json?.error_description ?? '').toString();
    if (/not found/i.test(description) || code === 'NOT_FOUND') return { kind: 'NOT_FOUND' };
    const cls = classifyHttpStatus(response.status);
    if (cls === 'OK' && !code) return { kind: 'OK', result: json?.result ?? null };
    if (code === 'QUERY_LIMIT_EXCEEDED' || cls === 'TRANSIENT')
      return {
        kind: 'ERR',
        transient: true,
        connectionFailure: response.status >= 500,
        message: `Битрикс24 ответил ${response.status}${code ? ` (${code.slice(0, 40)})` : ''}`,
      };
    const authFailure =
      response.status === 401 ||
      response.status === 403 ||
      ['INVALID_CREDENTIALS', 'insufficient_scope', 'ACCESS_DENIED', 'WRONG_AUTH_TYPE'].includes(
        code,
      );
    return {
      kind: 'ERR',
      transient: false,
      connectionFailure: authFailure,
      message: `Битрикс24 ответил ${response.status}${code ? ` (${code.slice(0, 40)})` : ''}${
        authFailure ? ' — доступ отклонён, проверьте REST-вебхук и его права' : ''
      }`,
    };
  }

  private toOutcome(r: Extract<RestResult, { kind: 'ERR' | 'NOT_FOUND' }>): CrmOutcome {
    if (r.kind === 'NOT_FOUND')
      return { outcome: 'PERMANENT_ERROR', error: 'Объект не найден в Битрикс24' };
    return r.transient
      ? { outcome: 'TRANSIENT_ERROR', error: r.message, connectionFailure: r.connectionFailure }
      : { outcome: 'PERMANENT_ERROR', error: r.message, connectionFailure: r.connectionFailure };
  }

  async checkConnection(): Promise<CrmOutcome> {
    const r = await this.call('profile', {});
    if (r.kind !== 'OK') return this.toOutcome(r);
    const id = (r.result as { ID?: unknown } | null)?.ID;
    return { outcome: 'SENT', externalId: id === undefined || id === null ? null : String(id) };
  }

  async fetchEntity(entityType: Bitrix24EntityType, id: string): Promise<Bitrix24FetchResult> {
    if (!/^\d{1,18}$/.test(id))
      return { outcome: 'PERMANENT_ERROR', error: 'Некорректный идентификатор сущности' };
    const main = await this.call(ENTITY_METHOD[entityType], { id });
    if (main.kind === 'NOT_FOUND') return { outcome: 'NOT_FOUND' };
    if (main.kind === 'ERR')
      return main.transient
        ? {
            outcome: 'TRANSIENT_ERROR',
            error: main.message,
            connectionFailure: main.connectionFailure,
          }
        : {
            outcome: 'PERMANENT_ERROR',
            error: main.message,
            connectionFailure: main.connectionFailure,
          };
    if (!main.result || typeof main.result !== 'object') return { outcome: 'NOT_FOUND' };
    const fields = main.result as Record<string, unknown>;
    let contact: Record<string, unknown> | null = null;
    const contactId = entityType === 'CONTACT' ? null : String(fields.CONTACT_ID ?? '');
    if (contactId && /^\d{1,18}$/.test(contactId) && contactId !== '0') {
      const c = await this.call('crm.contact.get', { id: contactId });
      if (c.kind === 'ERR')
        return c.transient
          ? { outcome: 'TRANSIENT_ERROR', error: c.message, connectionFailure: c.connectionFailure }
          : {
              outcome: 'PERMANENT_ERROR',
              error: c.message,
              connectionFailure: c.connectionFailure,
            };
      if (c.kind === 'OK' && c.result && typeof c.result === 'object')
        contact = c.result as Record<string, unknown>;
    }
    return { outcome: 'FOUND', entity: { entityType, id, fields, contact } };
  }

  async fetchLead(externalId: string): Promise<CrmLeadLookup> {
    const res = await this.fetchEntity('LEAD', externalId);
    switch (res.outcome) {
      case 'NOT_FOUND':
        return { outcome: 'NOT_FOUND' };
      case 'NOT_CONNECTED':
        return { outcome: 'NOT_CONNECTED', message: res.message };
      case 'TRANSIENT_ERROR':
      case 'PERMANENT_ERROR':
        return { outcome: 'ERROR', error: res.error };
      case 'FOUND': {
        const title = res.entity.fields.TITLE;
        const lead: CrmLead = {
          externalId,
          name: typeof title === 'string' ? title : null,
          contacts: [res.entity.fields, ...(res.entity.contact ? [res.entity.contact] : [])]
            .map((f) => ({
              name:
                [f.LAST_NAME, f.NAME].filter((x) => typeof x === 'string' && x).join(' ') || null,
              phones: listValues(f.PHONE).slice(0, 5),
            }))
            .filter((c) => c.name || c.phones.length > 0),
        };
        return { outcome: 'FOUND', lead };
      }
    }
  }

  async pushEvent(event: CrmEventEnvelope): Promise<CrmOutcome> {
    const ref = parseEntityRef(event.leadExternalId);
    if (!ref) return noLink();
    const r = await this.call('crm.timeline.comment.add', {
      fields: {
        ENTITY_ID: Number(ref.id),
        ENTITY_TYPE: TIMELINE_TYPE[ref.type],
        COMMENT: describeEvent(event),
      },
    });
    if (r.kind !== 'OK') return this.toOutcome(r);
    return { outcome: 'SENT', externalId: r.result === null ? null : String(r.result) };
  }

  private async createTask(event: CrmEventEnvelope): Promise<CrmOutcome> {
    const ref = parseEntityRef(event.leadExternalId);
    if (!ref) return noLink();
    const r = await this.call('tasks.task.add', {
      fields: {
        TITLE: describeEvent(event).split('\n')[0],
        DESCRIPTION: describeEvent(event),
        UF_CRM_TASK: [`${TASK_PREFIX[ref.type]}_${ref.id}`],
      },
    });
    if (r.kind !== 'OK') return this.toOutcome(r);
    const taskId = (r.result as { task?: { id?: unknown } } | null)?.task?.id;
    return { outcome: 'SENT', externalId: taskId === undefined ? null : String(taskId) };
  }

  initiateCall(event: CrmEventEnvelope): Promise<CrmOutcome> {
    return this.createTask(event);
  }

  sendMessage(event: CrmEventEnvelope): Promise<CrmOutcome> {
    return this.createTask(event);
  }
}

function noLink(): CrmOutcome {
  return {
    outcome: 'PERMANENT_ERROR',
    error: 'Ребёнок не связан с сущностью Битрикс24 — событие не передано',
  };
}

/** Убирает из текста адрес REST-вебхука (его последняя часть — секрет). */
function scrubUrl(text: string, restUrl: string): string {
  return text.split(restUrl).join('<REST-вебхук>');
}
