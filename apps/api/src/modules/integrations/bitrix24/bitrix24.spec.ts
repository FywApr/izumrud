import { describe, expect, it } from 'vitest';
import type { Bitrix24Settings } from '@izumrud/shared';
import { nextTestIin } from '../../../../test/support/iin.js';
import {
  generateWebhookSecret,
  hashWebhookSecret,
  payloadDigest,
  verifyWebhookToken,
} from '../crm/webhook-auth.js';
import {
  BITRIX24_ZONES,
  Bitrix24Adapter,
  isValidBitrix24RestUrl,
  parseEntityRef,
} from './bitrix24.adapter.js';
import { isForbiddenAddress, guardedLookup } from './bitrix24.net.js';
import { RejectionThrottle } from './bitrix24-ingest.service.js';
import {
  decideDedup,
  mapEntity,
  parseBitrixDate,
  pickKzPhone,
  scalarValue,
  type Bitrix24Entity,
} from './bitrix24.mapping.js';
import {
  completenessIssues,
  defaultSettings,
  readSettings,
  structuralIssues,
} from './bitrix24.settings.js';
import { inboundEventKey, isStaleTimestamp, parseBitrix24Webhook } from './bitrix24.webhook.js';
import { mergeSettings } from './bitrix24-settings.service.js';

const BRANCH = '11111111-1111-4111-8111-111111111111';
const OTHER_BRANCH = '22222222-2222-4222-8222-222222222222';

function settings(patch: Partial<Bitrix24Settings> = {}): Bitrix24Settings {
  const s = defaultSettings();
  s.mapping = {
    ...s.mapping,
    childFullName: 'UF_CRM_CHILD',
    childBirthDate: 'UF_CRM_BIRTH',
    childIin: 'UF_CRM_IIN',
    parentFirstName: 'NAME',
    parentLastName: 'LAST_NAME',
    parentPhone: 'PHONE',
    comment: 'COMMENTS',
  };
  s.branch = {
    field: 'UF_CRM_BRANCH',
    map: { 'Алматы Центр': BRANCH, Север: OTHER_BRANCH },
    defaultBranchId: null,
  };
  return { ...s, ...patch };
}

function lead(
  fields: Record<string, unknown> = {},
  contact: Record<string, unknown> | null = null,
): Bitrix24Entity {
  return {
    entityType: 'LEAD',
    id: '501',
    fields: {
      NAME: 'Анна',
      LAST_NAME: 'Тестова',
      PHONE: [{ VALUE: '8 701 000 00 01', VALUE_TYPE: 'WORK' }],
      UF_CRM_CHILD: 'Тестов Тимур Тестович',
      UF_CRM_BIRTH: '2018-05-14T00:00:00+03:00',
      UF_CRM_BRANCH: 'Алматы Центр',
      COMMENTS: 'Хочет в группу по вечерам',
      ...fields,
    },
    contact,
  };
}

