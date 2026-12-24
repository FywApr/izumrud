import {
  PERMISSIONS,
  type PermissionCode,
  type QueueMonitorView,
  type RegistryCheckResult,
  type RegistryEntryView,
} from '@izumrud/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CrmAdapter, CrmOutcome } from '../src/modules/integrations/crm/crm-adapter.js';
import { CrmAdapterRegistry } from '../src/modules/integrations/crm/crm-adapter.registry.js';
import { CrmOutboxService } from '../src/modules/integrations/crm/crm-outbox.service.js';
import { backoffDelayMs } from '../src/modules/integrations/crm/retry-policy.js';
import { GoogleDriveStorageProvider } from '../src/modules/storage/providers/google-drive-storage.provider.js';
import {
  createFranchiseOrganization,
  createTestApp,
  createUser,
  grantFranchisePackage,
  login,
  resetDatabase,
  seedCatalog,
  type TestApp,
} from './support/test-app.js';

/**
 * Единый реестр интеграций (ТЗ 2.5.15; ADR-074) на реальной PostgreSQL и Redis (*_test). Реальные провайдеры не
 * вызываются: адаптер CRM подменяется управляемой заглушкой только в тесте; для Kaspi/Halyk/Drive адаптеров нет.
 */
const P = PERMISSIONS;
const api = '/api/v1';
const SECRET_VALUE = 'KASPI-SECRET-VALUE-0001-synthetic-do-not-leak';
const CRM_TOKEN = 'synthetic-amocrm-token-0123456789-abcdefghijklmnop';

const REGISTRY_ADMIN: PermissionCode[] = [
  P.INTEGRATIONS_REGISTRY_READ,
  P.INTEGRATIONS_REGISTRY_MANAGE,
  P.API_CLIENTS_MANAGE,
];

