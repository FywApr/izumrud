import {
  PERMISSIONS,
  type AccountEntry,
  type AccountStatement,
  type AccountSummary,
  type BankOperationView,
  type ChargeDetail,
  type ChargeListResponse,
  type DebtorListResponse,
  type DebtorSummary,
  type FinanceReport,
  type MassRecalcPreview,
  type ObligationRow,
  type PaymentDetail,
  type PaymentMethodView,
  type PermissionCode,
  type ReconciliationResult,
  type RecalcView,
  type RefundView,
} from '@izumrud/shared';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { iinCheckDigit } from '../src/modules/children-parents/shared/iin.js';
import { AccountsService } from '../src/modules/finance/accounts.service.js';
import { BankPaymentsService } from '../src/modules/finance/bank/bank-payments.service.js';
import { ChargesService } from '../src/modules/finance/charges.service.js';
import { DebtorsService } from '../src/modules/finance/debtors.service.js';
import {
  addDays,
  countLessons,
  isoWeekday,
  monthEnd,
  nextMonth,
  prevMonth,
} from '../src/modules/finance/domain/billing.js';
import { currentMonth, today } from '../src/modules/finance/finance-core.js';
import {
  FakeStorage,
  createTestApp,
  createUser,
  login,
  resetDatabase,
  seedCatalog,
  type TestApp,
  createFranchiseOrganization,
} from './support/test-app.js';
import { giveIin } from './support/iin.js';

/**
 * Модуль «Тарифы, финансы и клиентский сервис» (ТЗ 2.2.1–2.2.21) на реальной PostgreSQL (`*_test`).
 * Данные синтетические. Банковских API нет: сопоставление проверяется на явно маркированных
 * тестовых операциях (`isTest`), это не проверка реальной интеграции с банком.
 */
const P = PERMISSIONS;
const PDF = Buffer.from('%PDF-1.4\n% synthetic test document\n1 0 obj<<>>endobj\n%%EOF\n');
const ADM: PermissionCode[] = [
  P.CHILDREN_READ,
  P.CHILDREN_CREATE,
  P.DOCUMENTS_READ,
  P.DOCUMENTS_UPLOAD,
  P.DOCUMENTS_MEDICAL_READ,
  P.SERVICES_READ,
  P.SERVICES_ENROLL,
  P.CLIENT_WORK_MANAGE,
  P.BRANCHES_READ,
  P.TASKS_READ,
  P.FINANCE_READ,
  P.FINANCE_CHARGES_READ,
  P.FINANCE_PAYMENTS_CREATE,
  P.FINANCE_RECALC_REQUEST,
];

function syntheticIin(prefix11: string): string {
  const control = iinCheckDigit(prefix11.split('').map(Number));
  if (control === null) throw new Error('bad prefix');
  return `${prefix11}${control}`;
}