describe('Bitrix24: соответствие полей', () => {
  it('создаёт карточку: имена, дата, телефон +7, филиал по значению поля, статус по умолчанию TRIAL', () => {
    const r = mapEntity(lead(), settings(), '2026-12-23');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.card).toMatchObject({
      child: {
        lastName: 'Тестов',
        firstName: 'Тимур',
        middleName: 'Тестович',
        birthDate: '2018-05-14',
        iin: null,
      },
      parent: { lastName: 'Тестова', firstName: 'Анна', phone: '+77010000001' },
      branchId: BRANCH,
      status: 'TRIAL',
    });
  });

  it('нет телефона в формате +7 → отказ NO_PARENT_PHONE (обхода нет)', () => {
    for (const phone of [
      undefined,
      [],
      [{ VALUE: '' }],
      [{ VALUE: '12345' }],
      [{ VALUE: '+380501234567' }],
      [{ VALUE: '+1 202 555 0100' }],
    ]) {
      const r = mapEntity(lead({ PHONE: phone }), settings(), '2026-12-23');
      expect(r).toMatchObject({ ok: false, code: 'NO_PARENT_PHONE' });
      if (!r.ok) expect(r.reason).toBe('Нет телефона родителя в формате +7');
    }
  });

  it('берёт первый валидный +7 из нескольких телефонов и читает поля контакта по префиксу contact.', () => {
    expect(
      pickKzPhone([{ VALUE: 'abc' }, { VALUE: '+1 202 555 0100' }, { VALUE: '701 000 00 02' }]),
    ).toBe('+77010000002');
    const s = settings();
    s.mapping.parentPhone = 'contact.PHONE';
    const r = mapEntity(
      lead({ PHONE: undefined }, { PHONE: [{ VALUE: '+7 (701) 000-00-03' }] }),
      s,
      '2026-12-23',
    );
    expect(r.ok && r.card.parent.phone).toBe('+77010000003');
  });

  it('ИИН необязателен; указанный корректный сохраняется, некорректный не отбрасывается молча', () => {
    expect(mapEntity(lead(), settings(), '2026-12-23').ok).toBe(true);
    const iin = nextTestIin();
    const ok = mapEntity(lead({ UF_CRM_IIN: iin }), settings(), '2026-12-23');
    expect(ok.ok && ok.card.child.iin).toBe(iin);
    const bad = mapEntity(lead({ UF_CRM_IIN: '123456789012' }), settings(), '2026-12-23');
    expect(bad).toMatchObject({ ok: false, code: 'BAD_IIN' });
  });

  it('отказы: нет ФИО родителя/ребёнка, нет или некорректная дата рождения, будущая дата, нет филиала', () => {
    expect(mapEntity(lead({ NAME: undefined }), settings(), '2026-12-23')).toMatchObject({
      code: 'NO_PARENT_NAME',
    });
    expect(mapEntity(lead({ UF_CRM_CHILD: 'Тимур' }), settings(), '2026-12-23')).toMatchObject({
      code: 'NO_CHILD_NAME',
    });
    expect(mapEntity(lead({ UF_CRM_BIRTH: '' }), settings(), '2026-12-23')).toMatchObject({
      code: 'NO_BIRTH_DATE',
    });
    expect(mapEntity(lead({ UF_CRM_BIRTH: '31.02.2018' }), settings(), '2026-12-23')).toMatchObject(
      { code: 'BAD_BIRTH_DATE' },
    );
    expect(mapEntity(lead({ UF_CRM_BIRTH: '2030-01-01' }), settings(), '2026-12-23')).toMatchObject(
      { code: 'BAD_BIRTH_DATE' },
    );
    expect(
      mapEntity(lead({ UF_CRM_BRANCH: 'Неизвестный' }), settings(), '2026-12-23'),
    ).toMatchObject({ code: 'NO_BRANCH' });
  });

  it('филиал: регистронезависимое значение и филиал по умолчанию; статус из настроек', () => {
    const r1 = mapEntity(lead({ UF_CRM_BRANCH: 'север' }), settings(), '2026-12-23');
    expect(r1.ok && r1.card.branchId).toBe(OTHER_BRANCH);
    const s = settings({ childDefaultStatus: 'COLD' });
    s.branch.defaultBranchId = BRANCH;
    const r2 = mapEntity(lead({ UF_CRM_BRANCH: 'Неизвестный' }), s, '2026-12-23');
    expect(r2.ok && [r2.card.branchId, r2.card.status]).toEqual([BRANCH, 'COLD']);
  });

  it('форматы даты и значений', () => {
    expect(parseBitrixDate('2018-05-14T00:00:00+03:00')).toBe('2018-05-14');
    expect(parseBitrixDate('14.05.2018')).toBe('2018-05-14');
    expect(parseBitrixDate('5/4/2018')).toBe('2018-04-05');
    expect(parseBitrixDate('вчера')).toBeNull();
    expect(scalarValue([{ VALUE: ' x ' }])).toBe('x');
    expect(scalarValue(12)).toBe('12');
    expect(scalarValue({})).toBeNull();
  });
});

describe('Bitrix24: настройки', () => {
  it('читает повреждённые настройки как значения по умолчанию', () => {
    expect(readSettings(null)).toEqual(defaultSettings());
    const s = readSettings({
      eventTypes: ['ONCRMLEADADD', 'BOGUS'],
      mapping: { parentPhone: 'PHONE; DROP', childIin: 'UF_X' },
      childDefaultStatus: 'ACTIVE',
    });
    expect(s.eventTypes).toEqual(['ONCRMLEADADD']);
    expect(s.mapping.parentPhone).toBeNull();
    expect(s.mapping.childIin).toBe('UF_X');
    expect(s.childDefaultStatus).toBe('TRIAL');
  });

  it('структурная проверка и полнота; merge не затирает неуказанные ключи', () => {
    expect(
      structuralIssues({
        ...settings(),
        branch: { field: 'bad code!', map: { a: 'не-uuid' }, defaultBranchId: null },
      }),
    ).toHaveLength(2);
    expect(completenessIssues(defaultSettings()).length).toBeGreaterThan(3);
    expect(completenessIssues(settings())).toEqual([]);
    const merged = mergeSettings(settings(), {
      mapping: { parentPhone: null, comment: 'UF_NOTE' },
      eventTypes: ['ONCRMDEALADD'],
    });
    expect(merged.mapping.parentPhone).toBeNull();
    expect(merged.mapping.comment).toBe('UF_NOTE');
    expect(merged.mapping.childIin).toBe('UF_CRM_IIN');
    expect(merged.eventTypes).toEqual(['ONCRMDEALADD']);
  });
});

