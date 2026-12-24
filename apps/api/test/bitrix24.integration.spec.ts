import { getQueueToken } from '@nestjs/bullmq';
import {
  PERMISSIONS,
  type Bitrix24ConnectionView,
  type Bitrix24DryRunResult,
  type Bitrix24InboundItemView,
  type Bitrix24JournalEntryView,
  type Bitrix24PrimaryProviderView,
  type CrmCheckResult,
  type CrmStatusView,
  type Paginated,
} from '@izumrud/shared';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Bitrix24FetchResult } from '../src/modules/integrations/bitrix24/bitrix24.adapter.js';
import type { Bitrix24Entity } from '../src/modules/integrations/bitrix24/bitrix24.mapping.js';
import {
  BITRIX24_INBOUND_QUEUE,
  Bitrix24IngestService,
} from '../src/modules/integrations/bitrix24/bitrix24-ingest.service.js';
import type { CrmAdapter } from '../src/modules/integrations/crm/crm-adapter.js';
import { CrmAdapterRegistry } from '../src/modules/integrations/crm/crm-adapter.registry.js';
import { CrmOutboxService } from '../src/modules/integrations/crm/crm-outbox.service.js';
import { PiiCryptoService } from '../src/modules/children-parents/shared/pii-crypto.service.js';
import { nextTestIin } from './support/iin.js';
import {
  createTestApp,
  createUser,
  login,
  resetDatabase,
  seedCatalog,
  type TestApp,
} from './support/test-app.js';

/**
 * Битрикс24: основной CRM-провайдер (Б1) и создание карточки ребёнка по вебхуку (Б2) на реальной PostgreSQL
 * (*_test) и Redis. Реальный портал не вызывается: адаптер подменён управляемой заглушкой, постановка в очередь
 * перехвачена (обработку запускает тест). Данные синтетические.
 */
const P = PERMISSIONS;
const API = '/api/v1/integrations/bitrix24';
const REST_URL = 'https://portal-a.bitrix24.kz/rest/1/sYnThEtIcCoDe0123456789/';
const REST_CODE = 'sYnThEtIcCoDe0123456789';
const TOKEN_A = 'tokenAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const TOKEN_B = 'tokenBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB';

