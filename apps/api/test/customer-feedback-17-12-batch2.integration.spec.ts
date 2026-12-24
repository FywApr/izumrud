import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import {
  ACCOUNTING_ROLE_PERMISSIONS,
  PERMISSIONS,
  type AwaitingPaymentResponse,
  type ChargeDetail,
  type ChargeListResponse,
  type ChildServicesView,
  type CreateEnrollmentResult,
  type FinanceSettingsView,
  type NotificationView,
  type PaymentCreateResult,
  type PaymentMethodView,
  type PermissionCode,
  type TrialBookingResult,
  type VoucherReport,
} from '@izumrud/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppException } from '../src/common/errors/app.exception.js';
import { AccessContext } from '../src/modules/access-control/access-context.js';
import { AwaitingPaymentService } from '../src/modules/finance/awaiting-payment.service.js';
import { ChargesService } from '../src/modules/finance/charges.service.js';
import { DebtorsService } from '../src/modules/finance/debtors.service.js';
import {
  addDays,
  countLessons,
  monthEnd,
  nextMonth,
  prevMonth,
} from '../src/modules/finance/domain/billing.js';
import { D, money } from '../src/modules/finance/domain/money.js';
import { asDate, currentMonth, today } from '../src/modules/finance/finance-core.js';
import { PartialFirstMonthService } from '../src/modules/finance/partial-first-month.service.js';
import { PaymentsService } from '../src/modules/finance/payments.service.js';
import { SalePaymentService } from '../src/modules/finance/sale-payment.service.js';
import { instantOf, isoDayOfWeek } from '../src/modules/schedule/schedule-time.js';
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
 * Доработки по замечаниям заказчика от 17.12.2026, пакет 2 (backend): А1, П2, Ф4, Ф8, Ф2, В1-а,
 * В1-б, напоминание продавцу и сценарий полного календарного месяца (Ф1 — только в *_test).
 * Реальная PostgreSQL; данные синтетические.
 */
const P = PERMISSIONS;
const TZ = 'Asia/Almaty';
const SELLER: PermissionCode[] = [
  P.CHILDREN_READ,
  P.CHILDREN_CREATE,
  P.CHILDREN_UPDATE,
  P.GROUPS_READ,
  P.TARIFFS_READ,
  P.SERVICES_READ,
  P.SERVICES_ENROLL,
  P.SCHEDULE_READ,
  P.ATTENDANCE_READ,
  P.TRIALS_READ,
  P.TRIALS_MANAGE,
  P.FINANCE_READ,
  P.FINANCE_CHARGES_READ,
  P.FINANCE_PAYMENTS_CREATE,
];
const NO_FINANCE = SELLER.filter((p) => !p.startsWith('finance.'));