describe('Реестр интеграций (integration)', () => {
  let t: TestApp;
  const tokens: Record<string, string> = {};
  const f: Record<string, string> = {};
  const http = () => request(t.app.getHttpServer());
  const as = (who: string) => ({
    get: (url: string) => http().get(`${api}${url}`).set('Authorization', `Bearer ${tokens[who]}`),
    post: (url: string) =>
      http().post(`${api}${url}`).set('Authorization', `Bearer ${tokens[who]}`),
    put: (url: string) => http().put(`${api}${url}`).set('Authorization', `Bearer ${tokens[who]}`),
  });
  async function ok<T>(p: PromiseLike<request.Response>, status = 200): Promise<T> {
    const res = await p;
    if (res.status !== status)
      throw new Error(`expected ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body as T;
  }
  const status = async (p: PromiseLike<request.Response>) => (await p).status;

  let next: CrmOutcome = { outcome: 'SENT', externalId: '1' };
  let throwError: Error | null = null;
  const fake: CrmAdapter = {
    provider: 'AMOCRM',
    checkConnection: () => Promise.resolve(next),
    pushEvent: () => (throwError ? Promise.reject(throwError) : Promise.resolve(next)),
    initiateCall: () => Promise.resolve(next),
    sendMessage: () => Promise.resolve(next),
    fetchLead: () => Promise.resolve({ outcome: 'NOT_FOUND' }),
  };
  let createSpy: ReturnType<typeof vi.spyOn>;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    await seedCatalog(t.prisma, { network_manager: REGISTRY_ADMIN, administrator: REGISTRY_ADMIN });
    const prisma = t.prisma;
    const orgA = await prisma.organization.create({ data: { name: 'Орг A', type: 'OWN' } });
    const orgB = await prisma.organization.create({ data: { name: 'Орг B', type: 'OWN' } });
    const frOn = await createFranchiseOrganization(prisma, {
      data: { name: 'Франчайзи ON', type: 'FRANCHISE' },
    });
    const frOff = await prisma.organization.create({
      data: { name: 'Франчайзи OFF', type: 'FRANCHISE' },
    });
    await grantFranchisePackage(prisma, frOff.id, ['children']);
    Object.assign(f, { orgA: orgA.id, orgB: orgB.id, frOn: frOn.id, frOff: frOff.id });
    await createUser(prisma, { email: 'sys@reg.test', role: 'system_admin' });
    await createUser(prisma, {
      email: 'a@reg.test',
      role: 'administrator',
      scopeType: 'ORGANIZATION',
      organizationId: orgA.id,
    });
    await createUser(prisma, {
      email: 'b@reg.test',
      role: 'administrator',
      scopeType: 'ORGANIZATION',
      organizationId: orgB.id,
    });
    await createUser(prisma, {
      email: 'fron@reg.test',
      role: 'administrator',
      scopeType: 'ORGANIZATION',
      organizationId: frOn.id,
    });
    await createUser(prisma, {
      email: 'froff@reg.test',
      role: 'administrator',
      scopeType: 'ORGANIZATION',
      organizationId: frOff.id,
    });
    for (const [k, e] of [
      ['sys', 'sys@reg.test'],
      ['a', 'a@reg.test'],
      ['b', 'b@reg.test'],
      ['frOn', 'fron@reg.test'],
      ['frOff', 'froff@reg.test'],
    ] as const)
      tokens[k] = (await login(t.app, e)).accessToken;
    createSpy = vi.spyOn(t.app.get(CrmAdapterRegistry), 'create').mockImplementation(() => fake);
  });

  afterAll(async () => {
    createSpy?.mockRestore();
    await t?.close();
  });

  it('провайдер без подключения: «Интеграция не подключена», проверка — NOT_AVAILABLE, успех не имитируется', async () => {
    const list = await ok<RegistryEntryView[]>(
      as('a').get(`/integrations/registry?organizationId=${f.orgA}`),
    );
    expect(list.map((e) => e.provider).sort()).toEqual(
      ['AMOCRM', 'BITRIX24', 'FRANCHISE_API', 'GOOGLE_DRIVE', 'HALYK', 'KASPI'].sort(),
    );
    // BITRIX24: адаптер реализован (Б1/Б2) — без подключения «Не подключено», проверка NOT_AVAILABLE.
    expect(list.find((x) => x.provider === 'BITRIX24')).toMatchObject({
      status: 'NOT_CONNECTED',
      adapterImplemented: true,
      configurePath: '/integrations/bitrix24',
    });
    for (const e of list.filter((x) => ['KASPI', 'HALYK', 'GOOGLE_DRIVE'].includes(x.provider))) {
      expect(e).toMatchObject({ status: 'NOT_CONNECTED', adapterImplemented: false });
      expect(e.unavailableReason).toBeTruthy();
    }
    for (const p of ['KASPI', 'HALYK', 'GOOGLE_DRIVE', 'BITRIX24']) {
      const r = await ok<RegistryCheckResult>(
        as('a').post(`/integrations/registry/${p}/check`).send({ organizationId: f.orgA }),
      );
      expect(r.state).toBe('NOT_AVAILABLE');
      expect(r.message).toContain('Интеграция не подключена');
      expect(r.status).toBe('NOT_CONNECTED');
    }
    // Контракт Google Drive отключён: запись не имитируется.
    const drive = t.app.get(GoogleDriveStorageProvider);
    expect((await drive.health()).state).toBe('NOT_AVAILABLE');
    await expect(drive.put()).rejects.toThrow();
  });

  it('секреты: шифруются, не возвращаются, не попадают в аудит, журнал и уведомления; настройки не принимают секреты', async () => {
    const bad = await as('a')
      .put('/integrations/registry/KASPI')
      .send({ organizationId: f.orgA, settings: { apiToken: 'x' } });
    expect(bad.status).toBe(400);

    const saved = await ok<RegistryEntryView>(
      as('a')
        .put('/integrations/registry/KASPI')
        .send({
          organizationId: f.orgA,
          baseUrl: 'https://kaspi.example.test/api',
          settings: { merchantCode: 'M-1', retries: 3, sandbox: true },
          secrets: { clientSecret: SECRET_VALUE },
        }),
    );
    expect(saved).toMatchObject({
      status: 'CONFIGURED',
      settings: { merchantCode: 'M-1', retries: 3 },
    });
    expect(saved.secrets).toEqual([{ key: 'clientSecret', set: true, masked: '********' }]);
    expect(JSON.stringify(saved)).not.toContain(SECRET_VALUE);
    const again = await ok<RegistryEntryView[]>(
      as('a').get(`/integrations/registry?organizationId=${f.orgA}`),
    );
    expect(JSON.stringify(again)).not.toContain(SECRET_VALUE);

    const row = await t.prisma.integrationConnection.findFirstOrThrow({
      where: { organizationId: f.orgA, provider: 'KASPI' },
    });
    expect(row.credentialsEncrypted).toBeTruthy();
    expect(row.credentialsEncrypted).not.toContain(SECRET_VALUE);
    expect(JSON.stringify(row.settings)).not.toContain(SECRET_VALUE);

    // Проверка: реального адаптера Kaspi нет — NOT_AVAILABLE, статус остаётся CONFIGURED (не ACTIVE).
    const check = await ok<RegistryCheckResult>(
      as('a').post('/integrations/registry/KASPI/check').send({ organizationId: f.orgA }),
    );
    expect(check).toMatchObject({ state: 'NOT_AVAILABLE', status: 'CONFIGURED' });

    const dump = JSON.stringify([
      await t.prisma.auditLog.findMany(),
      await t.prisma.integrationLog.findMany(),
      await t.prisma.notification.findMany(),
    ]);
    expect(dump).not.toContain(SECRET_VALUE);
    expect(
      await t.prisma.auditLog.count({ where: { action: 'integrations.registry.updated' } }),
    ).toBe(1);

    // Смена адреса сбрасывает прежние секреты (они не должны уйти на новый хост).
    const moved = await ok<RegistryEntryView>(
      as('a')
        .put('/integrations/registry/KASPI')
        .send({ organizationId: f.orgA, baseUrl: 'https://other.example.test' }),
    );
    expect(moved.secrets).toEqual([]);
    // Явное удаление секрета и отключение.
    await ok<RegistryEntryView>(
      as('a')
        .put('/integrations/registry/KASPI')
        .send({ organizationId: f.orgA, secrets: { token2: 'abcdefgh' }, enabled: false }),
    ).then((e) => expect(e.status).toBe('DISABLED'));
    // AmoCRM и API франчайзи настраиваются своими разделами.
    expect(
      await status(as('a').put('/integrations/registry/AMOCRM').send({ organizationId: f.orgA })),
    ).toBe(409);
  });

  it('тенант-изоляция реестра: чужая организация — 404, журнал фильтруется, без права/пакета — 403', async () => {
    expect(await status(as('b').get(`/integrations/registry?organizationId=${f.orgA}`))).toBe(404);
    expect(
      await status(
        as('b')
          .put('/integrations/registry/KASPI')
          .send({ organizationId: f.orgA, settings: { a: 1 } }),
      ),
    ).toBe(404);
    expect(
      await status(
        as('b').post('/integrations/registry/KASPI/check').send({ organizationId: f.orgA }),
      ),
    ).toBe(404);
    const logB = await ok<{ items: { organizationId: string }[] }>(
      as('b').get('/integrations/registry/log'),
    );
    expect(logB.items.every((i) => i.organizationId !== f.orgA)).toBe(true);
    const logA = await ok<{ items: { organizationId: string; provider: string }[] }>(
      as('a').get('/integrations/registry/log?provider=KASPI'),
    );
    expect(logA.items.length).toBeGreaterThan(0);
    expect(logA.items.every((i) => i.organizationId === f.orgA && i.provider === 'KASPI')).toBe(
      true,
    );
    expect(await status(as('b').get(`/integrations/registry/log?organizationId=${f.orgA}`))).toBe(
      404,
    );
    // Пакет франчайзи без функции «Интеграции» отбирает права реестра.
    expect(await status(as('frOff').get(`/integrations/registry?organizationId=${f.frOff}`))).toBe(
      403,
    );
    expect(await status(as('frOn').get(`/integrations/registry?organizationId=${f.frOn}`))).toBe(
      200,
    );
    // Очереди — только «Сеть».
    expect(await status(as('a').get('/integrations/registry/queues'))).toBe(403);
  });

  it('очередь: ошибка API → повторы с backoff → конечная ошибка (dead) + уведомление → ручной повтор; секреты в ошибке маскируются', async () => {
    const connected = await ok<{ status: string }>(
      as('sys').put('/integrations/crm').send({
        organizationId: f.orgA,
        baseUrl: 'https://izumrud-test.amocrm.ru',
        accessToken: CRM_TOKEN,
      }),
    );
    expect(connected.status).toBe('CONFIGURED');
    const outbox = t.app.get(CrmOutboxService);
    const { event, created } = await outbox.enqueue(t.prisma, {
      organizationId: f.orgA!,
      kind: 'FIRST_SALE',
      entityType: 'Test',
      payload: {},
      dedupeKey: 'reg-test:dead-1',
    });
    expect(created).toBe(true);
    // Идемпотентность постановки: тот же ключ — то же событие, дубликата нет.
    const dup = await outbox.enqueue(t.prisma, {
      organizationId: f.orgA!,
      kind: 'FIRST_SALE',
      entityType: 'Test',
      payload: {},
      dedupeKey: 'reg-test:dead-1',
    });
    expect(dup.created).toBe(false);
    expect(dup.event.id).toBe(event.id);
    expect(
      await t.prisma.integrationOutboxEvent.count({ where: { dedupeKey: 'reg-test:dead-1' } }),
    ).toBe(1);

    next = { outcome: 'TRANSIENT_ERROR', error: 'API вернул 503', connectionFailure: true };
    for (let attempt = 1; attempt <= 6; attempt++) {
      const before = Date.now();
      await outbox.dispatchDue();
      const row = await t.prisma.integrationOutboxEvent.findUniqueOrThrow({
        where: { id: event.id },
      });
      expect(row.attempts).toBe(attempt);
      if (attempt < 6) {
        expect(row.status).toBe('FAILED_RETRY');
        const delay = row.nextAttemptAt!.getTime() - before;
        expect(delay).toBeGreaterThan(backoffDelayMs(attempt) - 5_000);
        expect(delay).toBeLessThan(backoffDelayMs(attempt) + 5_000);
        // До срока событие не захватывается; затем «наступает» срок.
        await outbox.dispatchDue();
        expect(
          (await t.prisma.integrationOutboxEvent.findUniqueOrThrow({ where: { id: event.id } }))
            .attempts,
        ).toBe(attempt);
        await t.prisma.integrationOutboxEvent.update({
          where: { id: event.id },
          data: { nextAttemptAt: new Date(Date.now() - 1000) },
        });
      } else {
        expect(row.status).toBe('FAILED');
        expect(row.nextAttemptAt).toBeNull();
      }
    }
    // Конечная ошибка: автоповторов больше нет.
    await outbox.dispatchDue();
    expect(
      (await t.prisma.integrationOutboxEvent.findUniqueOrThrow({ where: { id: event.id } }))
        .attempts,
    ).toBe(6);
    // Уведомление ответственным (один раз на событие).
    const sysUser = await t.prisma.user.findUniqueOrThrow({ where: { email: 'sys@reg.test' } });
    const dead = await t.prisma.notification.findMany({
      where: { kind: 'INTEGRATION_DEAD', recipientUserId: sysUser.id },
    });
    expect(dead).toHaveLength(1);
    expect(dead[0]?.entityId).toBe(event.id);
    // Мониторинг: событие видно в dead, реестр показывает счётчик очереди.
    const mon = await ok<QueueMonitorView>(as('sys').get('/integrations/registry/queues'));
    expect(mon.deadEvents.map((e) => e.id)).toContain(event.id);
    expect(mon.crmOutbox.FAILED).toBeGreaterThanOrEqual(1);
    expect(mon.bullQueues.map((q) => q.name).sort()).toEqual([
      'analytics-export',
      'crm-inbound',
      'scheduler',
      'system',
    ]);
    for (const q of mon.bullQueues) {
      expect(typeof q.counts.waiting).toBe('number');
      expect(typeof q.counts.failed).toBe('number');
    }
    const reg = await ok<RegistryEntryView[]>(
      as('sys').get(`/integrations/registry?organizationId=${f.orgA}`),
    );
    expect(reg.find((e) => e.provider === 'AMOCRM')?.queue?.dead).toBe(1);

    // Чужой администратор не может повторить; владелец — может; успешный повтор → SENT; повтор SENT — 409.
    expect(await status(as('b').post(`/integrations/registry/events/${event.id}/retry`))).toBe(404);
    next = { outcome: 'SENT', externalId: '77' };
    const retried = await ok<{ status: string }>(
      as('a').post(`/integrations/registry/events/${event.id}/retry`),
    );
    expect(retried.status).toBe('SENT');
    expect(await status(as('a').post(`/integrations/registry/events/${event.id}/retry`))).toBe(409);

    // Исключение адаптера с токеном в тексте: в событии, журнале и уведомлениях токена нет.
    const e2 = await outbox.enqueue(t.prisma, {
      organizationId: f.orgA!,
      kind: 'FIRST_SALE',
      entityType: 'Test',
      payload: {},
      dedupeKey: 'reg-test:throw-1',
    });
    throwError = new Error(`Request failed Bearer ${CRM_TOKEN} at https://x`);
    await outbox.dispatchOne(e2.event.id);
    throwError = null;
    const failed = await t.prisma.integrationOutboxEvent.findUniqueOrThrow({
      where: { id: e2.event.id },
    });
    expect(failed.lastError).toBeTruthy();
    const dump = JSON.stringify([
      failed,
      await t.prisma.integrationLog.findMany(),
      await t.prisma.notification.findMany(),
      await t.prisma.auditLog.findMany(),
    ]);
    expect(dump).not.toContain(CRM_TOKEN);
  });

  it('очереди BullMQ: сетевой администратор видит счётчики и неудавшиеся задания; несуществующая очередь — 404', async () => {
    expect(await status(as('sys').get('/integrations/registry/queues/system/failed'))).toBe(200);
    expect(await status(as('sys').get('/integrations/registry/queues/unknown-queue/failed'))).toBe(
      404,
    );
    expect(
      await status(as('sys').post('/integrations/registry/queues/system/jobs/nope/retry')),
    ).toBe(404);
    expect(await status(as('b').get('/integrations/registry/queues/system/failed'))).toBe(403);
  });
});
