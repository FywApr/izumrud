import {
  PERMISSIONS,
  type ChildLifecycleView,
  type ChildServicesView,
  type ChildTrialItem,
  type GroupNextLesson,
  type LessonView,
  type PermissionCode,
  type QuoteResult,
  type ServiceDetail,
  type ServiceRegistryPage,
  type TransferPreview,
  type TrialSlot,
} from '@izumrud/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { todayIso } from '../src/modules/children-parents/shared/normalize.js';
import { addDays, instantOf, isoDayOfWeek } from '../src/modules/schedule/schedule-time.js';
import { giveIin, nextTestIin } from './support/iin.js';
import {
  createFranchiseOrganization,
  createTestApp,
  createUser,
  login,
  resetDatabase,
  seedCatalog,
  type TestApp,
} from './support/test-app.js';

/**
 * Доработки по замечаниям заказчика от 17.12.2026, пакет 1 (backend): ПР1–ПР4, Д3, Д4, К1–К3, К5,
 * П3, ПО1, Р1, Р3. Реальная PostgreSQL, HTTP-слой приложения.
 */
const P = PERMISSIONS;
const TZ = 'Asia/Almaty';
const STAFF: PermissionCode[] = [
  P.CHILDREN_READ,
  P.CHILDREN_CREATE,
  P.CHILDREN_UPDATE,
  P.CHILDREN_HISTORY_READ,
  P.CHILDREN_LIFECYCLE_READ,
  P.GROUPS_READ,
  P.TARIFFS_READ,
  P.SERVICES_READ,
  P.SERVICES_ENROLL,
  P.SERVICES_TRANSFER,
  P.SCHEDULE_READ,
  P.ATTENDANCE_READ,
  P.ATTENDANCE_MARK,
  P.TRIALS_READ,
  P.TRIALS_MANAGE,
];

