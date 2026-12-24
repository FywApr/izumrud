import { PERMISSIONS, type PermissionCode, type ServiceDetail } from '@izumrud/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuditService, type AuditEntry } from '../src/modules/audit/audit.service.js';
import { todayIso } from '../src/modules/children-parents/shared/normalize.js';
import { addDays, addMonths } from '../src/modules/enrollments-services/domain/enrollment-rules.js';
import {
  createTestApp,
  createUser,
  login,
  resetDatabase,
  seedCatalog,
  type TestApp,
  createFranchiseOrganization,
} from './support/test-app.js';
import { giveIin } from './support/iin.js';

const P = PERMISSIONS;
/** Права филиального сотрудника: всё по услугам, кроме согласования и спецусловий. */
const BRANCH_STAFF: PermissionCode[] = [
  P.CHILDREN_READ,
  P.CHILDREN_CREATE,
  P.CHILDREN_UPDATE,
  P.CHILDREN_ARCHIVE,
  P.PARENTS_READ,
  P.PARENTS_CREATE,
  P.GROUPS_READ,
  P.TARIFFS_READ,
  P.SERVICES_READ,
  P.SERVICES_ENROLL,
  P.SERVICES_CHANGE,
  P.SERVICES_END,
  P.SERVICES_EXPEL,
  P.SERVICES_TRANSFER,
];
const MANAGEMENT: PermissionCode[] = [
  ...BRANCH_STAFF,
  P.SERVICES_CHANGE_APPROVE,
  P.SERVICES_DISCOUNT_SPECIAL,
];