describe('Bitrix24: решение по дублям', () => {
  const none = {
    linkedChildId: null,
    iinChildId: null,
    phoneNameChildId: null,
    nameBirthChildIds: [] as string[],
  };
  it('порядок: связь → ИИН → телефон+ФИО/дата → только ФИО/дата (проверка) → создание', () => {
    expect(
      decideDedup({ ...none, linkedChildId: 'a', iinChildId: 'b', phoneNameChildId: 'c' }),
    ).toEqual({ action: 'UPDATE', childId: 'a', via: 'EXTERNAL_LINK' });
    expect(decideDedup({ ...none, iinChildId: 'b', phoneNameChildId: 'c' })).toEqual({
      action: 'LINK',
      childId: 'b',
      via: 'IIN',
    });
    expect(decideDedup({ ...none, phoneNameChildId: 'c', nameBirthChildIds: ['c'] })).toEqual({
      action: 'LINK',
      childId: 'c',
      via: 'PARENT_PHONE_NAME',
    });
    expect(decideDedup({ ...none, nameBirthChildIds: ['d'] })).toEqual({
      action: 'REVIEW',
      childId: 'd',
      via: 'NAME_BIRTHDATE',
    });
    expect(decideDedup(none)).toEqual({ action: 'CREATE' });
  });
});

describe('Bitrix24: разбор вебхука, ключ идемпотентности, источник', () => {
  const body = {
    event: 'ONCRMLEADADD',
    data: { FIELDS: { ID: '501' } },
    ts: '1766400000',
    auth: { application_token: 'a'.repeat(32), domain: 'portal.bitrix24.kz' },
  };

  it('разбирает событие и не принимает нечисловой ID', () => {
    expect(parseBitrix24Webhook(body)).toMatchObject({
      eventName: 'ONCRMLEADADD',
      eventType: 'ONCRMLEADADD',
      entityType: 'LEAD',
      entityId: '501',
      ts: 1766400000,
      applicationToken: 'a'.repeat(32),
    });
    expect(
      parseBitrix24Webhook({ ...body, data: { FIELDS: { ID: '5; DROP' } } }).entityId,
    ).toBeNull();
    expect(parseBitrix24Webhook('мусор')).toMatchObject({ eventType: null, entityId: null });
    expect(parseBitrix24Webhook({ event: 'ONAPPINSTALL' }).eventType).toBeNull();
  });

  it('ключ: провайдер+событие+сущность+время; токен в ключ не входит; без ts — дайджест тела без авторизации', () => {
    const p = parseBitrix24Webhook(body);
    const k1 = inboundEventKey(p, body, payloadDigest);
    expect(k1).toBe('BITRIX24:ONCRMLEADADD:501:1766400000');
    expect(k1).not.toContain('aaaa');
    const next = { ...body, ts: '1766400060' };
    expect(inboundEventKey(parseBitrix24Webhook(next), next, payloadDigest)).not.toBe(k1);
    const noTs = {
      event: 'ONCRMLEADADD',
      data: { FIELDS: { ID: '5' } },
      auth: { application_token: 'x'.repeat(32) },
    };
    const noTs2 = { ...noTs, auth: { application_token: 'y'.repeat(32) } };
    expect(inboundEventKey(parseBitrix24Webhook(noTs), noTs, payloadDigest)).toBe(
      inboundEventKey(parseBitrix24Webhook(noTs2), noTs2, payloadDigest),
    );
  });

  it('окно времени: старое и «из будущего» событие отклоняется', () => {
    const now = Date.UTC(2026, 11, 23, 12);
    const sec = Math.floor(now / 1000);
    expect(isStaleTimestamp(sec - 60, now)).toBe(false);
    expect(isStaleTimestamp(sec - 8 * 86400, now)).toBe(true);
    expect(isStaleTimestamp(sec + 2 * 3600, now)).toBe(true);
    expect(isStaleTimestamp(null, now)).toBe(false);
  });

  it('проверка токена источника: верный проходит, неверный/пустой/короткий — нет', () => {
    const secret = generateWebhookSecret();
    const hash = hashWebhookSecret(secret);
    expect(verifyWebhookToken(secret, hash)).toBe(true);
    expect(verifyWebhookToken(generateWebhookSecret(), hash)).toBe(false);
    expect(verifyWebhookToken(null, hash)).toBe(false);
    expect(verifyWebhookToken(secret, null)).toBe(false);
    expect(verifyWebhookToken('short', hash)).toBe(false);
  });
});

