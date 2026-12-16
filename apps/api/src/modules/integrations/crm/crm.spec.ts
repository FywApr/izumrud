import { describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../../../config/app-config.service.js';
import { AmoCrmAdapter, parseAmoCrmWebhook, type FetchLike } from './amocrm.adapter.js';
import { deliver, redactSecrets, type CrmAdapter, type CrmEventEnvelope } from './crm-adapter.js';
import { CrmAdapterRegistry, isConnectionUsable } from './crm-adapter.registry.js';
import { actionKey, bulkKey, firstSaleKey, scheduleEventKey } from './dedupe.js';
import { NotConnectedCrmAdapter } from './not-connected.adapter.js';
import {
  backoffDelayMs,
  classifyHttpStatus,
  RETRY_POLICY,
  transitionAfter,
} from './retry-policy.js';
import { SecretBoxService } from './secret-box.service.js';
import {
  generateWebhookSecret,
  hashWebhookSecret,
  payloadDigest,
  verifyWebhookToken,
} from './webhook-auth.js';

/** Синтетические данные: ID и тексты не относятся к реальным людям. */
const envelope = (over: Partial<CrmEventEnvelope> = {}): CrmEventEnvelope => ({
  id: '00000000-0000-7000-8000-000000000001',
  kind: 'TRIAL_BOOKED',
  dedupeKey: 'crm:sched:00000000-0000-7000-8000-0000000000aa',
  organizationId: '00000000-0000-7000-8000-0000000000bb',
  entityType: 'TrialBooking',
  entityId: null,
  childId: '00000000-0000-7000-8000-0000000000cc',
  payload: { lessonDate: '2026-12-01' },
  leadExternalId: '123456',
  ...over,
});

function fakeFetch(status: number, body: unknown, headers: Record<string, string> = {}) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn: FetchLike = (url, init) => {
    calls.push({ url, init });
    return Promise.resolve(
      new Response(body === null ? null : JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json', ...headers },
      }),
    );
  };
  return { fn, calls };
}

const amo = (fetch: FetchLike) =>
  new AmoCrmAdapter({ baseUrl: 'https://example.amocrm.ru', accessToken: 'x'.repeat(64) }, fetch);

describe('NotConnectedCrmAdapter', () => {
  it('всегда NOT_CONNECTED и никогда не «отправлено»', async () => {
    const a = new NotConnectedCrmAdapter();
    for (const r of [
      await a.checkConnection(),
      await a.pushEvent(),
      await a.initiateCall(),
      await a.sendMessage(),
    ])
      expect(r).toEqual({ outcome: 'NOT_CONNECTED', message: 'Интеграция не подключена' });
    expect(await a.fetchLead()).toMatchObject({ outcome: 'NOT_CONNECTED' });
    expect(a.provider).toBeNull();
  });
});

describe('deliver (маршрутизация порта)', () => {
  const spy = (): CrmAdapter & Record<string, ReturnType<typeof vi.fn>> => {
    const ok = () => Promise.resolve({ outcome: 'SENT' as const, externalId: '1' });
    return {
      provider: 'AMOCRM',
      checkConnection: vi.fn(ok),
      pushEvent: vi.fn(ok),
      initiateCall: vi.fn(ok),
      sendMessage: vi.fn(ok),
      fetchLead: vi.fn(),
    } as never;
  };
  it('события учёта → pushEvent, CALL → initiateCall, прочие коммуникации → sendMessage', async () => {
    const a = spy();
    await deliver(a, envelope({ kind: 'TRIAL_FEEDBACK' }));
    await deliver(a, envelope({ kind: 'CALL' }));
    await deliver(a, envelope({ kind: 'PAYMENT_REMINDER' }));
    expect(a.pushEvent).toHaveBeenCalledTimes(1);
    expect(a.initiateCall).toHaveBeenCalledTimes(1);
    expect(a.sendMessage).toHaveBeenCalledWith(expect.anything(), 'PAYMENT_REMINDER');
  });
  it('неизвестный вид — постоянная ошибка; исключение адаптера — временная', async () => {
    expect((await deliver(spy(), envelope({ kind: 'UNKNOWN' }))).outcome).toBe('PERMANENT_ERROR');
    const a = spy();
    vi.mocked(a.pushEvent).mockRejectedValueOnce(new Error('boom Bearer abc.def'));
    const r = await deliver(a, envelope());
    expect(r).toMatchObject({ outcome: 'TRANSIENT_ERROR' });
    expect(JSON.stringify(r)).not.toContain('abc.def');
  });
});