describe('Доработки 17.12.2026, пакет 1 (integration)', () => {
  let t: TestApp;
  const tokens: Record<string, string> = {};
  const as = (who: string) => ({
    get: (url: string) =>
      request(t.app.getHttpServer()).get(url).set('Authorization', `Bearer ${tokens[who]}`),
    post: (url: string) =>
      request(t.app.getHttpServer()).post(url).set('Authorization', `Bearer ${tokens[who]}`),
    patch: (url: string) =>
      request(t.app.getHttpServer()).patch(url).set('Authorization', `Bearer ${tokens[who]}`),
  });
  async function ok<T>(promise: PromiseLike<request.Response>, status = 200): Promise<T> {
    const res = await promise;
    if (res.status !== status)
      throw new Error(`expected ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body as T;
  }
  const status = async (promise: PromiseLike<request.Response>) => (await promise).status;
  const today = todayIso();
  const tomorrow = addDays(today, 1);

  let f: {
    orgA: string;
    orgB: string;
    a1: string;
    b1: string;
    coach: string;
    coach2: string;
    hall: string;
    hall2: string;
    g1: string;
    g2: string;
    g1Slots: string[];
    g2Slots: string[];
    t2: string;
    t3: string;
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
      data: { organizationId: orgA.id, name: 'A1', city: 'Алматы', timeZone: TZ },
    });
    const b1 = await t.prisma.branch.create({
      data: { organizationId: orgB.id, name: 'B1', city: 'Алматы', timeZone: TZ },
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
    const mkCoach = (name: string) =>
      t.prisma.coach.create({
        data: {
          organizationId: orgA.id,
          fullName: name,
          branches: { create: [{ branchId: a1.id }] },
        },
      });
    const coach = await mkCoach('Тренерова Анна');
    const coach2 = await mkCoach('Тренерова Вера');
    const hall = await t.prisma.hall.create({
      data: { organizationId: orgA.id, branchId: a1.id, name: 'Зал 1' },
    });
    const hall2 = await t.prisma.hall.create({
      data: { organizationId: orgA.id, branchId: a1.id, name: 'Зал 2' },
    });
    const mkGroup = async (name: string, coachId: string, hallId: string, days: number[]) => {
      const g = await t.prisma.group.create({
        data: {
          organizationId: orgA.id,
          branchId: a1.id,
          directionId: direction.id,
          name,
          level: 'BEGINNER',
          coachId,
          hallId,
          capacity: 20,
        },
      });
      await t.prisma.scheduleSlot.createMany({
        data: days.map((d) => ({
          groupId: g.id,
          branchId: a1.id,
          hallId,
          coachId,
          dayOfWeek: d,
          startMinute: 17 * 60,
          endMinute: 19 * 60,
          effectiveFrom: new Date('2026-01-01'),
        })),
      });
      const slots = await t.prisma.scheduleSlot.findMany({
        where: { groupId: g.id },
        orderBy: { dayOfWeek: 'asc' },
      });
      return { id: g.id, slots: slots.map((s) => s.id) };
    };
    // Группа 1 — Пн/Ср/Пт (3 дня), группа 2 — Вт/Чт (2 дня): тариф «3 в неделю» ей несовместим.
    const g1 = await mkGroup('Начальная', coach.id, hall.id, [1, 3, 5]);
    const g2 = await mkGroup('Спортивная', coach2.id, hall2.id, [2, 4]);
    const mkTariff = (name: string, perWeek: number, amount: string) =>
      t.prisma.tariff.create({
        data: {
          name,
          category: 'GROUP',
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
      orgB: orgB.id,
      a1: a1.id,
      b1: b1.id,
      coach: coach.id,
      coach2: coach2.id,
      hall: hall.id,
      hall2: hall2.id,
      g1: g1.id,
      g2: g2.id,
      g1Slots: g1.slots,
      g2Slots: g2.slots,
      t2: t2.id,
      t3: t3.id,
      trial: trial.id,
    };
  });

  // --- Фикстуры ---------------------------------------------------------------------------
  const parentOf = (name: string) => ({
    parent: {
      lastName: name,
      firstName: 'Мама',
      phone: `+7 700 900 ${String(Math.floor(Math.random() * 9000) + 1000)}`,
    },
    relationshipType: 'MOTHER',
  });
  const child = (
    over: Record<string, unknown> = {},
    iin: boolean | string = false,
    who = 'admin',
  ) =>
    ok<{ id: string }>(
      as(who)
        .post('/api/v1/children')
        .send({
          lastName: 'Тестова',
          firstName: 'Алина',
          birthDate: '2018-04-10',
          status: 'TRIAL',
          branchId: f.a1,
          newParent: parentOf('Тестова'),
          ...(typeof iin === 'string' ? { iin } : {}),
          ...over,
        }),
      201,
    ).then(async (c) => {
      if (iin === true) await giveIin(t, c.id);
      return c;
    });
  const enrollBody = (childId: string, over: Record<string, unknown> = {}) => ({
    childId,
    branchId: f.a1,
    coachId: f.coach,
    groupId: f.g1,
    tariffId: f.t3,
    slotIds: f.g1Slots,
    startDate: today,
    durationMonths: 1,
    discount: { type: 'NONE' },
    ...over,
  });
  const enroll = (childId: string, over: Record<string, unknown> = {}, who = 'admin') =>
    ok<ServiceDetail>(as(who).post('/api/v1/enrollments').send(enrollBody(childId, over)), 201);

  /** Занятия группы по дням недели на ближайшие 14 дней (будущие). */
  async function futureLessons(
    groupId: string,
    slotIds: string[],
    days: number[],
    hallId: string,
    coachId: string,
  ) {
    const slots = await t.prisma.scheduleSlot.findMany({ where: { id: { in: slotIds } } });
    const created: { id: string; date: string; startsAt: Date }[] = [];
    for (let i = 1; i <= 14; i++) {
      const date = addDays(today, i);
      const slot = slots.find((s) => s.dayOfWeek === isoDayOfWeek(date));
      if (!slot || !days.includes(slot.dayOfWeek)) continue;
      const l = await t.prisma.lesson.create({
        data: {
          organizationId: f.orgA,
          branchId: f.a1,
          hallId,
          coachId,
          groupId,
          slotId: slot.id,
          kind: 'REGULAR',
          date: new Date(`${date}T00:00:00Z`),
          startMinute: slot.startMinute,
          endMinute: slot.endMinute,
          startsAt: instantOf(date, slot.startMinute, TZ),
          endsAt: instantOf(date, slot.endMinute, TZ),
        },
      });
      created.push({ id: l.id, date, startsAt: l.startsAt });
    }
    return created.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  }

  // === К1 ======================================================================================
  it('К1: родитель обязателен; телефон — только +7XXXXXXXXXX (8 701… нормализуется)', async () => {
    const base = {
      lastName: 'Новикова',
      firstName: 'Мария',
      birthDate: '2018-04-10',
      status: 'COLD',
      branchId: f.a1,
    };
    const noParent = await as('admin').post('/api/v1/children').send(base);
    expect(noParent.status).toBe(400);
    expect(JSON.stringify(noParent.body.details)).toContain('parent');
    const foreign = await as('admin')
      .post('/api/v1/children')
      .send({
        ...base,
        newParent: {
          parent: { lastName: 'Иванова', firstName: 'Анна', phone: '+44 20 7946 0958' },
          relationshipType: 'MOTHER',
        },
      });
    expect(foreign.status).toBe(400);
    const local = await as('admin')
      .post('/api/v1/children')
      .send({
        ...base,
        newParent: {
          parent: { lastName: 'Иванова', firstName: 'Анна', phone: '8 701 000 00 01' },
          relationshipType: 'MOTHER',
        },
      });
    expect(local.status).toBe(201);
    expect((await t.prisma.parent.findFirstOrThrow()).phone).toBe('+77010000001');
    // Права проверяются раньше обязательности родителя.
    expect(await status(as('b1').post('/api/v1/children').send(base))).toBe(403);
    // Существующие дети без родителя не затрагиваются (проверка только при создании).
    const orphan = await t.prisma.child.create({
      data: {
        organizationId: f.orgA,
        lastName: 'Прежняя',
        firstName: 'Карточка',
        birthDate: new Date('2017-01-01'),
        status: 'COLD',
        searchName: 'прежняя карточка',
      },
    });
    expect((await as('admin').get(`/api/v1/children/${orphan.id}`)).status).toBe(200);
  });

  // === К2 ======================================================================================
  it('К2: ИИН обязателен для нового абонемента и ваучера, не для карточки/пробного и не для продления', async () => {
    const c = await child(); // карточка без ИИН — допустима
    const quote = await ok<QuoteResult>(
      as('admin').post('/api/v1/enrollments/quote').send(enrollBody(c.id)),
    );
    expect(quote.iin).toEqual({ required: true, present: false });
    const denied = await as('admin').post('/api/v1/enrollments').send(enrollBody(c.id));
    expect(denied.status).toBe(400);
    expect(JSON.stringify(denied.body)).toContain('ИИН');
    expect(await t.prisma.childService.count()).toBe(0);
    // ваучер — тоже требует
    const voucher = await as('admin')
      .post('/api/v1/enrollments')
      .send(enrollBody(c.id, { paymentType: 'VOUCHER', voucherApplicationNumber: 'V-1' }));
    expect(voucher.status).toBe(400);
    // ИИН вводится через карточку; затем оформление проходит
    const iin = nextTestIin();
    await ok(as('admin').patch(`/api/v1/children/${c.id}`).send({ iin }));
    const service = await enroll(c.id);
    expect(service.status).toBe('ACTIVE');
    expect((await as('admin').get(`/api/v1/children/${c.id}`)).body.status).toBe('ACTIVE');

    // Продление у ребёнка без ИИН не блокируется: после отчисления новая услуга — «продление».
    await ok(
      as('admin').post(`/api/v1/children/${c.id}/expel`).send({ endDate: today, reason: 'Тест' }),
    );
    await t.prisma.child.update({
      where: { id: c.id },
      data: { iinEncrypted: null, iinHash: null, iinKeyVersion: null },
    });
    const renewal = await enroll(c.id);
    expect(renewal.saleType).toBe('RENEWAL');
  });

  it('К2: дубль ИИН (в том числе архивной карточки) — понятная ошибка со ссылкой на существующую карточку', async () => {
    const iin = nextTestIin();
    const first = await child({ lastName: 'Первая' }, iin);
    const dup = await as('admin')
      .post('/api/v1/children')
      .send({
        lastName: 'Вторая',
        firstName: 'Ирина',
        birthDate: '2019-01-01',
        status: 'COLD',
        branchId: f.a1,
        newParent: parentOf('Вторая'),
        iin,
      });
    expect(dup.status).toBe(409);
    expect(dup.body.conflicts[0].id).toBe(first.id);
    expect(await t.prisma.child.count()).toBe(1);
    // при изменении другой карточки
    const other = await child({ lastName: 'Третья', birthDate: '2016-02-02' });
    const upd = await as('admin').patch(`/api/v1/children/${other.id}`).send({ iin });
    expect(upd.status).toBe(409);
    expect(upd.body.conflicts[0].id).toBe(first.id);
    // архивная карточка тоже блокирует дубль
    await ok(as('admin').post(`/api/v1/children/${first.id}/archive`).send({ reason: 'Тест' }));
    const archivedDup = await as('admin')
      .post('/api/v1/children')
      .send({
        lastName: 'Четвёртая',
        firstName: 'Ольга',
        birthDate: '2015-03-03',
        status: 'COLD',
        branchId: f.a1,
        newParent: parentOf('Четвёртая'),
        iin,
      });
    expect(archivedDup.status).toBe(409);
    expect(archivedDup.body.conflicts[0].description).toContain('в архиве');
  });

  // === К3, Д4 ====================================================================================
  it('К3: статус «Новый, оформляется» при создании; открытое пробное предлагается к отмене, но не закрывается', async () => {
    const onboarding = await child({ status: 'ONBOARDING', lastName: 'Новая' }, true);
    expect((await as('admin').get(`/api/v1/children/${onboarding.id}`)).body.status).toBe(
      'ONBOARDING',
    );
    await enroll(onboarding.id);
    expect((await as('admin').get(`/api/v1/children/${onboarding.id}`)).body.status).toBe('ACTIVE');

    // пробное записано, затем оформляется абонемент
    const lessons = await futureLessons(f.g2, f.g2Slots, [2, 4], f.hall2, f.coach2);
    const c = await child({ lastName: 'Пробная' }, true);
    const booking = await ok<{ id: string; status: string }>(
      as('admin').post('/api/v1/trials').send({ childId: c.id, lessonId: lessons[0]!.id }),
      201,
    );
    const q = await ok<QuoteResult>(
      as('admin').post('/api/v1/enrollments/quote').send(enrollBody(c.id)),
    );
    expect(q.openTrials).toHaveLength(1);
    expect(q.openTrials![0]).toMatchObject({ bookingId: booking.id });
    await enroll(c.id);
    // автоматического закрытия нет; посещаемость не отмечена
    expect(
      (await t.prisma.trialBooking.findUniqueOrThrow({ where: { id: booking.id } })).status,
    ).toBe('BOOKED');
    expect(await t.prisma.attendanceMark.count()).toBe(0);
    // пользователь может отменить сам
    await ok(
      as('admin').post(`/api/v1/trials/${booking.id}/cancel`).send({ reason: 'Купили абонемент' }),
    );
    // без права trials.read открытые пробные не раскрываются (a1 имеет права — проверяем b1 областью)
    expect(
      await status(as('b1').post('/api/v1/enrollments/quote').send(enrollBody(c.id))),
    ).not.toBe(200);
  });

  it('Д4: фильтр «Не записаны» — статус «Пробное» без действующей записи; статусы не меняются', async () => {
    const lessons = await futureLessons(f.g2, f.g2Slots, [2, 4], f.hall2, f.coach2);
    const noBooking = await child({ lastName: 'БезЗаписи' });
    const booked = await child({ lastName: 'Записана' });
    const cancelled = await child({ lastName: 'Отменена' });
    const cold = await child({ lastName: 'Холодная', status: 'COLD' });
    await ok(
      as('admin').post('/api/v1/trials').send({ childId: booked.id, lessonId: lessons[0]!.id }),
      201,
    );
    const b = await ok<{ id: string }>(
      as('admin').post('/api/v1/trials').send({ childId: cancelled.id, lessonId: lessons[1]!.id }),
      201,
    );
    await ok(as('admin').post(`/api/v1/trials/${b.id}/cancel`).send({ reason: 'Передумали' }));
    const before = await t.prisma.child.findMany({
      select: { id: true, status: true },
      orderBy: { id: 'asc' },
    });
    const res = await ok<{ items: { id: string }[] }>(
      as('admin').get('/api/v1/children').query({ trialWithoutBooking: 'true' }),
    );
    expect(res.items.map((i) => i.id).sort()).toEqual([noBooking.id, cancelled.id].sort());
    expect(res.items.map((i) => i.id)).not.toContain(cold.id);
    // статусы не изменились ни у кого
    expect(
      await t.prisma.child.findMany({ select: { id: true, status: true }, orderBy: { id: 'asc' } }),
    ).toEqual(before);
    // область доступа: другая организация не видит детей
    const other = await ok<{ items: unknown[] }>(
      as('b1').get('/api/v1/children').query({ trialWithoutBooking: 'true' }),
    );
    expect(other.items).toEqual([]);
  });

  // === Р1, П3, К5 ==================================================================================
  it('Р1: праздники закрыты для пробного — в списке слотов нет, запись отклоняется (в т.ч. на произвольную дату)', async () => {
    const lessons = await futureLessons(f.g1, f.g1Slots, [1, 3, 5], f.hall, f.coach);
    // Праздник 01.01.2027 (кейс заказчика); если дата уже прошла — ближайшая будущая дата занятия.
    let holidayDate = '2027-01-01';
    if (holidayDate <= today) holidayDate = lessons[0]!.date;
    let target = lessons.find((l) => l.date === holidayDate);
    if (!target) {
      const slot = await t.prisma.scheduleSlot.findFirstOrThrow({
        where: { groupId: f.g1, dayOfWeek: isoDayOfWeek(holidayDate) },
      });
      const l = await t.prisma.lesson.create({
        data: {
          organizationId: f.orgA,
          branchId: f.a1,
          hallId: f.hall,
          coachId: f.coach,
          groupId: f.g1,
          slotId: slot.id,
          kind: 'REGULAR',
          date: new Date(`${holidayDate}T00:00:00Z`),
          startMinute: slot.startMinute,
          endMinute: slot.endMinute,
          startsAt: instantOf(holidayDate, slot.startMinute, TZ),
          endsAt: instantOf(holidayDate, slot.endMinute, TZ),
        },
      });
      target = { id: l.id, date: holidayDate, startsAt: l.startsAt };
    }
    const from = addDays(today, 1);
    const to = addDays(today, 30);
    const slotsBefore = await ok<{ items: TrialSlot[] }>(
      as('admin').get('/api/v1/trials/slots').query({ branchId: f.a1, from, to }),
    );
    expect(slotsBefore.items.map((s) => s.lessonId)).toContain(target.id);
    // Только справочник (занятие ещё «Запланировано»): слот исчезает и запись отклоняется.
    await t.prisma.schoolHoliday.create({
      data: {
        organizationId: f.orgA,
        date: new Date(`${holidayDate}T00:00:00Z`),
        name: 'Новый год',
      },
    });
    const slots = await ok<{ items: TrialSlot[] }>(
      as('admin').get('/api/v1/trials/slots').query({ branchId: f.a1, from, to }),
    );
    expect(slots.items.map((s) => s.lessonId)).not.toContain(target.id);
    const c = await child({}, true);
    const rejected = await as('admin')
      .post('/api/v1/trials')
      .send({ childId: c.id, lessonId: target.id });
    expect(rejected.status).toBe(400);
    expect(rejected.body.message).toContain('праздничный');
    // произвольное пробное на праздник — тоже
    const free = await as('admin').post('/api/v1/trials').send({
      childId: c.id,
      branchId: f.a1,
      coachId: f.coach2,
      hallId: f.hall2,
      date: holidayDate,
      startTime: '10:00',
      endTime: '11:00',
    });
    expect(free.status).toBe(400);
    expect(free.body.message).toContain('праздничный');
    expect(await t.prisma.trialBooking.count()).toBe(0);
    // Занятия других дней записываются как раньше; чужой филиал слотов не видит.
    const other = lessons.find((l) => l.date !== holidayDate)!;
    await ok(as('admin').post('/api/v1/trials').send({ childId: c.id, lessonId: other.id }), 201);
    expect(
      await status(as('b1').get('/api/v1/trials/slots').query({ branchId: f.a1, from, to })),
    ).toBe(403);
    // Занятия, переведённые справочником (создание праздника через API) — HOLIDAY, начислений не касается
    const chargesBefore = await t.prisma.charge.count();
    const lesson2 = lessons.find((l) => l.date !== holidayDate && l.id !== other.id)!;
    await ok(
      as('admin').post('/api/v1/schedule/holidays').send({
        organizationId: f.orgA,
        date: lesson2.date,
        name: 'Выходной',
      }),
      201,
    );
    expect((await t.prisma.lesson.findUniqueOrThrow({ where: { id: lesson2.id } })).status).toBe(
      'HOLIDAY',
    );
    expect(await t.prisma.charge.count()).toBe(chargesBefore);
  });

  it('К5 и П3: ближайшее занятие, пробные ребёнка и следующее занятие группы', async () => {
    const g1Lessons = await futureLessons(f.g1, f.g1Slots, [1, 3, 5], f.hall, f.coach);
    const g2Lessons = await futureLessons(f.g2, f.g2Slots, [2, 4], f.hall2, f.coach2);
    // Пробное на занятии группы 2 — ближайшее для ребёнка без услуг.
    const trialChild = await child({ lastName: 'Пробная' });
    const earliest = [...g1Lessons, ...g2Lessons].sort(
      (a, b) => a.startsAt.getTime() - b.startsAt.getTime(),
    );
    const booked = g2Lessons[0]!;
    const trial = await ok<{ id: string }>(
      as('admin').post('/api/v1/trials').send({ childId: trialChild.id, lessonId: booked.id }),
      201,
    );
    const detail = await ok<{
      integrations: {
        nextLesson: { status: string; data: { kind: string; lessonId: string } | null };
      };
    }>(as('admin').get(`/api/v1/children/${trialChild.id}`));
    expect(detail.integrations.nextLesson.status).toBe('AVAILABLE');
    expect(detail.integrations.nextLesson.data).toMatchObject({
      kind: 'TRIAL',
      lessonId: booked.id,
    });
    // Список пробных ребёнка для П3.
    const trials = await ok<{ items: ChildTrialItem[] }>(
      as('admin').get(`/api/v1/children/${trialChild.id}/trials`),
    );
    expect(trials.items).toHaveLength(1);
    expect(trials.items[0]).toMatchObject({
      bookingId: trial.id,
      status: 'BOOKED',
      group: { id: f.g2 },
      coach: { id: f.coach2 },
      feedback: null,
    });
    expect(await status(as('b1').get(`/api/v1/children/${trialChild.id}/trials`))).toBe(404);

    // Занятия по услуге: ближайшее занятие группы 1 по выбранным дням.
    const kid = await child({ lastName: 'Абонементная' }, true);
    await enroll(kid.id, { tariffId: f.t2, slotIds: f.g1Slots.slice(0, 2) });
    const kidDetail = await ok<{
      integrations: { nextLesson: { data: { kind: string; lessonId: string } | null } };
    }>(as('admin').get(`/api/v1/children/${kid.id}`));
    const expectedFirst = g1Lessons.find(
      (l) => isoDayOfWeek(l.date) === 1 || isoDayOfWeek(l.date) === 3,
    )!;
    expect(kidDetail.integrations.nextLesson.data).toMatchObject({
      kind: 'LESSON',
      lessonId: expectedFirst.id,
    });
    expect(earliest.length).toBeGreaterThan(0);
    // Следующее занятие группы (дата начала абонемента); праздник пропускается.
    const next = await ok<GroupNextLesson>(
      as('admin').get(`/api/v1/groups/${f.g1}/next-lesson`).query({ from: today }),
    );
    expect(next.lesson?.lessonId).toBe(g1Lessons[0]!.id);
    await ok(
      as('admin').post('/api/v1/schedule/holidays').send({
        organizationId: f.orgA,
        date: g1Lessons[0]!.date,
        name: 'Праздник',
      }),
      201,
    );
    const afterHoliday = await ok<GroupNextLesson>(
      as('admin').get(`/api/v1/groups/${f.g1}/next-lesson`).query({ from: today }),
    );
    expect(afterHoliday.lesson?.lessonId).toBe(g1Lessons[1]!.id);
    expect(await status(as('b1').get(`/api/v1/groups/${f.g1}/next-lesson`))).toBe(404);
    // Ближайшее занятие ребёнка тоже пропускает праздник.
    const after = await ok<{
      integrations: { nextLesson: { data: { lessonId: string } | null } };
    }>(as('admin').get(`/api/v1/children/${kid.id}`));
    expect(after.integrations.nextLesson.data?.lessonId).not.toBe(g1Lessons[0]!.id);
  });

  // === ПО1 ======================================================================================
  it('ПО1: «Проведено» — только при полной отметке; 0 из 0 — «Нет записанных детей»', async () => {
    const kid = await child({ lastName: 'Отмечаемая' }, true);
    await enroll(kid.id);
    const now = Date.now();
    const mkPast = (
      groupId: string,
      slotId: string,
      hallId: string,
      coachId: string,
      hoursAgo: number,
    ) =>
      t.prisma.lesson.create({
        data: {
          organizationId: f.orgA,
          branchId: f.a1,
          hallId,
          coachId,
          groupId,
          slotId,
          kind: 'REGULAR',
          date: new Date(`${today}T00:00:00Z`),
          startMinute: 60 * hoursAgo,
          endMinute: 60 * hoursAgo + 30,
          startsAt: new Date(now - (hoursAgo + 1) * 3_600_000),
          endsAt: new Date(now - hoursAgo * 3_600_000),
        },
      });
    const withKid = await mkPast(f.g1, f.g1Slots[0]!, f.hall, f.coach, 5);
    const empty = await mkPast(f.g2, f.g2Slots[0]!, f.hall2, f.coach2, 3);
    const view = async (id: string) => {
      const res = await ok<{ items: LessonView[] }>(
        as('admin').get('/api/v1/schedule/lessons').query({ from: today, to: today }),
      );
      return res.items.find((l) => l.id === id)!;
    };
    expect((await view(withKid.id)).displayStatus).toBe('AWAITING_MARKS');
    expect((await view(withKid.id)).attendance).toEqual({ marked: 0, expected: 1 });
    expect((await view(empty.id)).displayStatus).toBe('NO_ROSTER');
    await ok(
      as('admin')
        .post(`/api/v1/attendance/lessons/${withKid.id}/marks`)
        .send({ childId: kid.id, status: 'PRESENT' }),
    );
    expect((await view(withKid.id)).displayStatus).toBe('HELD');
    // Статус в БД не хранится и не менялся.
    expect((await t.prisma.lesson.findUniqueOrThrow({ where: { id: withKid.id } })).status).toBe(
      'SCHEDULED',
    );
  });

  // === ПР1–ПР4, Д3 ================================================================================
  it('ПР1–ПР4, Д3: перевод — предпросмотр без записи, понятные ошибки, сегменты, снимок в истории', async () => {
    const kid = await child({ lastName: 'Переводная' }, true);
    const service = await enroll(kid.id); // Начальная, Групповой 3, 27 000
    expect(service.current.finalPrice).toBe('27000.00');
    const body = { branchId: f.a1, groupId: f.g2, coachId: f.coach2, transferDate: tomorrow };

    // ПР3: несовместимый тариф и неполный набор дней отклоняются сервером с понятным текстом.
    const incompatible = await as('admin')
      .post(`/api/v1/services/${service.id}/transfer`)
      .send({ ...body, tariffId: f.t3, slotIds: f.g2Slots, reason: 'Тест' });
    expect(incompatible.status).toBe(400);
    expect(incompatible.body.message).toMatch(/несовместим/);
    const partial = await as('admin')
      .post(`/api/v1/services/${service.id}/transfer`)
      .send({ ...body, tariffId: f.t2, slotIds: f.g2Slots.slice(0, 1), reason: 'Тест' });
    expect(partial.status).toBe(400);
    expect(partial.body.message).toMatch(/нужны все дни группы/);

    // ПР4/ПР3: предпросмотр ничего не пишет; тариф и дни — по умолчанию.
    const counts = async () => ({
      transfers: await t.prisma.serviceTransfer.count(),
      conditions: await t.prisma.childServiceCondition.count(),
      audit: await t.prisma.auditLog.count(),
      charges: await t.prisma.charge.count(),
    });
    const before = await counts();
    const preview = await ok<TransferPreview>(
      as('admin').post(`/api/v1/services/${service.id}/transfer/preview`).send(body),
    );
    expect(await counts()).toEqual(before);
    expect(preview.defaults).toMatchObject({
      tariffId: f.t2,
      tariffName: 'Групповой 2',
      usedDefaultTariff: true,
      usedDefaultSlots: true,
      allGroupDaysSelected: true,
    });
    expect(preview.defaults.slotIds.sort()).toEqual([...f.g2Slots].sort());
    expect(preview.defaults.compatibleTariffs.map((x) => x.id)).toEqual([f.t2]);
    expect(preview.from).toMatchObject({ finalPrice: '27000.00', group: { id: f.g1 } });
    expect(preview.to).toMatchObject({ finalPrice: '20000.00', group: { id: f.g2 } });
    expect(preview.after.group?.id).toBe(f.g2);
    expect(preview.moneyVisible).toBe(true);
    if (preview.before) {
      expect(preview.before.group?.id).toBe(f.g1);
      expect(preview.before.to).toBe(today);
      expect(preview.after.from).toBe(tomorrow);
    }
    // Сервер сам отклоняет и предпросмотр с несовместимым тарифом.
    expect(
      await status(
        as('admin')
          .post(`/api/v1/services/${service.id}/transfer/preview`)
          .send({ ...body, tariffId: f.t3 }),
      ),
    ).toBe(400);
    // Без finance.read суммы не раскрываются; чужая организация — 404.
    const noMoney = await ok<TransferPreview>(
      as('a1').post(`/api/v1/services/${service.id}/transfer/preview`).send(body),
    );
    expect(noMoney.moneyVisible).toBe(false);
    expect(noMoney.total).toBeNull();
    expect(noMoney.after.amount).toBeNull();
    expect(noMoney.from.finalPrice).toBeNull();
    expect(
      await status(as('b1').post(`/api/v1/services/${service.id}/transfer/preview`).send(body)),
    ).toBe(404);

    // Перевод с подставленными значениями.
    await ok(
      as('admin')
        .post(`/api/v1/services/${service.id}/transfer`)
        .send({
          ...body,
          tariffId: preview.defaults.tariffId,
          slotIds: preview.defaults.slotIds,
          reason: 'Смена группы',
        }),
    );
    // Предпросмотр = итог «recalc-preview» проведённого перевода (одна формула).
    const detail = await ok<ServiceDetail>(as('admin').get(`/api/v1/services/${service.id}`));
    const transferId = detail.transfers[0]!.id;
    const posted = await ok<{
      total: string;
      before: { amount: string } | null;
      after: { amount: string };
    }>(as('admin').get(`/api/v1/finance/transfers/${transferId}/recalc-preview`));
    expect(posted.total).toBe(preview.total);
    expect(posted.after.amount).toBe(preview.after.amount);
    expect(posted.before?.amount ?? null).toBe(preview.before?.amount ?? null);

    // ПР2: сегменты по версиям условий; интервалы не пересекаются; деньги не разделяются.
    const list = await ok<ChildServicesView>(
      as('admin').get(`/api/v1/children/${kid.id}/services`),
    );
    expect(list.active).toHaveLength(1);
    expect(list.active[0]!.group?.id).toBe(f.g2);
    expect(list.active[0]!.segment).toMatchObject({
      validFrom: tomorrow,
      isCurrent: true,
      endedBy: null,
    });
    const closed = list.ended.filter((s) => s.id === service.id);
    expect(closed).toHaveLength(1);
    expect(closed[0]).toMatchObject({
      status: 'ENDED',
      group: { id: f.g1 },
      coach: { id: f.coach },
      startDate: today,
      endedOn: today,
      endReason: null,
    });
    expect(closed[0]!.segment).toMatchObject({ endedBy: 'TRANSFER', isCurrent: false });
    expect(closed[0]!.endedOn! < list.active[0]!.segment!.validFrom).toBe(true);
    expect(await t.prisma.childService.count()).toBe(1);
    expect(await t.prisma.charge.count()).toBe(before.charges);

    // ПР1/Д3: «Оформлена услуга» — снимок на момент оформления; перевод — отдельное событие.
    const life = await ok<ChildLifecycleView>(
      as('admin').get(`/api/v1/children/${kid.id}/lifecycle`),
    );
    // lifecycle читает права финансов у admin
    const sold = life.items.find((e) => e.type === 'SERVICE_SOLD')!;
    expect(sold.type === 'SERVICE_SOLD' && sold.data).toMatchObject({
      group: { id: f.g1, name: 'Начальная' },
      tariff: { name: 'Групповой 3' },
      finalPrice: '27000.00',
      saleTypeLabel: 'Первая продажа',
    });
    const transfer = life.items.find((e) => e.type === 'SERVICE_TRANSFER')!;
    expect(transfer.type === 'SERVICE_TRANSFER' && transfer.data).toMatchObject({
      fromGroup: { id: f.g1 },
      toGroup: { id: f.g2 },
      fromTariff: { name: 'Групповой 3' },
      toTariff: { name: 'Групповой 2' },
      fromPrice: '27000.00',
      toPrice: '20000.00',
      fromPeriod: { from: today, to: today },
    });
    // Без finance.read цены в событиях скрыты.
    const lifeNoMoney = await ok<ChildLifecycleView>(
      as('a1').get(`/api/v1/children/${kid.id}/lifecycle`),
    );
    const t2 = lifeNoMoney.items.find((e) => e.type === 'SERVICE_TRANSFER')!;
    expect(t2.type === 'SERVICE_TRANSFER' && t2.data.fromPrice).toBeNull();
    expect(t2.type === 'SERVICE_TRANSFER' && t2.data.toPrice).toBeNull();
  });

  it('Д3: одна полная история — пробное, услуга, перевод, правки карточки; без технических токенов и ИИН', async () => {
    const lessons = await futureLessons(f.g2, f.g2Slots, [2, 4], f.hall2, f.coach2);
    const kid = await child({ lastName: 'Историческая' }, true);
    await ok(
      as('admin').post('/api/v1/trials').send({ childId: kid.id, lessonId: lessons[0]!.id }),
      201,
    );
    const service = await enroll(kid.id);
    await ok(
      as('admin').post(`/api/v1/services/${service.id}/transfer`).send({
        branchId: f.a1,
        groupId: f.g2,
        coachId: f.coach2,
        tariffId: f.t2,
        slotIds: f.g2Slots,
        transferDate: tomorrow,
        reason: 'Смена группы',
      }),
    );
    const newIin = nextTestIin();
    await ok(
      as('admin').patch(`/api/v1/children/${kid.id}`).send({ lastName: 'Исторична', iin: newIin }),
    );
    const life = await ok<ChildLifecycleView>(
      as('admin').get(`/api/v1/children/${kid.id}/lifecycle`),
    );
    const types = life.items.map((e) => e.type);
    for (const tp of ['TRIAL_BOOKED', 'SERVICE_SOLD', 'SERVICE_TRANSFER', 'CARD_CHANGED'] as const)
      expect(types).toContain(tp);
    const card = life.items.filter((e) => e.type === 'CARD_CHANGED');
    const edit = card.find((e) => e.type === 'CARD_CHANGED' && e.data.action === 'child.updated')!;
    expect(edit.type === 'CARD_CHANGED' && edit.data.title).toBe('Изменены данные карточки');
    const fields = edit.type === 'CARD_CHANGED' ? edit.data.fields : [];
    expect(fields.find((x) => x.label === 'Фамилия')).toMatchObject({
      from: 'Историческая',
      to: 'Исторична',
    });
    expect(fields.find((x) => x.label === 'ИИН')?.to).toBe('изменён');
    const linked = card.find(
      (e) => e.type === 'CARD_CHANGED' && e.data.action === 'child.parent_linked',
    )!;
    expect(linked.type === 'CARD_CHANGED' && linked.data.fields).toEqual(
      expect.arrayContaining([expect.objectContaining({ label: 'Тип связи', to: 'Мать' })]),
    );
    // Ни ИИН, ни технические токены в ленте.
    const raw = JSON.stringify(card);
    expect(raw).not.toContain(newIin);
    expect(raw).not.toContain('MOTHER');
    expect(raw).not.toContain('automatic');
    // Старая вкладка «История»: те же читаемые подписи.
    const hist = await ok<{
      items: { title: string; fields: { label: string; to: string | null }[] }[];
    }>(as('admin').get(`/api/v1/children/${kid.id}/history`));
    const histRaw = JSON.stringify(hist.items.map((i) => ({ t: i.title, f: i.fields })));
    expect(histRaw).not.toContain('MOTHER');
    expect(histRaw).not.toContain('automatic');
    expect(hist.items.some((i) => i.title === 'Привязан родитель')).toBe(true);
    // CARD_CHANGED требует children.history.read: у пользователя без права тип скрыт.
    await t.prisma.rolePermission.deleteMany({
      where: { role: { code: 'branch_manager' }, permission: { code: P.CHILDREN_HISTORY_READ } },
    });
    const limited = await ok<ChildLifecycleView>(
      as('a1').get(`/api/v1/children/${kid.id}/lifecycle`),
    );
    expect(limited.hiddenTypes).toContain('CARD_CHANGED');
    expect(limited.items.some((e) => e.type === 'CARD_CHANGED')).toBe(false);
  });

  // === Р3 =======================================================================================
  it('Р3: реестр абонементов — фильтры, пагинация, область', async () => {
    const k1 = await child({ lastName: 'Альфова' }, true);
    const k2 = await child({ lastName: 'Бетова' }, true);
    const s1 = await enroll(k1.id);
    const s2 = await enroll(k2.id, {
      groupId: f.g2,
      coachId: f.coach2,
      tariffId: f.t2,
      slotIds: f.g2Slots,
      paymentType: 'VOUCHER',
      voucherApplicationNumber: 'V-100',
    });
    const get = (who: string, q: Record<string, string | number | boolean> = {}) =>
      ok<ServiceRegistryPage>(as(who).get('/api/v1/services').query(q));
    const all = await get('admin');
    expect(all.items.map((i) => i.serviceId).sort()).toEqual([s1.id, s2.id].sort());
    expect(all.meta.total).toBe(2);
    expect((await get('admin', { groupId: f.g2 })).items.map((i) => i.serviceId)).toEqual([s2.id]);
    expect((await get('admin', { coachId: f.coach })).items.map((i) => i.serviceId)).toEqual([
      s1.id,
    ]);
    expect((await get('admin', { paymentType: 'VOUCHER' })).items.map((i) => i.serviceId)).toEqual([
      s2.id,
    ]);
    expect((await get('admin', { branchId: f.a1 })).meta.total).toBe(2);
    expect((await get('admin', { endingThisMonth: true })).meta.total).toBe(2);
    expect((await get('admin', { endingMonth: '2020-01' })).meta.total).toBe(0);
    const item = (await get('admin', { search: 'Альфова' })).items[0]!;
    expect(item).toMatchObject({
      serviceId: s1.id,
      child: { id: k1.id },
      group: { id: f.g1 },
      finalPrice: '27000.00',
      paymentType: 'REGULAR',
    });
    const page = await get('admin', { pageSize: 1, page: 2 });
    expect(page.items).toHaveLength(1);
    expect(page.meta).toMatchObject({ page: 2, pageSize: 1, total: 2, totalPages: 2 });
    // Область: сотрудник своего филиала видит; другая организация — пусто; завершённые — отдельно.
    expect((await get('a1')).meta.total).toBe(2);
    expect((await get('b1')).meta.total).toBe(0);
    expect((await get('admin', { status: 'ENDED' })).meta.total).toBe(0);
    expect(
      await status(as('admin').get('/api/v1/services').query({ endingMonth: '2027-13' })),
    ).toBe(400);
  });
});