describe('Модуль «Зачисление и услуги» (integration)', () => {
  let t: TestApp;
  const tokens: Record<string, string> = {};
  const http = () => request(t.app.getHttpServer());
  const as = (who: string) => ({
    get: (url: string) => http().get(url).set('Authorization', `Bearer ${tokens[who]}`),
    post: (url: string) => http().post(url).set('Authorization', `Bearer ${tokens[who]}`),
    patch: (url: string) => http().patch(url).set('Authorization', `Bearer ${tokens[who]}`),
  });
  const today = todayIso();

  let f: {
    orgA: string;
    branchA1: string;
    branchA2: string;
    branchB1: string;
    direction: string;
    coach1: string;
    coach2: string;
    coach3: string;
    group1: string;
    group2: string;
    group3: string;
    slots1: string[];
    slots2: string[];
    slots3: string[];
    tariff2: string;
    tariff3: string;
    tariffIndividual: string;
    tariffVoucher: string;
  };

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });

  async function ok<T>(promise: PromiseLike<request.Response>, status = 200): Promise<T> {
    const res = await promise;
    if (res.status !== status)
      throw new Error(`expected ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body as T;
  }

  beforeEach(async () => {
    vi.restoreAllMocks();
    await resetDatabase(t.prisma);
    await seedCatalog(t.prisma, {
      branch_manager: BRANCH_STAFF,
      network_manager: MANAGEMENT,
      coach: [P.CHILDREN_READ, P.GROUPS_READ],
    });
    const orgA = await t.prisma.organization.create({
      data: { name: 'Тестовая организация A', type: 'OWN' },
    });
    const orgB = await createFranchiseOrganization(t.prisma, {
      data: { name: 'Тестовый франчайзи B', type: 'FRANCHISE' },
    });
    const a1 = await t.prisma.branch.create({
      data: { organizationId: orgA.id, name: 'Филиал A1', city: 'Алматы' },
    });
    const a2 = await t.prisma.branch.create({
      data: { organizationId: orgA.id, name: 'Филиал A2', city: 'Астана' },
    });
    const b1 = await t.prisma.branch.create({
      data: { organizationId: orgB.id, name: 'Филиал B1' },
    });

    await createUser(t.prisma, { email: 'admin@example.test', role: 'system_admin' });
    await createUser(t.prisma, {
      email: 'org@example.test',
      role: 'network_manager',
      scopeType: 'ORGANIZATION',
      organizationId: orgA.id,
    });
    await createUser(t.prisma, {
      email: 'a1@example.test',
      role: 'branch_manager',
      scopeType: 'BRANCH',
      organizationId: orgA.id,
      branchId: a1.id,
    });
    await createUser(t.prisma, {
      email: 'b1@example.test',
      role: 'branch_manager',
      scopeType: 'BRANCH',
      organizationId: orgB.id,
      branchId: b1.id,
    });
    await createUser(t.prisma, {
      email: 'coach@example.test',
      role: 'coach',
      scopeType: 'BRANCH',
      organizationId: orgA.id,
      branchId: a1.id,
    });
    for (const who of ['admin', 'org', 'a1', 'b1', 'coach'])
      tokens[who] = (await login(t.app, `${who}@example.test`)).accessToken;

    // Справочники создаются через API — заодно проверяется минимальный CRUD.
    const direction = await ok<{ id: string }>(
      as('admin').post('/api/v1/directions').send({ name: 'Художественная гимнастика' }),
      201,
    );
    const coach = (name: string, branchIds: string[]) =>
      ok<{ id: string }>(
        as('admin').post('/api/v1/coaches').send({ fullName: name, branchIds }),
        201,
      );
    const c1 = await coach('Тренерова Анна', [a1.id]);
    const c2 = await coach('Тренерова Белла', [a1.id, a2.id]);
    const c3 = await coach('Тренерова Вера', [a2.id]);
    const h1 = await ok<{ id: string }>(
      as('admin').post('/api/v1/halls').send({ branchId: a1.id, name: 'Большой зал' }),
      201,
    );
    const h2 = await ok<{ id: string }>(
      as('admin').post('/api/v1/halls').send({ branchId: a2.id, name: 'Зал 1' }),
      201,
    );
    const group = (body: Record<string, unknown>) =>
      ok<{ id: string; slots: { id: string }[] }>(
        as('admin')
          .post('/api/v1/groups')
          .send({ directionId: direction.id, level: 'BEGINNER', ...body }),
        201,
      );
    const g1 = await group({
      branchId: a1.id,
      name: 'Начальная Пн/Ср/Пт',
      coachId: c1.id,
      hallId: h1.id,
      slots: [1, 3, 5].map((d) => ({ dayOfWeek: d, startTime: '17:00', endTime: '18:00' })),
    });
    const g2 = await group({
      branchId: a1.id,
      name: 'Начальная Вт/Чт',
      coachId: c2.id,
      hallId: h1.id,
      slots: [2, 4].map((d) => ({ dayOfWeek: d, startTime: '17:00', endTime: '18:00' })),
    });
    const g3 = await group({
      branchId: a2.id,
      name: 'Астана Пн/Ср',
      coachId: c3.id,
      hallId: h2.id,
      slots: [1, 3].map((d) => ({ dayOfWeek: d, startTime: '18:00', endTime: '19:00' })),
    });
    const tariff = (body: Record<string, unknown>) =>
      ok<{ id: string }>(as('admin').post('/api/v1/tariffs').send(body), 201);
    const groupTariff = {
      category: 'GROUP',
      directionId: direction.id,
      level: 'BEGINNER',
      lessonDurationMinutes: 60,
    };
    const price = (amount: string, extra: Record<string, unknown> = {}) => ({
      amount,
      effectiveFrom: '2026-01-01',
      scope: 'NETWORK',
      ...extra,
    });
    const t2 = await tariff({
      ...groupTariff,
      name: 'Групповой 2 раза',
      lessonsPerWeek: 2,
      lessonsPerMonth: 8,
      price: price('20000'),
    });
    const t3 = await tariff({
      ...groupTariff,
      name: 'Групповой 3 раза',
      lessonsPerWeek: 3,
      lessonsPerMonth: 12,
      price: price('27000'),
    });
    const ti = await tariff({
      name: 'Индивидуальное',
      category: 'INDIVIDUAL',
      lessonDurationMinutes: 60,
      price: price('2500'),
    });
    // Прежняя ваучерная категория (Замечания 1.6): новые такие тарифы через API не создаются,
    // прежние (история) создаются напрямую.
    const tv = await t.prisma.tariff.create({
      data: {
        name: 'Ваучер с доплатой',
        category: 'VOUCHER_WITH_SURCHARGE',
        directionId: direction.id,
        level: 'BEGINNER',
        lessonDurationMinutes: 60,
        lessonsPerWeek: 2,
        priceVersions: {
          create: {
            amount: '5000',
            surchargeAmount: '800',
            effectiveFrom: new Date('2026-01-01'),
            scope: 'NETWORK',
          },
        },
      },
    });
    f = {
      orgA: orgA.id,
      branchA1: a1.id,
      branchA2: a2.id,
      branchB1: b1.id,
      direction: direction.id,
      coach1: c1.id,
      coach2: c2.id,
      coach3: c3.id,
      group1: g1.id,
      group2: g2.id,
      group3: g3.id,
      slots1: g1.slots.map((s) => s.id),
      slots2: g2.slots.map((s) => s.id),
      slots3: g3.slots.map((s) => s.id),
      tariff2: t2.id,
      tariff3: t3.id,
      tariffIndividual: ti.id,
      tariffVoucher: tv.id,
    };
  });

  async function createChild(lastName = 'Тестова', branchId = f.branchA1) {
    const created = await ok<{ id: string }>(
      as('admin')
        .post('/api/v1/children')
        .send({
          lastName,
          firstName: 'Алина',
          birthDate: '2018-04-10',
          status: 'TRIAL',
          branchId,
          newParent: {
            parent: {
              lastName,
              firstName: 'Мама',
              phone: `+7 700 400 ${String(Math.floor(Math.random() * 9000) + 1000)}`,
            },
            relationshipType: 'MOTHER',
          },
        }),
      201,
    );
    await giveIin(t, created.id);
    return created;
  }

  const enrollBody = (childId: string, overrides: Record<string, unknown> = {}) => ({
    childId,
    branchId: f.branchA1,
    coachId: f.coach1,
    groupId: f.group1,
    tariffId: f.tariff2,
    slotIds: f.slots1.slice(0, 2),
    startDate: today,
    durationMonths: 1,
    discount: { type: 'NONE' },
    ...overrides,
  });

  const enroll = (who: string, body: Record<string, unknown>) =>
    ok<ServiceDetail>(as(who).post('/api/v1/enrollments').send(body), 201);

  // 1. Создание абонемента
  it('оформляет абонемент атомарно: услуга, условия, продажа, статус ACTIVE, аудит, прикрепление', async () => {
    const child = await createChild();
    const quote = await ok<{ finalPrice: string; saleType: string }>(
      as('a1').post('/api/v1/enrollments/quote').send(enrollBody(child.id)),
    );
    expect(quote).toMatchObject({ finalPrice: '20000.00', saleType: 'FIRST_SALE' });

    const service = await enroll('a1', enrollBody(child.id, { comment: 'Пришла после пробного' }));
    expect(service).toMatchObject({
      status: 'ACTIVE',
      saleType: 'FIRST_SALE',
      group: { id: f.group1 },
      coach: { id: f.coach1 },
      tariff: { id: f.tariff2 },
      sale: { saleType: 'FIRST_SALE', attribution: 'SALES' },
    });
    expect(service.conditions).toHaveLength(1);
    expect(service.conditions[0]).toMatchObject({
      version: 1,
      kind: 'CREATED',
      validTo: null,
      basePrice: '20000.00',
      finalPrice: '20000.00',
    });
    expect(service.conditions[0]!.slots.map((s) => s.dayOfWeek)).toEqual([1, 3]);
    expect(service.conditions[0]!.createdBy?.id).toBeTruthy();

    const childRow = await t.prisma.child.findUniqueOrThrow({ where: { id: child.id } });
    expect(childRow.status).toBe('ACTIVE');
    const history = await t.prisma.childStatusHistory.findMany({
      where: { childId: child.id },
      orderBy: { changedAt: 'asc' },
    });
    expect(history.at(-1)).toMatchObject({ previousStatus: 'TRIAL', newStatus: 'ACTIVE' });
    expect(
      await t.prisma.auditLog.count({
        where: { action: 'service.enrolled', entityId: service.id },
      }),
    ).toBe(1);
  });

  // 2, 14. Историческая цена не меняется после новой версии тарифа
  it('фиксирует цену на дату оформления; новая версия цены не меняет оформленные услуги', async () => {
    const child = await createChild();
    const service = await enroll('admin', enrollBody(child.id));
    // Версия «с сегодняшнего дня» через API невозможна (только 1-е число; Замечания 1.2) — напрямую.
    await t.prisma.tariffPriceVersion.create({
      data: {
        tariffId: f.tariff2,
        amount: '25000',
        effectiveFrom: new Date(today),
        scope: 'NETWORK',
      },
    });

    const after = await ok<ServiceDetail>(as('admin').get(`/api/v1/services/${service.id}`));
    expect(after.conditions[0]).toMatchObject({ basePrice: '20000.00', finalPrice: '20000.00' });
    const other = await createChild('Другова');
    const quote = await ok<{ basePrice: string }>(
      as('admin').post('/api/v1/enrollments/quote').send(enrollBody(other.id)),
    );
    expect(quote.basePrice).toBe('25000.00');
    // Версии цен неизменяемы на уровне БД.
    await expect(
      t.prisma.tariffPriceVersion.updateMany({
        where: { tariffId: f.tariff2 },
        data: { comment: 'x' },
      }),
    ).rejects.toThrow();
    // Задним числом цену не изменить.
    const res = await as('admin')
      .post(`/api/v1/tariffs/${f.tariff2}/price-versions`)
      .send({ amount: '1', effectiveFrom: addDays(today, -1), scope: 'NETWORK' });
    expect(res.status).toBe(400);
  });

  it('филиальная цена приоритетнее сетевой', async () => {
    await t.prisma.tariffPriceVersion.create({
      data: {
        tariffId: f.tariff2,
        amount: '18000',
        effectiveFrom: new Date(today),
        scope: 'BRANCHES',
        branches: { create: [{ branchId: f.branchA1 }] },
      },
    });
    const child = await createChild();
    const quote = await ok<{ basePrice: string }>(
      as('admin').post('/api/v1/enrollments/quote').send(enrollBody(child.id)),
    );
    expect(quote.basePrice).toBe('18000.00');
  });

  // 3, 4, 16. Несколько услуг, завершение одной, статус ребёнка
  it('несколько действующих услуг; завершение одной не отчисляет ребёнка', async () => {
    const child = await createChild();
    const main = await enroll('a1', enrollBody(child.id));
    const individual = await enroll(
      'a1',
      enrollBody(child.id, {
        groupId: undefined,
        tariffId: f.tariffIndividual,
        slotIds: [],
        coachId: f.coach1,
      }),
    );
    const second = await enroll(
      'a1',
      enrollBody(child.id, { groupId: f.group2, coachId: f.coach2, slotIds: f.slots2 }),
    );
    const list = await ok<{ active: { id: string }[] }>(
      as('a1').get(`/api/v1/children/${child.id}/services`),
    );
    expect(list.active).toHaveLength(3);
    expect(individual.saleType).toBe('RENEWAL'); // при действующем абонементе разрыв нулевой
    expect(second.coach?.id).toBe(f.coach2);

    // Дубль в той же группе запрещён.
    expect((await as('a1').post('/api/v1/enrollments').send(enrollBody(child.id))).status).toBe(
      409,
    );

    const ended = await ok<ServiceDetail>(
      as('a1')
        .post(`/api/v1/services/${main.id}/end`)
        .send({ endDate: today, reason: 'Переход на индивидуальные' }),
    );
    expect(ended).toMatchObject({ status: 'ENDED', endReason: 'COMPLETED', endedOn: today });
    expect(ended.conditions[0]!.validTo).toBe(today);
    expect((await t.prisma.child.findUniqueOrThrow({ where: { id: child.id } })).status).toBe(
      'ACTIVE',
    );

    await ok(
      as('a1')
        .post(`/api/v1/services/${second.id}/end`)
        .send({ endDate: today, reason: 'Окончание' }),
    );
    // Последняя услуга закрывается только отчислением.
    const last = await as('a1')
      .post(`/api/v1/services/${individual.id}/end`)
      .send({ endDate: today, reason: 'x' });
    expect(last.status).toBe(409);
  });

  // 5, 15. Полное отчисление и история после архивации
  it('отчисление закрывает все услуги, статус «Отчислен»; история сохраняется после архивации', async () => {
    const child = await createChild();
    const s1 = await enroll('a1', enrollBody(child.id));
    const s2 = await enroll(
      'a1',
      enrollBody(child.id, { groupId: f.group2, coachId: f.coach2, slotIds: f.slots2 }),
    );
    const result = await ok<{
      closedServiceIds: string[];
      expulsion: { documents: { status: string }[] };
      finance: { status: string };
      ended: unknown[];
    }>(
      as('a1')
        .post(`/api/v1/children/${child.id}/expel`)
        .send({ endDate: today, reason: 'Переезд' }),
    );
    expect(result.closedServiceIds.sort()).toEqual([s1.id, s2.id].sort());
    // Утверждённых шаблонов нет — технический образец автоматически не применяется (ред. 1.1).
    expect(result.expulsion.documents.map((d) => d.status)).toEqual([
      'TEMPLATE_REQUIRED',
      'TEMPLATE_REQUIRED',
    ]);
    expect(result.finance.status).toBe('NOT_CONNECTED');
    expect(result.ended).toHaveLength(2);
    expect((await t.prisma.child.findUniqueOrThrow({ where: { id: child.id } })).status).toBe(
      'EXPELLED',
    );

    await ok(
      as('a1')
        .post(`/api/v1/children/${child.id}/archive`)
        .send({ reason: 'Архив после отчисления' }),
    );
    const archived = await ok<ServiceDetail>(as('a1').get(`/api/v1/services/${s1.id}`));
    expect(archived).toMatchObject({ status: 'ENDED', endReason: 'EXPELLED' });
    expect(archived.conditions).toHaveLength(1);
    expect(archived.child.status).toBe('ARCHIVED');
    // Физическое удаление истории запрещено на уровне БД.
    await expect(t.prisma.childService.delete({ where: { id: s1.id } })).rejects.toThrow();
    await expect(
      t.prisma.childServiceCondition.deleteMany({ where: { serviceId: s1.id } }),
    ).rejects.toThrow();

    // Повторное оформление из архива → «Действующий клиент» (ТЗ 2.1.9).
    await enroll('a1', enrollBody(child.id));
    expect((await t.prisma.child.findUniqueOrThrow({ where: { id: child.id } })).status).toBe(
      'ACTIVE',
    );
  });

  // 6. Перевод в другую группу
  it('перевод в другую группу: прежние условия закрыты датой, скидка перенесена, тренер сменён', async () => {
    const child = await createChild();
    const service = await enroll(
      'a1',
      enrollBody(child.id, { discount: { type: 'PROMO', percent: '10' } }),
    );
    const promoUntil = service.conditions[0]!.discountValidUntil;
    const transferDate = addDays(today, 1);
    const moved = await ok<ServiceDetail>(
      as('a1').post(`/api/v1/services/${service.id}/transfer`).send({
        branchId: f.branchA1,
        groupId: f.group2,
        slotIds: f.slots2,
        transferDate,
        reason: 'Удобнее по времени',
      }),
    );
    expect(moved.group?.id).toBe(f.group2);
    expect(moved.coach?.id).toBe(f.coach2);
    const [next, prev] = moved.conditions;
    expect(prev).toMatchObject({ version: 1, validTo: today });
    expect(next).toMatchObject({
      version: 2,
      kind: 'TRANSFER',
      validFrom: transferDate,
      validTo: null,
      discountType: 'PROMO',
      discountPercent: '10.00',
      discountValidUntil: promoUntil,
      finalPrice: '18000.00',
    });
    expect(next!.coach?.id).toBe(f.coach2);
    expect(prev!.coach?.id).toBe(f.coach1); // данные для деления зарплатной базы
    expect(moved.transfers).toHaveLength(1);
    expect(moved.transfers[0]).toMatchObject({
      transferDate,
      from: { group: 'Начальная Пн/Ср/Пт' },
      to: { group: 'Начальная Вт/Чт' },
    });
    // Закрытая версия неизменяема.
    await expect(
      t.prisma.childServiceCondition.update({ where: { id: prev!.id }, data: { reason: 'x' } }),
    ).rejects.toThrow();
  });

  // 7. Перевод между филиалами
  it('перевод между филиалами: прикрепление к новому филиалу и смена области доступа', async () => {
    const child = await createChild();
    const service = await enroll('a1', enrollBody(child.id));
    // Сотрудник A1 не имеет прав в филиале A2.
    const denied = await as('a1').post(`/api/v1/services/${service.id}/transfer`).send({
      branchId: f.branchA2,
      groupId: f.group3,
      slotIds: f.slots3,
      transferDate: today,
      reason: 'Переезд',
    });
    expect(denied.status).toBe(403);
    const moved = await ok<ServiceDetail>(
      as('org').post(`/api/v1/services/${service.id}/transfer`).send({
        branchId: f.branchA2,
        groupId: f.group3,
        slotIds: f.slots3,
        transferDate: today,
        reason: 'Переезд',
      }),
    );
    expect(moved.branch.id).toBe(f.branchA2);
    expect(moved.conditions[0]).toMatchObject({
      kind: 'TRANSFER',
      branch: { id: f.branchA2 },
      basePrice: '20000.00',
    });
    const branches = await t.prisma.childBranch.findMany({ where: { childId: child.id } });
    expect(branches.map((b) => b.branchId).sort()).toEqual([f.branchA1, f.branchA2].sort());
    // Услуга теперь в A2: сотрудник A1 её не видит (IDOR → 404).
    expect((await as('a1').get(`/api/v1/services/${service.id}`)).status).toBe(404);
  });

  // 8. История условий: заявка на изменение условий
  it('изменение условий: создание → проверка → согласование → выполнение → уведомление родителя', async () => {
    const child = await createChild();
    const service = await enroll('a1', enrollBody(child.id));
    const effectiveFrom = addDays(today, 3);
    const created = await ok<ServiceDetail>(
      as('a1')
        .post(`/api/v1/services/${service.id}/change-requests`)
        .send({
          tariffId: f.tariff3,
          slotIds: f.slots1,
          durationMonths: 1,
          discount: { type: 'NONE' },
          effectiveFrom,
          reason: 'Родители просят 3 раза',
        }),
      201,
    );
    const requestId = created.changeRequests[0]!.id;
    expect(created.changeRequests[0]).toMatchObject({
      status: 'CREATED',
      preview: { finalPrice: '27000.00' },
    });
    // Вторая открытая заявка запрещена.
    expect(
      (
        await as('a1')
          .post(`/api/v1/services/${service.id}/change-requests`)
          .send({
            tariffId: f.tariff2,
            slotIds: f.slots1.slice(0, 2),
            durationMonths: 1,
            discount: { type: 'NONE' },
            effectiveFrom,
            reason: 'x',
          })
      ).status,
    ).toBe(409);
    // Сотрудник без права согласования не может проверить заявку.
    expect(
      (
        await as('a1')
          .post(`/api/v1/services/${service.id}/change-requests/${requestId}/check`)
          .send({})
      ).status,
    ).toBe(403);
    const url = `/api/v1/services/${service.id}/change-requests/${requestId}`;
    // Порядок этапов обязателен.
    expect((await as('org').post(`${url}/execute`).send({})).status).toBe(409);
    await ok(as('org').post(`${url}/check`).send({ comment: 'Документы в порядке' }));
    await ok(as('org').post(`${url}/approve`).send({}));
    const executed = await ok<ServiceDetail>(as('org').post(`${url}/execute`).send({}));
    const [v2, v1] = executed.conditions;
    expect(v1).toMatchObject({
      version: 1,
      validTo: addDays(effectiveFrom, -1),
      basePrice: '20000.00',
    });
    expect(v2).toMatchObject({
      version: 2,
      kind: 'CONDITIONS_CHANGED',
      validFrom: effectiveFrom,
      basePrice: '27000.00',
      reason: 'Родители просят 3 раза',
    });
    expect(v2!.slots).toHaveLength(3);
    expect(executed.id).toBe(service.id); // услуга не пересоздаётся
    expect(executed.tariff.id).toBe(f.tariff3);
    const notified = await ok<ServiceDetail>(
      as('a1').post(`${url}/notify-parent`).send({ comment: 'Позвонили маме' }),
    );
    const req = notified.changeRequests[0]!;
    expect(req.status).toBe('EXECUTED');
    expect(req.parentNotifiedAt).toBeTruthy();
    expect(req.events.map((e) => e.action)).toEqual([
      'CREATED',
      'CHECKED',
      'APPROVED',
      'EXECUTED',
      'PARENT_NOTIFIED',
    ]);
    const history = await ok<{ action: string }[]>(
      as('a1').get(`/api/v1/services/${service.id}/history`),
    );
    expect(history.map((h) => h.action)).toContain('service.change_request.executed');
    // Изменение задним числом запрещено.
    const back = await as('a1')
      .post(`/api/v1/services/${service.id}/change-requests`)
      .send({
        tariffId: f.tariff3,
        slotIds: f.slots1,
        durationMonths: 1,
        discount: { type: 'NONE' },
        effectiveFrom: addDays(today, -1),
        reason: 'x',
      });
    expect(back.status).toBe(400);
  });

  // 9. Классификация продажи
  it('классифицирует продажу: первая, продление (< 3 мес.), возврат клиента (≥ 3 мес.)', async () => {
    const renewChild = await createChild('Продлеева');
    await enroll('admin', enrollBody(renewChild.id, { startDate: addMonths(today, -6) }));
    await ok(
      as('admin')
        .post(`/api/v1/children/${renewChild.id}/expel`)
        .send({ endDate: addDays(today, -20), reason: 'Каникулы' }),
    );
    const renewal = await enroll('admin', enrollBody(renewChild.id));
    expect(renewal.sale).toMatchObject({
      saleType: 'RENEWAL',
      attribution: 'RENEWAL',
      gapReferenceDate: addDays(today, -20),
    });

    const backChild = await createChild('Вернулова');
    await enroll('admin', enrollBody(backChild.id, { startDate: addMonths(today, -12) }));
    await ok(
      as('admin')
        .post(`/api/v1/children/${backChild.id}/expel`)
        .send({ endDate: addMonths(today, -4), reason: 'Перерыв' }),
    );
    const back = await enroll('admin', enrollBody(backChild.id));
    expect(back.sale).toMatchObject({
      saleType: 'RETURNING_CLIENT',
      attribution: 'SALES_OR_RENEWAL',
    });

    // Тип продажи не принимается от клиента (whitelist DTO).
    const forged = await as('admin')
      .post('/api/v1/enrollments')
      .send({ ...enrollBody((await createChild('Подделова')).id), saleType: 'RENEWAL' });
    expect(forged.status).toBe(400);
  });

  // 10. Скидки и права на спецусловия
  it('скидки по правилам ТЗ и права на спецусловие', async () => {
    const child = await createChild();
    const special = { type: 'SPECIAL', percent: '30', reason: 'Решение руководства' };
    expect(
      (
        await as('a1')
          .post('/api/v1/enrollments/quote')
          .send(enrollBody(child.id, { discount: special }))
      ).status,
    ).toBe(400);
    const granted = await ok<{ discountAmount: string; finalPrice: string }>(
      as('org')
        .post('/api/v1/enrollments/quote')
        .send(enrollBody(child.id, { discount: special })),
    );
    expect(granted).toMatchObject({ discountAmount: '6000.00', finalPrice: '14000.00' });

    const prepay = await ok<{ discountPercent: string; finalPrice: string }>(
      as('a1')
        .post('/api/v1/enrollments/quote')
        .send(enrollBody(child.id, { durationMonths: 3, discount: { type: 'PREPAY_3_6' } })),
    );
    expect(prepay).toMatchObject({ discountPercent: '10.00', finalPrice: '18000.00' });
    expect(
      (
        await as('a1')
          .post('/api/v1/enrollments/quote')
          .send(enrollBody(child.id, { discount: { type: 'OTHER', percent: '5' } }))
      ).status,
    ).toBe(400);
    expect(
      (
        await as('a1')
          .post('/api/v1/enrollments/quote')
          .send(enrollBody(child.id, { discount: { type: 'LARGE_FAMILY', percent: '20' } }))
      ).status,
    ).toBe(400);

    // Семейная скидка: только ребёнок того же родителя.
    const parent = await ok<{ id: string }>(
      as('admin').post('/api/v1/parents').send({
        lastName: 'Тестова',
        firstName: 'Мама',
        phone: '+7 700 000 00 11',
        branchId: f.branchA1,
      }),
      201,
    );
    const sibling = await createChild('Тестова-Младшая');
    const stranger = await createChild('Чужова');
    for (const id of [child.id, sibling.id])
      await ok(
        as('admin')
          .post(`/api/v1/children/${id}/parents`)
          .send({ parentId: parent.id, relationshipType: 'MOTHER' }),
        201,
      );
    const family = (relativeChildId: string) =>
      as('a1')
        .post('/api/v1/enrollments/quote')
        .send(
          enrollBody(child.id, { discount: { type: 'FAMILY', percent: '5', relativeChildId } }),
        );
    expect((await family(stranger.id)).status).toBe(400);
    expect((await family(sibling.id)).status).toBe(200);

    // Ваучер с доплатой: потоки раздельно.
    const voucher = await ok<{
      voucherFundingAmount: string;
      parentAmount: string;
      finalPrice: string;
    }>(
      as('a1')
        .post('/api/v1/enrollments/quote')
        .send(enrollBody(child.id, { tariffId: f.tariffVoucher })),
    );
    expect(voucher).toMatchObject({
      voucherFundingAmount: '5000.00',
      parentAmount: '800.00',
      finalPrice: '5800.00',
    });
    expect(
      (
        await as('a1')
          .post('/api/v1/enrollments')
          .send(enrollBody(child.id, { tariffId: f.tariffVoucher }))
      ).status,
    ).toBe(400);
    const v = await enroll(
      'a1',
      enrollBody(child.id, { tariffId: f.tariffVoucher, voucherApplicationNumber: 'ЗВ-0001' }),
    );
    expect(v.voucherApplicationNumber).toBe('ЗВ-0001');
  });

  // 11. Несовместимый тариф и расписание
  it('не сохраняет несовместимый тариф, лишние или чужие дни; пересечения расписания запрещены', async () => {
    const child = await createChild();
    const bad = (overrides: Record<string, unknown>) =>
      as('a1').post('/api/v1/enrollments').send(enrollBody(child.id, overrides));
    const incompatible = await bad({
      groupId: f.group2,
      coachId: f.coach2,
      tariffId: f.tariff3,
      slotIds: f.slots2,
    });
    expect(incompatible.status).toBe(400);
    expect((incompatible.body as { message: string }).message).toMatch(/несовместим/);
    expect((await bad({ slotIds: f.slots1 })).status).toBe(400); // 3 дня при тарифе 2 раза
    expect((await bad({ slotIds: [f.slots1[0], f.slots2[0]] })).status).toBe(400); // день другой группы
    expect((await bad({ coachId: f.coach2 })).status).toBe(400); // группу ведёт другой тренер
    expect(await t.prisma.childService.count()).toBe(0);

    const options = await ok<{ tariffs: { id: string; compatible: boolean }[] }>(
      as('a1').get(`/api/v1/enrollments/options?branchId=${f.branchA1}&groupId=${f.group2}`),
    );
    expect(options.tariffs.find((x) => x.id === f.tariff3)?.compatible).toBe(false);
    expect(options.tariffs.find((x) => x.id === f.tariff2)?.compatible).toBe(true);

    const overlap = await as('admin')
      .post('/api/v1/groups')
      .send({
        branchId: f.branchA1,
        name: 'Конфликт',
        directionId: f.direction,
        level: 'BEGINNER',
        coachId: f.coach2,
        hallId: (await t.prisma.hall.findFirstOrThrow({ where: { branchId: f.branchA1 } })).id,
        slots: [{ dayOfWeek: 1, startTime: '17:30', endTime: '18:30' }],
      });
    expect(overlap.status).toBe(409);
  });

  // 12. Запрет несанкционированного доступа
  it('запрещает доступ вне области и без разрешений', async () => {
    const child = await createChild();
    const service = await enroll('a1', enrollBody(child.id));
    expect((await as('b1').get(`/api/v1/services/${service.id}`)).status).toBe(404);
    expect((await as('b1').post('/api/v1/enrollments').send(enrollBody(child.id))).status).toBe(
      404,
    );
    expect(
      (
        await as('b1')
          .post(`/api/v1/services/${service.id}/end`)
          .send({ endDate: today, reason: 'x' })
      ).status,
    ).toBe(404);
    expect((await as('coach').get(`/api/v1/children/${child.id}/services`)).status).toBe(403);
    expect((await as('coach').post('/api/v1/enrollments').send(enrollBody(child.id))).status).toBe(
      403,
    );
    // Справочник тарифов ведётся на уровне сети.
    expect(
      (
        await as('org')
          .post('/api/v1/tariffs')
          .send({
            name: 'x',
            category: 'GROUP',
            price: { amount: '1', effectiveFrom: today, scope: 'NETWORK' },
          })
      ).status,
    ).toBe(403);
    // Филиал другой организации, чем ребёнок.
    expect(
      (
        await as('admin')
          .post('/api/v1/enrollments/quote')
          .send(enrollBody(child.id, { branchId: f.branchB1 }))
      ).status,
    ).toBe(400);
  });

  // 13. Транзакционный откат
  it('откатывает оформление целиком при ошибке на последнем шаге', async () => {
    const child = await createChild();
    const original = AuditService.prototype.record;
    vi.spyOn(AuditService.prototype, 'record').mockImplementation(async function (
      this: AuditService,
      entry: AuditEntry,
      tx?: unknown,
    ) {
      if (entry.action === 'service.enrolled') throw new Error('сбой записи аудита');
      return original.call(this, entry, tx as never);
    });
    const res = await as('a1').post('/api/v1/enrollments').send(enrollBody(child.id));
    expect(res.status).toBe(500);
    expect(await t.prisma.childService.count()).toBe(0);
    expect(await t.prisma.childServiceCondition.count()).toBe(0);
    expect(await t.prisma.serviceSale.count()).toBe(0);
    expect((await t.prisma.child.findUniqueOrThrow({ where: { id: child.id } })).status).toBe(
      'TRIAL',
    );
  });
});