describe('Bitrix24: адаптер (подставной HTTP-клиент)', () => {
  const URL_OK = 'https://portal.bitrix24.kz/rest/1/abcdef0123456789/';
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

  it('адрес REST-вебхука: только https-портал bitrix24, с путём /rest/<id>/<код>/', () => {
    expect(isValidBitrix24RestUrl(URL_OK)).toBe(true);
    for (const bad of [
      'http://portal.bitrix24.kz/rest/1/abcdef0123456789/',
      'https://evil.example.com/rest/1/abcdef0123456789/',
      'https://portal.bitrix24.kz.evil.com/rest/1/abcdef0123456789/',
      'https://user:pw@portal.bitrix24.kz/rest/1/abcdef0123456789/',
      'https://127.0.0.1/rest/1/abcdef0123456789/',
      'https://portal.bitrix24.kz/rest/1/abcdef0123456789',
    ])
      expect(isValidBitrix24RestUrl(bad), bad).toBe(false);
    expect(
      () => new Bitrix24Adapter({ restUrl: 'https://evil.example.com/rest/1/abcdef0123456789/' }),
    ).toThrow();
  });

  it('fetchEntity: лид + связанный контакт; вызовы идут только на адрес портала, без редиректов', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const a = new Bitrix24Adapter({ restUrl: URL_OK }, (url, init) => {
      calls.push({ url, init });
      return Promise.resolve(
        url.endsWith('crm.lead.get.json')
          ? json(200, { result: { ID: '501', CONTACT_ID: '77', NAME: 'Анна' } })
          : json(200, { result: { ID: '77', PHONE: [{ VALUE: '+77010000001' }] } }),
      );
    });
    const res = await a.fetchEntity('LEAD', '501');
    expect(res.outcome).toBe('FOUND');
    if (res.outcome === 'FOUND') expect(res.entity.contact?.ID).toBe('77');
    expect(calls.map((c) => c.url)).toEqual([
      `${URL_OK}crm.lead.get.json`,
      `${URL_OK}crm.contact.get.json`,
    ]);
    expect(calls.every((c) => c.init.redirect === 'manual')).toBe(true);
  });

  it('классификация ошибок: 404/Not found, лимит и 5xx — временные, доступ — постоянная с connectionFailure; секрет в тексте не остаётся', async () => {
    const make = (res: () => Promise<Response>) => new Bitrix24Adapter({ restUrl: URL_OK }, res);
    expect(
      (
        await make(() =>
          Promise.resolve(json(400, { error: '', error_description: 'Not found' })),
        ).fetchEntity('LEAD', '1')
      ).outcome,
    ).toBe('NOT_FOUND');
    expect(
      (
        await make(() => Promise.resolve(json(503, { error: 'QUERY_LIMIT_EXCEEDED' }))).fetchEntity(
          'LEAD',
          '1',
        )
      ).outcome,
    ).toBe('TRANSIENT_ERROR');
    expect(
      (await make(() => Promise.resolve(json(500, {}))).fetchEntity('LEAD', '1')).outcome,
    ).toBe('TRANSIENT_ERROR');
    const denied = await make(() =>
      Promise.resolve(json(401, { error: 'INVALID_CREDENTIALS' })),
    ).fetchEntity('LEAD', '1');
    expect(denied).toMatchObject({ outcome: 'PERMANENT_ERROR', connectionFailure: true });
    const net = await make(() =>
      Promise.reject(new Error(`connect ECONNREFUSED ${URL_OK}crm.lead.get.json`)),
    ).fetchEntity('LEAD', '1');
    expect(net.outcome).toBe('TRANSIENT_ERROR');
    expect(JSON.stringify(net)).not.toContain('abcdef0123456789');
    expect(
      (await make(() => Promise.resolve(json(200, {}))).fetchEntity('LEAD', 'x1')).outcome,
    ).toBe('PERMANENT_ERROR');
  });

  it('checkConnection и исходящее событие: комментарий таймлайна к связанной сущности; без связи — ошибка', async () => {
    const calls: { url: string; body: unknown }[] = [];
    const a = new Bitrix24Adapter({ restUrl: URL_OK }, (url, init) => {
      calls.push({ url, body: JSON.parse(String(init.body)) });
      return Promise.resolve(json(200, { result: url.includes('profile') ? { ID: '1' } : 999 }));
    });
    expect(await a.checkConnection()).toEqual({ outcome: 'SENT', externalId: '1' });
    const env = {
      id: 'e',
      kind: 'FIRST_SALE',
      dedupeKey: 'k',
      organizationId: 'o',
      entityType: 'x',
      entityId: null,
      childId: 'c',
      payload: {},
      leadExternalId: 'LEAD:501',
    };
    expect(await a.pushEvent(env)).toEqual({ outcome: 'SENT', externalId: '999' });
    expect(calls[1]?.url).toBe(`${URL_OK}crm.timeline.comment.add.json`);
    expect(
      (calls[1]?.body as { fields: { ENTITY_TYPE: string; ENTITY_ID: number } }).fields,
    ).toMatchObject({ ENTITY_TYPE: 'lead', ENTITY_ID: 501 });
    expect(await a.pushEvent({ ...env, leadExternalId: null })).toMatchObject({
      outcome: 'PERMANENT_ERROR',
    });
    expect(parseEntityRef('DEAL:7')).toEqual({ type: 'DEAL', id: '7' });
    expect(parseEntityRef('7')).toBeNull();
  });
});

