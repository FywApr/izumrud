import {
  PERMISSIONS,
  type CrmActionResult,
  type CrmBulkPreview,
  type CrmBulkResult,
  type CrmCheckResult,
  type CrmConnectionView,
  type CrmEventView,
  type CrmLogEntryView,
  type CrmStatusView,
  type CrmWebhookSecretResult,
  type Paginated,
} from '@izumrud/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CrmAdapter, CrmOutcome } from '../src/modules/integrations/crm/crm-adapter.js';
import { CrmAdapterRegistry } from '../src/modules/integrations/crm/crm-adapter.registry.js';
import { CrmBridgeService } from '../src/modules/integrations/crm/crm-bridge.service.js';
import { CrmDispatcherService } from '../src/modules/integrations/crm/crm-dispatcher.service.js';
import { CrmOutboxService } from '../src/modules/integrations/crm/crm-outbox.service.js';
import { instantOf, todayIn } from '../src/modules/schedule/schedule-time.js';
import {
  createTestApp,
  createUser,
  login,
  resetDatabase,
  seedCatalog,
  type TestApp,
} from './support/test-app.js';

/**
 * Интеграция с CRM (ТЗ 2.4.4, 2.4.5; B12) на реальной PostgreSQL (*_test). Реальная CRM не вызывается:
 * без доступов — NOT_CONNECTED; с доступами реестр подменяет адаптер на управляемую заглушку.
 * Данные синтетические.
 */
const P = PERMISSIONS;
const TOKEN = 'synthetic-amocrm-token-0123456789-abcdefghijklmnopqrstuvwxyz';
const TZ = 'Asia/Almaty';