describe('Bitrix24 (integration)', () => {
  let t: TestApp;
  const tokens: Record<string, string> = {};
  const f: Record<string, string> = {};
  const firstTs = Math.floor(Date.now() / 1000) - 600;
  let ts = firstTs;
  const http = () => request(t.app.getHttpServer());
  const as = (who: string) => ({
    get: (url: string) => http().get(url).set('Authorization', `Bearer ${tokens[who]}`),
    post: (url: string) => http().post(url).set('Authorization', `Bearer ${tokens[who]}`),
    put: (url: string) => http().put(url).set('Authorization', `Bearer ${tokens[who]}`),
  });
  async function ok<T>(p: PromiseLike<request.Response>, status = 200): Promise<T> {
    const res = await p;
    if (res.status !== status)
      throw new Error(`expected ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body as T;
  }
  const code = async (p: PromiseLike<request.Response>) => (await p).status;

  /** Управляемый ответ «портала»: ключ `LEAD:501`. */
  const portal = new Map<string, Bitrix24FetchResult>();
  let fetchCalls = 0;
  const fakeAdapter = {
    provider: 'BITRIX24',
    checkConnection: () => Promise.resolve({ outcome: 'SENT', externalId: '1' }),
    pushEvent: () => Promise.resolve({ outcome: 'SENT', externalId: '9' }),
    initiateCall: () => Promise.resolve({ outcome: 'SENT', externalId: '9' }),
    sendMessage: () => Promise.resolve({ outcome: 'SENT', externalId: '9' }),
    fetchLead: () => Promise.resolve({ outcome: 'NOT_FOUND' }),
    fetchEntity: (type: string, id: string) => {
      fetchCalls += 1;
      return Promise.resolve(portal.get(`${type}:${id}`) ?? ({ outcome: 'NOT_FOUND' } as const));
    },
  } as unknown as CrmAdapter;

  function lead(id: string, fields: Record<string, unknown> = {}): void {
    const entity: Bitrix24Entity = {
      entityType: 'LEAD',
      id,
      fields: {
        NAME: 'Анна',
        LAST_NAME: 'Тестова',
        PHONE: [{ VALUE: '8 701 000 00 01', VALUE_TYPE: 'WORK' }],
        UF_CRM_CHILD: 'Тестов Тимур Тестович',
        UF_CRM_BIRTH: '2018-05-14T00:00:00+03:00',
        UF_CRM_BRANCH: 'Центр',
        COMMENTS: 'Хочет по вечерам',
        ...fields,
      },
      contact: null,
    };
    portal.set(`LEAD:${id}`, { outcome: 'FOUND', entity });
  }

  async function webhook(
    connectionId: string,
    opts: { event?: string; id?: string; ts?: number; token?: string | null; query?: string } = {},
  ) {
    const body = {
      event: opts.event ?? 'ONCRMLEADADD',
      data: { FIELDS: { ID: opts.id ?? '501' } },
      ts: String(opts.ts ?? ts),
      ...(opts.token === null
        ? {}
        : { auth: { application_token: opts.token ?? TOKEN_A, domain: 'portal-a.bitrix24.kz' } }),
    };
    return http()
      .post(`${API}/webhook/${connectionId}${opts.query ?? ''}`)
      .type('form')
      .send(body);
  }

  const ingest = () => t.app.get(Bitrix24IngestService);
  const inboundRow = (externalId: string) =>
    t.prisma.integrationInboundEvent.findFirstOrThrow({
      where: { leadExternalId: externalId, provider: 'BITRIX24' },
      orderBy: { receivedAt: 'desc' },
    });
  const counts = async () => ({
    children: await t.prisma.child.count(),
    parents: await t.prisma.parent.count(),
    links: await t.prisma.integrationExternalLink.count(),
    inbound: await t.prisma.integrationInboundEvent.count(),
    log: await t.prisma.integrationLog.count(),
    audit: await t.prisma.auditLog.count(),
  });

  let addSpy: ReturnType<typeof vi.spyOn>;
  let createSpy: ReturnType<typeof vi.spyOn>;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    await seedCatalog(t.prisma, {
      network_manager: [
        P.INTEGRATIONS_CRM_CONFIGURE,
        P.INTEGRATIONS_CRM_LOG_READ,
        P.INTEGRATIONS_CRM_RETRY,
      ],
      administrator: [P.CHILDREN_READ],
    });
    const prisma = t.prisma;
    const orgA = await prisma.organization.create({ data: { name: 'Орг A', type: 'OWN' } });
    const orgB = await prisma.organization.create({ data: { name: 'Орг B', type: 'OWN' } });
    const a1 = await prisma.branch.create({ data: { organizationId: orgA.id, name: 'A1 Центр' } });
    const a2 = await prisma.branch.create({ data: { organizationId: orgA.id, name: 'A2 Север' } });
    const b1 = await prisma.branch.create({ data: { organizationId: orgB.id, name: 'B1' } });
    Object.assign(f, { orgA: orgA.id, orgB: orgB.id, a1: a1.id, a2: a2.id, b1: b1.id });

    await createUser(prisma, { email: 'sys@b24.test', role: 'system_admin' });
    await createUser(prisma, {
      email: 'orgb@b24.test',
      role: 'network_manager',
      scopeType: 'ORGANIZATION',
      organizationId: orgB.id,
    });
    await createUser(prisma, {
      email: 'orga@b24.test',
      role: 'network_manager',
      scopeType: 'ORGANIZATION',
      organizationId: orgA.id,
    });
    await createUser(prisma, {
      email: 'admin-a1@b24.test',
      role: 'administrator',
      scopeType: 'BRANCH',
      organizationId: orgA.id,
      branchId: a1.id,
    });
    for (const [k, e] of [
      ['sys', 'sys@b24.test'],
      ['orgb', 'orgb@b24.test'],
      ['orga', 'orga@b24.test'],
      ['adminA1', 'admin-a1@b24.test'],
    ] as const)
      tokens[k] = (await login(t.app, e)).accessToken;

    createSpy = vi
      .spyOn(t.app.get(CrmAdapterRegistry), 'create')
      .mockImplementation(() => fakeAdapter);
    // Очередь перехвачена: BullMQ-воркер приложения не вмешивается, обработку запускает тест.
    addSpy = vi
      .spyOn(t.app.get<Queue>(getQueueToken(BITRIX24_INBOUND_QUEUE)), 'add')
      .mockResolvedValue(undefined as never);
  });

  afterAll(async () => {
    createSpy?.mockRestore();
    addSpy?.mockRestore();
    await t?.close();
  });

  // ---------------------------------------------------------------------------------------------

  it('без доступов: «Не подключено», проверка и вебхук не работают; основной провайдер по умолчанию — AmoCRM', async () => {
    const view = await ok<Bitrix24ConnectionView>(as('sys').get(`${API}?organizationId=${f.orgA}`));
    expect(view).toMatchObject({
      status: 'NOT_CONNECTED',
      statusLabel: 'Не подключено',
      hasRestWebhookUrl: false,
      hasApplicationToken: false,
      connectionId: null,
      primaryProvider: 'AMOCRM',
    });
    expect(view.missing).toEqual(
      expect.arrayContaining(['restWebhookUrl', 'applicationToken', 'mapping']),
    );
    const check = await ok<CrmCheckResult>(
      as('sys').post(`${API}/check`).send({ organizationId: f.orgA }),
    );
    expect(check).toMatchObject({ ok: false, status: 'NOT_CONNECTED' });
    expect(fetchCalls).toBe(0);
    expect((await webhook('0197c0de-0000-7000-8000-000000000000')).status).toBe(401);
    expect((await webhook('not-a-uuid')).status).toBe(401);
    // Индикатор рабочего места: основной провайдер по умолчанию не изменился.
    const status = await ok<CrmStatusView>(
      as('sys').get(`/api/v1/integrations/crm/status?organizationId=${f.orgA}`),
    );
    expect(status).toMatchObject({ provider: 'AMOCRM', primaryProvider: 'AMOCRM' });
  });

  it('права: без разрешения 403, чужая организация 403', async () => {
    expect(await code(as('adminA1').get(`${API}?organizationId=${f.orgA}`))).toBe(403);
    expect(await code(as('orgb').get(`${API}?organizationId=${f.orgA}`))).toBe(403);
    expect(await code(as('orgb').get(`${API}/journal?organizationId=${f.orgA}`))).toBe(403);
    expect(await code(as('orgb').get(`${API}/events?organizationId=${f.orgA}`))).toBe(403);
    expect(
      await code(as('orgb').put(`${API}`).send({ organizationId: f.orgA, enabled: false })),
    ).toBe(403);
  });

  it('сохранение: секреты шифруются и не возвращаются; «Настроено, не проверено»; филиал чужой организации отклонён', async () => {
    const bad = await as('sys').put(API).send({
      organizationId: f.orgA,
      restWebhookUrl: 'https://evil.example.com/rest/1/abcdef0123456789/',
    });
    expect(bad.status).toBe(400);
    const foreign = await as('sys')
      .put(API)
      .send({
        organizationId: f.orgA,
        settings: { branch: { field: 'UF_CRM_BRANCH', map: { Центр: f.b1 } } },
      });
    expect(foreign.status).toBe(400);

    const view = await ok<Bitrix24ConnectionView>(
      as('sys')
        .put(API)
        .send({
          organizationId: f.orgA,
          restWebhookUrl: REST_URL,
          applicationToken: TOKEN_A,
          settings: {
            eventTypes: ['ONCRMLEADADD', 'ONCRMLEADUPDATE'],
            mapping: {
              childFullName: 'UF_CRM_CHILD',
              childBirthDate: 'UF_CRM_BIRTH',
              childIin: 'UF_CRM_IIN',
              parentFirstName: 'NAME',
              parentLastName: 'LAST_NAME',
              parentPhone: 'PHONE',
              comment: 'COMMENTS',
            },
            branch: { field: 'UF_CRM_BRANCH', map: { Центр: f.a1, Север: f.a2 } },
            childDefaultStatus: 'TRIAL',
          },
        }),
    );
    expect(view).toMatchObject({
      status: 'CONFIGURED',
      statusLabel: 'Настроено, не проверено',
      hasRestWebhookUrl: true,
      hasApplicationToken: true,
      portalUrl: 'https://portal-a.bitrix24.kz',
      settingsIssues: [],
      missing: [],
    });
    expect(view.settings.revision).toBe(1);
    f.connA = view.connectionId as string;
    const serialized = JSON.stringify(view);
    expect(serialized).not.toContain(REST_CODE);
    expect(serialized).not.toContain(TOKEN_A);

    const row = await t.prisma.integrationConnection.findUniqueOrThrow({ where: { id: f.connA } });
    expect(row.credentialsEncrypted).toBeTruthy();
    expect(row.credentialsEncrypted).not.toContain(REST_CODE);
    expect(row.webhookSecretHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(row.settings)).not.toContain(REST_CODE);
    expect(row.baseUrl).toBe('https://portal-a.bitrix24.kz');

    // Проверка REST-доступа (подставной адаптер): успех не делает подключение «Подключено» без реального события.
    const check = await ok<CrmCheckResult>(
      as('sys').post(`${API}/check`).send({ organizationId: f.orgA }),
    );
    expect(check).toMatchObject({ ok: true, status: 'CONFIGURED' });
  });

  it('неверный токен: 401, запись в журнале, события и карточки нет; токен другой организации не подходит', async () => {
    lead('501');
    const before = await counts();
    expect((await webhook(f.connA as string, { token: 'x'.repeat(32) })).status).toBe(401);
    expect((await webhook(f.connA as string, { token: null })).status).toBe(401);
    expect((await webhook(f.connA as string, { token: TOKEN_B })).status).toBe(401);
    const after = await counts();
    expect(after.children).toBe(before.children);
    expect(after.inbound).toBe(before.inbound);
    // Безопасность M3: три отказа за минуту — одна строка журнала (остальные подавлены, kind фиксирован).
    expect(after.log).toBe(before.log + 1);
    expect(addSpy).not.toHaveBeenCalled();
    const rejected = await ok<Paginated<Bitrix24JournalEntryView>>(
      as('sys').get(`${API}/journal?organizationId=${f.orgA}&action=BITRIX24_REJECTED`),
    );
    expect(rejected.meta.total).toBe(1);
    expect(rejected.items[0]?.error).toContain('токен');
    const row = await t.prisma.integrationLog.findFirstOrThrow({
      where: { action: 'BITRIX24_REJECTED' },
    });
    expect(row.kind).toBe('REJECTED');
  });

  it('верный вебхук: карточка и родитель создаются один раз, связь и аудит в одной транзакции; общий секрет в заголовке принимается', async () => {
    const res = await webhook(f.connA as string);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ accepted: true, duplicate: false });
    expect(addSpy).toHaveBeenCalledTimes(1);
    const inbound = await inboundRow('501');
    expect(inbound).toMatchObject({ status: 'RECEIVED', entityType: 'LEAD', attempts: 0 });
    // Тело запроса и токен не сохраняются.
    expect(JSON.stringify(inbound)).not.toContain(TOKEN_A);

    expect(await ingest().process(inbound.id)).toEqual({ state: 'DONE' });
    const done = await inboundRow('501');
    expect(done).toMatchObject({ status: 'PROCESSED', resultAction: 'CREATED', attempts: 1 });
    const child = await t.prisma.child.findUniqueOrThrow({
      where: { id: done.childId as string },
      include: {
        branches: true,
        parents: { include: { parent: true } },
        comments: true,
        createdBy: true,
      },
    });
    expect(child).toMatchObject({
      lastName: 'Тестов',
      firstName: 'Тимур',
      middleName: 'Тестович',
      status: 'TRIAL',
      iinHash: null,
      organizationId: f.orgA,
    });
    expect(child.birthDate.toISOString().slice(0, 10)).toBe('2018-05-14');
    expect(child.branches.map((b) => b.branchId)).toEqual([f.a1]);
    expect(child.parents).toHaveLength(1);
    expect(child.parents[0]?.parent).toMatchObject({
      phone: '+77010000001',
      lastName: 'Тестова',
      organizationId: f.orgA,
    });
    expect(child.comments[0]?.text).toBe('Хочет по вечерам');
    // Технический пользователь: заблокирован, войти нельзя.
    expect(child.createdBy).toMatchObject({
      status: 'BLOCKED',
      email: 'integration-bitrix24@system.invalid',
    });

    const link = await t.prisma.integrationExternalLink.findFirstOrThrow({
      where: { externalId: '501' },
    });
    expect(link).toMatchObject({
      provider: 'BITRIX24',
      entityType: 'LEAD',
      childId: child.id,
      organizationId: f.orgA,
    });
    const audit = await t.prisma.auditLog.findMany({ where: { entityId: child.id } });
    expect(audit.map((a) => a.action)).toEqual(
      expect.arrayContaining(['child.created', 'integrations.bitrix24.child_created']),
    );
    const conn = await t.prisma.integrationConnection.findUniqueOrThrow({ where: { id: f.connA } });
    expect(conn).toMatchObject({ status: 'CONNECTED' });
    expect(conn.lastSuccessAt).toBeTruthy();

    const steps = await ok<Paginated<Bitrix24JournalEntryView>>(
      as('sys').get(
        `${API}/journal?organizationId=${f.orgA}&inboundEventId=${inbound.id}&pageSize=50`,
      ),
    );
    expect(steps.items.map((i) => i.action).sort()).toEqual([
      'BITRIX24_CREATED',
      'BITRIX24_RECEIVED',
    ]);
    f.child501 = child.id;

    // Повторная обработка завершённого события ничего не делает.
    expect(await ingest().process(inbound.id)).toEqual({ state: 'SKIP' });

    // Общий секрет в заголовке (вместо application_token) также допустим — для другого события.
    lead('510', {
      UF_CRM_CHILD: 'Заголовков Гоша',
      PHONE: '+7 701 000 00 10',
      LAST_NAME: 'Заголовкова',
    });
    ts += 1;
    const viaHeader = await http()
      .post(`${API}/webhook/${f.connA}`)
      .set('X-Webhook-Token', TOKEN_A)
      .type('form')
      .send({ event: 'ONCRMLEADADD', data: { FIELDS: { ID: '510' } }, ts: String(ts) });
    expect(viaHeader.status).toBe(200);
    expect(viaHeader.body.accepted).toBe(true);
  });

  it('повторная доставка того же события: второго задания и карточки нет', async () => {
    const before = await counts();
    const calls = addSpy.mock.calls.length;
    const res = await webhook(f.connA as string, { ts: firstTs });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ accepted: false, duplicate: true });
    expect(addSpy.mock.calls.length).toBe(calls);
    const after = await counts();
    expect(after.inbound).toBe(before.inbound);
    expect(after.children).toBe(before.children);
    const dup = await ok<Paginated<Bitrix24JournalEntryView>>(
      as('sys').get(`${API}/journal?organizationId=${f.orgA}&action=BITRIX24_DUPLICATE`),
    );
    expect(dup.meta.total).toBe(1);
  });

  it('обновление лида: тот же ребёнок обновляется, второй карточки нет; без изменений — SKIPPED', async () => {
    const before = await t.prisma.child.count();
    lead('501', { UF_CRM_CHILD: 'Тестов Тимур Тестович', UF_CRM_BIRTH: '2018-05-15' });
    ts += 100;
    await webhook(f.connA as string, { event: 'ONCRMLEADUPDATE', ts });
    const row = await inboundRow('501');
    expect(row.eventType).toBe('ONCRMLEADUPDATE');
    expect(await ingest().process(row.id)).toEqual({ state: 'DONE' });
    expect(await inboundRow('501')).toMatchObject({
      status: 'PROCESSED',
      resultAction: 'UPDATED',
      childId: f.child501,
    });
    const child = await t.prisma.child.findUniqueOrThrow({ where: { id: f.child501 as string } });
    expect(child.birthDate.toISOString().slice(0, 10)).toBe('2018-05-15');
    expect(await t.prisma.child.count()).toBe(before);
    expect(await t.prisma.integrationExternalLink.count({ where: { externalId: '501' } })).toBe(1);
    expect(
      (await t.prisma.auditLog.findMany({ where: { entityId: f.child501 } })).map((a) => a.action),
    ).toEqual(expect.arrayContaining(['integrations.bitrix24.child_updated', 'child.updated']));

    ts += 100;
    await webhook(f.connA as string, { event: 'ONCRMLEADUPDATE', ts });
    const again = await inboundRow('501');
    await ingest().process(again.id);
    expect(await inboundRow('501')).toMatchObject({ status: 'PROCESSED', resultAction: 'SKIPPED' });
  });

  it('тип события отключён в настройках: событие помечается «Пропущено», задание не ставится', async () => {
    const calls = addSpy.mock.calls.length;
    const res = await webhook(f.connA as string, { event: 'ONCRMDEALADD', id: '900', ts: ++ts });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ accepted: false, ignored: true });
    expect(addSpy.mock.calls.length).toBe(calls);
    expect(await inboundRow('900')).toMatchObject({
      status: 'IGNORED',
      error: 'Тип события отключён в настройках',
    });
    // Событие с давней меткой времени (воспроизведение перехваченного запроса) тоже не обрабатывается.
    const old = await webhook(f.connA as string, { id: '901', ts: 1_000_000_000 });
    expect(old.body).toMatchObject({ accepted: false, ignored: true });
  });

  it('нет телефона родителя в формате +7: карточка не создаётся, ошибка в журнале; после исправления — ручной повтор создаёт карточку', async () => {
    const before = await counts();
    lead('502', { UF_CRM_CHILD: 'Безтелефонов Борис', PHONE: [{ VALUE: '12345' }] });
    await webhook(f.connA as string, { id: '502', ts: ++ts });
    const row = await inboundRow('502');
    expect(await ingest().process(row.id)).toEqual({ state: 'DONE' });
    expect(await inboundRow('502')).toMatchObject({
      status: 'FAILED',
      error: 'Нет телефона родителя в формате +7',
      childId: null,
    });
    const after = await counts();
    expect(after.children).toBe(before.children);
    expect(after.parents).toBe(before.parents);
    expect(await t.prisma.child.count({ where: { lastName: 'Безтелефонов' } })).toBe(0);
    expect(await t.prisma.integrationExternalLink.count({ where: { externalId: '502' } })).toBe(0);
    const failed = await ok<Paginated<Bitrix24JournalEntryView>>(
      as('sys').get(`${API}/journal?organizationId=${f.orgA}&inboundEventId=${row.id}`),
    );
    expect(failed.items.find((i) => i.action === 'BITRIX24_FAILED')).toMatchObject({
      status: 'NO_PARENT_PHONE',
      error: 'Нет телефона родителя в формате +7',
    });
    const events = await ok<Paginated<Bitrix24InboundItemView>>(
      as('sys').get(`${API}/events?organizationId=${f.orgA}&status=FAILED`),
    );
    expect(events.items.find((i) => i.id === row.id)).toMatchObject({
      canRerun: true,
      status: 'FAILED',
    });

    // Права на повтор и изоляция.
    expect(await code(as('orgb').post(`${API}/events/${row.id}/rerun`).send({}))).toBe(404);
    expect(await code(as('adminA1').post(`${API}/events/${row.id}/rerun`).send({}))).toBe(403);

    lead('502', { UF_CRM_CHILD: 'Безтелефонов Борис', PHONE: [{ VALUE: '+7 701 000 00 02' }] });
    const rerun = await ok<Bitrix24InboundItemView>(
      as('sys').post(`${API}/events/${row.id}/rerun`).send({}),
    );
    expect(rerun).toMatchObject({ status: 'RECEIVED', attempts: 0 });
    await ingest().process(row.id);
    expect(await inboundRow('502')).toMatchObject({ status: 'PROCESSED', resultAction: 'CREATED' });
    expect(await t.prisma.child.count({ where: { lastName: 'Безтелефонов' } })).toBe(1);
    // Повторять уже обработанное нельзя.
    expect(await code(as('sys').post(`${API}/events/${row.id}/rerun`).send({}))).toBe(409);
  });

  it('дубль по ИИН: новая карточка не создаётся, сущность связывается с существующей', async () => {
    const iin = nextTestIin();
    const crypto = t.app.get(PiiCryptoService);
    const enc = crypto.encryptIin(iin);
    const existing = await t.prisma.child.create({
      data: {
        organizationId: f.orgA as string,
        lastName: 'Существов',
        firstName: 'Семён',
        searchName: 'существов семён',
        birthDate: new Date('2017-03-03T00:00:00Z'),
        status: 'ACTIVE',
        iinEncrypted: enc.ciphertext,
        iinKeyVersion: enc.keyVersion,
        iinHash: crypto.hashIin(iin),
      },
    });
    await t.prisma.childBranch.create({
      data: { childId: existing.id, branchId: f.a1 as string, organizationId: f.orgA as string },
    });
    const before = await counts();
    // В Битрикс24 другое написание ФИО и другой родитель — совпадает только ИИН.
    lead('503', {
      UF_CRM_CHILD: 'Иной Сеня',
      UF_CRM_IIN: iin,
      PHONE: '+7 701 000 00 03',
      LAST_NAME: 'Иная',
    });
    await webhook(f.connA as string, { id: '503', ts: ++ts });
    const row = await inboundRow('503');
    await ingest().process(row.id);
    expect(await inboundRow('503')).toMatchObject({
      status: 'PROCESSED',
      resultAction: 'LINKED',
      childId: existing.id,
    });
    const after = await counts();
    expect(after.children).toBe(before.children);
    expect(after.parents).toBe(before.parents);
    expect(
      await t.prisma.integrationExternalLink.findFirstOrThrow({ where: { externalId: '503' } }),
    ).toMatchObject({ childId: existing.id });
    f.iin = iin;
    f.iinChild = existing.id;
  });

  it('создание с ИИН: ИИН хранится зашифрованно; повторный ИИН другой организации не конфликтует (изоляция)', async () => {
    const iin = nextTestIin();
    lead('504', {
      UF_CRM_CHILD: 'Ииновых Иван',
      UF_CRM_IIN: iin,
      PHONE: '+7 701 000 00 04',
      LAST_NAME: 'Ииновых',
    });
    await webhook(f.connA as string, { id: '504', ts: ++ts });
    const row = await inboundRow('504');
    await ingest().process(row.id);
    const done = await inboundRow('504');
    expect(done).toMatchObject({ status: 'PROCESSED', resultAction: 'CREATED' });
    const child = await t.prisma.child.findUniqueOrThrow({ where: { id: done.childId as string } });
    expect(child.iinEncrypted).toBeTruthy();
    expect(child.iinEncrypted).not.toContain(iin);
    const logDump = JSON.stringify([
      await t.prisma.integrationLog.findMany(),
      await t.prisma.auditLog.findMany(),
      await t.prisma.integrationInboundEvent.findMany(),
    ]);
    expect(logDump).not.toContain(iin);
  });

  it('совпадение «телефон родителя + ФИО ребёнка + дата рождения»: связывается с существующей карточкой; одни ФИО и дата — ручная проверка', async () => {
    const before = await counts();
    // Тот же ребёнок и родитель, что в лиде 501 (но другая сущность Битрикс24 — лид 505).
    lead('505', { UF_CRM_BIRTH: '2018-05-15', UF_CRM_BRANCH: 'Север' });
    await webhook(f.connA as string, { id: '505', ts: ++ts });
    const row = await inboundRow('505');
    await ingest().process(row.id);
    expect(await inboundRow('505')).toMatchObject({
      status: 'PROCESSED',
      resultAction: 'LINKED',
      childId: f.child501,
    });
    const mid = await counts();
    expect(mid.children).toBe(before.children);
    expect(mid.parents).toBe(before.parents);

    // Те же ФИО и дата рождения, но другой родитель — возможный дубль: без подтверждения не создаём.
    lead('506', {
      UF_CRM_BIRTH: '2018-05-15',
      PHONE: '+7 701 000 00 06',
      LAST_NAME: 'Другая',
      NAME: 'Мама',
    });
    await webhook(f.connA as string, { id: '506', ts: ++ts });
    const row2 = await inboundRow('506');
    await ingest().process(row2.id);
    expect(await inboundRow('506')).toMatchObject({ status: 'FAILED', childId: null });
    expect((await inboundRow('506')).error).toContain('Возможный дубль');
    expect((await counts()).children).toBe(before.children);
  });

  it('параллельная обработка двух событий одной сущности: карточка и родитель создаются один раз', async () => {
    lead('800', { UF_CRM_CHILD: 'Гонкин Гоша', PHONE: '+7 701 000 00 80', LAST_NAME: 'Гонкина' });
    await webhook(f.connA as string, { id: '800', ts: ++ts });
    await webhook(f.connA as string, { id: '800', ts: ++ts, event: 'ONCRMLEADUPDATE' });
    const rows = await t.prisma.integrationInboundEvent.findMany({
      where: { leadExternalId: '800' },
    });
    expect(rows).toHaveLength(2);
    await Promise.all(rows.map((r) => ingest().process(r.id)));
    // Проигравший захват может уйти на повтор — повторяем до завершения.
    for (let i = 0; i < 3; i++) for (const r of rows) await ingest().process(r.id);
    const after = await t.prisma.integrationInboundEvent.findMany({
      where: { leadExternalId: '800' },
    });
    expect(after.every((r) => r.status === 'PROCESSED')).toBe(true);
    expect(await t.prisma.child.count({ where: { lastName: 'Гонкин' } })).toBe(1);
    expect(await t.prisma.parent.count({ where: { phone: '+77010000080' } })).toBe(1);
    expect(await t.prisma.integrationExternalLink.count({ where: { externalId: '800' } })).toBe(1);
  });

  it('невалидные данные и чужой филиал: отказ с причиной, записи нет', async () => {
    const before = await counts();
    lead('507', { UF_CRM_CHILD: 'Цифры123 Имя', PHONE: '+7 701 000 00 07' });
    await webhook(f.connA as string, { id: '507', ts: ++ts });
    const row = await inboundRow('507');
    await ingest().process(row.id);
    expect(await inboundRow('507')).toMatchObject({ status: 'FAILED' });
    expect((await inboundRow('507')).error).toContain('Недопустимые данные');
    // Значение филиала не найдено и филиала по умолчанию нет.
    lead('508', {
      UF_CRM_BRANCH: 'Неизвестный',
      PHONE: '+7 701 000 00 08',
      UF_CRM_CHILD: 'Филиалов Фёдор',
    });
    await webhook(f.connA as string, { id: '508', ts: ++ts });
    const row2 = await inboundRow('508');
    await ingest().process(row2.id);
    expect(await inboundRow('508')).toMatchObject({
      status: 'FAILED',
      error: 'Не удалось определить филиал по данным Битрикс24',
    });
    expect((await counts()).children).toBe(before.children);
  });

  it('временные ошибки: повторы с backoff (FAILED_RETRY) и конечная ошибка после исчерпания попыток; видно в журнале; повтор вручную', async () => {
    portal.set('LEAD:520', {
      outcome: 'TRANSIENT_ERROR',
      error: 'Битрикс24 ответил 503 (QUERY_LIMIT_EXCEEDED)',
    });
    await webhook(f.connA as string, { id: '520', ts: ++ts });
    const row = await inboundRow('520');
    for (let i = 1; i <= 4; i++) {
      expect(await ingest().process(row.id)).toEqual({ state: 'RETRY' });
      expect(await inboundRow('520')).toMatchObject({ status: 'FAILED_RETRY', attempts: i });
    }
    expect(await ingest().process(row.id)).toEqual({ state: 'DONE' });
    const final = await inboundRow('520');
    expect(final).toMatchObject({ status: 'FAILED', attempts: 5 });
    expect(final.error).toContain('исчерпано попыток');
    const journal = await ok<Paginated<Bitrix24JournalEntryView>>(
      as('sys').get(`${API}/journal?organizationId=${f.orgA}&inboundEventId=${row.id}&pageSize=50`),
    );
    expect(journal.items.filter((i) => i.action === 'BITRIX24_RETRY')).toHaveLength(4);
    expect(journal.items.filter((i) => i.action === 'BITRIX24_FAILED')).toHaveLength(1);
    const conn = await ok<Bitrix24ConnectionView>(as('sys').get(`${API}?organizationId=${f.orgA}`));
    expect(conn.counters.failed).toBeGreaterThan(0);
    // Сбой соединения (доступ отклонён) отражается в статусе подключения.
    portal.set('LEAD:521', {
      outcome: 'PERMANENT_ERROR',
      error: 'Битрикс24 ответил 401 — доступ отклонён',
      connectionFailure: true,
    });
    await webhook(f.connA as string, { id: '521', ts: ++ts });
    const row2 = await inboundRow('521');
    await ingest().process(row2.id);
    expect(await inboundRow('521')).toMatchObject({ status: 'FAILED' });
    expect(
      (await t.prisma.integrationConnection.findUniqueOrThrow({ where: { id: f.connA } })).status,
    ).toBe('ERROR');
    // Реальное событие снова подтверждает подключение.
    lead('522', {
      UF_CRM_CHILD: 'Восстанов Вова',
      PHONE: '+7 701 000 00 22',
      LAST_NAME: 'Восстанова',
    });
    await webhook(f.connA as string, { id: '522', ts: ++ts });
    await ingest().process((await inboundRow('522')).id);
    expect(
      (await t.prisma.integrationConnection.findUniqueOrThrow({ where: { id: f.connA } })).status,
    ).toBe('CONNECTED');
  });

  it('пробный прогон: ничего не пишет; вердикты; ИИН в ответ не возвращается; чужая организация недоступна', async () => {
    const iin = nextTestIin();
    const before = await counts();
    const sample = (fields: Record<string, unknown>) => ({
      organizationId: f.orgA,
      entityType: 'LEAD',
      sample: {
        fields: {
          NAME: 'Проба',
          LAST_NAME: 'Пробная',
          PHONE: [{ VALUE: '+7 701 000 00 30' }],
          UF_CRM_CHILD: 'Пробный Паша',
          UF_CRM_BIRTH: '2019-01-02',
          UF_CRM_BRANCH: 'Центр',
          UF_CRM_IIN: iin,
          ...fields,
        },
      },
    });
    const create = await ok<Bitrix24DryRunResult>(
      as('sys').post(`${API}/dry-run`).send(sample({})),
    );
    expect(create).toMatchObject({ verdict: 'WOULD_CREATE', written: false });
    expect(create.card).toMatchObject({ branchId: f.a1, status: 'TRIAL', child: { hasIin: true } });
    expect(JSON.stringify(create)).not.toContain(iin);

    const noPhone = await ok<Bitrix24DryRunResult>(
      as('sys')
        .post(`${API}/dry-run`)
        .send(sample({ PHONE: [] })),
    );
    expect(noPhone).toMatchObject({
      verdict: 'REJECTED',
      reasonCode: 'NO_PARENT_PHONE',
      reason: 'Нет телефона родителя в формате +7',
    });

    const linked = await ok<Bitrix24DryRunResult>(
      as('sys')
        .post(`${API}/dry-run`)
        .send(sample({ UF_CRM_IIN: f.iin })),
    );
    expect(linked).toMatchObject({
      verdict: 'WOULD_LINK',
      matchedBy: 'IIN',
      matchedChildId: f.iinChild,
    });

    // Безопасность L6: без children.iin.read совпадение по ИИН — только вердикт, без способа и id.
    const blind = await ok<Bitrix24DryRunResult>(
      as('orga')
        .post(`${API}/dry-run`)
        .send(sample({ UF_CRM_IIN: f.iin })),
    );
    expect(blind).toMatchObject({
      verdict: 'WOULD_LINK',
      matchedBy: null,
      matchedChildId: null,
    });

    // Несохранённое соответствие: другое поле телефона.
    const override = await ok<Bitrix24DryRunResult>(
      as('sys')
        .post(`${API}/dry-run`)
        .send({
          ...sample({ UF_PHONE2: '+7 701 000 00 31', PHONE: [] }),
          settings: { mapping: { parentPhone: 'UF_PHONE2' } },
        }),
    );
    expect(override.verdict).toBe('WOULD_CREATE');

    expect(await counts()).toEqual(before);
    expect(await code(as('orgb').post(`${API}/dry-run`).send(sample({})))).toBe(403);
  });

  it('изоляция организаций: своя связь и дубли только внутри организации; вебхук чужого подключения не принимает токен другой организации', async () => {
    // Организация B: своё подключение и соответствие; лид с тем же ИИН, что у ребёнка организации A.
    await ok<Bitrix24ConnectionView>(
      as('orgb')
        .put(API)
        .send({
          organizationId: f.orgB,
          restWebhookUrl: 'https://portal-b.bitrix24.kz/rest/2/bBbBbBbBbBbBbBbB/',
          applicationToken: TOKEN_B,
          settings: {
            mapping: {
              childFullName: 'UF_CRM_CHILD',
              childBirthDate: 'UF_CRM_BIRTH',
              childIin: 'UF_CRM_IIN',
              parentFirstName: 'NAME',
              parentLastName: 'LAST_NAME',
              parentPhone: 'PHONE',
            },
            branch: { defaultBranchId: f.b1 },
          },
        }),
    );
    const connB = (
      await t.prisma.integrationConnection.findFirstOrThrow({
        where: { organizationId: f.orgB, provider: 'BITRIX24' },
      })
    ).id;
    // Филиал организации A в настройках B недопустим.
    expect(
      await code(
        as('orgb')
          .put(API)
          .send({ organizationId: f.orgB, settings: { branch: { defaultBranchId: f.a1 } } }),
      ),
    ).toBe(400);

    lead('600', {
      UF_CRM_IIN: f.iin,
      UF_CRM_CHILD: 'Бэшный Боря',
      PHONE: '+7 701 000 00 60',
      UF_CRM_BIRTH: '2016-06-06',
    });
    // Токен организации A не подходит подключению B и наоборот.
    expect((await webhook(connB, { id: '600', token: TOKEN_A })).status).toBe(401);
    expect((await webhook(f.connA as string, { id: '600', token: TOKEN_B })).status).toBe(401);
    expect((await webhook(connB, { id: '600', token: TOKEN_B, ts: ++ts })).status).toBe(200);
    const row = await t.prisma.integrationInboundEvent.findFirstOrThrow({
      where: { connectionId: connB, leadExternalId: '600' },
    });
    await ingest().process(row.id);
    const done = await t.prisma.integrationInboundEvent.findUniqueOrThrow({
      where: { id: row.id },
    });
    expect(done).toMatchObject({
      status: 'PROCESSED',
      resultAction: 'CREATED',
      organizationId: f.orgB,
    });
    const child = await t.prisma.child.findUniqueOrThrow({
      where: { id: done.childId as string },
      include: { branches: true },
    });
    expect(child.organizationId).toBe(f.orgB);
    expect(child.branches.map((b) => b.branchId)).toEqual([f.b1]);
    expect(child.id).not.toBe(f.iinChild);

    // Организация A не видит события организации B и наоборот.
    const eventsA = await ok<Paginated<Bitrix24InboundItemView>>(
      as('sys').get(`${API}/events?organizationId=${f.orgA}&pageSize=100`),
    );
    expect(eventsA.items.every((i) => i.organizationId === f.orgA)).toBe(true);
    const eventsB = await ok<Paginated<Bitrix24InboundItemView>>(
      as('orgb').get(`${API}/events?organizationId=${f.orgB}`),
    );
    expect(eventsB.items.map((i) => i.entityExternalId)).toEqual(['600']);
    expect(
      await code(
        as('orgb')
          .post(`${API}/events/${(await inboundRow('502')).id}/rerun`)
          .send({}),
      ),
    ).toBe(404);
  });

  it('основной CRM-провайдер: смена только явным действием с аудитом; исходящие события идут в выбранного провайдера', async () => {
    expect(
      await code(
        as('sys')
          .put(`${API}/primary-provider`)
          .send({ organizationId: f.orgA, provider: 'BITRIX24' }),
      ),
    ).toBe(400);
    expect(
      await code(
        as('orgb')
          .put(`${API}/primary-provider`)
          .send({ organizationId: f.orgA, provider: 'BITRIX24', confirm: true }),
      ),
    ).toBe(403);
    const outbox = t.app.get(CrmOutboxService);
    const enqueue = (key: string) =>
      outbox.enqueue(t.prisma, {
        organizationId: f.orgA as string,
        kind: 'FIRST_SALE',
        entityType: 'Child',
        childId: f.child501 as string,
        payload: {},
        dedupeKey: key,
      });
    // По умолчанию AmoCRM (подключения нет) — NOT_CONNECTED.
    expect((await enqueue('b24-test-1')).event).toMatchObject({
      provider: 'AMOCRM',
      status: 'NOT_CONNECTED',
    });

    const view = await ok<Bitrix24PrimaryProviderView>(
      as('sys')
        .put(`${API}/primary-provider`)
        .send({ organizationId: f.orgA, provider: 'BITRIX24', confirm: true }),
    );
    expect(view).toMatchObject({ primaryProvider: 'BITRIX24', primaryProviderLabel: 'Битрикс24' });
    const audit = await t.prisma.auditLog.findFirstOrThrow({
      where: { action: 'integrations.crm.primary_changed' },
    });
    expect(audit.organizationId).toBe(f.orgA);
    expect(JSON.stringify(audit)).toContain('BITRIX24');

    const e = (await enqueue('b24-test-2')).event;
    expect(e).toMatchObject({ provider: 'BITRIX24', status: 'PENDING' });
    // Доставка: подставной адаптер Битрикс24 (без реальных вызовов); связь «сущность → карточка» попадает в конверт.
    const envelope = await outbox.envelope(e);
    expect(envelope.leadExternalId).toBe('LEAD:501');
    const delivered = await outbox.dispatchOne(e.id);
    expect(delivered).toMatchObject({ provider: 'BITRIX24', status: 'SENT' });

    const status = await ok<CrmStatusView>(
      as('sys').get(`/api/v1/integrations/crm/status?organizationId=${f.orgA}`),
    );
    expect(status).toMatchObject({
      provider: 'BITRIX24',
      primaryProvider: 'BITRIX24',
      status: 'CONNECTED',
    });

    await ok<Bitrix24PrimaryProviderView>(
      as('sys')
        .put(`${API}/primary-provider`)
        .send({ organizationId: f.orgA, provider: 'NONE', confirm: true }),
    );
    expect((await enqueue('b24-test-3')).event).toMatchObject({ status: 'NOT_CONNECTED' });
    // Без изменений провайдера повторная запись аудита не создаётся.
    await ok(
      as('sys')
        .put(`${API}/primary-provider`)
        .send({ organizationId: f.orgA, provider: 'NONE', confirm: true }),
    );
    expect(
      await t.prisma.auditLog.count({ where: { action: 'integrations.crm.primary_changed' } }),
    ).toBe(2);
    await ok(
      as('sys')
        .put(`${API}/primary-provider`)
        .send({ organizationId: f.orgA, provider: 'AMOCRM', confirm: true }),
    );
    expect(
      (
        await ok<Bitrix24PrimaryProviderView>(
          as('sys').get(`${API}/primary-provider?organizationId=${f.orgA}`),
        )
      ).primaryProvider,
    ).toBe('AMOCRM');
  });

  it('секреты не попадают в журнал, аудит, события и уведомления; очистка секретов возвращает «Не подключено»', async () => {
    const dump = JSON.stringify([
      await t.prisma.auditLog.findMany(),
      await t.prisma.integrationLog.findMany(),
      await t.prisma.integrationInboundEvent.findMany(),
      await t.prisma.notification.findMany(),
    ]);
    for (const secret of [REST_CODE, TOKEN_A, TOKEN_B, 'bBbBbBbBbBbBbBbB'])
      expect(dump).not.toContain(secret);

    const cleared = await ok<Bitrix24ConnectionView>(
      as('sys').put(API).send({ organizationId: f.orgA, clearRestWebhookUrl: true }),
    );
    expect(cleared).toMatchObject({
      status: 'NOT_CONNECTED',
      statusLabel: 'Не подключено',
      hasRestWebhookUrl: false,
      portalUrl: null,
    });
    // Без REST-вебхука событие не может быть обработано: честная ошибка «Не подключено».
    const callsBefore = fetchCalls;
    await webhook(f.connA as string, { id: '700', ts: ++ts });
    const row = await inboundRow('700');
    await ingest().process(row.id);
    expect(await inboundRow('700')).toMatchObject({ status: 'FAILED' });
    expect((await inboundRow('700')).error).toContain('Не подключено');
    expect(fetchCalls).toBe(callsBefore);
  });

  it('реестр интеграций показывает Битрикс24 как реализованный адаптер со ссылкой на свой раздел', async () => {
    const list = await ok<
      {
        provider: string;
        adapterImplemented: boolean;
        configurePath: string | null;
        status: string;
      }[]
    >(as('sys').get(`/api/v1/integrations/registry?organizationId=${f.orgA}`));
    expect(list.find((e) => e.provider === 'BITRIX24')).toMatchObject({
      adapterImplemented: true,
      configurePath: '/integrations/bitrix24',
    });
    // Общий PUT реестра не меняет Битрикс24: настройка — только в своём разделе.
    expect(
      await code(
        as('sys')
          .put('/api/v1/integrations/registry/BITRIX24')
          .send({ organizationId: f.orgA, settings: {} }),
      ),
    ).toBe(409);
  });
});