describe('dedupe keys', () => {
  it('детерминированы по источнику и различают источники', () => {
    const id = '00000000-0000-7000-8000-000000000001';
    expect(scheduleEventKey(id)).toBe(scheduleEventKey(id));
    expect(scheduleEventKey(id)).not.toBe(firstSaleKey(id));
    expect(actionKey('u', 'ABC')).toBe(actionKey('u', 'abc'));
    expect(actionKey('u1', 'k')).not.toBe(actionKey('u2', 'k'));
    expect(bulkKey('u', 'k', 'c1')).not.toBe(bulkKey('u', 'k', 'c2'));
    for (const k of [
      scheduleEventKey(id),
      firstSaleKey(id),
      actionKey(id, id),
      bulkKey(id, id, id),
    ])
      expect(k.length).toBeLessThanOrEqual(200);
  });
});

describe('retry policy', () => {
  const now = new Date('2026-12-14T10:00:00Z');
  it('экспоненциальный backoff с потолком и уважением Retry-After', () => {
    expect(backoffDelayMs(1)).toBe(60_000);
    expect(backoffDelayMs(2)).toBe(120_000);
    expect(backoffDelayMs(3)).toBe(240_000);
    expect(backoffDelayMs(30)).toBe(RETRY_POLICY.maxDelayMs);
    expect(backoffDelayMs(1, 300_000)).toBe(300_000);
    expect(backoffDelayMs(1, 10 ** 12)).toBe(RETRY_POLICY.maxDelayMs);
  });
  it('временная ошибка → FAILED_RETRY, после лимита → FAILED', () => {
    const t1 = transitionAfter({ outcome: 'TRANSIENT_ERROR', error: '503' }, 1, now);
    expect(t1.status).toBe('FAILED_RETRY');
    expect(t1.nextAttemptAt!.getTime()).toBe(now.getTime() + 60_000);
    const tMax = transitionAfter(
      { outcome: 'TRANSIENT_ERROR', error: '503' },
      RETRY_POLICY.maxAttempts,
      now,
    );
    expect(tMax.status).toBe('FAILED');
    expect(tMax.nextAttemptAt).toBeNull();
  });
  it('постоянная ошибка → FAILED без автоповтора; NOT_CONNECTED не становится SENT', () => {
    expect(transitionAfter({ outcome: 'PERMANENT_ERROR', error: '400' }, 1, now).status).toBe(
      'FAILED',
    );
    const nc = transitionAfter(
      { outcome: 'NOT_CONNECTED', message: 'Интеграция не подключена' },
      1,
      now,
    );
    expect(nc).toMatchObject({ status: 'NOT_CONNECTED', sentAt: null, nextAttemptAt: null });
    const sent = transitionAfter({ outcome: 'SENT', externalId: '77' }, 1, now);
    expect(sent).toMatchObject({ status: 'SENT', externalId: '77', lastError: null });
  });
  it('классификация HTTP: 429/5xx временные, прочие 4xx постоянные', () => {
    expect(classifyHttpStatus(200)).toBe('OK');
    expect(classifyHttpStatus(429)).toBe('TRANSIENT');
    expect(classifyHttpStatus(502)).toBe('TRANSIENT');
    expect(classifyHttpStatus(401)).toBe('PERMANENT');
    expect(classifyHttpStatus(400)).toBe('PERMANENT');
  });
});