describe('Bitrix24: безопасность REST-адреса и сети', () => {
  it('зоны: только официальные; чужие зоны и подмена суффикса отклоняются', () => {
    for (const zone of BITRIX24_ZONES)
      expect(
        isValidBitrix24RestUrl(`https://p.bitrix24.${zone}/rest/1/abcdef0123456789/`),
        zone,
      ).toBe(true);
    for (const bad of [
      'https://p.bitrix24.xyz/rest/1/abcdef0123456789/',
      'https://p.bitrix24.com.evil/rest/1/abcdef0123456789/',
      'https://p.bitrix24.kz.example.com/rest/1/abcdef0123456789/',
      'https://p.bitrix24.com.brx/rest/1/abcdef0123456789/',
      'https://bitrix24.kz/rest/1/abcdef0123456789/',
      'https://p.bitrix24.kz:8443/rest/1/abcdef0123456789/',
      'https://p.bitrix24.kz/rest/1/abcdef0123456789/?x=1',
    ])
      expect(isValidBitrix24RestUrl(bad), bad).toBe(false);
  });

  it('внутренние адреса: loopback, частные, link-local, CGNAT, multicast, IPv6-локальные и mapped', () => {
    for (const a of [
      '127.0.0.1',
      '0.0.0.0',
      '10.1.2.3',
      '172.16.0.1',
      '172.31.255.255',
      '192.168.1.1',
      '169.254.169.254',
      '100.64.0.1',
      '100.127.255.255',
      '224.0.0.1',
      '255.255.255.255',
      '198.18.0.1',
      '::1',
      '::',
      'fe80::1',
      'fc00::1',
      'fd12:3456::1',
      'ff02::1',
      '::ffff:127.0.0.1',
      '::ffff:10.0.0.1',
      '::ffff:7f00:1',
      '64:ff9b::7f00:1',
      '2002:c0a8:101::1',
      'not-an-ip',
    ])
      expect(isForbiddenAddress(a), a).toBe(true);
    for (const a of ['8.8.8.8', '172.32.0.1', '100.128.0.1', '185.60.1.1', '2606:4700::1111'])
      expect(isForbiddenAddress(a), a).toBe(false);
  });

  it('lookup: имя, указывающее на внутренний адрес, отклоняется до подключения', async () => {
    const err = await new Promise<NodeJS.ErrnoException | null>((resolve) =>
      guardedLookup('localhost', { all: true }, (e) => resolve(e)),
    );
    expect(err?.code).toBe('EBITRIX24_FORBIDDEN_ADDRESS');
  });

  it('журнал отказов: одна запись в минуту на подключение, остальные считаются', () => {
    const t = new RejectionThrottle(60_000);
    expect(t.register('c1', 0)).toEqual({ log: true, suppressed: 0 });
    expect(t.register('c1', 1_000).log).toBe(false);
    expect(t.register('c1', 59_000).log).toBe(false);
    expect(t.register('c2', 1_000)).toEqual({ log: true, suppressed: 0 });
    expect(t.register('c1', 61_000)).toEqual({ log: true, suppressed: 2 });
  });
});