describe('CRM-интеграция (integration)', () => {
  let t: TestApp;
  const tokens: Record<string, string> = {};
  const f: Record<string, string> = {};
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
  const status = async (p: PromiseLike<request.Response>) => (await p).status;
  const uuid = () => crypto.randomUUID();

  /** Управляемый адаптер: следующий исход задаётся тестом. */
  let nextOutcome: CrmOutcome = { outcome: 'SENT', externalId: '1' };
  const fake: CrmAdapter = {
    provider: 'AMOCRM',
    checkConnection: () => Promise.resolve(nextOutcome),
    pushEvent: () => Promise.resolve(nextOutcome),
    initiateCall: () => Promise.resolve(nextOutcome),
    sendMessage: () => Promise.resolve(nextOutcome),
    fetchLead: () => Promise.resolve({ outcome: 'NOT_FOUND' }),
  };
  let createSpy: ReturnType<typeof vi.spyOn>;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    await seedCatalog(t.prisma, {
      network_manager: [
        P.INTEGRATIONS_CRM_CONFIGURE,
        P.INTEGRATIONS_CRM_LOG_READ,
        P.INTEGRATIONS_CRM_RETRY,
        P.CLIENT_WORK_MANAGE,
        P.CHILDREN_READ,
      ],
      administrator: [P.CLIENT_WORK_MANAGE, P.CHILDREN_READ],
      coach: [P.CHILDREN_READ],
    });
    const prisma = t.prisma;
    const orgA = await prisma.organization.create({ data: { name: 'Орг A', type: 'OWN' } });
    const orgB = await prisma.organization.create({ data: { name: 'Орг B', type: 'OWN' } });
    const a1 = await prisma.branch.create({ data: { organizationId: orgA.id, name: 'A1' } });
    const b1 = await prisma.branch.create({ data: { organizationId: orgB.id, name: 'B1' } });
    const hall = await prisma.hall.create({
      data: { organizationId: orgA.id, branchId: a1.id, name: 'Зал 1' },
    });
    const coach = await prisma.coach.create({
      data: { organizationId: orgA.id, fullName: 'Тренер Тестовый' },
    });
    const child = await prisma.child.create({
      data: {
        organizationId: orgA.id,
        lastName: 'Синтетиков',
        firstName: 'Тест',
        searchName: 'синтетиков тест',
        birthDate: new Date('2018-05-05T00:00:00Z'),
        status: 'TRIAL',
      },
    });
    await prisma.childBranch.create({
      data: { childId: child.id, branchId: a1.id, organizationId: orgA.id },
    });
    const childB = await prisma.child.create({
      data: {
        organizationId: orgB.id,
        lastName: 'Другой',
        firstName: 'Тест',
        searchName: 'другой тест',
        birthDate: new Date('2018-06-06T00:00:00Z'),
        status: 'ACTIVE',
      },
    });
    await prisma.childBranch.create({
      data: { childId: childB.id, branchId: b1.id, organizationId: orgB.id },
    });
    const today = todayIn(TZ);
    const lesson = await prisma.lesson.create({
      data: {
        organizationId: orgA.id,
        branchId: a1.id,
        hallId: hall.id,
        coachId: coach.id,
        kind: 'TRIAL',
        date: new Date(`${today}T00:00:00Z`),
        startMinute: 0,
        endMinute: 60,
        startsAt: instantOf(today, 0, TZ),
        endsAt: instantOf(today, 60, TZ),
      },
    });
    const booking = await prisma.trialBooking.create({
      data: {
        organizationId: orgA.id,
        branchId: a1.id,
        childId: child.id,
        lessonId: lesson.id,
        coachId: coach.id,
      },
    });
    Object.assign(f, {
      orgA: orgA.id,
      orgB: orgB.id,
      a1: a1.id,
      b1: b1.id,
      child: child.id,
      childB: childB.id,
      lesson: lesson.id,
      booking: booking.id,
    });

    await createUser(prisma, { email: 'sys@crm.test', role: 'system_admin' });
    await createUser(prisma, {
      email: 'orgb@crm.test',
      role: 'network_manager',
      scopeType: 'ORGANIZATION',
      organizationId: orgB.id,
    });
    await createUser(prisma, {
      email: 'admin-a1@crm.test',
      role: 'administrator',
      scopeType: 'BRANCH',
      organizationId: orgA.id,
      branchId: a1.id,
    });
    await createUser(prisma, {
      email: 'coach@crm.test',
      role: 'coach',
      scopeType: 'ORGANIZATION',
      organizationId: orgA.id,
    });
    for (const [k, e] of [
      ['sys', 'sys@crm.test'],
      ['orgb', 'orgb@crm.test'],
      ['adminA1', 'admin-a1@crm.test'],
      ['coach', 'coach@crm.test'],
    ] as const)
      tokens[k] = (await login(t.app, e)).accessToken;

    createSpy = vi.spyOn(t.app.get(CrmAdapterRegistry), 'create').mockImplementation(() => fake);
  });

  afterAll(async () => {
    createSpy?.mockRestore();
    await t?.close();
  });

  // -------------------------------------------------------------------------
  // Без подключения: честный NOT_CONNECTED, CRM не вызывается
  // -------------------------------------------------------------------------

  it('без настроек: подключение NOT_CONNECTED, проверка соединения — NOT_CONNECTED', async () => {
    const view = await ok<CrmConnectionView>(
      as('sys').get(`/api/v1/integrations/crm?organizationId=${f.orgA}`),
    );
    expect(view).toMatchObject({
      status: 'NOT_CONNECTED',
      hasCredentials: false,
      webhookPath: null,
    });
    const check = await ok<CrmCheckResult>(
      as('sys').post('/api/v1/integrations/crm/check').send({ organizationId: f.orgA }),
    );
    expect(check).toMatchObject({ status: 'NOT_CONNECTED', ok: false });
    expect(check.statusLabel).toBe('Интеграция не подключена');
    expect(createSpy).not.toHaveBeenCalled();
  });

  it('«Позвонить» без подключения: «Интеграция не подключена», попытка в журнале, не «отправлено»; повтор запроса — без дубля', async () => {
    const requestKey = uuid();
    const res = await ok<CrmActionResult>(
      as('adminA1')
        .post(`/api/v1/children/${f.child}/crm/call`)
        .send({ requestKey, comment: 'Повод: день рождения' }),
    );
    expect(res.event.status).toBe('NOT_CONNECTED');
    expect(res.event.sentAt).toBeNull();
    expect(res.message).toContain('Интеграция не подключена');
    expect(res.duplicate).toBe(false);
    const again = await ok<CrmActionResult>(
      as('adminA1').post(`/api/v1/children/${f.child}/crm/call`).send({ requestKey }),
    );
    expect(again.duplicate).toBe(true);
    expect(again.event.id).toBe(res.event.id);
    expect(
      await status(
        as('adminA1').post(`/api/v1/children/${f.child}/crm/message`).send({ requestKey }),
      ),
    ).toBe(409);
    expect(await t.prisma.integrationOutboxEvent.count({ where: { kind: 'CALL' } })).toBe(1);
    const log = await t.prisma.integrationLog.findMany({ where: { outboxEventId: res.event.id } });
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ status: 'NOT_CONNECTED', action: 'EVENT_QUEUED' });
    expect(createSpy).not.toHaveBeenCalled();
    // Контакт с семьёй не фиксируется автоматически (действие не выполнено).
    expect(await t.prisma.childContact.count({ where: { childId: f.child } })).toBe(0);
    // Неизвестное действие и чужой филиал.
    expect(
      await status(
        as('adminA1').post(`/api/v1/children/${f.child}/crm/sms`).send({ requestKey: uuid() }),
      ),
    ).toBe(404);
    expect(
      await status(
        as('adminA1').post(`/api/v1/children/${f.childB}/crm/call`).send({ requestKey: uuid() }),
      ),
    ).toBe(404);
  });

  it('индикатор: администратор филиала видит статус своей организации; без прав — 403', async () => {
    const s = await ok<CrmStatusView>(
      as('adminA1').get(`/api/v1/integrations/crm/status?organizationId=${f.orgA}`),
    );
    expect(s).toMatchObject({ status: 'NOT_CONNECTED', statusLabel: 'Интеграция не подключена' });
    expect(
      await status(as('adminA1').get(`/api/v1/integrations/crm/status?organizationId=${f.orgB}`)),
    ).toBe(403);
    expect(
      await status(as('coach').get(`/api/v1/integrations/crm/status?organizationId=${f.orgA}`)),
    ).toBe(403);
  });

  it('повторная постановка события (тот же dedupe_key) и повторный перенос из журналов — одна строка', async () => {
    const outbox = t.app.get(CrmOutboxService);
    const input = {
      organizationId: f.orgA!,
      kind: 'TRIAL_BOOKED',
      entityType: 'TrialBooking',
      entityId: f.booking!,
      childId: f.child!,
      payload: {},
      dedupeKey: `test:dup:${f.booking}`,
    };
    const first = await outbox.enqueue(t.prisma, input);
    const second = await outbox.enqueue(t.prisma, input);
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.event.id).toBe(first.event.id);
    expect(
      await t.prisma.integrationOutboxEvent.count({ where: { dedupeKey: input.dedupeKey } }),
    ).toBe(1);

    await t.prisma.scheduleOutboxEvent.create({
      data: {
        organizationId: f.orgA!,
        branchId: f.a1!,
        kind: 'TRIAL_BOOKED',
        lessonId: f.lesson!,
        childId: f.child!,
        payload: { bookingId: f.booking, attempt: 1, recalculation: false },
        dedupeKey: `trial:${f.booking}:booked`,
      },
    });
    const bridge = t.app.get(CrmBridgeService);
    expect((await bridge.run()).created).toBe(1);
    expect((await bridge.run()).created).toBe(0);
    const ev = await t.prisma.integrationOutboxEvent.findMany({
      where: { kind: 'TRIAL_BOOKED', dedupeKey: { startsWith: 'crm:sched:' } },
    });
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ status: 'NOT_CONNECTED', entityId: f.booking });
  });

  // -------------------------------------------------------------------------
  // Настройки: секреты только на запись
  // -------------------------------------------------------------------------

  it('доступы сохраняются зашифрованными и не возвращаются API, не попадают в аудит и журнал', async () => {
    const view = await ok<CrmConnectionView>(
      as('sys')
        .put('/api/v1/integrations/crm')
        .send({ organizationId: f.orgA, baseUrl: 'https://example.amocrm.ru', accessToken: TOKEN }),
    );
    expect(view).toMatchObject({ status: 'CONFIGURED', hasCredentials: true });
    expect(JSON.stringify(view)).not.toContain(TOKEN);
    const get = await http()
      .get(`/api/v1/integrations/crm?organizationId=${f.orgA}`)
      .set('Authorization', `Bearer ${tokens.sys}`);
    expect(get.text).not.toContain(TOKEN);
    expect(get.text).not.toContain('credentialsEncrypted');
    const row = await t.prisma.integrationConnection.findFirstOrThrow({
      where: { organizationId: f.orgA },
    });
    expect(row.credentialsEncrypted).toBeTruthy();
    expect(row.credentialsEncrypted).not.toContain(TOKEN);
    const audit = await t.prisma.auditLog.findMany({
      where: { entityType: 'IntegrationConnection' },
    });
    expect(audit.length).toBeGreaterThan(0);
    expect(JSON.stringify(audit)).not.toContain(TOKEN);
    expect(JSON.stringify(await t.prisma.integrationLog.findMany())).not.toContain(TOKEN);
    // Адрес вне доменов AmoCRM — 400 (SSRF).
    expect(
      await status(
        as('sys')
          .put('/api/v1/integrations/crm')
          .send({ organizationId: f.orgA, baseUrl: 'https://evil.example.com' }),
      ),
    ).toBe(400);
    // Настройка чужой организации — 403.
    expect(await status(as('orgb').get(`/api/v1/integrations/crm?organizationId=${f.orgA}`))).toBe(
      403,
    );
  });

  // -------------------------------------------------------------------------
  // Отправка, автоповтор, ручной повтор
  // -------------------------------------------------------------------------

  it('временная ошибка → FAILED_RETRY с backoff (без повторного захвата до срока); ручной повтор → SENT; повтор SENT — 409', async () => {
    const outbox = t.app.get(CrmOutboxService);
    const { event } = await outbox.enqueue(t.prisma, {
      organizationId: f.orgA!,
      branchId: f.a1!,
      kind: 'TRIAL_FEEDBACK',
      entityType: 'TrialBooking',
      entityId: f.booking!,
      childId: f.child!,
      payload: { bookingId: f.booking, version: 1 },
      dedupeKey: `test:retry:${f.booking}`,
    });
    expect(event.status).toBe('PENDING');
    nextOutcome = {
      outcome: 'TRANSIENT_ERROR',
      error: 'AmoCRM ответила 503',
      connectionFailure: true,
    };
    await t.app.get(CrmDispatcherService).run();
    let row = await t.prisma.integrationOutboxEvent.findUniqueOrThrow({ where: { id: event.id } });
    expect(row).toMatchObject({ status: 'FAILED_RETRY', attempts: 1 });
    expect(row.nextAttemptAt!.getTime()).toBeGreaterThan(Date.now());
    expect(
      (await t.prisma.integrationConnection.findFirstOrThrow({ where: { organizationId: f.orgA } }))
        .status,
    ).toBe('ERROR');
    await outbox.dispatchDue();
    row = await t.prisma.integrationOutboxEvent.findUniqueOrThrow({ where: { id: event.id } });
    expect(row.attempts).toBe(1);

    nextOutcome = { outcome: 'SENT', externalId: '9001' };
    const retried = await ok<CrmEventView>(
      as('sys').post(`/api/v1/integrations/crm/events/${event.id}/retry`),
    );
    expect(retried).toMatchObject({ status: 'SENT', externalId: '9001', attempts: 1 });
    expect(
      (await t.prisma.integrationConnection.findFirstOrThrow({ where: { organizationId: f.orgA } }))
        .status,
    ).toBe('CONNECTED');
    expect(await status(as('sys').post(`/api/v1/integrations/crm/events/${event.id}/retry`))).toBe(
      409,
    );
    const actions = (
      await t.prisma.integrationLog.findMany({
        where: { outboxEventId: event.id },
        orderBy: { createdAt: 'asc' },
      })
    ).map((l) => `${l.action}:${l.status}`);
    expect(actions).toEqual([
      'EVENT_QUEUED:PENDING',
      'EVENT_DELIVERY:FAILED_RETRY',
      'MANUAL_RETRY:PENDING',
      'EVENT_DELIVERY:SENT',
    ]);
    // Журнал append-only.
    await expect(
      t.prisma.integrationLog.updateMany({
        where: { outboxEventId: event.id },
        data: { status: 'X' },
      }),
    ).rejects.toThrow();
  });

  it('постоянная ошибка → FAILED без автоповтора; ручной повтор без права — 403', async () => {
    const outbox = t.app.get(CrmOutboxService);
    const { event } = await outbox.enqueue(t.prisma, {
      organizationId: f.orgA!,
      kind: 'FIRST_SALE',
      entityType: 'ServiceSale',
      childId: f.child!,
      payload: {},
      dedupeKey: `test:perm:${f.child}`,
    });
    nextOutcome = { outcome: 'PERMANENT_ERROR', error: 'Ребёнок не связан с лидом AmoCRM' };
    const after = await outbox.dispatchOne(event.id);
    expect(after).toMatchObject({ status: 'FAILED', nextAttemptAt: null });
    expect(
      await status(as('adminA1').post(`/api/v1/integrations/crm/events/${event.id}/retry`)),
    ).toBe(403);
  });

  it('сбой CRM не блокирует отметку посещаемости; событие посещения пробного уходит в повтор', async () => {
    nextOutcome = {
      outcome: 'TRANSIENT_ERROR',
      error: 'AmoCRM недоступна: ECONNREFUSED',
      connectionFailure: true,
    };
    const roster = await ok<{ rows: unknown[] }>(
      as('sys')
        .post(`/api/v1/attendance/lessons/${f.lesson}/marks`)
        .send({ childId: f.child, status: 'PRESENT' }),
    );
    expect(roster.rows.length).toBeGreaterThan(0);
    expect(
      (await t.prisma.trialBooking.findUniqueOrThrow({ where: { id: f.booking } })).status,
    ).toBe('ATTENDED');
    await t.app.get(CrmDispatcherService).run();
    const ev = await t.prisma.integrationOutboxEvent.findFirstOrThrow({
      where: { kind: 'TRIAL_ATTENDANCE' },
    });
    expect(ev).toMatchObject({ status: 'FAILED_RETRY', childId: f.child, entityId: f.booking });
    expect((ev.payload as { attendanceStatus: string }).attendanceStatus).toBe('PRESENT');
    expect(await t.prisma.attendanceMark.count({ where: { lessonId: f.lesson } })).toBe(1);
  });

  // -------------------------------------------------------------------------
  // Журнал: область и изоляция организаций
  // -------------------------------------------------------------------------

  it('журнал и очередь: пользователь организации B не видит записи организации A', async () => {
    const all = await ok<Paginated<CrmLogEntryView>>(
      as('sys').get('/api/v1/integrations/crm/log?pageSize=100'),
    );
    expect(all.items.some((l) => l.organizationId === f.orgA)).toBe(true);
    const own = await ok<Paginated<CrmLogEntryView>>(
      as('orgb').get('/api/v1/integrations/crm/log?pageSize=100'),
    );
    expect(own.items.every((l) => l.organizationId === f.orgB)).toBe(true);
    const foreign = await ok<Paginated<CrmLogEntryView>>(
      as('orgb').get(`/api/v1/integrations/crm/log?organizationId=${f.orgA}`),
    );
    expect(foreign.meta.total).toBe(0);
    const events = await ok<Paginated<CrmEventView>>(
      as('orgb').get('/api/v1/integrations/crm/events'),
    );
    expect(events.meta.total).toBe(0);
    const anyA = await t.prisma.integrationOutboxEvent.findFirstOrThrow({
      where: { organizationId: f.orgA, status: 'FAILED' },
    });
    expect(await status(as('orgb').post(`/api/v1/integrations/crm/events/${anyA.id}/retry`))).toBe(
      404,
    );
    expect(await status(as('adminA1').get('/api/v1/integrations/crm/log'))).toBe(403);
    const filtered = await ok<Paginated<CrmLogEntryView>>(
      as('sys').get(`/api/v1/integrations/crm/log?organizationId=${f.orgA}&action=MANUAL_RETRY`),
    );
    expect(filtered.items.length).toBeGreaterThan(0);
    expect(filtered.items.every((l) => l.action === 'MANUAL_RETRY')).toBe(true);
  });

  // -------------------------------------------------------------------------
  // Входящий webhook
  // -------------------------------------------------------------------------

  it('webhook: неверный секрет — 401 без записи; верный — событие; повтор доставки — без дубликата', async () => {
    const secret = await ok<CrmWebhookSecretResult>(
      as('sys').post('/api/v1/integrations/crm/webhook-secret').send({ organizationId: f.orgA }),
    );
    expect(secret.secret.length).toBeGreaterThanOrEqual(32);
    const row = await t.prisma.integrationConnection.findFirstOrThrow({
      where: { organizationId: f.orgA },
    });
    expect(row.webhookSecretHash).not.toBe(secret.secret);
    const view = await ok<CrmConnectionView>(
      as('sys').get(`/api/v1/integrations/crm?organizationId=${f.orgA}`),
    );
    expect(JSON.stringify(view)).not.toContain(secret.secret);

    const body =
      'leads[add][0][id]=4242&leads[add][0][name]=Synthetic&leads[add][0][last_modified]=1700000001';
    const counts = async () => [
      await t.prisma.integrationInboundEvent.count(),
      await t.prisma.integrationLog.count(),
      await t.prisma.auditLog.count(),
    ];
    const before = await counts();
    for (const req of [
      http().post(secret.webhookPath).type('form').send(body),
      http()
        .post(secret.webhookPath)
        .set('X-Webhook-Token', 'A'.repeat(43))
        .type('form')
        .send(body),
      http().post(`${secret.webhookPath}?token=wrong`).type('form').send(body),
      http()
        .post(`/api/v1/integrations/amocrm/webhook/${crypto.randomUUID()}`)
        .set('X-Webhook-Token', secret.secret)
        .send({}),
      http()
        .post('/api/v1/integrations/amocrm/webhook/not-a-uuid')
        .set('X-Webhook-Token', secret.secret)
        .send({}),
    ])
      expect((await req).status).toBe(401);
    expect(await counts()).toEqual(before);

    const good = await ok<{ accepted: number; duplicates: number }>(
      http().post(secret.webhookPath).set('X-Webhook-Token', secret.secret).type('form').send(body),
    );
    expect(good).toEqual({ accepted: 1, duplicates: 0 });
    const redelivery = await ok<{ accepted: number; duplicates: number }>(
      http().post(`${secret.webhookPath}?token=${secret.secret}`).type('form').send(body),
    );
    expect(redelivery).toEqual({ accepted: 0, duplicates: 1 });
    const inbound = await t.prisma.integrationInboundEvent.findMany();
    expect(inbound).toHaveLength(1);
    expect(inbound[0]).toMatchObject({
      leadExternalId: '4242',
      eventType: 'lead.add',
      status: 'RECEIVED',
    });
    expect(JSON.stringify(inbound)).not.toContain('Synthetic');
    // Детей по лидам система не создаёт.
    expect(await t.prisma.child.count()).toBe(2);
  });

  it('связь ребёнка с лидом по внешнему ID: повтор идемпотентен, лид другого ребёнка организации — 409, та же ID в другой организации — независимая связь', async () => {
    await ok(
      as('sys').post(`/api/v1/children/${f.child}/crm/lead-link`).send({ leadExternalId: '4242' }),
    );
    await ok(
      as('sys').post(`/api/v1/children/${f.child}/crm/lead-link`).send({ leadExternalId: '4242' }),
    );
    // Другой ребёнок той же организации — 409 (лид уже связан).
    const sibling = await t.prisma.child.create({
      data: {
        organizationId: f.orgA!,
        lastName: 'Соседов',
        firstName: 'Тест',
        searchName: 'соседов тест',
        birthDate: new Date('2018-07-07T00:00:00Z'),
        status: 'TRIAL',
      },
    });
    await t.prisma.childBranch.create({
      data: { childId: sibling.id, branchId: f.a1!, organizationId: f.orgA! },
    });
    expect(
      await status(
        as('sys')
          .post(`/api/v1/children/${sibling.id}/crm/lead-link`)
          .send({ leadExternalId: '4242' }),
      ),
    ).toBe(409);
    // Ребёнок другой организации с тем же ID лида (другой аккаунт CRM) — своя связь (security review M2).
    await ok(
      as('sys').post(`/api/v1/children/${f.childB}/crm/lead-link`).send({ leadExternalId: '4242' }),
    );
    const refs = await t.prisma.externalReference.findMany({
      where: { source: 'amocrm' },
      orderBy: { createdAt: 'asc' },
    });
    expect(refs.map((r) => [r.organizationId, r.entityId])).toEqual([
      [f.orgA, f.child],
      [f.orgB, f.childB],
    ]);
    // Поиск лида — в пределах организации.
    const lookup = await ok<{ status: string; linkedChildId: string | null }>(
      as('sys').get(`/api/v1/integrations/crm/leads/4242?organizationId=${f.orgA}`),
    );
    expect(lookup).toMatchObject({ status: 'NOT_FOUND', linkedChildId: f.child });
    const lookupB = await ok<{ status: string; linkedChildId: string | null }>(
      as('sys').get(`/api/v1/integrations/crm/leads/4242?organizationId=${f.orgB}`),
    );
    expect(lookupB).toMatchObject({ linkedChildId: f.childB });
    // БД: дубль в пределах организации отклоняется уникальным индексом, CRM-связь без организации — CHECK.
    await expect(
      t.prisma.externalReference.create({
        data: {
          source: 'amocrm',
          entityType: 'child',
          externalId: '4242',
          entityId: sibling.id,
          organizationId: f.orgA!,
        },
      }),
    ).rejects.toThrow();
    await expect(
      t.prisma.externalReference.create({
        data: { source: 'amocrm', entityType: 'child', externalId: '777', entityId: sibling.id },
      }),
    ).rejects.toThrow();
    // Не-CRM источник (импорт): прежняя глобальная уникальность (source, entity_type, external_id).
    await t.prisma.externalReference.create({
      data: { source: 'zero', entityType: 'child', externalId: 'Z-1', entityId: sibling.id },
    });
    await expect(
      t.prisma.externalReference.create({
        data: {
          source: 'zero',
          entityType: 'child',
          externalId: 'Z-1',
          entityId: f.childB!,
          organizationId: f.orgB!,
        },
      }),
    ).rejects.toThrow();
    await t.prisma.externalReference.deleteMany({ where: { source: 'zero' } });
    await t.prisma.childBranch.deleteMany({ where: { childId: sibling.id } });
    await t.prisma.child.delete({ where: { id: sibling.id } });
  });

  // -------------------------------------------------------------------------
  // Рассылки: только явным действием с предпросмотром
  // -------------------------------------------------------------------------

  it('рассылка: предпросмотр ничего не пишет; без подтверждения — 400; после подтверждения — события по получателям, повтор без дублей', async () => {
    const before = await t.prisma.integrationOutboxEvent.count();
    const preview = await ok<CrmBulkPreview>(
      as('sys')
        .post('/api/v1/integrations/crm/bulk/preview')
        .send({ kind: 'PAYMENT_REMINDER', childIds: [f.child, f.childB, crypto.randomUUID()] }),
    );
    expect(preview.eligibleCount).toBe(2);
    expect(preview.recipients.find((r) => !r.eligible)?.reason).toBeTruthy();
    expect(await t.prisma.integrationOutboxEvent.count()).toBe(before);

    const requestKey = uuid();
    expect(
      await status(
        as('sys')
          .post('/api/v1/integrations/crm/bulk/send')
          .send({ kind: 'PAYMENT_REMINDER', childIds: [f.child], requestKey }),
      ),
    ).toBe(400);
    const sent = await ok<CrmBulkResult>(
      as('sys')
        .post('/api/v1/integrations/crm/bulk/send')
        .send({
          kind: 'PAYMENT_REMINDER',
          childIds: [f.child, f.childB],
          requestKey,
          confirm: true,
        }),
    );
    expect(sent.created).toBe(2);
    const byOrg = Object.fromEntries(sent.events.map((e) => [e.organizationId, e.status]));
    expect(byOrg[f.orgA!]).toBe('PENDING');
    expect(byOrg[f.orgB!]).toBe('NOT_CONNECTED');
    const again = await ok<CrmBulkResult>(
      as('sys')
        .post('/api/v1/integrations/crm/bulk/send')
        .send({
          kind: 'PAYMENT_REMINDER',
          childIds: [f.child, f.childB],
          requestKey,
          confirm: true,
        }),
    );
    expect(again).toMatchObject({ created: 0, duplicates: 2 });
    expect(await t.prisma.integrationOutboxEvent.count()).toBe(before + 2);
    // Право рассылки отдельное от client_work.manage.
    expect(
      await status(
        as('adminA1')
          .post('/api/v1/integrations/crm/bulk/preview')
          .send({ kind: 'PAYMENT_REMINDER', childIds: [f.child] }),
      ),
    ).toBe(403);
  });

  it('отключение интеграции: действие — NOT_CONNECTED без вызова адаптера', async () => {
    await ok(
      as('sys').put('/api/v1/integrations/crm').send({ organizationId: f.orgA, enabled: false }),
    );
    createSpy.mockClear();
    const res = await ok<CrmActionResult>(
      as('adminA1')
        .post(`/api/v1/children/${f.child}/crm/congratulate`)
        .send({ requestKey: uuid() }),
    );
    expect(res.event.status).toBe('NOT_CONNECTED');
    expect(createSpy).not.toHaveBeenCalled();
    const s = await ok<CrmStatusView>(
      as('adminA1').get(`/api/v1/integrations/crm/status?organizationId=${f.orgA}`),
    );
    expect(s.status).toBe('DISABLED');
  });
  it('смена адреса CRM без нового токена очищает сохранённые доступы (аудит без секретов)', async () => {
    const put = (body: Record<string, unknown>) =>
      ok<CrmConnectionView>(
        as('sys')
          .put('/api/v1/integrations/crm')
          .send({ organizationId: f.orgB, ...body }),
      );
    expect(await put({ baseUrl: 'https://b-one.amocrm.ru', accessToken: TOKEN })).toMatchObject({
      hasCredentials: true,
      status: 'CONFIGURED',
    });
    // Тот же адрес + прочие настройки — доступы сохраняются.
    expect(await put({ baseUrl: 'https://b-one.amocrm.ru', taskDueHours: 12 })).toMatchObject({
      hasCredentials: true,
    });
    // Новый адрес вместе с новым токеном — доступы новые.
    expect(await put({ baseUrl: 'https://b-two.amocrm.ru', accessToken: TOKEN })).toMatchObject({
      hasCredentials: true,
    });
    // Новый адрес без токена — доступы очищены, интеграция не подключена.
    expect(await put({ baseUrl: 'https://b-three.amocrm.ru' })).toMatchObject({
      hasCredentials: false,
      status: 'NOT_CONNECTED',
    });
    const row = await t.prisma.integrationConnection.findFirstOrThrow({
      where: { organizationId: f.orgB },
    });
    expect(row.credentialsEncrypted).toBeNull();
    expect(row.credentialsKeyVersion).toBeNull();
    const audit = await t.prisma.auditLog.findFirstOrThrow({
      where: { entityType: 'IntegrationConnection', entityId: row.id },
      orderBy: { createdAt: 'desc' },
    });
    expect(audit.diff).toMatchObject({
      baseUrlChanged: true,
      credentialsCleared: true,
      credentialsClearedReason: 'BASE_URL_CHANGED',
    });
    expect(JSON.stringify(audit)).not.toContain(TOKEN);
  });
});