describe('webhook secret', () => {
  it('верный секрет проходит, неверный/пустой/чужой — нет', () => {
    const secret = generateWebhookSecret();
    const hash = hashWebhookSecret(secret);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(verifyWebhookToken(secret, hash)).toBe(true);
    expect(verifyWebhookToken(generateWebhookSecret(), hash)).toBe(false);
    expect(verifyWebhookToken('', hash)).toBe(false);
    expect(verifyWebhookToken(null, hash)).toBe(false);
    expect(verifyWebhookToken(secret, null)).toBe(false);
    expect(verifyWebhookToken('short', hash)).toBe(false);
  });
  it('дайджест не зависит от порядка ключей', () => {
    expect(payloadDigest({ a: 1, b: [1, { c: 2, d: 3 }] })).toBe(
      payloadDigest({ b: [1, { d: 3, c: 2 }], a: 1 }),
    );
    expect(payloadDigest({ a: 1 })).not.toBe(payloadDigest({ a: 2 }));
  });
});

describe('AmoCrmAdapter (контракт на подставном HTTP; с реальным аккаунтом не проверено)', () => {
  it('отклоняет адрес вне доменов AmoCRM/Kommo (SSRF) и пустой токен', () => {
    const f = fakeFetch(200, {}).fn;
    expect(
      () => new AmoCrmAdapter({ baseUrl: 'http://example.amocrm.ru', accessToken: 'x' }, f),
    ).toThrow();
    expect(
      () => new AmoCrmAdapter({ baseUrl: 'https://evil.example.com', accessToken: 'x' }, f),
    ).toThrow();
    expect(
      () => new AmoCrmAdapter({ baseUrl: 'https://a.amocrm.ru', accessToken: '' }, f),
    ).toThrow();
  });
  it('pushEvent: примечание в лиде с request_id = dedupe-ключ; внешний ID из ответа', async () => {
    const { fn, calls } = fakeFetch(200, { _embedded: { notes: [{ id: 987 }] } });
    const r = await amo(fn).pushEvent(envelope());
    expect(r).toEqual({ outcome: 'SENT', externalId: '987' });
    expect(calls[0]!.url).toBe('https://example.amocrm.ru/api/v4/leads/123456/notes');
    const body = JSON.parse(String(calls[0]!.init.body)) as { request_id: string }[];
    expect(body[0]!.request_id).toBe(envelope().dedupeKey);
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toMatch(/^Bearer /);
  });
  it('без связанного лида — постоянная ошибка без сетевого вызова', async () => {
    const { fn, calls } = fakeFetch(200, {});
    const r = await amo(fn).initiateCall(envelope({ kind: 'CALL', leadExternalId: null }));
    expect(r.outcome).toBe('PERMANENT_ERROR');
    expect(calls).toHaveLength(0);
  });
  it('429 → временная ошибка с Retry-After; 401 → постоянная, сбой соединения; токен не в тексте', async () => {
    const r429 = await amo(fakeFetch(429, {}, { 'retry-after': '30' }).fn).pushEvent(envelope());
    expect(r429).toMatchObject({ outcome: 'TRANSIENT_ERROR', retryAfterMs: 30_000 });
    const r401 = await amo(fakeFetch(401, {}).fn).checkConnection();
    expect(r401).toMatchObject({ outcome: 'PERMANENT_ERROR', connectionFailure: true });
    expect(JSON.stringify(r401)).not.toContain('x'.repeat(64));
  });
  it('сетевая ошибка → временная', async () => {
    const r = await amo(() => Promise.reject(new Error('ECONNREFUSED'))).checkConnection();
    expect(r).toMatchObject({ outcome: 'TRANSIENT_ERROR', connectionFailure: true });
  });
  it('fetchLead: лид и телефоны контактов; 404 → NOT_FOUND', async () => {
    const responses = [
      { id: 55, name: 'Сделка 55', _embedded: { contacts: [{ id: 7 }] } },
      {
        _embedded: {
          contacts: [
            {
              name: 'Контакт Тестовый',
              custom_fields_values: [
                { field_code: 'PHONE', values: [{ value: '+7 700 000 0000' }] },
              ],
            },
          ],
        },
      },
    ];
    let i = 0;
    const fn: FetchLike = () =>
      Promise.resolve(new Response(JSON.stringify(responses[i++]), { status: 200 }));
    const r = await amo(fn).fetchLead('55');
    expect(r).toEqual({
      outcome: 'FOUND',
      lead: {
        externalId: '55',
        name: 'Сделка 55',
        contacts: [{ name: 'Контакт Тестовый', phones: ['+7 700 000 0000'] }],
      },
    });
    expect((await amo(fakeFetch(404, {}).fn).fetchLead('56')).outcome).toBe('NOT_FOUND');
  });
});

