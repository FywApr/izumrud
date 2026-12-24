import {
  PERMISSIONS,
  type EnrollmentOptions,
  type PermissionCode,
  type ServiceDetail,
} from '@izumrud/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { todayIso } from '../src/modules/children-parents/shared/normalize.js';
import { addDays, addMonths } from '../src/modules/enrollments-services/domain/enrollment-rules.js';
import { TrialBillingRegistry } from '../src/modules/schedule/trial-billing.registry.js';
import { TrialsService } from '../src/modules/schedule/trials.service.js';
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

/** Замечания заказчика 30.11.2026: зачисление, тарифы, ваучеры, время ребёнка, пробное (1.1–1.6). */
const P = PERMISSIONS;
const STAFF: PermissionCode[] = [
  P.CHILDREN_READ,
  P.CHILDREN_CREATE,
  P.GROUPS_READ,
  P.GROUPS_MANAGE,
  P.TARIFFS_READ,
  P.SERVICES_READ,
  P.SERVICES_ENROLL,
  P.SCHEDULE_READ,
  P.ATTENDANCE_READ,
];

describe('Замечания 30.11.2026: зачисление и тарифы (integration)', () => {
  let t: TestApp;
  const tokens: Record<string, string> = {};
  const as = (who: string) => ({
    get: (url: string) =>
      request(t.app.getHttpServer()).get(url).set('Authorization', `Bearer ${tokens[who]}`),
    post: (url: string) =>
      request(t.app.getHttpServer()).post(url).set('Authorization', `Bearer ${tokens[who]}`),
    patch: (url: string) =>
      request(t.app.getHttpServer()).patch(url).set('Authorization', `Bearer ${tokens[who]}`),
    delete: (url: string) =>
      request(t.app.getHttpServer()).delete(url).set('Authorization', `Bearer ${tokens[who]}`),
  });
  const today = todayIso();
  async function ok<T>(promise: PromiseLike<request.Response>, status = 200): Promise<T> {
    const res = await promise;
    if (res.status !== status)
      throw new Error(`expected ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body as T;
  }
  const code = async (promise: PromiseLike<request.Response>) => (await promise).status;

  let f: {
    orgA: string;
    a1: string;
    b1: string;
    coach: string;
    hall: string;
    group: string;
    slots: string[];
    t2: string;
    t3: string;
    ti: string;
    trial: string;
  };

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await resetDatabase(t.prisma);
    await seedCatalog(t.prisma, { branch_manager: STAFF, network_manager: STAFF });
    const orgA = await t.prisma.organization.create({ data: { name: 'Сеть A', type: 'OWN' } });
    const orgB = await createFranchiseOrganization(t.prisma, {
      data: { name: 'Франчайзи B', type: 'FRANCHISE' },
    });
    const a1 = await t.prisma.branch.create({
      data: { organizationId: orgA.id, name: 'A1', city: 'Алматы' },
    });
    const b1 = await t.prisma.branch.create({
      data: { organizationId: orgB.id, name: 'B1', city: 'Алматы' },
    });
    await createUser(t.prisma, { email: 'admin@example.test', role: 'system_admin' });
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
    for (const who of ['admin', 'a1', 'b1'])
      tokens[who] = (await login(t.app, `${who}@example.test`)).accessToken;

    const direction = await t.prisma.direction.create({ data: { name: 'Гимнастика' } });
    const coach = await t.prisma.coach.create({
      data: {
        organizationId: orgA.id,
        fullName: 'Тренерова Анна',
        branches: { create: [{ branchId: a1.id }] },
      },
    });
    const hall = await t.prisma.hall.create({
      data: { organizationId: orgA.id, branchId: a1.id, name: 'Зал' },
    });
    // Занятия группы Пн/Ср/Пт 17:00–19:00 (120 мин); тарифы — 60 мин (Замечания 1.4).
    const grp = await t.prisma.group.create({
      data: {
        organizationId: orgA.id,
        branchId: a1.id,
        directionId: direction.id,
        name: 'Начальная',
        level: 'BEGINNER',
        coachId: coach.id,
        hallId: hall.id,
        capacity: 20,
      },
    });
    await t.prisma.scheduleSlot.createMany({
      data: [1, 3, 5].map((d) => ({
        groupId: grp.id,
        branchId: a1.id,
        hallId: hall.id,
        coachId: coach.id,
        dayOfWeek: d,
        startMinute: 17 * 60,
        endMinute: 19 * 60,
        effectiveFrom: new Date('2026-01-01'),
      })),
    });
    const group = {
      id: grp.id,
      slots: await t.prisma.scheduleSlot.findMany({
        where: { groupId: grp.id },
        orderBy: { dayOfWeek: 'asc' },
      }),
    };
    void 0;
    const mkTariff = (name: string, perWeek: number, amount: string, category = 'GROUP') =>
      t.prisma.tariff.create({
        data: {
          name,
          category: category as 'GROUP',
          directionId: direction.id,
          level: 'BEGINNER',
          lessonDurationMinutes: 60,
          lessonsPerWeek: perWeek,
          priceVersions: {
            create: { amount, effectiveFrom: new Date('2026-01-01'), scope: 'NETWORK' },
          },
        },
      });
    const t2 = await mkTariff('Групповой 2', 2, '20000');
    const t3 = await mkTariff('Групповой 3', 3, '27000');
    const ti = await t.prisma.tariff.create({
      data: {
        name: 'Индивидуальное',
        category: 'INDIVIDUAL',
        lessonDurationMinutes: 60,
        priceByCoachCategory: false,
        priceVersions: {
          create: { amount: '3000', effectiveFrom: new Date('2026-01-01'), scope: 'NETWORK' },
        },
      },
    });
    const trial = await t.prisma.tariff.create({
      data: {
        name: 'Пробное',
        category: 'TRIAL',
        lessonsPerWeek: 1,
        priceVersions: {
          create: { amount: '2000', effectiveFrom: new Date('2026-01-01'), scope: 'NETWORK' },
        },
      },
    });
    f = {
      orgA: orgA.id,
      a1: a1.id,
      b1: b1.id,
      coach: coach.id,
      hall: hall.id,
      group: group.id,
      slots: group.slots.map((s) => s.id),
      t2: t2.id,
      t3: t3.id,
      ti: ti.id,
      trial: trial.id,
    };
  });

  const child = async (status: 'TRIAL' | 'COLD' = 'TRIAL', lastName = 'Тестова') => {
    const created = await ok<{ id: string }>(
      as('admin')
        .post('/api/v1/children')
        .send({
          lastName,
          firstName: 'Алина',
          birthDate: '2018-04-10',
          status,
          branchId: f.a1,
          newParent: {
            parent: {
              lastName,
              firstName: 'Мама',
              phone: `+7 700 500 ${String(Math.floor(Math.random() * 9000) + 1000)}`,
            },
            relationshipType: 'MOTHER',
          },
        }),
      201,
    );
    await giveIin(t, created.id);
    return created;
  };
  const body = (childId: string, extra: Record<string, unknown> = {}) => ({
    childId,
    branchId: f.a1,
    coachId: f.coach,
    groupId: f.group,
    tariffId: f.t2,
    slotIds: f.slots.slice(0, 2),
    startDate: today,
    durationMonths: 1,
    discount: { type: 'NONE' },
    ...extra,
  });
  const enroll = (who: string, b: Record<string, unknown>, status = 201) =>
    as(who)
      .post('/api/v1/enrollments')
      .send(b)
      .then((r) => {
        expect(r.status, JSON.stringify(r.body)).toBe(status);
        return r.body as ServiceDetail;
      });

  // 1.1 Календарные месяцы
  it('срок — календарные месяцы: старт 25-го на 1 и 2 месяца заканчивается в конце месяца', async () => {
    const c = await child();
    const q1 = await ok<{ plannedEndDate: string }>(
      as('admin')
        .post('/api/v1/enrollments/quote')
        .send(body(c.id, { startDate: '2027-02-25', durationMonths: 1 })),
    );
    expect(q1.plannedEndDate).toBe('2027-02-28');
    const s2 = await enroll('admin', body(c.id, { startDate: '2026-12-25', durationMonths: 2 }));
    expect(s2.plannedEndDate).toBe('2027-01-31');
  });

  it('отчёт о расхождениях показывает услуги с датой окончания не на конец месяца; область доступа', async () => {
    const c = await child();
    const s = await enroll('admin', body(c.id));
    await t.prisma.childService.update({
      where: { id: s.id },
      data: { plannedEndDate: new Date('2027-01-24') },
    });
    const list = await ok<{ serviceId: string; monthEnd: string }[]>(
      as('admin').get('/api/v1/services/calendar-mismatch'),
    );
    expect(list.map((x) => x.serviceId)).toContain(s.id);
    expect(list.find((x) => x.serviceId === s.id)!.monthEnd).toBe('2027-01-31');
    expect(await ok<unknown[]>(as('b1').get('/api/v1/services/calendar-mismatch'))).toEqual([]);
  });

  // 1.2 Дата версии цены
  it('версия цены: только 1-е число и не раньше следующего месяца; текущая и будущая цена в карточке', async () => {
    const next = addMonths(`${today.slice(0, 7)}-01`, 1);
    const post = (effectiveFrom: string) =>
      as('admin')
        .post(`/api/v1/tariffs/${f.t2}/price-versions`)
        .send({ amount: '22000', effectiveFrom, scope: 'NETWORK' });
    expect(await code(post(addDays(next, 1)))).toBe(400);
    expect(await code(post(`${today.slice(0, 7)}-01`))).toBe(400); // текущий месяц — только задним числом
    expect(await code(post(addMonths(`${today.slice(0, 7)}-01`, -1)))).toBe(400);
    const detail = await ok<{
      priceSummary: {
        current: { amount: string } | null;
        future: { amount: string; effectiveFrom: string } | null;
      }[];
    }>(post(next), 201);
    expect(detail.priceSummary[0]).toMatchObject({
      current: { amount: '20000.00' },
      future: { amount: '22000.00', effectiveFrom: next },
    });
    expect(
      await code(
        as('a1')
          .post(`/api/v1/tariffs/${f.t2}/price-versions`)
          .send({ amount: '1', effectiveFrom: next, scope: 'NETWORK' }),
      ),
    ).toBe(403);
  });

  // 1.3 Варианты тарифов по выбранным дням
  it('options: подходят только тарифы с числом занятий, равным числу выбранных дней', async () => {
    const q = (n: number) =>
      ok<EnrollmentOptions>(
        as('a1')
          .get('/api/v1/enrollments/options')
          .query({ branchId: f.a1, groupId: f.group, slotIds: f.slots.slice(0, n).join(',') }),
      );
    const two = await q(2);
    expect(two.tariffs.find((x) => x.id === f.t2)!.compatible).toBe(true);
    const t3Two = two.tariffs.find((x) => x.id === f.t3)!;
    expect(t3Two.compatible).toBe(false);
    expect(t3Two.incompatibilityReason).toContain('3');
    const three = await q(3);
    expect(three.tariffs.find((x) => x.id === f.t3)!.compatible).toBe(true);
    expect(three.tariffs.find((x) => x.id === f.t2)!.compatible).toBe(false);
  });

  it('тариф короче занятия группы допустим; неверное число дней отклоняется сервером', async () => {
    const c = await child();
    await enroll('admin', body(c.id)); // 60 мин в слоте 120 мин
    const c2 = await child('TRIAL', 'Вторая');
    await enroll('admin', body(c2.id, { slotIds: f.slots.slice(0, 1) }), 400);
    await enroll('admin', body(c2.id, { slotIds: f.slots }), 400);
  });

  // 1.4 Время ребёнка
  it('время ребёнка: 17:00/17:15/17:30 допустимо; 17:10 и выход за занятие отклоняются', async () => {
    const [s1, s2] = f.slots as [string, string];
    for (const [start, h] of [
      [1020, '17:00'],
      [1035, '17:15'],
      [1050, '17:30'],
    ] as const) {
      const c = await child(
        'TRIAL',
        `Время${({ '17:00': 'Аа', '17:15': 'Бб', '17:30': 'Вв' } as Record<string, string>)[h]}`,
      );
      const svc = await enroll(
        'admin',
        body(c.id, { childTimes: [{ slotId: s1, childStartMinute: start }] }),
      );
      const slot1 = svc.conditions[0]!.slots.find((s) => s.slotId === s1)!;
      expect(slot1).toMatchObject({ childStartMinute: start, childEndMinute: start + 60 });
      // день без правки — с начала занятия группы
      expect(svc.conditions[0]!.slots.find((s) => s.slotId === s2)).toMatchObject({
        childStartMinute: 1020,
        childEndMinute: 1080,
      });
    }
    const c = await child('TRIAL', 'Плохая');
    await enroll(
      'admin',
      body(c.id, { childTimes: [{ slotId: s1, childStartMinute: 1030 }] }),
      400,
    );
    await enroll(
      'admin',
      body(c.id, { childTimes: [{ slotId: s1, childStartMinute: 1110 }] }),
      400,
    );
    await enroll(
      'admin',
      body(c.id, { childTimes: [{ slotId: f.slots[2]!, childStartMinute: 1020 }] }),
      400,
    );
  });

  it('табель показывает время ребёнка («с 17:30, 60 мин»)', async () => {
    const c = await child();
    await enroll(
      'admin',
      body(c.id, { childTimes: [{ slotId: f.slots[0]!, childStartMinute: 1050 }] }),
    );
    const lesson = await t.prisma.lesson.create({
      data: {
        organizationId: f.orgA,
        branchId: f.a1,
        hallId: f.hall,
        coachId: f.coach,
        groupId: f.group,
        slotId: f.slots[0]!,
        kind: 'REGULAR',
        date: new Date(`${today}T00:00:00Z`),
        startMinute: 1020,
        endMinute: 1140,
        startsAt: new Date(Date.now() + 3600_000),
        endsAt: new Date(Date.now() + 7200_000),
      },
    });
    const roster = await ok<{ rows: { childTime: unknown }[] }>(
      as('admin').get(`/api/v1/attendance/lessons/${lesson.id}`),
    );
    expect(roster.rows).toHaveLength(1);
    expect(roster.rows[0]!.childTime).toEqual({
      startMinute: 1050,
      endMinute: 1110,
      durationMinutes: 60,
    });
  });

  // 1.6 Ваучеры
  it('ваучер: родитель 0 ₸, финансирование = цена; номер заявки обязателен; только групповой тариф', async () => {
    const c = await child();
    await enroll('admin', body(c.id, { paymentType: 'VOUCHER' }), 400);
    const svc = await enroll(
      'admin',
      body(c.id, { paymentType: 'VOUCHER', voucherApplicationNumber: 'V-1' }),
    );
    expect(svc.paymentType).toBe('VOUCHER');
    expect(svc.conditions[0]).toMatchObject({
      paymentType: 'VOUCHER',
      parentAmount: '0.00',
      voucherFundingAmount: '20000.00',
      finalPrice: '20000.00',
    });
    expect(svc.voucherInfo).toMatchObject({ applicationNumber: 'V-1', paymentType: 'VOUCHER' });
    const c2 = await child('TRIAL', 'Индив');
    await enroll(
      'admin',
      {
        childId: c2.id,
        branchId: f.a1,
        coachId: f.coach,
        tariffId: f.ti,
        slotIds: [],
        startDate: today,
        durationMonths: 1,
        discount: { type: 'NONE' },
        paymentType: 'VOUCHER',
        voucherApplicationNumber: 'V-2',
      },
      400,
    );
  });

  it('ваучер с доплатой: сумма из справочника; ручная сумма и архивная доплата отклоняются; RBAC справочника', async () => {
    const opt = await ok<{ id: string; amount: string }>(
      as('admin')
        .post('/api/v1/voucher-surcharge-options')
        .send({ name: 'Доплата 5000', amount: '5000' }),
      201,
    );
    expect(
      await code(
        as('admin')
          .post('/api/v1/voucher-surcharge-options')
          .send({ name: 'Дубль', amount: '5000' }),
      ),
    ).toBe(409);
    expect(
      await code(
        as('a1').post('/api/v1/voucher-surcharge-options').send({ name: 'X', amount: '1' }),
      ),
    ).toBe(403);
    expect((await as('a1').get('/api/v1/voucher-surcharge-options')).status).toBe(200);
    const c = await child();
    const common = { paymentType: 'VOUCHER_WITH_SURCHARGE', voucherApplicationNumber: 'V-3' };
    await enroll('admin', body(c.id, { ...common, surchargeAmount: '100' }), 400); // ручной ввод
    await enroll('admin', body(c.id, common), 400); // без справочника
    const svc = await enroll('admin', body(c.id, { ...common, surchargeOptionId: opt.id }));
    expect(svc.conditions[0]).toMatchObject({
      paymentType: 'VOUCHER_WITH_SURCHARGE',
      parentAmount: '5000.00',
      voucherFundingAmount: '15000.00',
      finalPrice: '20000.00',
      surchargeOption: { id: opt.id },
    });
    expect(svc.voucherInfo).toMatchObject({ surchargeAmount: '5000.00' });
    await ok(
      as('admin').patch(`/api/v1/voucher-surcharge-options/${opt.id}`).send({ status: 'ARCHIVED' }),
    );
    const c2 = await child('TRIAL', 'Архив');
    await enroll('admin', body(c2.id, { ...common, surchargeOptionId: opt.id }), 400);
    expect(await t.prisma.auditLog.count({ where: { entityType: 'VoucherSurchargeOption' } })).toBe(
      2,
    );
  });

  it('новые тарифы в прежних ваучерных категориях не создаются; вкладки справочника', async () => {
    const res = await as('admin')
      .post('/api/v1/tariffs')
      .send({
        name: 'Ваучер',
        category: 'VOUCHER',
        price: { amount: '1000', effectiveFrom: today, scope: 'NETWORK' },
      });
    expect(res.status).toBe(400);
    const legacy = await t.prisma.tariff.create({
      data: {
        name: 'Старый ваучер',
        category: 'VOUCHER',
        priceVersions: {
          create: { amount: '1', effectiveFrom: new Date('2026-01-01'), scope: 'NETWORK' },
        },
      },
    });
    const tab = (name: string) =>
      ok<{ id: string; legacy: boolean }[]>(
        as('admin').get('/api/v1/tariffs').query({ tab: name }),
      );
    expect((await tab('LEGACY_VOUCHER')).map((x) => x.id)).toEqual([legacy.id]);
    expect((await tab('LEGACY_VOUCHER'))[0]!.legacy).toBe(true);
    expect((await tab('GROUP')).map((x) => x.id).sort()).toEqual([f.t2, f.t3].sort());
    expect(await tab('ARCHIVE')).toEqual([]);
    await ok(as('admin').patch(`/api/v1/tariffs/${legacy.id}`).send({ status: 'ARCHIVED' }));
    expect((await tab('ARCHIVE')).map((x) => x.id)).toEqual([legacy.id]);
  });

  // 1.5 Платное пробное
  async function futureLesson() {
    const start = new Date(Date.now() + 2 * 86400_000);
    return t.prisma.lesson.create({
      data: {
        organizationId: f.orgA,
        branchId: f.a1,
        hallId: f.hall,
        coachId: f.coach,
        groupId: f.group,
        slotId: f.slots[0]!,
        kind: 'REGULAR',
        date: new Date(start.toISOString().slice(0, 10) + 'T00:00:00Z'),
        startMinute: 1020,
        endMinute: 1140,
        startsAt: start,
        endsAt: new Date(start.getTime() + 3600_000),
      },
    });
  }

  it('запись на пробное сохраняет тариф и цену и переводит ребёнка из «Холодной базы» в «Пробное»', async () => {
    const c = await child('COLD');
    const lesson = await futureLesson();
    const view = await ok<{ tariff: { id: string }; price: string }>(
      as('admin').post('/api/v1/trials').send({ childId: c.id, lessonId: lesson.id }),
      201,
    );
    expect(view).toMatchObject({ tariff: { id: f.trial }, price: '2000.00' });
    expect((await t.prisma.child.findUniqueOrThrow({ where: { id: c.id } })).status).toBe('TRIAL');
    const row = await t.prisma.trialBooking.findFirstOrThrow({ where: { childId: c.id } });
    expect(row.priceVersionId).toBeTruthy();
  });

  it('платная запись без подключённого финансового обработчика отклоняется и откатывается; с ним — проходит', async () => {
    const registry = t.app.get(TrialBillingRegistry);
    const wired = registry.handler;
    expect(wired).not.toBeNull(); // финансовый модуль подключён в тестовом приложении
    const c = await child('COLD');
    const lesson = await futureLesson();
    const priv = registry as unknown as { h: unknown };
    priv.h = null;
    try {
      expect(
        await code(as('admin').post('/api/v1/trials').send({ childId: c.id, lessonId: lesson.id })),
      ).toBe(409);
      expect(await t.prisma.trialBooking.count()).toBe(0);
      expect((await t.prisma.child.findUniqueOrThrow({ where: { id: c.id } })).status).toBe('COLD');
    } finally {
      priv.h = wired;
    }
    const booking = await ok<{ id: string }>(
      as('admin').post('/api/v1/trials').send({ childId: c.id, lessonId: lesson.id }),
      201,
    );
    priv.h = null;
    try {
      expect(
        await code(
          as('admin').post(`/api/v1/trials/${booking.id}/cancel`).send({ reason: 'Тест' }),
        ),
      ).toBe(409);
      expect(
        (await t.prisma.trialBooking.findUniqueOrThrow({ where: { id: booking.id } })).status,
      ).toBe('BOOKED');
    } finally {
      priv.h = wired;
    }
  });

  it('нет тарифа «Пробное» с ценой — запись отклоняется, нулевая цена не подставляется', async () => {
    await t.prisma.tariff.update({ where: { id: f.trial }, data: { status: 'ARCHIVED' } });
    const c = await child('COLD');
    const lesson = await futureLesson();
    expect(
      await code(as('admin').post('/api/v1/trials').send({ childId: c.id, lessonId: lesson.id })),
    ).toBe(400);
    expect(await t.prisma.trialBooking.count()).toBe(0);
  });

  it('холодная база: через N дней без абонемента — «Холодная база» с историей; повтор ничего не меняет', async () => {
    const trials = t.app.get(TrialsService);
    let n = 0;
    const mk = async (daysAgo: number, name: string) => {
      n++;
      const c = await child('TRIAL', name);
      const d = addDays(today, -daysAgo);
      const lesson = await t.prisma.lesson.create({
        data: {
          organizationId: f.orgA,
          branchId: f.a1,
          hallId: f.hall,
          coachId: f.coach,
          groupId: f.group,
          kind: 'ADDITIONAL',
          date: new Date(`${d}T00:00:00Z`),
          startMinute: 600 + daysAgo * 10 + n * 90,
          endMinute: 660 + daysAgo * 10 + n * 90,
          startsAt: new Date(`${d}T0${n}:00:00Z`),
          endsAt: new Date(`${d}T0${n}:30:00Z`),
        },
      });
      await t.prisma.trialBooking.create({
        data: {
          organizationId: f.orgA,
          branchId: f.a1,
          childId: c.id,
          lessonId: lesson.id,
          groupId: f.group,
          coachId: f.coach,
          status: 'ATTENDED',
        },
      });
      return c;
    };
    const old = await mk(11, 'Давнее');
    const fresh = await mk(5, 'Свежее');
    const enrolled = await mk(11, 'Купила');
    await t.prisma.childService.create({
      data: {
        organizationId: f.orgA,
        childId: enrolled.id,
        branchId: f.a1,
        groupId: f.group,
        coachId: f.coach,
        tariffId: f.t2,
        category: 'GROUP',
        startDate: new Date(today),
      },
    });
    const first = await trials.runColdBase();
    const status = async (id: string) =>
      (await t.prisma.child.findUniqueOrThrow({ where: { id } })).status;
    expect(await status(old.id)).toBe('COLD');
    expect(await status(fresh.id)).toBe('TRIAL');
    const second = await trials.runColdBase();
    expect(await status(enrolled.id)).toBe('TRIAL'); // абонемент оформлен после пробного
    expect(first.moved).toBe(1);
    expect(second.moved).toBe(0);
    expect(
      await t.prisma.childStatusHistory.count({ where: { childId: old.id, newStatus: 'COLD' } }),
    ).toBe(1);
  });

  // Раздел 2: расписание группы
  it('затронутые дети при архивации дня: список без ИИН/контактов, блокировка с отсылкой к impact, изоляция филиалов', async () => {
    const c = await child();
    const svc = await enroll('admin', body(c.id));
    const slot = f.slots[0]!;
    const impact = await ok<{
      total: number;
      services: {
        serviceId: string;
        child: { id: string; fullName: string };
        days: unknown[];
        serviceStatus: string;
      }[];
    }>(as('admin').get(`/api/v1/groups/${f.group}/slots/${slot}/impact`));
    expect(impact.total).toBe(1);
    expect(impact.services[0]).toMatchObject({ serviceId: svc.id, serviceStatus: 'ACTIVE' });
    expect(impact.services[0]!.days).toHaveLength(2);
    expect(Object.keys(impact.services[0]!.child).sort()).toEqual(['fullName', 'id']);
    const res = await as('admin').post(`/api/v1/groups/${f.group}/slots/${slot}/archive`);
    expect(res.status).toBe(409);
    expect(JSON.stringify(res.body)).toContain('impact');
    expect(await code(as('b1').get(`/api/v1/groups/${f.group}/slots/${slot}/impact`))).toBe(404);
  });

  // Раздел 2: категория тренера
  it('категория тренера не показывается для группового тарифа', async () => {
    const cat = await t.prisma.coachCategory.create({ data: { name: 'Высшая' } });
    await t.prisma.coach.update({ where: { id: f.coach }, data: { categoryId: cat.id } });
    const c = await child();
    const quote = await ok<{ coachCategory: unknown }>(
      as('admin').post('/api/v1/enrollments/quote').send(body(c.id)),
    );
    expect(quote.coachCategory).toBeNull();
    const svc = await enroll('admin', body(c.id));
    expect(svc.conditions[0]!.coachCategory).toBeNull();
    expect(svc.conditions[0]!.tariffSnapshot.coachCategory).toMatchObject({ name: 'Высшая' });
  });

  it('предупреждение: абонемент начинается со следующего занятия после пробного', async () => {
    const c = await child('COLD');
    const lesson = await futureLesson();
    await ok(as('admin').post('/api/v1/trials').send({ childId: c.id, lessonId: lesson.id }), 201);
    const q = await ok<{ notes: string[] }>(
      as('admin')
        .post('/api/v1/enrollments/quote')
        .send(body(c.id, { startDate: today })),
    );
    expect(q.notes.join(' ')).toContain('следующего занятия после пробного');
  });
});