describe('Финансы и оплаты (integration, PostgreSQL)', () => {
  let t: TestApp;
  const storage = new FakeStorage();
  const tokens: Record<string, string> = {};
  const ids: Record<string, string> = {};
  const http = () => request(t.app.getHttpServer());
  const as = (who: string) => ({
    get: (url: string) => http().get(url).set('Authorization', `Bearer ${tokens[who]}`),
    post: (url: string) => http().post(url).set('Authorization', `Bearer ${tokens[who]}`),
    put: (url: string) => http().put(url).set('Authorization', `Bearer ${tokens[who]}`),
    patch: (url: string) => http().patch(url).set('Authorization', `Bearer ${tokens[who]}`),
  });
  const day = today();
  const month = currentMonth();
  const prev = prevMonth(month);
  type FKey =
    | 'orgA'
    | 'orgB'
    | 'a1'
    | 'a2'
    | 'b1'
    | 'c1'
    | 'g1'
    | 'g2'
    | 'direction'
    | 'tariff1'
    | 'tariff2'
    | 'cash'
    | 'cashB';
  let f: Record<FKey, string>;
  let slots: { id: string; dayOfWeek: number }[];
  let slots2: { id: string; dayOfWeek: number }[];

  async function ok<T>(promise: PromiseLike<request.Response>, status = 200): Promise<T> {
    const res = await promise;
    if (res.status !== status)
      throw new Error(`expected ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body as T;
  }
  const code = async (promise: PromiseLike<request.Response>) => (await promise).status;
  const key = () => `k${randomUUID().replace(/-/g, '')}`;

  async function createChild(
    lastName: string,
    extra: Record<string, unknown> = {},
    branchId = f.a1,
  ) {
    const created = await ok<{ id: string; code: string }>(
      as('admin')
        .post('/api/v1/children')
        .send({
          lastName,
          firstName: 'Тест',
          birthDate: '2018-04-10',
          status: 'TRIAL',
          branchId,
          newParent: {
            parent: {
              lastName,
              firstName: 'Родитель',
              phone: `+7 700 200 ${String(Math.floor(Math.random() * 9000) + 1000)}`,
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

  async function enroll(
    childId: string,
    opts: { start?: string; tariffId?: string; slot?: number; discount?: object } = {},
  ) {
    // Вторая услуга ребёнка — в другой группе (две услуги в одной группе запрещены модулем зачисления).
    const second = opts.tariffId === f.tariff2;
    return ok<{ id: string }>(
      as('admin')
        .post('/api/v1/enrollments')
        .send({
          childId,
          branchId: f.a1,
          coachId: f.c1,
          groupId: second ? f.g2 : f.g1,
          tariffId: opts.tariffId ?? f.tariff1,
          slotIds: [(second ? slots2 : slots)[opts.slot ?? 0]!.id],
          startDate: opts.start ?? month,
          durationMonths: 1,
          discount: opts.discount ?? { type: 'NONE' },
        }),
      201,
    );
  }

  const charges = () => t.app.get(ChargesService);
  const accrue = (now = new Date()) => charges().runAccrual(now);
  const chargesOf = (childId: string, who = 'admin') =>
    ok<ChargeListResponse>(as(who).get('/api/v1/finance/charges').query({ childId }));
  const account = (childId: string, who = 'admin') =>
    ok<AccountSummary>(as(who).get(`/api/v1/finance/accounts/${childId}`));
  const pay = (
    childId: string,
    amount: string,
    extra: Record<string, string> = {},
    who = 'admin',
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

  /** Ребёнок с одной услугой и начислением текущего месяца (полный месяц). */
  async function childWithCharge(name: string, opts: { start?: string } = {}) {
    const child = await createChild(name);
    const service = await enroll(child.id, { start: opts.start ?? prev });
    await t.prisma.childService.update({
      where: { id: service.id },
      data: { createdAt: new Date(`${prev}T06:00:00Z`) },
    });
    await accrue();
    const list = await chargesOf(child.id);
    return { child, service, charges: list.items };
  }

  beforeAll(async () => {
    t = await createTestApp({ storage });
  });
  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await resetDatabase(t.prisma);
    await seedCatalog(t.prisma, {
      administrator: ADM,
      network_manager: [P.FINANCE_READ, P.FINANCE_REPORTS_READ],
    });
    const orgA = await t.prisma.organization.create({ data: { name: 'Сеть A', type: 'OWN' } });
    const orgB = await createFranchiseOrganization(t.prisma, {
      data: { name: 'Франчайзи B', type: 'FRANCHISE' },
    });
    const mk = (organizationId: string, name: string, city: string) =>
      t.prisma.branch.create({ data: { organizationId, name, city, timeZone: 'Asia/Almaty' } });
    const a1 = await mk(orgA.id, 'Центральный', 'Алматы');
    const a2 = await mk(orgA.id, 'Астанинский', 'Астана');
    const b1 = await mk(orgB.id, 'Франчайзи', 'Алматы');
    const hall = await t.prisma.hall.create({
      data: { organizationId: orgA.id, branchId: a1.id, name: 'Большой' },
    });
    const users: [string, Parameters<typeof createUser>[1]][] = [
      ['admin', { email: 'admin@test.local', role: 'system_admin', fullName: 'Системный Админ' }],
      [
        'adm',
        {
          email: 'adm@test.local',
          role: 'administrator',
          scopeType: 'BRANCH',
          organizationId: orgA.id,
          branchId: a1.id,
          fullName: 'Админ Филиала',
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
    ];
    for (const [k, params] of users) {
      ids[k] = (await createUser(t.prisma, params)).id;
      tokens[k] = (await login(t.app, params.email)).accessToken;
    }
    const post = <T>(url: string, body: object) => ok<T>(as('admin').post(url).send(body), 201);
    const direction = await post<{ id: string }>('/api/v1/directions', {
      name: 'Художественная гимнастика',
    });
    const c1 = await post<{ id: string }>('/api/v1/coaches', {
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
        coachId: c1.id,
        slots: [2, 4].map((d) => ({ dayOfWeek: d, startTime: '16:00', endTime: '17:30' })),
      },
    );
    slots = g1.slots;
    const g2 = await post<{ id: string; slots: { id: string; dayOfWeek: number }[] }>(
      '/api/v1/groups',
      {
        name: 'Начинающие (доп.)',
        directionId: direction.id,
        level: 'BEGINNER',
        branchId: a1.id,
        hallId: hall.id,
        coachId: c1.id,
        slots: [6].map((d) => ({ dayOfWeek: d, startTime: '10:00', endTime: '11:30' })),
      },
    );
    slots2 = g2.slots;
    const tariff1 = await post<{ id: string }>('/api/v1/tariffs', {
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
    const cash = await post<PaymentMethodView>('/api/v1/finance/payment-methods', {
      organizationId: orgA.id,
      name: 'Наличные',
      channel: 'Касса филиала',
    });
    const cashB = await post<PaymentMethodView>('/api/v1/finance/payment-methods', {
      organizationId: orgB.id,
      name: 'Наличные B',
    });
    await t.prisma.organizationFinanceSettings.create({
      data: { organizationId: orgA.id, accrualStartMonth: new Date(`${prev}T00:00:00Z`) },
    });
    f = {
      orgA: orgA.id,
      orgB: orgB.id,
      a1: a1.id,
      a2: a2.id,
      b1: b1.id,
      c1: c1.id,
      g1: g1.id,
      g2: g2.id,
      direction: direction.id,
      tariff1: tariff1.id,
      tariff2: tariff2.id,
      cash: cash.id,
      cashB: cashB.id,
    };
  });

  // ---------------------------------------------------------------------------
  // ТАРИФЫ
  // ---------------------------------------------------------------------------
  it('1–6: версии цены (сеть/город/филиал), массовый перерасчёт с даты, старая стоимость сохраняется', async () => {
    const { child, charges: before } = await childWithCharge('Тарифова');
    // 1–4: версии цены сети/филиала/города с текущего месяца. Через API такие версии создаются
    // только «задним числом» (отдельное право), поэтому готовим их напрямую в тестовой БД.
    const mkVersion = (amount: string, scope: 'NETWORK' | 'BRANCHES' | 'CITY', extra = {}) =>
      t.prisma.tariffPriceVersion.create({
        data: {
          tariffId: f.tariff1,
          amount,
          effectiveFrom: new Date(`${month}T00:00:00Z`),
          scope,
          ...extra,
        },
      });
    await mkVersion('22000', 'NETWORK');
    const branchVersion = await mkVersion('25000', 'BRANCHES');
    await t.prisma.tariffPriceVersionBranch.create({
      data: { priceVersionId: branchVersion.id, branchId: f.a1 },
    });
    await mkVersion('18000', 'CITY', { city: 'Астана' });
    const tariff = await ok<{ priceVersions: { amount: string; scope: string }[] }>(
      as('admin').get(`/api/v1/tariffs/${f.tariff1}`),
    );
    expect(tariff.priceVersions.map((v) => v.amount).sort()).toEqual([
      '18000.00',
      '20000.00',
      '22000.00',
      '25000.00',
    ]);
    const quote = (branchId: string) =>
      ok<{ basePrice: string }>(
        as('admin')
          .post('/api/v1/enrollments/quote')
          .send({
            childId: child.id,
            branchId,
            coachId: f.c1,
            groupId: f.g1,
            tariffId: f.tariff1,
            slotIds: [slots[0]!.id],
            startDate: day,
            durationMonths: 1,
            discount: { type: 'NONE' },
          }),
      );
    expect((await quote(f.a1)).basePrice).toBe('25000.00');

    // 6: действующая услуга и её начисление сохраняют историческую цену.
    expect(before.find((c) => c.period === month.slice(0, 7))?.amount).toBe('20000.00');

    // 5: массовый перерасчёт — только по праву, предпросмотр, подтверждение, с будущего месяца.
    const version = await t.prisma.tariffPriceVersion.findFirstOrThrow({
      where: { tariffId: f.tariff1, scope: 'BRANCHES' },
    });
    expect(
      await code(
        as('adm')
          .post(`/api/v1/tariffs/${f.tariff1}/mass-recalc/preview`)
          .send({ priceVersionId: version.id, effectiveFrom: nextMonth(month) }),
      ),
    ).toBe(403);
    expect(
      await code(
        as('admin')
          .post(`/api/v1/tariffs/${f.tariff1}/mass-recalc/preview`)
          .send({ priceVersionId: version.id, effectiveFrom: month }),
      ),
    ).toBe(400);
    const preview = await ok<MassRecalcPreview>(
      as('admin')
        .post(`/api/v1/tariffs/${f.tariff1}/mass-recalc/preview`)
        .send({ priceVersionId: version.id, effectiveFrom: nextMonth(month) }),
      201,
    );
    expect(preview).toMatchObject({ services: 1, children: 1 });
    expect(preview.rows[0]).toMatchObject({ oldPrice: '20000.00', newPrice: '25000.00' });
    const requestKey = key();
    const applied = await ok<{ services: number; children: number }>(
      as('admin')
        .post(`/api/v1/tariffs/${f.tariff1}/mass-recalc`)
        .send({
          priceVersionId: version.id,
          effectiveFrom: nextMonth(month),
          reason: 'Решение руководства №1',
          expectedServices: 1,
          requestKey,
        }),
      201,
    );
    expect(applied).toMatchObject({ services: 1, children: 1 });
    // Повтор того же запроса не применяет второй раз.
    await ok(
      as('admin')
        .post(`/api/v1/tariffs/${f.tariff1}/mass-recalc`)
        .send({
          priceVersionId: version.id,
          effectiveFrom: nextMonth(month),
          reason: 'Решение руководства №1',
          expectedServices: 1,
          requestKey,
        }),
      201,
    );
    const conditions = await t.prisma.childServiceCondition.findMany({
      where: { service: { childId: child.id } },
      orderBy: { version: 'asc' },
    });
    expect(conditions).toHaveLength(2);
    expect(conditions[0]!.basePrice.toFixed(2)).toBe('20000.00');
    expect(conditions[0]!.validTo?.toISOString().slice(0, 10)).toBe(monthEnd(month));
    expect(conditions[1]!.basePrice.toFixed(2)).toBe('25000.00');
    // Начисление текущего месяца не изменилось; журнал с автором и основанием.
    const after = await chargesOf(child.id);
    expect(after.items.find((c) => c.period === month.slice(0, 7))?.amount).toBe('20000.00');
    const log = await t.prisma.auditLog.findFirstOrThrow({
      where: { action: 'finance.tariff_mass_recalc' },
    });
    expect(log.actorUserId).toBe(ids.admin);
  });

  // ---------------------------------------------------------------------------
  // НАЧИСЛЕНИЯ
  // ---------------------------------------------------------------------------
  it('7–9, 14: начисление 1-го числа по каждой услуге, повторный запуск без дублей, карточка', async () => {
    const child = await createChild('Начислеева');
    await enroll(child.id, { start: month });
    await enroll(child.id, { start: month, tariffId: f.tariff2 });
    // 7: запуск «1-го числа» текущего месяца.
    const first = await accrue(new Date(`${month}T00:10:00+05:00`));
    expect(first[0]!.created).toBe(2);
    // 9: повтор задания BullMQ не создаёт второе начисление.
    const again = await accrue(new Date(`${month}T00:10:00+05:00`));
    expect(again[0]!.created).toBe(0);
    expect(again[0]!.existing).toBe(2);
    // 8: две услуги — два отдельных начисления.
    const list = await chargesOf(child.id);
    expect(list.items).toHaveLength(2);
    expect(list.items.map((c) => c.amount).sort()).toEqual(['12000.00', '20000.00']);
    expect(list.items.every((c) => c.status === 'UNPAID')).toBe(true);
    // 14: карточка — расчёт, условия, версия цены, статус из операций.
    const card = await ok<ChargeDetail>(
      as('admin').get(`/api/v1/finance/charges/${list.items[0]!.id}`),
    );
    expect(card.calculation.mode).toBe('FULL');
    expect(card.condition?.basePrice).toBeDefined();
    expect(card.priceVersion?.effectiveFrom).toBe('2026-01-01');
    // Неизменяемость: исходная сумма не обновляется напрямую.
    await expect(
      t.prisma.charge.update({ where: { id: list.items[0]!.id }, data: { amount: '1' } }),
    ).rejects.toThrow();
  });

  it('10–13: начало в середине месяца — цена ÷ N × K по дням ребёнка, ограничение, скидка', async () => {
    const child = await createChild('Серединова');
    const start = `${month.slice(0, 7)}-16`;
    await enroll(child.id, {
      start,
      discount: { type: 'OTHER', percent: '10', reason: 'Решение филиала' },
    });
    await accrue();
    const [charge] = (await chargesOf(child.id)).items;
    const card = await ok<ChargeDetail>(as('admin').get(`/api/v1/finance/charges/${charge!.id}`));
    const dow = slots[0]!.dayOfWeek;
    const full = countLessons(month, monthEnd(month), [dow]);
    const k = countLessons(start, monthEnd(month), [dow]);
    const n = Math.max(4, full);
    expect(card.calculation).toMatchObject({
      mode: 'PRORATED',
      n,
      k,
      tariffLessons: 4,
      scheduleLessons: full,
      weekdays: [dow],
    });
    // 11, 12: цена ÷ N × K, не больше цены тарифа; 13: скидка к полученной сумме.
    const prorated = Math.min(20000, Math.round((20000 * k * 100) / n) / 100);
    expect(Number(card.calculation.beforeDiscount)).toBeCloseTo(prorated, 2);
    expect(card.calculation.discountApplied).toBe(true);
    const discount = Math.round(prorated * 10) / 100;
    expect(Number(card.amount)).toBeCloseTo(prorated - discount, 2);
    expect(isoWeekday(start) >= 1).toBe(true);
  });

  it('15: закрытый месяц — исходные данные неизменны, корректировка в текущем периоде со ссылкой', async () => {
    const { child, charges: list } = await childWithCharge('Закрытова');
    const old = list.find((c) => c.period === prev.slice(0, 7))!;
    expect(old).toBeDefined();
    // Только организационный уровень с правом; только прошедший месяц; сверка перед закрытием.
    expect(
      await code(
        as('adm')
          .post('/api/v1/finance/periods/close')
          .send({ organizationId: f.orgA, month: prev.slice(0, 7) }),
      ),
    ).toBe(403);
    expect(
      await code(
        as('admin')
          .post('/api/v1/finance/periods/close')
          .send({ organizationId: f.orgA, month: month.slice(0, 7) }),
      ),
    ).toBe(400);
    const closed = await ok<{ status: string; reconciliation: ReconciliationResult }>(
      as('admin')
        .post('/api/v1/finance/periods/close')
        .send({ organizationId: f.orgA, month: prev.slice(0, 7) }),
      201,
    );
    expect(closed.status).toBe('CLOSED');
    expect(closed.reconciliation.balanced).toBe(true);
    // Оплата датой закрытого месяца не принимается.
    expect(await code(pay(child.id, '100.00', { paidOn: addDays(month, -1) }))).toBe(409);
    // Повторное открытие запрещено БД.
    await expect(
      t.prisma.financePeriod.update({
        where: {
          organizationId_month: { organizationId: f.orgA, month: new Date(`${prev}T00:00:00Z`) },
        },
        data: { status: 'OPEN' },
      }),
    ).rejects.toThrow();
    // Корректировка — отдельной операцией с автором и причиной, в текущем периоде.
    const r = await ok<{ adjustmentId: string; netAfter: string }>(
      as('admin').post(`/api/v1/finance/charges/${old.id}/adjust`).send({
        kind: 'CORRECTION',
        amount: '5000',
        direction: 'DECREASE',
        reason: 'Ошибка тарифа',
        requestKey: key(),
      }),
      201,
    );
    expect(r.netAfter).toBe('15000.00');
    const adj = await t.prisma.chargeAdjustment.findUniqueOrThrow({
      where: { id: r.adjustmentId },
    });
    expect(adj.priorPeriod).toBe(true);
    expect(adj.postingPeriod.toISOString().slice(0, 10)).toBe(month);
    expect(adj.createdById).toBe(ids.admin);
    const card = await ok<ChargeDetail>(as('admin').get(`/api/v1/finance/charges/${old.id}`));
    expect(card.amount).toBe('20000.00');
    expect(card.net).toBe('15000.00');
    expect(card.periodClosed).toBe(true);
  });

  // ---------------------------------------------------------------------------
  // ОПЛАТЫ И РАСПРЕДЕЛЕНИЕ
  // ---------------------------------------------------------------------------
  it('16–17: справочник способов оплаты — добавление, архив без потери истории, отчёт подхватывает', async () => {
    const kaspi = await ok<PaymentMethodView>(
      as('admin')
        .post('/api/v1/finance/payment-methods')
        .send({ organizationId: f.orgA, name: 'Удалённая оплата', channel: 'Ссылка' }),
      201,
    );
    expect(
      await code(
        as('admin')
          .post('/api/v1/finance/payment-methods')
          .send({ organizationId: f.orgA, name: 'удалённая ОПЛАТА' }),
      ),
    ).toBe(409);
    expect(
      await code(
        as('adm')
          .post('/api/v1/finance/payment-methods')
          .send({ organizationId: f.orgA, name: 'X' }),
      ),
    ).toBe(403);
    const { child } = await childWithCharge('Способова');
    await ok(pay(child.id, '1000.00', { methodId: kaspi.id }), 201);
    await ok(
      as('admin').patch(`/api/v1/finance/payment-methods/${kaspi.id}`).send({ status: 'ARCHIVED' }),
    );
    // Архивный способ нельзя выбрать для новой оплаты, но история и отчёт его сохраняют.
    expect(await code(pay(child.id, '1000.00', { methodId: kaspi.id }))).toBe(400);
    const report = await ok<FinanceReport>(
      as('admin')
        .get('/api/v1/finance/reports/payment-methods')
        .query({ organizationId: f.orgA, from: month, to: day }),
    );
    expect(report.rows.find((r) => r.method === 'Удалённая оплата')).toMatchObject({
      status: 'Архив',
      count: 1,
      amount: '1000.00',
    });
    const history = await ok<{ action: string }[]>(
      as('admin').get(`/api/v1/finance/payment-methods/${kaspi.id}/history`),
    );
    expect(history.map((h) => h.action)).toEqual([
      'finance.payment_method_updated',
      'finance.payment_method_created',
    ]);
  });

  it('18–25: ручная оплата — автор из сессии, долг сразу, частичная, две услуги, старый долг первым, явное назначение, переплата', async () => {
    const { child, charges: list } = await childWithCharge('Оплатова');
    await enroll(child.id, { start: month, tariffId: f.tariff2 });
    await accrue();
    const all = (await chargesOf(child.id)).items;
    const oldCharge = all.find((c) => c.period === prev.slice(0, 7))!;
    const cur = all.filter((c) => c.period === month.slice(0, 7));
    expect(all).toHaveLength(3);
    expect(list).toHaveLength(2);
    // 18, 19: автор — вошедший пользователь (поле authorId не принимается от клиента).
    const p1 = await ok<PaymentDetail>(pay(child.id, '25000.00', { comment: 'Касса' }, 'adm'), 201);
    expect(p1.author?.id).toBe(ids.adm);
    // 23: сначала самый старый долг (прошлый месяц), затем текущие (основные — номер).
    expect(p1.allocations[0]).toMatchObject({ chargeId: oldCharge.id, amount: '20000.00' });
    expect(p1.allocations[1]!.amount).toBe('5000.00');
    // 20, 21: долг уменьшился сразу; частичная оплата видна.
    const acc1 = await account(child.id);
    expect(acc1.debt).toBe('27000.00');
    const partial = (await chargesOf(child.id)).items.find(
      (c) => c.id === p1.allocations[1]!.chargeId,
    )!;
    expect(partial.status).toBe('PARTIAL');
    // 24: явное назначение имеет приоритет.
    const target = cur.find((c) => c.id !== p1.allocations[1]!.chargeId)!;
    const p2 = await ok<PaymentDetail>(pay(child.id, '3000.00', { chargeIds: target.id }), 201);
    expect(p2.allocations).toHaveLength(1);
    expect(p2.allocations[0]).toMatchObject({ chargeId: target.id, explicit: true });
    // 22, 25: один платёж на несколько начислений и переплата — на лицевой счёт ребёнка.
    const p3 = await ok<PaymentDetail>(pay(child.id, '30000.00'), 201);
    expect(p3.allocations.length).toBe(2);
    const acc2 = await account(child.id);
    expect(acc2.debt).toBe('0.00');
    expect(acc2.balance).toBe('6000.00');
    // Сумму проведённой оплаты изменить нельзя (журнал неизменяем).
    await expect(
      t.prisma.payment.update({ where: { id: p3.id }, data: { amount: '1' } }),
    ).rejects.toThrow();
  });

  it('26–27: исправление распределения с причиной и историей; повтор формы и гонки — без двойной оплаты', async () => {
    const child = await createChild('Распределова');
    await enroll(child.id, { start: month });
    await enroll(child.id, { start: month, tariffId: f.tariff2 });
    await accrue();
    const [a, b] = (await chargesOf(child.id)).items;
    // 27: повторная отправка формы с тем же ключом — одна оплата.
    const requestKey = key();
    const [r1, r2] = await Promise.all([
      pay(child.id, '10000.00', { requestKey }),
      pay(child.id, '10000.00', { requestKey }),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([201, 201]);
    expect(r1.body.id).toBe(r2.body.id);
    expect(await t.prisma.payment.count({ where: { childId: child.id } })).toBe(1);
    const payment = r1.body as PaymentDetail;
    // 26: изменение распределения — только с правом, с причиной, при актуальной версии счёта.
    const acc = await account(child.id);
    expect(
      await code(
        as('adm')
          .post(`/api/v1/finance/payments/${payment.id}/reallocate`)
          .send({ reason: 'x', lines: [], expectedVersion: acc.version }),
      ),
    ).toBe(403);
    expect(
      await code(
        as('admin')
          .post(`/api/v1/finance/payments/${payment.id}/reallocate`)
          .send({
            reason: 'Ошибка',
            lines: [{ chargeId: b!.id, amount: '10000.00' }],
            expectedVersion: 'stale',
          }),
      ),
    ).toBe(409);
    const re = await ok<PaymentDetail>(
      as('admin')
        .post(`/api/v1/finance/payments/${payment.id}/reallocate`)
        .send({
          reason: 'Родитель оплачивал доп. услугу',
          lines: [{ chargeId: b!.id, amount: '10000.00' }],
          expectedVersion: acc.version,
        }),
      201,
    );
    const active = re.allocations.filter((x) => !x.revokedAt);
    const revoked = re.allocations.filter((x) => x.revokedAt);
    expect(active).toEqual([expect.objectContaining({ chargeId: b!.id, amount: '10000.00' })]);
    expect(revoked.length).toBeGreaterThan(0);
    expect(revoked[0]!.revokeReason).toBe('Родитель оплачивал доп. услугу');
    // Двойной зачёт невозможен: больше остатка начисления — отказ.
    const acc2 = await account(child.id);
    expect(
      await code(
        as('admin')
          .post(`/api/v1/finance/payments/${payment.id}/reallocate`)
          .send({
            reason: 'Дубль',
            lines: [
              { chargeId: a!.id, amount: '10000.00' },
              { chargeId: b!.id, amount: '10000.00' },
            ],
            expectedVersion: acc2.version,
          }),
      ),
    ).toBe(400);
    // Последний рубеж — проверка БД при фиксации транзакции.
    await expect(
      t.prisma.paymentAllocation.create({
        data: {
          organizationId: f.orgA,
          childId: child.id,
          chargeId: b!.id,
          paymentId: payment.id,
          source: 'PAYMENT',
          amount: '5000',
          operationId: randomUUID(),
        },
      }),
    ).rejects.toThrow(/Двойной зачёт/);
    // Параллельные оплаты разными ключами сериализуются: сумма распределений не превышает начислений.
    await Promise.all([
      pay(child.id, '15000.00'),
      pay(child.id, '15000.00'),
      pay(child.id, '15000.00'),
    ]);
    const final = await account(child.id);
    expect(final.debt).toBe('0.00');
    expect(final.balance).toBe('23000.00');
  });

  // ---------------------------------------------------------------------------
  // ЛИЦЕВЫЕ СЧЕТА И ОБЯЗАТЕЛЬСТВА
  // ---------------------------------------------------------------------------
  it('28–36: единый счёт, зачёт с подтверждением, отчисление, архив, резерв возврата, выписка, сверка', async () => {
    const child = await createChild('Счетова');
    const sibling = await createChild('Счетова-младшая');
    await enroll(child.id, { start: month });
    await accrue();
    await ok(pay(child.id, '50000.00'), 201);
    // 28: один счёт на ребёнка; другой ребёнок не затрагивается автоматически.
    const acc = await account(child.id);
    expect(acc).toMatchObject({ debt: '0.00', balance: '30000.00', available: '30000.00' });
    expect((await account(sibling.id)).balance).toBe('0.00');
    // 29: зачёт на новую услугу — только с подтверждением и в пределах доступного.
    const svc2 = await enroll(child.id, { start: month, tariffId: f.tariff2 });
    const accrued = await ok<{ result: string }>(
      as('admin').post(`/api/v1/finance/services/${svc2.id}/accrue`),
      201,
    );
    expect(accrued.result).toBe('created');
    const acc2 = await account(child.id);
    const newCharge = acc2.openCharges[0]!;
    expect(
      await code(
        as('admin')
          .post('/api/v1/finance/accounts/offset')
          .send({
            childId: child.id,
            amount: '12000.00',
            chargeIds: [newCharge.id],
            expectedVersion: acc2.version,
            confirm: false,
          }),
      ),
    ).toBe(400);
    const off = await ok<{ used: string }>(
      as('admin')
        .post('/api/v1/finance/accounts/offset')
        .send({
          childId: child.id,
          amount: '12000.00',
          chargeIds: [newCharge.id],
          expectedVersion: acc2.version,
          confirm: true,
        }),
      201,
    );
    expect(off.used).toBe('12000.00');
    // Тот же остаток повторно не проводится (устаревшая версия счёта).
    expect(
      await code(
        as('admin').post('/api/v1/finance/accounts/offset').send({
          childId: child.id,
          amount: '1.00',
          expectedVersion: acc2.version,
          confirm: true,
        }),
      ),
    ).toBe(409);
    expect((await account(child.id)).balance).toBe('18000.00');

    // 30: отчисление — остаток остаётся на лицевом счёте; обработка финансами без движения денег.
    await ok(
      as('admin')
        .post(`/api/v1/children/${child.id}/expel`)
        .send({ endDate: day, reason: 'Переезд' }),
    );
    await t.app.get(AccountsService).processExpulsions();
    const exp = await t.prisma.childExpulsion.findFirstOrThrow({ where: { childId: child.id } });
    expect(exp.financeStatus).toBe('PROCESSED');
    let ob = await ok<{ items: ObligationRow[] }>(as('admin').get('/api/v1/finance/obligations'));
    expect(ob.items.find((x) => x.child.id === child.id)).toMatchObject({
      balance: '18000.00',
      status: 'AVAILABLE',
    });
    // 31: «через 3 месяца» — фоновые задания не списывают остаток по давности.
    const future = new Date(`${nextMonth(nextMonth(nextMonth(nextMonth(month))))}T10:00:00+05:00`);
    await t.app.get(DebtorsService).runSnapshots(future);
    await t.app.get(DebtorsService).runPromises();
    await charges().runAccrual(future);
    expect((await account(child.id)).balance).toBe('18000.00');
    // 32: архив — остаток сохраняется и виден в обязательствах.
    await ok(as('admin').post(`/api/v1/children/${child.id}/archive`).send({ reason: 'Архив' }));
    ob = await ok<{ items: ObligationRow[] }>(as('admin').get('/api/v1/finance/obligations'));
    expect(ob.items.find((x) => x.child.id === child.id)?.balance).toBe('18000.00');

    // 33: возврат по заявлению — резерв; зарезервированное нельзя зачесть.
    const payment = await t.prisma.payment.findFirstOrThrow({ where: { childId: child.id } });
    const refund = await ok<RefundView>(
      as('admin')
        .post('/api/v1/finance/refunds')
        .field('childId', child.id)
        .field('amount', '8000.00')
        .field('basis', 'EXPULSION')
        .field('reason', 'Заявление родителя')
        .field('sourcePaymentId', payment.id)
        .field('requestKey', key())
        .attach('file', PDF, { filename: 'zayavlenie.pdf', contentType: 'application/pdf' }),
      201,
    );
    expect(refund.status).toBe('PENDING');
    const acc3 = await account(child.id);
    expect(acc3).toMatchObject({ balance: '18000.00', reserved: '8000.00', available: '10000.00' });
    ob = await ok<{ items: ObligationRow[] }>(as('admin').get('/api/v1/finance/obligations'));
    expect(ob.items.find((x) => x.child.id === child.id)?.status).toBe('REFUND_REQUESTED');
    // 34: двойное расходование — зачёт сверх доступного и параллельные возвраты отклоняются.
    expect(
      await code(
        as('admin').post('/api/v1/finance/accounts/offset').send({
          childId: child.id,
          amount: '15000.00',
          expectedVersion: acc3.version,
          confirm: true,
        }),
      ),
    ).toBe(400);
    const parallel = await Promise.all(
      [0, 1].map(() =>
        as('admin')
          .post('/api/v1/finance/refunds')
          .field('childId', child.id)
          .field('amount', '7000.00')
          .field('basis', 'OTHER')
          .field('reason', 'Параллельно')
          .field('sourcePaymentId', payment.id)
          .field('requestKey', key()),
      ),
    );
    expect(parallel.map((r) => r.status).sort()).toEqual([201, 400]);
    await expect(
      t.prisma.refund.create({
        data: {
          organizationId: f.orgA,
          childId: child.id,
          amount: '50000',
          basis: 'OTHER',
          reason: 'обход',
          sourcePaymentId: payment.id,
        },
      }),
    ).rejects.toThrow(/Недостаточно остатка/);

    // 35: выписка — помесячно, PDF для печати и отправки.
    const st = await ok<AccountStatement>(
      as('admin').get(`/api/v1/finance/accounts/${child.id}/statement`),
    );
    expect(st.months[0]).toMatchObject({
      month: month.slice(0, 7),
      charged: '32000.00',
      paid: '50000.00',
    });
    const pdf = await as('admin')
      .get(`/api/v1/finance/accounts/${child.id}/statement.pdf`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(pdf.status).toBe(200);
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    const history = await ok<AccountEntry[]>(
      as('admin').get(`/api/v1/finance/accounts/${child.id}/history`),
    );
    expect(history.at(-1)).toMatchObject({ balanceAfter: '18000.00', debtAfter: '0.00' });

    // 36: сверка по ребёнку, филиалу и сети сходится.
    for (const q of [{ childId: child.id }, { branchId: f.a1 }, {}]) {
      const r = await ok<ReconciliationResult>(
        as('admin')
          .get('/api/v1/finance/reconciliation')
          .query({ from: prev, to: day, ...q }),
      );
      expect(r.balanced).toBe(true);
      expect(r.left).toBe(r.right);
    }
  });

  it('56–60: возвраты — связь с исходной операцией, резерв, подтверждение факта, без повторов', async () => {
    const { child } = await childWithCharge('Возвратова');
    const other = await createChild('Чужая');
    const p = await ok<PaymentDetail>(pay(child.id, '50000.00'), 201);
    const otherPay = await ok<PaymentDetail>(pay(other.id, '100.00'), 201);
    const base = () =>
      as('admin')
        .post('/api/v1/finance/refunds')
        .field('childId', child.id)
        .field('basis', 'ERRONEOUS_PAYMENT')
        .field('reason', 'Ошибочный платёж');
    // 57: исходная операция обязательна и принадлежит ребёнку.
    expect(await code(base().field('amount', '100.00').field('requestKey', key()))).toBe(400);
    expect(
      await code(
        base()
          .field('amount', '100.00')
          .field('sourcePaymentId', otherPay.id)
          .field('requestKey', key()),
      ),
    ).toBe(400);
    // 60: не больше доступного остатка.
    expect(
      await code(
        base()
          .field('amount', '10000.01')
          .field('sourcePaymentId', p.id)
          .field('requestKey', key()),
      ),
    ).toBe(400);
    // 56, 58: создание с резервом; повтор того же запроса — тот же возврат.
    const requestKey = key();
    const r = await ok<RefundView>(
      base()
        .field('amount', '10000.00')
        .field('sourcePaymentId', p.id)
        .field('requestKey', requestKey),
      201,
    );
    const again = await ok<RefundView>(
      base()
        .field('amount', '10000.00')
        .field('sourcePaymentId', p.id)
        .field('requestKey', requestKey),
      201,
    );
    expect(again.id).toBe(r.id);
    expect(r.source).toMatchObject({ type: 'PAYMENT', id: p.id });
    expect((await account(child.id)).available).toBe('0.00');
    // 59: «Выполнен» — только с подтверждением факта выплаты; остаток уменьшается.
    expect(
      await code(as('admin').post(`/api/v1/finance/refunds/${r.id}/complete`).send({ note: '' })),
    ).toBe(400);
    const done = await ok<RefundView>(
      as('admin')
        .post(`/api/v1/finance/refunds/${r.id}/complete`)
        .send({ note: 'Расходный кассовый ордер №12' }),
      201,
    );
    expect(done).toMatchObject({ status: 'DONE', completionNote: 'Расходный кассовый ордер №12' });
    expect(
      await code(
        as('admin').post(`/api/v1/finance/refunds/${r.id}/complete`).send({ note: 'ещё раз' }),
      ),
    ).toBe(409);
    expect(
      await code(
        as('admin').post(`/api/v1/finance/refunds/${r.id}/cancel`).send({ reason: 'передумали' }),
      ),
    ).toBe(409);
    expect(await account(child.id)).toMatchObject({ balance: '0.00', reserved: '0.00' });
    // Без права — нельзя (администратор филиала без finance.refunds.manage).
    expect(
      await code(
        as('adm')
          .post('/api/v1/finance/refunds')
          .field('childId', child.id)
          .field('amount', '1.00')
          .field('basis', 'OTHER')
          .field('reason', 'x')
          .field('sourcePaymentId', p.id)
          .field('requestKey', key()),
      ),
    ).toBe(403);
  });

  // ---------------------------------------------------------------------------
  // ДОЛЖНИКИ
  // ---------------------------------------------------------------------------
  it('37–44: должники — просрочка, частичное погашение, обещанная дата и задача, новые и хронические, срез', async () => {
    const a = await childWithCharge('Должникова');
    const b = await createChild('Новичкова');
    await enroll(b.id, { start: month });
    await accrue();
    // 37, 38: реестр с просрочкой от самого раннего неоплаченного начисления.
    let list = await ok<DebtorListResponse>(as('admin').get('/api/v1/finance/debtors'));
    const rowA = list.items.find((x) => x.child.id === a.child.id)!;
    expect(rowA.debt).toBe('40000.00');
    expect(rowA.daysOverdue).toBeGreaterThanOrEqual(0);
    expect(rowA.parent?.phone).toMatch(/^\+7/);
    // 39: частичное погашение — долг виден.
    await ok(pay(a.child.id, '15000.00'), 201);
    list = await ok<DebtorListResponse>(as('admin').get('/api/v1/finance/debtors'));
    expect(list.items.find((x) => x.child.id === a.child.id)?.debt).toBe('25000.00');
    // 40: обещанная дата — через существующий журнал контактов «Работа с семьёй».
    await ok(
      as('adm').post(`/api/v1/children/${a.child.id}/contacts`).send({
        type: 'CALL',
        contactedAt: new Date().toISOString(),
        result: 'Обещали оплатить',
        promisedPaymentOn: day,
        branchId: f.a1,
      }),
      201,
    );
    list = await ok<DebtorListResponse>(as('admin').get('/api/v1/finance/debtors'));
    expect(list.items.find((x) => x.child.id === a.child.id)).toMatchObject({
      promisedPaymentOn: day,
      lastContact: expect.objectContaining({ result: 'Обещали оплатить' }),
    });
    // 41: на обещанную дату — задача (один раз), после полного погашения — автозакрытие.
    const debtors = t.app.get(DebtorsService);
    expect((await debtors.runPromises()).created).toBe(1);
    expect((await debtors.runPromises()).created).toBe(0);
    const task = await t.prisma.task.findFirstOrThrow({
      where: { kind: 'PAYMENT_PROMISE', childId: a.child.id },
    });
    expect(task.status).toBe('SUBMITTED');
    await ok(pay(a.child.id, '25000.00'), 201);
    await debtors.runPromises();
    expect((await t.prisma.task.findUniqueOrThrow({ where: { id: task.id } })).status).toBe('DONE');
    // 42, 43: новый и хронический (срез прошлого месяца — должник; сейчас — снова должник).
    await t.prisma.debtSnapshot.create({
      data: {
        childId: b.id,
        month: new Date(`${prev}T00:00:00Z`),
        organizationId: f.orgA,
        debt: '1000',
      },
    });
    const summary = await ok<DebtorSummary>(as('admin').get('/api/v1/finance/debtors/summary'));
    expect(summary).toMatchObject({ total: 1, chronic: 1, newCount: 0 });
    list = await ok<DebtorListResponse>(as('admin').get('/api/v1/finance/debtors'));
    expect(list.items.find((x) => x.child.id === b.id)?.badge).toEqual({
      kind: 'CHRONIC',
      months: 2,
    });
    // 44: срез на конец месяца формируется из журнала, повтор не дублирует.
    const next = new Date(`${nextMonth(month)}T01:00:00+05:00`);
    await debtors.runSnapshots(next);
    const snaps = await t.prisma.debtSnapshot.count({
      where: { month: new Date(`${month}T00:00:00Z`) },
    });
    expect(snaps).toBe(1);
    await debtors.runSnapshots(next);
    expect(
      await t.prisma.debtSnapshot.count({ where: { month: new Date(`${month}T00:00:00Z`) } }),
    ).toBe(1);
  });

  // ---------------------------------------------------------------------------
  // ПЕРЕРАСЧЁТЫ
  // ---------------------------------------------------------------------------
  it('45–48: справка — выбор и загрузка, только прошлый период, порог 10+, посещаемость не запускает перерасчёт', async () => {
    const { child, service } = await childWithCharge('Болеева');
    const upload = (from: string, to: string) =>
      ok<{ id: string }>(
        as('adm')
          .post(`/api/v1/children/${child.id}/documents`)
          .field('documentType', 'SICK_NOTE')
          .field('exemptionFrom', from)
          .field('exemptionTo', to)
          .field('issuedAt', to)
          .attach('file', PDF, { filename: 'spravka.pdf', contentType: 'application/pdf' }),
        201,
      );
    const from = addDays(day, -13);
    const to = addDays(day, -1);
    // 46: новая справка — в документах ребёнка, связывается с заявлением (без повторной загрузки).
    const doc = await upload(from, to);
    const create = (body: object) =>
      as('adm')
        .post('/api/v1/finance/recalculations')
        .send({
          kind: 'SICK',
          childId: child.id,
          serviceId: service.id,
          basis: 'Справка',
          requestKey: key(),
          ...body,
        });
    // 47: период только в прошлом.
    expect(
      await code(create({ periodFrom: from, periodTo: addDays(day, 1), childDocumentId: doc.id })),
    ).toBe(400);
    // Меньше 10 дней не подходит ни при одной трактовке.
    expect(
      await code(create({ periodFrom: addDays(day, -5), periodTo: to, childDocumentId: doc.id })),
    ).toBe(400);
    // Ровно 10 дней — помечено как неоднозначное (Q-FIN-03), не решено молча.
    const ten = await ok<RecalcView>(
      create({ periodFrom: addDays(to, -9), periodTo: to, childDocumentId: doc.id }),
      201,
    );
    expect(ten.warnings.sick).toMatchObject({ consecutiveDays: 10, thresholdAmbiguous: true });
    // 45: выбор существующей справки.
    const r = await ok<RecalcView>(
      create({ periodFrom: from, periodTo: to, childDocumentId: doc.id }),
      201,
    );
    expect(r).toMatchObject({
      status: 'PENDING',
      document: expect.objectContaining({ id: doc.id }),
    });
    expect(r.ruleNotice).toMatch(/не утверждены/);
    expect(r.ruleNotice).not.toMatch(/Q-FIN-/);
    expect(r.taskNumber).toMatch(/^Z-/);
    // 48: отметки посещаемости не создают корректировок.
    expect(await t.prisma.chargeAdjustment.count({ where: { childId: child.id } })).toBe(0);
    // Сумма не проводится сама: согласование требует права и явной суммы.
    expect(
      await code(
        as('adm')
          .post(`/api/v1/finance/recalculations/${r.id}/decision`)
          .send({ decision: 'APPROVE', amount: '1000', comment: 'ok' }),
      ),
    ).toBe(403);
    expect(
      await code(
        as('admin')
          .post(`/api/v1/finance/recalculations/${r.id}/decision`)
          .send({ decision: 'APPROVE', comment: 'без суммы' }),
      ),
    ).toBe(400);
  });

  it('49–51: отпуск частями, будущие периоды, превышение 30 дней — предупреждение без блокировки', async () => {
    const { child, service } = await childWithCharge('Отпускова');
    const create = (from: string, to: string) =>
      ok<RecalcView>(
        as('adm').post('/api/v1/finance/recalculations').send({
          kind: 'VACATION',
          childId: child.id,
          serviceId: service.id,
          periodFrom: from,
          periodTo: to,
          basis: 'Заявление на отпуск',
          requestKey: key(),
        }),
        201,
      );
    const year = Number(day.slice(0, 4)) + 1;
    const p1 = await create(`${year}-06-01`, `${year}-06-14`);
    expect(p1.warnings.messages).toEqual([]);
    // Пересечение не считается дважды; будущий период допустим.
    const p2 = await create(`${year}-06-10`, `${year}-06-20`);
    expect(p2.warnings.vacation).toMatchObject({ usedDays: 14, requestDays: 6, exceededBy: 0 });
    const p3 = await create(`${year}-08-01`, `${year}-08-15`);
    expect(p3.warnings.vacation).toMatchObject({ usedDays: 20, requestDays: 15, exceededBy: 5 });
    expect(p3.warnings.messages[0]).toBe(
      'Превышен лимит отпуска на 5 дней · использовано 35 из 30 · Вы можете сохранить заявление, перерасчёт будет выполнен по правилам школы',
    );
    // 51: заявление сохранено и передано в отдел учёта задачей.
    expect(p3.status).toBe('PENDING');
    const task = await t.prisma.task.findUniqueOrThrow({ where: { id: p3.taskId! } });
    expect(task).toMatchObject({
      kind: 'ACCOUNTING_REQUEST',
      requestType: 'VACATION_RECALC',
      childId: child.id,
    });
    // Будущий отпуск не меняет прошлые начисления и без начисления не проводится.
    expect(p3.charge).toBeNull();
    expect(
      await code(
        as('admin')
          .post(`/api/v1/finance/recalculations/${p3.id}/decision`)
          .send({ decision: 'APPROVE', amount: '1000', comment: 'ok' }),
      ),
    ).toBe(400);
  });

  it('52–55, 71: индивидуальный перерасчёт — согласование, отдельная корректировка, без повтора; списание долга', async () => {
    const { child, service, charges: list } = await childWithCharge('Индивидуалова');
    const charge = list.find((c) => c.period === month.slice(0, 7))!;
    const doc = await ok<{ id: string }>(
      as('adm')
        .post(`/api/v1/children/${child.id}/documents`)
        .field('documentType', 'OTHER')
        .field('title', 'Заявление родителя')
        .attach('file', PDF, { filename: 'zayavlenie.pdf', contentType: 'application/pdf' }),
      201,
    );
    const r = await ok<RecalcView>(
      as('adm').post('/api/v1/finance/recalculations').send({
        kind: 'INDIVIDUAL',
        childId: child.id,
        serviceId: service.id,
        periodFrom: month,
        periodTo: day,
        basis: 'Заявление',
        basisType: 'APPLICATION',
        childDocumentId: doc.id,
        requestedAmount: '4000',
        chargeId: charge.id,
        requestKey: key(),
      }),
      201,
    );
    // 52, 53: одобрение руководителем — отдельная корректировка, исходное начисление сохранено.
    const approved = await ok<RecalcView>(
      as('admin')
        .post(`/api/v1/finance/recalculations/${r.id}/decision`)
        .send({ decision: 'APPROVE', amount: '4000', comment: 'Решение руководителя' }),
      201,
    );
    expect(approved).toMatchObject({ status: 'APPROVED', approvedAmount: '4000.00' });
    const card = await ok<ChargeDetail>(as('admin').get(`/api/v1/finance/charges/${charge.id}`));
    expect(card).toMatchObject({ amount: '20000.00', net: '16000.00', status: 'UNPAID' });
    expect(card.adjustmentsList[0]).toMatchObject({
      kind: 'RECALC_INDIVIDUAL',
      netBefore: '20000.00',
      netAfter: '16000.00',
      amount: '-4000.00',
    });
    // 71: задача учёта закрыта ссылкой на реальную операцию.
    const task = await t.prisma.task.findUniqueOrThrow({ where: { id: approved.taskId! } });
    expect(task).toMatchObject({ status: 'DONE', financialOperationRef: approved.adjustmentId });
    // 54: повторное проведение из той же заявки/задачи невозможно.
    expect(
      await code(
        as('admin')
          .post(`/api/v1/finance/recalculations/${r.id}/decision`)
          .send({ decision: 'APPROVE', amount: '4000', comment: 'ещё' }),
      ),
    ).toBe(409);
    expect(
      await code(
        as('admin').post(`/api/v1/finance/charges/${charge.id}/adjust`).send({
          kind: 'CORRECTION',
          amount: '1',
          reason: 'x',
          taskId: task.id,
          requestKey: key(),
        }),
      ),
    ).toBe(409);
    // 55: списание долга — отдельная операция, право, причина, не больше долга.
    expect(
      await code(
        as('adm')
          .post(`/api/v1/finance/charges/${charge.id}/adjust`)
          .send({ kind: 'WRITE_OFF', amount: '100', reason: 'x', requestKey: key() }),
      ),
    ).toBe(403);
    expect(
      await code(
        as('admin').post(`/api/v1/finance/charges/${charge.id}/adjust`).send({
          kind: 'WRITE_OFF',
          amount: '16000.01',
          reason: 'Безнадёжный',
          requestKey: key(),
        }),
      ),
    ).toBe(400);
    const w = await ok<{ adjustmentId: string }>(
      as('admin')
        .post(`/api/v1/finance/charges/${charge.id}/adjust`)
        .send({ kind: 'WRITE_OFF', amount: '1000', reason: 'Безнадёжный долг', requestKey: key() }),
      201,
    );
    expect(
      (await t.prisma.chargeAdjustment.findUniqueOrThrow({ where: { id: w.adjustmentId } })).kind,
    ).toBe('WRITE_OFF');
    // 71: ручное выполнение запроса учёта — только со ссылкой на проведённую операцию.
    const manual = await ok<{ id: string }>(
      as('admin').post('/api/v1/tasks').send({
        kind: 'ACCOUNTING_REQUEST',
        requestType: 'CHARGE_CORRECTION',
        branchId: f.a1,
        childId: child.id,
        title: 'Исправить начисление',
        basis: 'Ошибка',
        assigneeId: ids.admin,
      }),
      201,
    );
    await t.prisma.task.update({ where: { id: manual.id }, data: { status: 'IN_PROGRESS' } });
    const complete = (financialOperationId: string) =>
      as('admin')
        .post(`/api/v1/tasks/${manual.id}/transition`)
        .send({ action: 'complete', financialOperationId });
    expect(await code(complete(randomUUID()))).toBe(400);
    await ok(complete(w.adjustmentId));
    expect(
      (await t.prisma.task.findUniqueOrThrow({ where: { id: manual.id } })).financialOperationRef,
    ).toBe(w.adjustmentId);
  });

  it('перевод в середине месяца: предпросмотр по ТЗ 2.1.13 (Google Docs) и проведение только подтверждением', async () => {
    const { child, service } = await childWithCharge('Переводова');
    const transferDate = addDays(day, 1) <= monthEnd(month) ? addDays(day, 1) : day;
    const res = await as('admin')
      .post(`/api/v1/services/${service.id}/transfer`)
      .send({
        branchId: f.a1,
        coachId: f.c1,
        groupId: f.g2,
        tariffId: f.tariff2,
        slotIds: [slots2[0]!.id],
        transferDate,
        reason: 'Другая группа',
        requestKey: randomUUID(),
      });
    expect([200, 201]).toContain(res.status);
    const row = await t.prisma.serviceTransfer.findFirstOrThrow({
      where: { serviceId: service.id },
    });
    type Preview = {
      ruleNotice: string;
      total: string;
      legacyDaysRule: { cap: string };
      charged: { net: string } | null;
      difference: string;
      alreadyPosted: boolean;
    };
    const preview = await ok<Preview>(
      as('admin').get(`/api/v1/finance/transfers/${row.id}/recalc-preview`),
    );
    expect(preview.ruleNotice).toMatch(/Требуется согласование правила финансового пересчёта/);
    expect(preview.legacyDaysRule.cap).toBe('20000.00');
    expect(preview.charged?.net).toBe('20000.00');
    expect(Number(preview.total)).toBeLessThanOrEqual(20000);
    // Без подтверждения начисление не меняется.
    expect(await t.prisma.chargeAdjustment.count({ where: { childId: child.id } })).toBe(0);
    if (preview.difference === '0.00') return; // перевод в первый день месяца — разницы нет
    const r = await ok<RecalcView>(
      as('admin').post(`/api/v1/finance/transfers/${row.id}/recalc`),
      201,
    );
    expect(r).toMatchObject({ kind: 'TRANSFER', status: 'PENDING' });
    // Повтор не создаёт второе заявление.
    expect(
      (await ok<RecalcView>(as('admin').post(`/api/v1/finance/transfers/${row.id}/recalc`), 201))
        .id,
    ).toBe(r.id);
    const approved = await ok<RecalcView>(
      as('admin')
        .post(`/api/v1/finance/recalculations/${r.id}/decision`)
        .send({ decision: 'APPROVE', comment: 'Правило подтверждено' }),
      201,
    );
    expect(approved.status).toBe('APPROVED');
    const card = await ok<ChargeDetail>(
      as('admin').get(`/api/v1/finance/charges/${approved.charge!.id}`),
    );
    expect(card.net).toBe(preview.total);
    expect(card.amount).toBe('20000.00');
    const after = await ok<Preview>(
      as('admin').get(`/api/v1/finance/transfers/${row.id}/recalc-preview`),
    );
    expect(after).toMatchObject({ alreadyPosted: true, difference: '0.00' });
  });

  // ---------------------------------------------------------------------------
  // БАНК (без банковского API: явно маркированные тестовые операции)
  // ---------------------------------------------------------------------------
  it('61–68: сопоставление (счёт → код → ИИН), неоднозначность, очередь, ручная привязка, повтор операции', async () => {
    const bank = t.app.get(BankPaymentsService);
    // 68: адаптеров нет — «Интеграция ожидает доступов».
    const st = await ok<{ adapters: { status: string }[]; message: string }>(
      as('admin').get('/api/v1/finance/bank/status'),
    );
    expect(st.adapters.every((a) => a.status === 'AWAITING_ACCESS')).toBe(true);
    expect(st.message).toMatch(/ожидает доступов/);
    const iin = syntheticIin('18041050012');
    const kid = await createChild('Банкова', { iin });
    const kid2 = await createChild('Кодова');
    await enroll(kid.id, { start: month });
    await accrue();
    const invoice = await ok<{ number: string }>(
      as('admin').post(`/api/v1/finance/accounts/${kid.id}/invoices`),
      201,
    );
    const op = (
      externalId: string,
      purpose: string | null,
      extra: Partial<{ invoiceNumber: string; payerIin: string }> = {},
    ) => ({
      source: 'TEST',
      externalId,
      amount: '5000.00',
      operationDate: day,
      purpose,
      payerName: 'Иванов',
      payerIin: extra.payerIin ?? null,
      invoiceNumber: extra.invoiceNumber ?? null,
      methodId: f.cash,
      isTest: true,
    });
    const r = await bank.import(f.orgA, [
      op('t-1', 'оплата', { invoiceNumber: invoice.number }), // 61: номер счёта
      op('t-2', `за ребёнка ${kid2.code}`), // 62: код ребёнка
      op('t-3', `ИИН ${iin}`), // 63: ИИН ребёнка
      op('t-4', `${kid.code} и ${kid2.code}`), // 64: неоднозначно
      op('t-5', 'Иванов Иван'), // имя — не основание
    ]);
    expect(r).toEqual({ created: 5, duplicates: 0 });
    const all = await ok<BankOperationView[]>(as('admin').get('/api/v1/finance/bank/operations'));
    const by = (id: string) => all.find((o) => o.externalId === id)!;
    expect(by('t-1')).toMatchObject({
      status: 'MATCHED',
      matchBasis: 'INVOICE',
      child: expect.objectContaining({ id: kid.id }),
      isTest: true,
    });
    expect(by('t-2')).toMatchObject({ status: 'MATCHED', matchBasis: 'CHILD_CODE' });
    expect(by('t-3')).toMatchObject({ status: 'MATCHED', matchBasis: 'CHILD_IIN' });
    // 65: неоднозначные и по имени — в «Нераспознанные».
    expect(by('t-4').status).toBe('UNMATCHED');
    expect(by('t-5').status).toBe('UNMATCHED');
    // ИИН в открытом виде не хранится.
    expect(JSON.stringify(await t.prisma.bankOperation.findMany())).not.toContain(iin);
    expect(by('t-3').purpose).toBe('ИИН [ИИН скрыт]');
    // 66: ручная привязка с основанием и историей.
    const linked = await ok<BankOperationView>(
      as('admin')
        .post(`/api/v1/finance/bank/operations/${by('t-5').id}/link`)
        .send({ childId: kid2.id, comment: 'Родитель подтвердил по телефону' }),
      201,
    );
    expect(linked).toMatchObject({ status: 'MATCHED', matchBasis: 'MANUAL' });
    expect(linked.events.map((e) => e.action)).toContain('linked');
    expect(
      await code(
        as('admin')
          .post(`/api/v1/finance/bank/operations/${by('t-5').id}/link`)
          .send({ childId: kid.id, comment: 'повтор' }),
      ),
    ).toBe(409);
    // 67: повторный импорт (в т.ч. после ручной привязки) не зачисляет второй раз.
    const again = await bank.import(f.orgA, [
      op('t-1', 'оплата', { invoiceNumber: invoice.number }),
      op('t-5', 'Иванов Иван'),
    ]);
    expect(again).toEqual({ created: 0, duplicates: 2 });
    expect(await t.prisma.payment.count({ where: { source: 'BANK' } })).toBe(4);
    // Возврат нераспознанной — по общим правилам реестра возвратов.
    const refunded = await ok<BankOperationView>(
      as('admin')
        .post(`/api/v1/finance/bank/operations/${by('t-4').id}/refund`)
        .send({ reason: 'Плательщик не найден' }),
      201,
    );
    expect(refunded.events.map((e) => e.action)).toContain('refund_requested');
    const refund = await t.prisma.refund.findFirstOrThrow({
      where: { bankOperationId: by('t-4').id },
    });
    await ok(
      as('admin')
        .post(`/api/v1/finance/refunds/${refund.id}/complete`)
        .send({ note: 'Возврат на карту плательщика, п/п 77' }),
      201,
    );
    expect(
      (await t.prisma.bankOperation.findUniqueOrThrow({ where: { id: by('t-4').id } })).status,
    ).toBe('REFUNDED');
  });

  // ---------------------------------------------------------------------------
  // ИНТЕГРАЦИЯ, RBAC, ИЗОЛЯЦИЯ
  // ---------------------------------------------------------------------------
  it('69, 70, 72: данные в карточке ребёнка, фильтр задолженности, филиал, риск на 16-е число', async () => {
    const { child } = await childWithCharge('Интеграцова');
    const detail = await ok<{
      integrations: { finance: { status: string; data?: { debt: string } } };
    }>(as('adm').get(`/api/v1/children/${child.id}`));
    expect(detail.integrations.finance).toEqual({
      status: 'AVAILABLE',
      data: { debt: '40000.00', accountBalance: '0.00', amountDue: '40000.00' },
    });
    const filtered = await ok<{ items: { id: string }[] }>(
      as('adm').get('/api/v1/children').query({ debt: 'WITH_DEBT' }),
    );
    expect(filtered.items.map((c) => c.id)).toEqual([child.id]);
    const branch = await ok<{
      revenue: { status: string; data?: { amount: string } };
      debt: { status: string; data?: { amount: string } };
    }>(as('admin').get(`/api/v1/branches/${f.a1}`));
    expect(branch.debt).toEqual({ status: 'AVAILABLE', data: { amount: '40000.00' } });
    expect(branch.revenue.status).toBe('AVAILABLE');
    // 72: долг прошлых периодов — риск сразу; текущего месяца — с настраиваемого числа (16-е).
    const debtors = t.app.get(DebtorsService);
    expect(await debtors.unpaidRisk(child.id, 32)).toMatchObject({ reason: 'UNPAID_CHARGES' });
    const fresh = await createChild('Свежева');
    await enroll(fresh.id, { start: month });
    await accrue();
    expect(await debtors.unpaidRisk(fresh.id, 32)).toBeNull();
    expect(await debtors.unpaidRisk(fresh.id, 1)).toMatchObject({ reason: 'UNPAID_CHARGES' });
    const risk = await ok<{
      risk: { reasons: { reason: string }[]; notConnected: { reason: string }[] };
    }>(as('adm').get(`/api/v1/children/${child.id}/client-work`));
    expect(risk.risk.reasons.map((x) => x.reason)).toContain('UNPAID_CHARGES');
    expect(risk.risk.notConnected.map((x) => x.reason)).not.toContain('UNPAID_CHARGES');
  });

  it('73–75: RBAC и изоляция организаций; права выданы только системному администратору', async () => {
    const { child } = await childWithCharge('Изоляцова');
    // 75: администратор другой организации не видит ребёнка, счёт и начисления.
    // Право есть, но объект вне области — 404: существование записи не раскрывается.
    expect(await code(as('admB').get(`/api/v1/finance/accounts/${child.id}`))).toBe(404);
    const chargeId = (await chargesOf(child.id)).items[0]!.id;
    expect(await code(as('admB').get(`/api/v1/finance/charges/${chargeId}`))).toBe(404);
    expect((await ok<ChargeListResponse>(as('admB').get('/api/v1/finance/charges'))).total).toBe(0);
    // Способ оплаты чужой организации нельзя использовать.
    expect(await code(pay(child.id, '100.00', { methodId: f.cashB }))).toBe(400);
    // 74: без права — нет действий (руководитель сети — только просмотр и отчёты).
    expect(
      await code(
        as('head')
          .post('/api/v1/finance/payments')
          .field('childId', child.id)
          .field('amount', '1')
          .field('methodId', f.cash)
          .field('paidOn', day)
          .field('requestKey', key()),
      ),
    ).toBe(403);
    expect(
      (await ok<ChargeListResponse>(as('adm').get('/api/v1/finance/charges'))).total,
    ).toBeGreaterThan(0);
    expect(
      await code(
        as('adm')
          .post('/api/v1/finance/periods/close')
          .send({ organizationId: f.orgA, month: prev.slice(0, 7) }),
      ),
    ).toBe(403);
    expect(await code(as('adm').post('/api/v1/finance/accrual/run'))).toBe(403);
    // Новые права в БД — только у system_admin и явно назначенных тестовых ролей.
    const holders = await t.prisma.rolePermission.findMany({
      where: { permission: { code: P.FINANCE_RECALC_APPROVE } },
      include: { role: true },
    });
    expect(holders.map((h) => h.role.code)).toEqual(['system_admin']);
    // 73: прежние модули работают: услуги, расписание, задачи.
    expect(await code(as('admin').get(`/api/v1/children/${child.id}/services`))).toBe(200);
    expect(
      await code(as('admin').get('/api/v1/schedule/lessons').query({ from: day, to: day })),
    ).toBe(200);
    // Отчёты и Excel — те же значения.
    const rep = await ok<FinanceReport>(
      as('admin').get('/api/v1/finance/reports/charges').query({ from: prev, to: day }),
    );
    expect(rep.totals.amount).toBe('40000.00');
    const xlsx = await as('admin')
      .get('/api/v1/finance/reports/charges/excel')
      .query({ from: prev, to: day });
    expect(xlsx.status).toBe(200);
    expect(xlsx.headers['content-type']).toContain('spreadsheetml');
  });
});