describe('parseAmoCrmWebhook', () => {
  it('извлекает только идентификаторы лидов; повтор даёт тот же внешний ID', () => {
    const body = {
      leads: {
        add: [{ id: '101', name: 'ПДн не сохраняются', last_modified: '1700000000' }],
        status: { 0: { id: '102', status_id: '5' } },
      },
      account: { id: '1', subdomain: 'example' },
    };
    const a = parseAmoCrmWebhook(body);
    expect(a).toEqual([
      { externalEventId: 'lead.add:101:1700000000', eventType: 'lead.add', leadExternalId: '101' },
      { externalEventId: 'lead.status:102:5', eventType: 'lead.status', leadExternalId: '102' },
    ]);
    expect(parseAmoCrmWebhook(body)).toEqual(a);
    expect(JSON.stringify(a)).not.toContain('ПДн');
    expect(parseAmoCrmWebhook({ leads: { add: [{ id: 'x' }] } })).toEqual([]);
    expect(parseAmoCrmWebhook('junk')).toEqual([]);
  });
});

describe('SecretBoxService и реестр адаптеров', () => {
  const config = (key?: string) =>
    ({
      get: (k: string) => (k === 'INTEGRATION_SECRET_KEY' ? key : undefined),
    }) as unknown as AppConfig;
  const key = Buffer.alloc(32, 3).toString('base64');

  it('шифрует с привязкой к организации; чужой контекст не расшифровывается', () => {
    const box = new SecretBoxService(config(key));
    const enc = box.encrypt('{"accessToken":"t"}', 'org-a:AMOCRM');
    expect(enc.ciphertext).not.toContain('accessToken');
    expect(box.decrypt(enc.ciphertext, enc.keyVersion, 'org-a:AMOCRM')).toBe('{"accessToken":"t"}');
    expect(() => box.decrypt(enc.ciphertext, enc.keyVersion, 'org-b:AMOCRM')).toThrow();
  });
  it('без ключа хранилище секретов недоступно', () => {
    expect(new SecretBoxService(config()).available).toBe(false);
    expect(() => new SecretBoxService(config()).encrypt('x', 'c')).toThrow();
  });
  it('без доступов или при DISABLED реестр выдаёт NotConnected (реальный адаптер не создаётся)', () => {
    const registry = new CrmAdapterRegistry({} as never, new SecretBoxService(config(key)));
    const base = {
      id: 'c',
      organizationId: 'o',
      provider: 'AMOCRM',
      baseUrl: 'https://example.amocrm.ru',
      credentialsEncrypted: null,
      credentialsKeyVersion: null,
      settings: null,
    };
    expect(registry.forConnection(null)).toBeInstanceOf(NotConnectedCrmAdapter);
    expect(registry.forConnection({ ...base, status: 'CONFIGURED' } as never)).toBeInstanceOf(
      NotConnectedCrmAdapter,
    );
    expect(
      registry.forConnection({
        ...base,
        status: 'DISABLED',
        credentialsEncrypted: 'a.b.c',
        credentialsKeyVersion: 1,
      } as never),
    ).toBeInstanceOf(NotConnectedCrmAdapter);
    // Повреждённый шифротекст → NotConnected, без исключения наружу.
    expect(
      registry.forConnection({
        ...base,
        status: 'CONFIGURED',
        credentialsEncrypted: 'AAAA.BBBB.CCCC',
        credentialsKeyVersion: 1,
      } as never),
    ).toBeInstanceOf(NotConnectedCrmAdapter);
    expect(isConnectionUsable(null)).toBe(false);
  });
  it('маскирование секретов в текстах ошибок', () => {
    expect(redactSecrets('Bearer abc.def-ghi')).toBe('Bearer ***');
    expect(redactSecrets(`token: ${'a'.repeat(50)}`)).toBe('token: ***');
  });
});