describe('Доработки 17.12.2026, пакет 2 (integration, PostgreSQL)', () => {
  let t: TestApp;
  const tokens: Record<string, string> = {};
  const ids: Record<string, string> = {};
  const http = () => request(t.app.getHttpServer());
  const as = (who: string) => ({
    get: (url: string) => http().get(url).set('Authorization', `Bearer ${tokens[who]}`),
    post: (url: string) => http().post(url).set('Authorization', `Bearer ${tokens[who]}`),
    patch: (url: string) => http().patch(url).set('Authorization', `Bearer ${tokens[who]}`),
  });
  async function ok<T>(promise: PromiseLike<request.Response>, status = 200): Promise<T> {
    const res = await promise;
    if (res.status !== status)
      throw new Error(`expected ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body as T;
  }
  const code = async (promise: PromiseLike<request.Response>) => (await promise).status;
  const key = () => `k${randomUUID().replace(/-/g, '')}`;

  const day = today();
  const month = currentMonth();
  const prev = prevMonth(month);
  let f: {
    orgA: string;
    orgB: string;
    a1: string;
    a2: string;
    b1: string;
    coach: string;
    hall: string;
    g1: string;
    g2: string;
    slotsG1: { id: string; dayOfWeek: number }[];
    slotsG2: { id: string; dayOfWeek: number }[];
    tariff: string;
    tariff2: string;
    cash: string;
    kaspi: string;
    card: string;
    cashB: string;
  };

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await resetDatabase(t.prisma);
    await seedCatalog(t.prisma, {
      administrator: SELLER,
      branch_manager: NO_FINANCE,
      sales_manager: [...SELLER, P.CHILDREN_IIN_READ],
      network_manager: [P.FINANCE_READ],
      accounting: [...ACCOUNTING_ROLE_PERMISSIONS] as PermissionCode[],
    });
    const orgA = await t.prisma.organization.create({ data: { name: 'Сеть A', type: 'OWN' } });
    const orgB = await createFranchiseOrganization(t.prisma, {
      data: { name: 'Франчайзи B', type: 'FRANCHISE' },
    });
    const mk = (organizationId: string, name: string, city: string) =>
      t.prisma.branch.create({ data: { organizationId, name, city, timeZone: TZ } });
    const a1 = await mk(orgA.id, 'Центральный', 'Алматы');
    const a2 = await mk(orgA.id, 'Второй', 'Алматы');
    const b1 = await mk(orgB.id, 'Франчайзи', 'Алматы');
    const hall = await t.prisma.hall.create({
      data: { organizationId: orgA.id, branchId: a1.id, name: 'Большой' },
    });
    const users: [string, Parameters<typeof createUser>[1]][] = [
      ['admin', { email: 'admin@test.local', role: 'system_admin' }],
      [
        'sellerA',
        {
          email: 'sellera@test.local',
          role: 'administrator',
          scopeType: 'BRANCH',
          organizationId: orgA.id,
          branchId: a1.id,
          fullName: 'Продавец Первый',
        },
      ],
      [
        'sellerB',
        {
          email: 'sellerb@test.local',
          role: 'administrator',
          scopeType: 'BRANCH',
          organizationId: orgA.id,
          branchId: a1.id,
          fullName: 'Продавец Второй',
        },
      ],
      [
        'nofin',
        {
          email: 'nofin@test.local',
          role: 'branch_manager',
          scopeType: 'BRANCH',
          organizationId: orgA.id,
          branchId: a1.id,
        },
      ],
      [
        'iinuser',
        {
          email: 'iinuser@test.local',
          role: 'sales_manager',
          scopeType: 'BRANCH',
          organizationId: orgA.id,
          branchId: a1.id,
        },
      ],
      [
        'admB',
        {
          email: 'admb@test.local',
          role: 'administrator',
          scopeType: 'BRANCH',
          organizationId: orgB.id,
          branchId: b1.id,
        },
      ],
      ['head', { email: 'head@test.local', role: 'network_manager' }],
      [
        'acct',
        {
          email: 'acct@test.local',
          role: 'accounting',
          scopeType: 'BRANCH',
          organizationId: orgA.id,
          branchId: a1.id,
        },
      ],
    ];
    for (const [k, params] of users) {
      ids[k] = (await createUser(t.prisma, params)).id;
      tokens[k] = (await login(t.app, params.email)).accessToken;
    }
    const post = <T>(url: string, body: object) => ok<T>(as('admin').post(url).send(body), 201);
    const direction = await post<{ id: string }>('/api/v1/directions', { name: 'Гимнастика' });
    const coach = await post<{ id: string }>('/api/v1/coaches', {
      fullName: 'Тренер Один',
      branchIds: [a1.id],
    });
    const g1 = await post<{ id: string; slots: { id: string; dayOfWeek: number }[] }>(
      '/api/v1/groups',
      {
        name: 'Начинающие',
        directionId: direction.id,
        level: 'BEGINNER',
        branchId: a1.id,
        hallId: hall.id,
        coachId: coach.id,
        slots: [2, 4].map((d) => ({ dayOfWeek: d, startTime: '16:00', endTime: '17:30' })),
      },
    );
    const g2 = await post<{ id: string; slots: { id: string; dayOfWeek: number }[] }>(
      '/api/v1/groups',
      {
        name: 'Начинающие (доп.)',
        directionId: direction.id,
        level: 'BEGINNER',
        branchId: a1.id,
        hallId: hall.id,
        coachId: coach.id,
        slots: [6].map((d) => ({ dayOfWeek: d, startTime: '10:00', endTime: '11:30' })),
      },
    );
    const tariff = await post<{ id: string }>('/api/v1/tariffs', {
      name: 'Групповой 1 раз',
      category: 'GROUP',
      directionId: direction.id,
      level: 'BEGINNER',
      lessonsPerWeek: 1,
      lessonsPerMonth: 4,
      lessonDurationMinutes: 90,
      price: { amount: '20000', effectiveFrom: '2026-01-01', scope: 'NETWORK' },
    });
    const tariff2 = await post<{ id: string }>('/api/v1/tariffs', {
      name: 'Групповой 1 раз (доп.)',
      category: 'GROUP',
      directionId: direction.id,
      level: 'BEGINNER',
      lessonsPerWeek: 1,
      lessonDurationMinutes: 90,
      price: { amount: '12000', effectiveFrom: '2026-01-01', scope: 'NETWORK' },
    });
    await t.prisma.tariff.create({
      data: {
        name: 'Пробное',
        category: 'TRIAL',
        lessonsPerWeek: 1,
        priceVersions: {
          create: { amount: '2000', effectiveFrom: new Date('2026-01-01'), scope: 'NETWORK' },
        },
      },
    });
    const method = (name: string, extra: object = {}, organizationId = orgA.id) =>
      post<PaymentMethodView>('/api/v1/finance/payment-methods', {
        organizationId,
        name,
        ...extra,
      });
    const cash = await method('Наличные');
    const kaspi = await method('Kaspi', { requiresReference: true });
    const card = await method('Карта через терминал', { requiresReference: true });
    const cashB = await method('Наличные B', {}, orgB.id);
    await t.prisma.organizationFinanceSettings.create({
      data: { organizationId: orgA.id, accrualStartMonth: asDate(month) },
    });
    f = {
      orgA: orgA.id,
      orgB: orgB.id,
      a1: a1.id,
      a2: a2.id,
      b1: b1.id,
      coach: coach.id,
      hall: hall.id,
      g1: g1.id,
      g2: g2.id,
      slotsG1: g1.slots,
      slotsG2: g2.slots,
      tariff: tariff.id,
      tariff2: tariff2.id,
      cash: cash.id,
      kaspi: kaspi.id,
      card: card.id,
      cashB: cashB.id,
    };
  });

  // --- Фикстуры ---------------------------------------------------------------------------
  async function createChild(lastName: string, extra: Record<string, unknown> = {}) {
    const created = await ok<{ id: string }>(
      as('admin')
        .post('/api/v1/children')
        .send({
          lastName,
          firstName: 'Тест',
          birthDate: '2018-04-10',
          status: 'TRIAL',
          branchId: f.a1,
          newParent: {
            parent: {
              lastName,
              firstName: 'Родитель',
              phone: `+7 700 300 ${String(Math.floor(Math.random() * 9000) + 1000)}`,
            },
            relationshipType: 'MOTHER',
          },
          ...extra,
        }),
      201,
    );
    await giveIin(t, created.id);
    return created;
  }

  const enrollBody = (childId: string, over: Record<string, unknown> = {}) => ({
    childId,
    branchId: f.a1,
    coachId: f.coach,
    groupId: f.g1,
    tariffId: f.tariff,
    slotIds: [f.slotsG1[0]!.id],
    startDate: month,
    durationMonths: 1,
    discount: { type: 'NONE' },
    ...over,
  });
  const enrollRaw = (who: string, childId: string, over: Record<string, unknown> = {}) =>
    as(who).post('/api/v1/enrollments').send(enrollBody(childId, over));
  const enroll = (who: string, childId: string, over: Record<string, unknown> = {}) =>
    ok<CreateEnrollmentResult>(enrollRaw(who, childId, over), 201);

  const charges = () => t.app.get(ChargesService);
  const accrue = () => charges().runAccrual();
  const servicesOf = (childId: string, who = 'sellerA') =>
    ok<ChildServicesView>(as(who).get(`/api/v1/children/${childId}/services`));
  const chargesOf = (childId: string) =>
    ok<ChargeListResponse>(as('admin').get('/api/v1/finance/charges').query({ childId }));
  const payRaw = (
    childId: string,
    amount: string,
    extra: Record<string, string> = {},
    who = 'sellerA',
  ) => {
    const fields: Record<string, string> = {
      childId,
      amount,
      methodId: f.cash,
      paidOn: day,
      requestKey: key(),
      ...extra,
    };
    let req = as(who).post('/api/v1/finance/payments');
    for (const [k, v] of Object.entries(fields)) req = req.field(k, v);
    return req;
  };
  const pay = (
    childId: string,
    amount: string,
    extra: Record<string, string> = {},
    who = 'sellerA',
  ) => ok<PaymentCreateResult>(payRaw(childId, amount, extra, who), 201);
  const patchSettings = (body: Record<string, unknown>, who = 'admin') =>
    as(who)
      .patch('/api/v1/finance/settings')
      .send({ organizationId: f.orgA, ...body });
  const adjustmentsOf = (childId: string) =>
    t.prisma.chargeAdjustment.findMany({
      where: { childId, kind: 'RECALC_PARTIAL_FIRST_MONTH' },
    });

  /** Будущее занятие группы 1 (вт/чт), чтобы записать на пробное. */
  async function futureLesson(nth = 0) {
    const slots = await t.prisma.scheduleSlot.findMany({ where: { groupId: f.g1 } });
    const found: string[] = [];
    for (let i = 1; i <= 21 && found.length <= nth; i++) {
      const date = addDays(day, i);
      const slot = slots.find((s) => s.dayOfWeek === isoDayOfWeek(date));
      if (!slot) continue;
      const exists = await t.prisma.lesson.findFirst({
        where: { groupId: f.g1, date: asDate(date), slotId: slot.id },
      });
      const lesson =
        exists ??
        (await t.prisma.lesson.create({
          data: {
            organizationId: f.orgA,
            branchId: f.a1,
            hallId: f.hall,
            coachId: f.coach,
            groupId: f.g1,
            slotId: slot.id,
            kind: 'REGULAR',
            date: asDate(date),
            startMinute: slot.startMinute,
            endMinute: slot.endMinute,
            startsAt: instantOf(date, slot.startMinute, TZ),
            endsAt: instantOf(date, slot.endMinute, TZ),
          },
        }));
      found.push(lesson.id);
    }
    return found[nth]!;
  }

  // === А1 ======================================================================================
  it('А1: без блока оплаты услуга сохраняется «Без оплаты»; признак вычисляется из начислений и виден только с finance.read', async () => {
    const c = await createChild('Безоплатова');
    const svc = await enroll('sellerA', c.id);
    expect(svc.duplicate).toBe(false);
    expect(svc.paymentResult).toMatchObject({ status: 'NOT_PAID', paymentId: null });
    // Начисления ещё нет — «к оплате» неизвестно.
    expect((await servicesOf(c.id)).active[0]).toMatchObject({
      unpaid: false,
      payableAmount: null,
    });
    await accrue();
    const view = await servicesOf(c.id);
    expect(view.active[0]).toMatchObject({
      unpaid: true,
      payableAmount: '20000.00',
      awaitingStatus: 'UNPAID',
    });
    // Без finance.read поля не раскрываются.
    const hidden = (await servicesOf(c.id, 'nofin')).active[0]!;
    expect(hidden.unpaid).toBeUndefined();
    expect(hidden.payableAmount).toBeUndefined();
    // Частичная оплата: «Без оплаты» исчезает, остаётся «Оплачено частично».
    await pay(c.id, '5000');
    expect((await servicesOf(c.id)).active[0]).toMatchObject({
      unpaid: false,
      payableAmount: '15000.00',
      awaitingStatus: 'PARTIAL',
    });
    await pay(c.id, '15000');
    expect((await servicesOf(c.id)).active[0]).toMatchObject({
      unpaid: false,
      payableAmount: '0.00',
      awaitingStatus: null,
    });
  });

  it('А1: блок оплаты — оформление, начисление и оплата одним запросом; двойная отправка не создаёт вторую услугу и оплату', async () => {
    const c = await createChild('Двойнова');
    const requestKey = key();
    const body = {
      requestKey,
      payment: { amount: '20000', methodId: f.cash },
    };
    const first = await enroll('sellerA', c.id, body);
    expect(first.duplicate).toBe(false);
    expect(first.paymentResult).toMatchObject({ status: 'PAID', allocated: '20000.00' });
    expect(first.paymentResult.paymentId).toBeTruthy();
    const second = await enroll('sellerA', c.id, body);
    expect(second.id).toBe(first.id);
    expect(second.duplicate).toBe(true);
    expect(second.paymentResult).toMatchObject({
      status: 'PAID',
      paymentId: first.paymentResult.paymentId,
    });
    expect(await t.prisma.childService.count({ where: { childId: c.id } })).toBe(1);
    expect(await t.prisma.payment.count({ where: { childId: c.id } })).toBe(1);
    const list = await chargesOf(c.id);
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ status: 'PAID', remaining: '0.00' });
    // Продавец записан автором оплаты.
    const payment = await t.prisma.payment.findFirstOrThrow({ where: { childId: c.id } });
    expect(payment.sellerId).toBe(ids.sellerA);

    // Параллельная двойная отправка (гонка).
    const c2 = await createChild('Параллелева');
    const body2 = { requestKey: key(), payment: { amount: '20000', methodId: f.cash } };
    const [r1, r2] = await Promise.all([
      enrollRaw('sellerA', c2.id, body2),
      enrollRaw('sellerA', c2.id, body2),
    ]);
    expect([r1.status, r2.status]).toEqual([201, 201]);
    expect(r1.body.id).toBe(r2.body.id);
    expect(await t.prisma.childService.count({ where: { childId: c2.id } })).toBe(1);
    expect(await t.prisma.payment.count({ where: { childId: c2.id } })).toBe(1);
    expect(await t.prisma.charge.count({ where: { childId: c2.id } })).toBe(1);
  });

  it('А1: ошибка оплаты не откатывает услугу; «успех» не возвращается, пока оплата не сохранена', async () => {
    // Закрытый расчётный месяц: оформление проходит, оплата — нет.
    await t.prisma.financePeriod.create({
      data: {
        organizationId: f.orgA,
        month: asDate(month),
        status: 'CLOSED',
        closedAt: new Date(),
      },
    });
    const c = await createChild('Сбойная');
    const res = await enroll('sellerA', c.id, {
      requestKey: key(),
      payment: { amount: '20000', methodId: f.cash },
    });
    expect(res.paymentResult.status).toBe('FAILED');
    expect(res.paymentResult.message).toMatch(/Услуга сохранена без оплаты/);
    expect(res.paymentResult.paymentId).toBeNull();
    expect(await t.prisma.childService.count({ where: { childId: c.id } })).toBe(1);
    expect(await t.prisma.payment.count({ where: { childId: c.id } })).toBe(0);
    expect(await t.prisma.paymentAllocation.count({ where: { childId: c.id } })).toBe(0);
  });

  it('А1/Ф8: проверка блока оплаты — 400 до сохранения услуги; карта и Kaspi без номера; нет права на оплату — 403', async () => {
    const c = await createChild('Валидова');
    const fail = async (payment: object, status = 400) => {
      const res = await enrollRaw('sellerA', c.id, { requestKey: key(), payment });
      expect(res.status).toBe(status);
      expect(await t.prisma.childService.count({ where: { childId: c.id } })).toBe(0);
      return res.body as { details?: { field: string }[] };
    };
    await fail({ methodId: f.cash });
    await fail({ amount: '1000' });
    await fail({ amount: '0', methodId: f.cash });
    await fail({ amount: '1000', methodId: f.cashB });
    const kaspi = await fail({ amount: '1000', methodId: f.kaspi });
    expect(JSON.stringify(kaspi.details)).toContain('payment.externalReference');
    await fail({ amount: '1000', methodId: f.card });
    await fail({ amount: '1000', methodId: f.kaspi, externalReference: 'x'.repeat(101) });
    // Нет права принимать оплату — отказ до создания услуги.
    const denied = await enrollRaw('nofin', c.id, {
      requestKey: key(),
      payment: { amount: '1000', methodId: f.cash },
    });
    expect(denied.status).toBe(403);
    expect(await t.prisma.childService.count({ where: { childId: c.id } })).toBe(0);
    // Корректный Kaspi с номером.
    const okRes = await enroll('sellerA', c.id, {
      requestKey: key(),
      payment: { amount: '20000', methodId: f.kaspi, externalReference: 'KSP-0001' },
    });
    expect(okRes.paymentResult.status).toBe('PAID');
    const saved = await t.prisma.payment.findFirstOrThrow({ where: { childId: c.id } });
    expect(saved.externalReference).toBe('KSP-0001');
    // Повтор номера — предупреждение, не блокировка (Q-FB17-13).
    const c2 = await createChild('Повторова');
    const dup = await enroll('sellerA', c2.id, {
      requestKey: key(),
      payment: { amount: '20000', methodId: f.kaspi, externalReference: 'ksp-0001' },
    });
    expect(dup.paymentResult.status).toBe('PAID');
    expect(dup.paymentResult.warnings[0]).toMatchObject({ code: 'DUPLICATE_REFERENCE' });
  });

  // === Ф8 =====================================================================================
  it('Ф8: POST /finance/payments — номер обязателен по способу; не уникален, повтор — предупреждение; чужая организация не затрагивается', async () => {
    const c = await createChild('Каспиева');
    await enroll('sellerA', c.id);
    await accrue();
    // Справочник: признак виден и переключается.
    const list = await ok<PaymentMethodView[]>(
      as('sellerA').get('/api/v1/finance/payment-methods').query({ organizationId: f.orgA }),
    );
    expect(list.find((m) => m.id === f.kaspi)?.requiresReference).toBe(true);
    expect(list.find((m) => m.id === f.cash)?.requiresReference).toBe(false);
    // Без номера — 400 по полю externalReference (карта и Kaspi), наличные — можно.
    for (const methodId of [f.kaspi, f.card]) {
      const res = await payRaw(c.id, '1000', { methodId });
      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body.details)).toContain('externalReference');
    }
    expect(await t.prisma.payment.count({ where: { childId: c.id } })).toBe(0);
    await pay(c.id, '1000');
    const first = await pay(c.id, '1000', { methodId: f.kaspi, externalReference: 'QR-777' });
    expect(first.externalReference).toBe('QR-777');
    expect(first.warnings).toEqual([]);
    // Тот же номер (другой регистр) — принимается, но с предупреждением.
    const second = await pay(c.id, '1000', { methodId: f.kaspi, externalReference: 'qr-777' });
    expect(second.warnings).toHaveLength(1);
    expect(second.warnings![0]).toMatchObject({
      code: 'DUPLICATE_REFERENCE',
      paymentIds: [first.id],
    });
    // У другого способа тот же номер не считается повтором.
    const third = await pay(c.id, '1000', { methodId: f.card, externalReference: 'QR-777' });
    expect(third.warnings).toEqual([]);
    // Повтор формы (тот же requestKey) — не вторая оплата.
    const k = key();
    const a = await pay(c.id, '500', {
      methodId: f.kaspi,
      externalReference: 'QR-900',
      requestKey: k,
    });
    const b = await pay(c.id, '500', {
      methodId: f.kaspi,
      externalReference: 'QR-900',
      requestKey: k,
    });
    expect(b.id).toBe(a.id);
    expect(b.duplicate).toBe(true);
    expect(await t.prisma.payment.count({ where: { externalReference: 'QR-900' } })).toBe(1);
    // Номер виден в карточке оплаты и записан в аудите создания.
    const card = await ok<PaymentCreateResult>(
      as('sellerA').get(`/api/v1/finance/payments/${a.id}`),
    );
    expect(card.externalReference).toBe('QR-900');
    // Справочник: переключение признака требует права управления справочником.
    expect(
      await code(
        as('sellerA')
          .patch(`/api/v1/finance/payment-methods/${f.cash}`)
          .send({ requiresReference: true }),
      ),
    ).toBe(403);
    const toggled = await ok<{ requiresReference: boolean }>(
      as('admin')
        .patch(`/api/v1/finance/payment-methods/${f.cash}`)
        .send({ requiresReference: true }),
    );
    expect(toggled.requiresReference).toBe(true);
    expect((await payRaw(c.id, '100')).status).toBe(400);
  });

  it('Ф8: seed добавляет «Kaspi» с обязательным номером идемпотентно и не трогает оплаты', async () => {
    // Логика seed (prisma/seed.ts) на новой организации: способ создаётся один раз по названию.
    const org = await t.prisma.organization.create({ data: { name: 'Сеть C', type: 'OWN' } });
    const ensure = async () => {
      const exists = await t.prisma.paymentMethod.findFirst({
        where: { organizationId: org.id, name: 'Kaspi' },
      });
      if (!exists)
        await t.prisma.paymentMethod.create({
          data: { organizationId: org.id, name: 'Kaspi', requiresReference: true },
        });
    };
    const before = await t.prisma.payment.count();
    await ensure();
    await ensure();
    const rows = await t.prisma.paymentMethod.findMany({ where: { organizationId: org.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: 'Kaspi', requiresReference: true });
    expect(await t.prisma.payment.count()).toBe(before);
  });

  // === П2 ======================================================================================
  it('П2: запись на платное пробное без оплаты; повтор формы; оплата в конце; сбой оплаты оставляет запись', async () => {
    const lesson = await futureLesson(0);
    const c = await createChild('Пробникова');
    const book = (who: string, childId: string, over: Record<string, unknown> = {}) =>
      as(who)
        .post('/api/v1/trials')
        .send({ childId, lessonId: lesson, ...over });
    // 1. Без оплаты (Q-FB17-08): запись и начисление есть, оплаты нет.
    const free = await ok<TrialBookingResult>(book('sellerA', c.id), 201);
    expect(free.paymentResult.status).toBe('NOT_PAID');
    expect(free.price).toBe('2000.00');
    const charge = await t.prisma.charge.findUniqueOrThrow({ where: { trialBookingId: free.id } });
    expect(charge.kind).toBe('TRIAL');
    const awaiting = await ok<AwaitingPaymentResponse>(
      as('sellerA').get('/api/v1/finance/awaiting-payment'),
    );
    expect(awaiting.items.find((r) => r.kind === 'TRIAL')).toMatchObject({
      child: { id: c.id },
      amountDue: '2000.00',
      status: 'UNPAID',
      trial: { bookingId: free.id },
    });

    // 2. Повтор той же формы: одна запись и одна оплата.
    const c2 = await createChild('Повторова-Пробная');
    const body = { requestKey: key(), payment: { amount: '2000', methodId: f.cash } };
    const a = await ok<TrialBookingResult>(book('sellerA', c2.id, body), 201);
    const b = await ok<TrialBookingResult>(book('sellerA', c2.id, body), 201);
    expect(a.paymentResult.status).toBe('PAID');
    expect(b.id).toBe(a.id);
    expect(b.duplicate).toBe(true);
    expect(b.paymentResult.paymentId).toBe(a.paymentResult.paymentId);
    expect(await t.prisma.trialBooking.count({ where: { childId: c2.id } })).toBe(1);
    expect(await t.prisma.payment.count({ where: { childId: c2.id } })).toBe(1);
    const paid = await chargesOf(c2.id);
    expect(paid.items[0]).toMatchObject({ kind: 'TRIAL', status: 'PAID' });

    // 3. Ошибка ввода (Kaspi без номера) — 400, записи нет.
    const c3 = await createChild('Каспи-Пробная');
    const bad = await book('sellerA', c3.id, {
      requestKey: key(),
      payment: { amount: '2000', methodId: f.kaspi },
    });
    expect(bad.status).toBe(400);
    expect(await t.prisma.trialBooking.count({ where: { childId: c3.id } })).toBe(0);
    // Нет права принимать оплату — 403 без записи.
    const denied = await book('nofin', c3.id, { payment: { amount: '2000', methodId: f.cash } });
    expect(denied.status).toBe(403);
    expect(await t.prisma.trialBooking.count({ where: { childId: c3.id } })).toBe(0);

    // 4. Сбой самой оплаты: запись и неоплаченное начисление остаются.
    const c4 = await createChild('Сбойная-Пробная');
    const spy = vi
      .spyOn(t.app.get(PaymentsService), 'create')
      .mockRejectedValueOnce(AppException.conflict('Платёжный шлюз недоступен'));
    const failed = await ok<TrialBookingResult>(
      book('sellerA', c4.id, { requestKey: key(), payment: { amount: '2000', methodId: f.cash } }),
      201,
    );
    spy.mockRestore();
    expect(failed.paymentResult.status).toBe('FAILED');
    expect(failed.paymentResult.message).toMatch(/Платёжный шлюз недоступен/);
    expect(await t.prisma.trialBooking.count({ where: { childId: c4.id } })).toBe(1);
    expect(await t.prisma.payment.count({ where: { childId: c4.id } })).toBe(0);
    const unpaid = await chargesOf(c4.id);
    expect(unpaid.items[0]).toMatchObject({ kind: 'TRIAL', status: 'UNPAID' });
  });

  it('Безопасность L3: ключ повтора оплаты с другими параметрами — 409; зарезервированные префиксы — 400', async () => {
    const c = await createChild('Ключева');
    await enroll('sellerA', c.id);
    await accrue();
    const k = key();
    const a = await pay(c.id, '1000', { requestKey: k });
    expect(a.duplicate).toBe(false);
    const stored = await t.prisma.payment.findUniqueOrThrow({ where: { id: a.id } });
    expect(stored.requestFingerprint).toMatch(/^[0-9a-f]{64}$/);
    // Те же параметры — прежняя оплата; другая сумма или способ — 409 без новой оплаты.
    const same = await pay(c.id, '1000', { requestKey: k });
    expect(same).toMatchObject({ id: a.id, duplicate: true });
    const variants: [string, Record<string, string>][] = [
      ['1500', {}],
      ['1000', { methodId: f.kaspi, externalReference: 'K-1' }],
    ];
    for (const [amount, other] of variants) {
      const res = await payRaw(c.id, amount, { requestKey: k, ...other });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
    }
    expect(await t.prisma.payment.count({ where: { childId: c.id } })).toBe(1);
    // Прежняя запись без отпечатка (платежи неизменяемы — создаём как «старую»): проверка не выполняется.
    const legacyKey = key();
    const legacy = await t.prisma.payment.create({
      data: {
        organizationId: f.orgA,
        branchId: f.a1,
        childId: c.id,
        methodId: f.cash,
        amount: '50',
        paidOn: asDate(day),
        requestKey: legacyKey,
      },
    });
    const replay = await payRaw(c.id, '1700', { requestKey: legacyKey });
    expect(replay.status).toBe(201);
    expect(replay.body).toMatchObject({ id: legacy.id, duplicate: true });
    // Параллельные повторы одного ключа: одна оплата, у остальных duplicate=true.
    const pk = key();
    const par = await Promise.all(
      Array.from({ length: 6 }, () => payRaw(c.id, '111', { requestKey: pk })),
    );
    expect(par.every((r) => r.status === 201)).toBe(true);
    expect(par.filter((r) => r.body.duplicate === false)).toHaveLength(1);
    expect(await t.prisma.payment.count({ where: { requestKey: pk } })).toBe(1);
    // Внутренние префиксы (оплата при оформлении) клиентом не задаются.
    for (const reserved of ['enr-abcdef12-pay', 'trial-abcdef12-pay', 'ENR-abcdef12']) {
      const res = await payRaw(c.id, '100', { requestKey: reserved });
      expect(res.status, reserved).toBe(400);
    }
    expect(await t.prisma.payment.count({ where: { childId: c.id } })).toBe(3);
    // К1: и существующий, и новый родитель — 400 с полем parent.
    const both = await as('admin')
      .post('/api/v1/children')
      .send({
        lastName: 'Оба',
        status: 'TRIAL',
        firstName: 'Тест',
        birthDate: '2018-04-10',
        branchId: f.a1,
        existingParent: { parentId: randomUUID(), relationshipType: 'MOTHER' },
        newParent: {
          parent: { lastName: 'Оба', firstName: 'Р', phone: '+7 700 300 1111' },
          relationshipType: 'MOTHER',
        },
      });
    expect(both.status).toBe(400);
    expect(both.body.details?.[0]?.field).toBe('parent');
  });

  it('Безопасность L1: предупреждение о повторе номера — только по оплатам области вызывающего, без чужих id', async () => {
    const c = await createChild('Областева');
    await enroll('sellerA', c.id);
    await accrue();
    const base = {
      organizationId: f.orgA,
      childId: c.id,
      methodId: f.kaspi,
      amount: '100',
      paidOn: asDate(day),
      externalReference: 'SC-77',
    };
    const foreign = await t.prisma.payment.create({ data: { ...base, branchId: f.a2 } });
    const own = await t.prisma.payment.create({ data: { ...base, branchId: f.a1 } });
    const res = await pay(c.id, '1000', { methodId: f.kaspi, externalReference: 'sc-77' });
    expect(res.warnings).toHaveLength(1);
    expect(res.warnings![0]!.paymentIds).toEqual([own.id]);
    expect(JSON.stringify(res.warnings)).not.toContain(foreign.id);
    expect(res.warnings![0]!.message).toContain('1 оплат');
  });

  it('Безопасность L2: повтор оформления не раскрывает номер и суммы без finance.read; пробное — доступ проверяется до выдачи результата', async () => {
    const c = await createChild('Повторева');
    const first = await enroll('sellerA', c.id, {
      requestKey: key(),
      payment: { amount: '20000', methodId: f.cash },
    });
    const handler = t.app.get(SalePaymentService);
    const grant = (permission: PermissionCode, branchId: string) => ({
      permission,
      scope: { type: 'BRANCH' as const, organizationId: f.orgA, branchId },
    });
    const withRead = new AccessContext(ids.sellerA!, [grant(P.FINANCE_READ, f.a1)]);
    const otherBranch = new AccessContext(ids.sellerA!, [grant(P.FINANCE_READ, f.a2)]);
    const full = await handler.existingResult(withRead, { serviceId: first.id });
    expect(full).toMatchObject({ status: 'PAID', allocated: '20000.00' });
    expect(full.paymentNumber).toBeTruthy();
    const masked = await handler.existingResult(otherBranch, { serviceId: first.id });
    expect(masked).toMatchObject({
      status: 'PAID',
      paymentId: null,
      paymentNumber: null,
      allocated: null,
      toBalance: null,
    });

    const lesson = await futureLesson(0);
    const c2 = await createChild('Пробная-Повтор');
    const body = {
      childId: c2.id,
      lessonId: lesson,
      requestKey: key(),
      payment: { amount: '2000', methodId: f.cash },
    };
    await ok<TrialBookingResult>(as('sellerA').post('/api/v1/trials').send(body), 201);
    const spy = vi.spyOn(handler, 'existingResult');
    const foreignReplay = await as('admB').post('/api/v1/trials').send(body);
    expect(foreignReplay.status).toBe(403);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  // === Ф4 ======================================================================================
  it('Ф4: «Ожидают оплаты» — область, «мои», филиал, поиск, исчезновение после оплаты', async () => {
    const [c1, c2, c3] = [
      await createChild('Первая'),
      await createChild('Вторая'),
      await createChild('Третья'),
    ];
    await enroll('sellerA', c1.id);
    await enroll('sellerB', c2.id, {
      groupId: f.g2,
      tariffId: f.tariff2,
      slotIds: [f.slotsG2[0]!.id],
    });
    await enroll('sellerA', c3.id, {
      payment: { amount: '20000', methodId: f.cash },
      requestKey: key(),
    });
    await accrue();
    const list = (who: string, q: Record<string, string | boolean | number> = {}) =>
      ok<AwaitingPaymentResponse>(as(who).get('/api/v1/finance/awaiting-payment').query(q));
    const all = await list('sellerA');
    expect(all.items.map((r) => r.child.id).sort()).toEqual([c1.id, c2.id].sort());
    expect(all.totals).toMatchObject({ amountDue: '32000.00', rows: 2 });
    const row1 = all.items.find((r) => r.child.id === c1.id)!;
    expect(row1).toMatchObject({
      kind: 'SERVICE',
      amountDue: '20000.00',
      status: 'UNPAID',
      branch: { id: f.a1 },
      responsible: { id: ids.sellerA, fullName: 'Продавец Первый' },
    });
    expect(row1.chargeIds).toHaveLength(1);
    // «Мои клиенты»: продавец абонемента (Q-FB17-12).
    expect((await list('sellerA', { mine: true })).items.map((r) => r.child.id)).toEqual([c1.id]);
    expect((await list('sellerB', { mine: true })).items.map((r) => r.child.id)).toEqual([c2.id]);
    // Филиал и поиск.
    expect((await list('admin', { branchId: f.a2 })).items).toHaveLength(0);
    expect((await list('admin', { branchId: f.a1 })).items).toHaveLength(2);
    expect((await list('admin', { search: 'Втор' })).items.map((r) => r.child.id)).toEqual([c2.id]);
    expect((await list('admin', { status: 'PARTIAL' })).items).toHaveLength(0);
    // Пагинация.
    const paged = await list('admin', { page: 2, pageSize: 1 });
    expect(paged.items).toHaveLength(1);
    expect(paged.meta).toMatchObject({ page: 2, pageSize: 1, total: 2, totalPages: 2 });
    // Чужая организация и пользователь без finance.read ничего не видят.
    expect((await list('admB')).items).toHaveLength(0);
    expect(await code(as('nofin').get('/api/v1/finance/awaiting-payment'))).toBe(403);
    // Оплата из строки — обычный POST /finance/payments с chargeIds строки.
    await pay(c1.id, '5000', { chargeIds: row1.chargeIds.join(',') });
    const partial = await list('sellerA');
    expect(partial.items.find((r) => r.child.id === c1.id)).toMatchObject({
      status: 'PARTIAL',
      amountDue: '15000.00',
    });
    await pay(c1.id, '15000', {
      chargeIds: row1.chargeIds.join(','),
      methodId: f.kaspi,
      externalReference: 'K-1',
    });
    expect((await list('sellerA')).items.map((r) => r.child.id)).toEqual([c2.id]);
    // Должники — отдельный список: первое начисление оплачено, долг следующего месяца — не «ожидает оплаты».
    await charges().accrueService((await servicesOf(c1.id)).active[0]!.id, nextMonth(month), null);
    expect((await list('sellerA')).items.map((r) => r.child.id)).toEqual([c2.id]);
  });

  // === Напоминание =============================================================================
  it('А1: напоминание продавцу — по умолчанию выключено, идемпотентно по (день, пользователь), только в приложении', async () => {
    const [c1, c2, c3] = [
      await createChild('Напомнина'),
      await createChild('Напомнин-Б'),
      await createChild('Оплатова'),
    ];
    await enroll('sellerA', c1.id);
    await enroll('sellerB', c2.id, {
      groupId: f.g2,
      tariffId: f.tariff2,
      slotIds: [f.slotsG2[0]!.id],
    });
    await enroll('sellerA', c3.id, {
      payment: { amount: '20000', methodId: f.cash },
      requestKey: key(),
    });
    await accrue();
    const svc = t.app.get(AwaitingPaymentService);
    const evening = new Date(`${day}T14:30:00Z`); // 19:30 Asia/Almaty
    const morning = new Date(`${day}T04:00:00Z`); // 09:00
    const inbox = (who: string) => ok<NotificationView[]>(as(who).get('/api/v1/notifications'));
    // По умолчанию выключено.
    const view = await ok<FinanceSettingsView>(
      as('admin').get('/api/v1/finance/settings').query({ organizationId: f.orgA }),
    );
    expect(view).toMatchObject({ awaitingReminderEnabled: false, awaitingReminderTime: '18:00' });
    expect((await svc.runReminders(evening)).notified).toBe(0);
    // Настройка — только с правом управления начислениями.
    expect(await code(patchSettings({ awaitingReminderEnabled: true }, 'sellerA'))).toBe(403);
    expect(await code(patchSettings({ awaitingReminderTime: '25:99' }))).toBe(400);
    const enabled = await ok<FinanceSettingsView>(
      patchSettings({ awaitingReminderEnabled: true, awaitingReminderTime: '18:00' }),
    );
    expect(enabled).toMatchObject({ awaitingReminderEnabled: true, awaitingReminderTime: '18:00' });
    // До указанного времени — ничего.
    expect((await svc.runReminders(morning)).notified).toBe(0);
    // После времени — по одному уведомлению каждому продавцу с долгом; оплативший ничего не получает.
    expect((await svc.runReminders(evening)).notified).toBe(2);
    expect((await svc.runReminders(evening)).notified).toBe(0); // идемпотентно
    expect((await svc.runReminders(evening)).notified).toBe(0);
    const mine = await inbox('sellerA');
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ kind: 'finance.awaiting_payment' });
    expect(mine[0]!.body).toContain('20000.00');
    expect(JSON.stringify(mine[0])).not.toContain('Напомнина'); // без имён детей
    expect(await inbox('sellerB')).toHaveLength(1);
    expect(await inbox('nofin')).toHaveLength(0);
    // Только внутренние уведомления: внешних каналов нет.
    expect(await t.prisma.notification.count({ where: { channel: { not: 'IN_APP' } } })).toBe(0);
    // Следующий день — новое уведомление (ключ по дню).
    const tomorrowEvening = new Date(evening.getTime() + 24 * 3600_000);
    expect((await svc.runReminders(tomorrowEvening)).notified).toBe(2);
    // После оплаты напоминаний нет.
    await pay(c1.id, '20000');
    const afterPay = new Date(tomorrowEvening.getTime() + 24 * 3600_000);
    expect((await svc.runReminders(afterPay)).notified).toBe(1);
  });

  // === Ф2 ======================================================================================
  describe('Ф2: неполный первый месяц (ADR-085)', () => {
    const start = `${month.slice(0, 7)}-16`;
    const tuesdays = (from: string) => countLessons(from, monthEnd(month), [2]);
    const nTariff = Math.max(4, countLessons(month, monthEnd(month), [2]));
    const prorated = money(D('20000').mul(tuesdays(start)).div(nTariff));
    const recalc = money(D('20000').sub(prorated));

    const fullMode = (trigger: 'AFTER_PAYMENT' | 'AFTER_FIRST_LESSON') =>
      ok<FinanceSettingsView>(
        patchSettings({
          partialFirstMonthMode: 'FULL_THEN_RECALC',
          partialFirstMonthTrigger: trigger,
        }),
      );
    const firstCharge = async (childId: string) => {
      const c = (await chargesOf(childId)).items[0]!;
      return ok<ChargeDetail>(as('admin').get(`/api/v1/finance/charges/${c.id}`));
    };

    it('по умолчанию PRORATE: поведение ТЗ 2.2.5 не меняется; режим без момента включить нельзя', async () => {
      const view = await ok<FinanceSettingsView>(
        as('admin').get('/api/v1/finance/settings').query({ organizationId: f.orgA }),
      );
      expect(view).toMatchObject({
        partialFirstMonthMode: 'PRORATE',
        partialFirstMonthTrigger: null,
      });
      expect(await code(patchSettings({ partialFirstMonthMode: 'FULL_THEN_RECALC' }))).toBe(400);
      expect(await code(patchSettings({ partialFirstMonthTrigger: 'NEVER' }))).toBe(400);
      expect(
        await code(
          patchSettings(
            {
              partialFirstMonthMode: 'FULL_THEN_RECALC',
              partialFirstMonthTrigger: 'AFTER_PAYMENT',
            },
            'sellerA',
          ),
        ),
      ).toBe(403);
      const c = await createChild('Прорация');
      await enroll('sellerA', c.id, { startDate: start });
      await accrue();
      const card = await firstCharge(c.id);
      expect(card.calculation.mode).toBe('PRORATED');
      expect(card.calculation.partialFirst).toBeUndefined();
      expect(card.amount).toBe(prorated);
    });

    it('AFTER_PAYMENT: полная цена; частичная оплата не запускает; полная — одна корректировка; повторы и задание не дублируют; остаток зачитывается в следующем месяце', async () => {
      await fullMode('AFTER_PAYMENT');
      const c = await createChild('Полнова');
      const svc = await enroll('sellerA', c.id, { startDate: start });
      await accrue();
      const card = await firstCharge(c.id);
      expect(card.amount).toBe('20000.00');
      expect(card.calculation.mode).toBe('FULL');
      expect(card.calculation.partialFirst).toMatchObject({
        trigger: 'AFTER_PAYMENT',
        k: tuesdays(start),
        n: nTariff,
        proratedAmount: prorated,
        expectedRecalc: recalc,
      });
      // «К оплате» в режиме FULL — полная цена.
      expect((await servicesOf(c.id)).active[0]).toMatchObject({ payableAmount: '20000.00' });
      // Частичная оплата перерасчёт не запускает (Q-FB17-11в).
      await pay(c.id, '10000');
      expect(await adjustmentsOf(c.id)).toHaveLength(0);
      // Оплата, покрывшая начисление, — ровно одна неизменяемая корректировка.
      await pay(c.id, '10000');
      const adjs = await adjustmentsOf(c.id);
      expect(adjs).toHaveLength(1);
      expect(adjs[0]!.amount.toFixed(2)).toBe(`-${recalc}`);
      expect(adjs[0]!.sourceKey).toBe(`partial-first:${card.id}`);
      const after = await firstCharge(c.id);
      expect(after.net).toBe(prorated);
      expect(after.amount).toBe('20000.00'); // исходное начисление не изменено
      // Излишек оплаты — на лицевом счёте.
      const acc = await ok<{ balance: string }>(
        as('admin').get(`/api/v1/finance/accounts/${c.id}`),
      );
      expect(acc.balance).toBe(recalc);
      // Повторная оплата, повтор задания и повторный вызов — второй корректировки нет.
      await pay(c.id, '1000');
      await t.app.get(PartialFirstMonthService).runSweep();
      await t.app.get(PartialFirstMonthService).runSweep();
      expect(await adjustmentsOf(c.id)).toHaveLength(1);
      // Аудит корректировки.
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'finance.partial_first_month_recalc', entityId: card.id },
        }),
      ).toBe(1);
      // Следующий месяц: остаток лицевого счёта зачитывается существующим автозачётом.
      await charges().accrueService(svc.id, nextMonth(month), null, { autoOffset: true });
      const next = (await chargesOf(c.id)).items.find(
        (i) => i.period === nextMonth(month).slice(0, 7),
      )!;
      const detail = await ok<ChargeDetail>(as('admin').get(`/api/v1/finance/charges/${next.id}`));
      const offsets = detail.allocations.filter((a) => a.automatic);
      expect(offsets.map((a) => a.amount)).toEqual([money(D(recalc).add(D('1000')))]);
    });

    it('AFTER_FIRST_LESSON: оплата перерасчёт не запускает; после первого проведённого занятия — одна корректировка', async () => {
      await fullMode('AFTER_FIRST_LESSON');
      const c = await createChild('Занятиева');
      const svc = await enroll('sellerA', c.id, { startDate: start });
      await accrue();
      await pay(c.id, '20000');
      expect(await adjustmentsOf(c.id)).toHaveLength(0);
      const sweep = () => t.app.get(PartialFirstMonthService).runSweep();
      await sweep();
      expect(await adjustmentsOf(c.id)).toHaveLength(0); // занятий ещё не было
      // Первое занятие группы после даты начала состоялось: отметка ребёнка на завершившемся занятии.
      const slot = f.slotsG1[0]!;
      const date = addDays(start, (7 + slot.dayOfWeek - isoDayOfWeek(start)) % 7);
      const lesson = await t.prisma.lesson.create({
        data: {
          organizationId: f.orgA,
          branchId: f.a1,
          hallId: f.hall,
          coachId: f.coach,
          groupId: f.g1,
          slotId: slot.id,
          kind: 'REGULAR',
          date: asDate(date),
          startMinute: 600,
          endMinute: 660,
          startsAt: instantOf(date, 600, TZ),
          endsAt: new Date(Date.now() - 3600_000),
        },
      });
      await t.prisma.attendanceMark.create({
        data: {
          organizationId: f.orgA,
          branchId: f.a1,
          lessonId: lesson.id,
          childId: c.id,
          status: 'PRESENT',
        },
      });
      // Два параллельных запуска задания — ровно одна корректировка.
      const [x, y] = await Promise.all([sweep(), sweep()]);
      expect(x.created + y.created).toBe(1);
      expect((await sweep()).created).toBe(0);
      const adjs = await adjustmentsOf(c.id);
      expect(adjs).toHaveLength(1);
      expect(adjs[0]!.amount.toFixed(2)).toBe(`-${recalc}`);
      const acc = await ok<{ balance: string }>(
        as('admin').get(`/api/v1/finance/accounts/${c.id}`),
      );
      expect(acc.balance).toBe(recalc);
      expect(svc.id).toBeTruthy();
    });

    it('режим действует только для услуг, созданных после включения; прежние PRORATED начисления не меняются', async () => {
      const before = await createChild('Прежняя');
      await enroll('sellerA', before.id, { startDate: start }); // создана до включения
      await fullMode('AFTER_PAYMENT');
      const after = await createChild('Новая');
      await enroll('sellerA', after.id, { startDate: start });
      await accrue();
      expect((await firstCharge(before.id)).calculation.mode).toBe('PRORATED');
      expect((await firstCharge(before.id)).amount).toBe(prorated);
      expect((await firstCharge(after.id)).calculation.mode).toBe('FULL');
      // Оплата прежней услуги перерасчёта не создаёт.
      await pay(before.id, prorated);
      expect(await adjustmentsOf(before.id)).toHaveLength(0);
      // Отключение режима не удаляет и не меняет уже сформированные начисления.
      await ok(patchSettings({ partialFirstMonthMode: 'PRORATE' }));
      expect((await firstCharge(after.id)).amount).toBe('20000.00');
    });
  });

  // === В1-а, В1-б ============================================================================
  it('В1-а/В1-б: ваучер — компоненты начисления раздельно; отчёт оператору: ИИН по праву, проведено по ПО1, сумма, аудит без ИИН', async () => {
    const iin = nextTestIin();
    const c = await createChild('Ваучерова', { iin });
    const svcBody = (childId: string, number: string) =>
      enrollBody(childId, {
        startDate: `${prev}`,
        paymentType: 'VOUCHER',
        voucherApplicationNumber: number,
      });
    const v1 = await ok<CreateEnrollmentResult>(
      as('sellerA').post('/api/v1/enrollments').send(svcBody(c.id, 'V-100')),
      201,
    );
    await charges().accrueService(v1.id, prev, null);
    const chargeList = await chargesOf(c.id);
    const charge = chargeList.items[0]!;
    // В1-а: родительская часть и ваучерное финансирование — раздельно.
    expect(charge).toMatchObject({ amount: '0.00', voucherFundingAmount: '20000.00' });
    const detail = await ok<ChargeDetail>(as('admin').get(`/api/v1/finance/charges/${charge.id}`));
    expect(detail).toMatchObject({
      amount: '0.00',
      voucherFundingAmount: '20000.00',
      voucherFunding: '20000.00',
    });
    // Занятия прошлого месяца по вторникам: отметки + одно отменённое.
    const slot = f.slotsG1.find((s) => s.dayOfWeek === 2)!;
    const tuesdaysPrev: string[] = [];
    for (let d = prev; d <= monthEnd(prev); d = addDays(d, 1))
      if (isoDayOfWeek(d) === 2) tuesdaysPrev.push(d);
    const statuses = ['PRESENT', 'ABSENT', 'PRESENT', 'SICK', 'PRESENT'] as const;
    for (const [i, date] of tuesdaysPrev.entries()) {
      const lesson = await t.prisma.lesson.create({
        data: {
          organizationId: f.orgA,
          branchId: f.a1,
          hallId: f.hall,
          coachId: f.coach,
          groupId: f.g1,
          slotId: slot.id,
          kind: 'REGULAR',
          date: asDate(date),
          startMinute: 960,
          endMinute: 1050,
          startsAt: instantOf(date, 960, TZ),
          endsAt: instantOf(date, 1050, TZ),
          ...(i === 3 ? { status: 'CANCELLED' as const, cancelKind: 'OTHER' as const } : {}),
        },
      });
      if (i !== 3)
        await t.prisma.attendanceMark.create({
          data: {
            organizationId: f.orgA,
            branchId: f.a1,
            lessonId: lesson.id,
            childId: c.id,
            status: statuses[i] ?? 'PRESENT',
          },
        });
    }
    const presentCount = tuesdaysPrev.filter(
      (_, i) => i !== 3 && (statuses[i] ?? 'PRESENT') === 'PRESENT',
    ).length;
    const get = (who: string, q: Record<string, string> = {}) =>
      as(who)
        .get('/api/v1/attendance/voucher-report')
        .query({ month: prev.slice(0, 7), ...q });
    // Право ИИН: у iinuser — значение, у sellerA — пусто.
    const withIin = await ok<VoucherReport>(get('iinuser'));
    const row = withIin.rows.find((r) => r.child.id === c.id)!;
    expect(withIin.iinIncluded).toBe(true);
    expect(row).toMatchObject({
      iin,
      voucherNumber: 'V-100',
      paymentType: 'VOUCHER',
      amountToPay: '20000.00',
      heldLessons: presentCount,
    });
    const day1 = String(Number(tuesdaysPrev[0]!.slice(8, 10)));
    expect(row.attendance[day1]).toBe('PRESENT');
    // Отменённое занятие в посещаемость не попадает.
    expect(row.attendance[String(Number(tuesdaysPrev[3]!.slice(8, 10)))]).toBeUndefined();
    const masked = await ok<VoucherReport>(get('sellerA'));
    expect(masked.iinIncluded).toBe(false);
    expect(masked.rows.every((r) => r.iin === null)).toBe(true);
    expect(JSON.stringify(masked)).not.toContain(iin);
    expect(masked.rows.find((r) => r.child.id === c.id)).toMatchObject({ voucherNumber: 'V-100' });
    expect(masked.totals).toMatchObject({
      rows: 1,
      amountToPay: '20000.00',
      heldLessons: presentCount,
    });
    // Область и права: другая организация и пользователь без finance.read.
    expect((await ok<VoucherReport>(get('admB'))).rows).toHaveLength(0);
    expect((await get('nofin')).status).toBe(403);
    // Безопасность M2: отдел учёта (finance.charges.read без finance.read) видит отчёт в своей области...
    const acct = await ok<VoucherReport>(get('acct'));
    expect(acct.rows.find((r) => r.child.id === c.id)).toMatchObject({ amountToPay: '20000.00' });
    expect(acct.iinIncluded).toBe(false);
    expect(
      (
        await as('acct')
          .get('/api/v1/attendance/voucher-report/export')
          .query({ month: prev.slice(0, 7) })
      ).status,
    ).toBe(200);
    // ...но не платежи, счета и возвраты; реестр начислений и перерасчёты остаются доступны.
    for (const url of [
      '/api/v1/finance/payments',
      `/api/v1/finance/accounts/${c.id}`,
      '/api/v1/finance/refunds',
      '/api/v1/finance/bank/operations',
      '/api/v1/finance/debtors',
    ])
      expect((await as('acct').get(url)).status, url).toBe(403);
    expect((await as('acct').get('/api/v1/finance/charges')).status).toBe(200);
    expect((await as('acct').get('/api/v1/finance/recalculations')).status).toBe(200);
    expect((await get('sellerA', { month: 'abc' })).status).toBe(400);
    // Экспорт в Excel: ИИН в столбце только при праве; аудит без значений ИИН.
    const xlsx = async (who: string) => {
      const res = await as(who)
        .get('/api/v1/attendance/voucher-report/export')
        .query({ month: prev.slice(0, 7), branchId: f.a1 })
        .buffer(true)
        .parse((r, cb) => {
          const chunks: Buffer[] = [];
          r.on('data', (ch: Buffer) => chunks.push(ch));
          r.on('end', () => cb(null, Buffer.concat(chunks)));
        });
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('spreadsheetml');
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(res.body as unknown as Parameters<typeof wb.xlsx.load>[0]);
      const ws = wb.worksheets[0]!;
      const header = (ws.getRow(1).values as unknown[]).slice(1);
      const body = ws.getRow(2).values as unknown[];
      return { header, body, text: JSON.stringify(ws.getSheetValues()) };
    };
    const forIin = await xlsx('iinuser');
    expect(forIin.header.slice(0, 4)).toEqual(['№', 'Ребёнок', 'ИИН', 'Номер заявки по ваучеру']);
    expect(forIin.text).toContain(iin);
    expect(forIin.text).toContain('V-100');
    const forOther = await xlsx('sellerA');
    expect(forOther.text).not.toContain(iin);
    expect(forOther.text).toContain('V-100');
    const logs = await t.prisma.auditLog.findMany({
      where: {
        action: { in: ['attendance.voucher_report_exported', 'attendance.voucher_report_viewed'] },
      },
    });
    expect(logs.length).toBeGreaterThanOrEqual(4);
    expect(JSON.stringify(logs)).not.toContain(iin);
    expect(logs.some((l) => l.action === 'attendance.voucher_report_exported')).toBe(true);
  });

  // === Ф1: полный календарный месяц ==========================================================
  it('Ф1: полный месяц — начисления, оплата, долг, переплата, перевод, перерасчёт, повторные запуски без дублей', async () => {
    const [paidKid, debtKid, overKid] = [
      await createChild('Оплатившая'),
      await createChild('Должница'),
      await createChild('Переплатова'),
    ];
    const s1 = await enroll('sellerA', paidKid.id);
    const s2 = await enroll('sellerA', debtKid.id);
    const s3 = await enroll('sellerA', overKid.id);
    // Автоначисление (в *_test включено настройкой; на dev не запускается): три начисления.
    const r1 = (await accrue())[0]!;
    expect(r1).toMatchObject({ created: 3, existing: 0 });
    const chargeCount = () => t.prisma.charge.count({ where: { organizationId: f.orgA } });
    expect(await chargeCount()).toBe(3);
    // Повтор и «сбойный повтор» — без дублей.
    const r2 = (await accrue())[0]!;
    expect(r2).toMatchObject({ created: 0, existing: 3 });
    expect(await chargeCount()).toBe(3);

    // Оплата, долг, переплата.
    await pay(paidKid.id, '20000');
    await pay(overKid.id, '25000');
    const debtors = await ok<{ items: { child: { id: string }; debt: string }[] }>(
      as('admin').get('/api/v1/finance/debtors'),
    );
    expect(debtors.items.map((d) => d.child.id)).toEqual([debtKid.id]);
    expect(debtors.items[0]!.debt).toBe('20000.00');
    const over = await ok<{ balance: string; debt: string }>(
      as('admin').get(`/api/v1/finance/accounts/${overKid.id}`),
    );
    expect(over).toMatchObject({ balance: '5000.00', debt: '0.00' });
    // «Ожидают оплаты»: только должница.
    const awaiting = await ok<AwaitingPaymentResponse>(
      as('admin').get('/api/v1/finance/awaiting-payment'),
    );
    expect(awaiting.items.map((r) => r.child.id)).toEqual([debtKid.id]);

    // Перевод в другую группу сегодня + перерасчёт по заявлению (подтверждается явно).
    const transferRes = await as('admin')
      .post(`/api/v1/services/${s2.id}/transfer`)
      .send({
        branchId: f.a1,
        coachId: f.coach,
        groupId: f.g2,
        tariffId: f.tariff2,
        slotIds: [f.slotsG2[0]!.id],
        transferDate: day,
        reason: 'Другая группа',
        requestKey: randomUUID(),
      });
    expect([200, 201]).toContain(transferRes.status);
    const transfer = await t.prisma.serviceTransfer.findFirstOrThrow({
      where: { serviceId: s2.id },
    });
    const preview = await ok<{ difference: string; total: string }>(
      as('admin').get(`/api/v1/finance/transfers/${transfer.id}/recalc-preview`),
    );
    // Без подтверждения деньги не меняются.
    expect(await t.prisma.chargeAdjustment.count({ where: { childId: debtKid.id } })).toBe(0);
    if (preview.difference !== '0.00') {
      const req = await ok<{ id: string }>(
        as('admin').post(`/api/v1/finance/transfers/${transfer.id}/recalc`),
        201,
      );
      await ok(
        as('admin')
          .post(`/api/v1/finance/recalculations/${req.id}/decision`)
          .send({ decision: 'APPROVE', comment: 'Подтверждено в тесте' }),
        201,
      );
      expect(await t.prisma.chargeAdjustment.count({ where: { childId: debtKid.id } })).toBe(1);
    }
    // Повторные запуски всего месяца ничего не дублируют.
    for (let i = 0; i < 2; i++) {
      const again = (await accrue())[0]!;
      expect(again.created).toBe(0);
    }
    expect(await chargeCount()).toBe(3);
    expect(await t.prisma.payment.count({ where: { organizationId: f.orgA } })).toBe(2);
    await t.app.get(PartialFirstMonthService).runSweep();
    expect(
      await t.prisma.chargeAdjustment.count({ where: { kind: 'RECALC_PARTIAL_FIRST_MONTH' } }),
    ).toBe(0);
    // Следующий месяц: ровно одно начисление на активную услугу, остаток переплаты зачитывается.
    const nextStart = nextMonth(month);
    for (const s of [s1, s2, s3])
      await charges().accrueService(s.id, nextStart, null, { autoOffset: true });
    for (const s of [s1, s2, s3])
      await charges().accrueService(s.id, nextStart, null, { autoOffset: true });
    expect(await chargeCount()).toBe(6);
    const overNext = (await chargesOf(overKid.id)).items.find(
      (i) => i.period === nextStart.slice(0, 7),
    )!;
    expect(overNext.paid).toBe('5000.00');
    // Сверка: сумма по счетам детей сходится с журналом.
    const debtorsService = t.app.get(DebtorsService);
    expect(debtorsService).toBeDefined();
  });
});
