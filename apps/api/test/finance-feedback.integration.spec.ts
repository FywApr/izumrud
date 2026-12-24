import {
  PERMISSIONS,
  type AccountEntry,
  type AccountSummary,
  type ChargeDetail,
  type ChargeListResponse,
  type FinanceSettingsView,
  type MassRecalcPreview,
  type MassRecalcView,
  type PermissionCode,
  type ReconciliationResult,
  type RecalcView,
  type TransferRecalcPreview,
  type TrialOffsetCandidate,
  type TrialOffsetResult,
} from '@izumrud/shared';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ChargesService } from '../src/modules/finance/charges.service.js';
import {
  addDays,
  countLessons,
  monthEnd,
  prevMonth,
} from '../src/modules/finance/domain/billing.js';
import { currentMonth, today } from '../src/modules/finance/finance-core.js';
import { TrialBillingService } from '../src/modules/finance/trial-billing.service.js';
import {
  FakeStorage,
  createTestApp,
  createUser,
  login,
  resetDatabase,
  seedCatalog,
  type TestApp,
} from './support/test-app.js';
import { giveIin } from './support/iin.js';

/**
 * Замечания заказчика 30.11.2026 (п. 1.1, 1.2, 1.5, 1.6) — финансовая часть, на реальной
 * PostgreSQL (`*_test`). Данные синтетические.
 */
const P = PERMISSIONS;
const ADM: PermissionCode[] = [
  P.CHILDREN_READ,
  P.CHILDREN_CREATE,
  P.DOCUMENTS_READ,
  P.DOCUMENTS_UPLOAD,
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

describe('Замечания 30.11.2026: финансы (integration, PostgreSQL)', () => {
  let t: TestApp;
  const storage = new FakeStorage();
  const tokens: Record<string, string> = {};
  const ids: Record<string, string> = {};
  const http = () => request(t.app.getHttpServer());
  const as = (who: string) => ({
    get: (url: string) => http().get(url).set('Authorization', `Bearer ${tokens[who]}`),
    post: (url: string) => http().post(url).set('Authorization', `Bearer ${tokens[who]}`),
    put: (url: string) => http().put(url).set('Authorization', `Bearer ${tokens[who]}`),
  });
  const day = today();
  const month = currentMonth();
  const prev = prevMonth(month);
  let f: Record<string, string>;
  let slots1: { id: string; dayOfWeek: number }[];
  let slots3: { id: string; dayOfWeek: number }[];

  async function ok<T>(promise: PromiseLike<request.Response>, status = 200): Promise<T> {
    const res = await promise;
    if (res.status !== status)
      throw new Error(`expected ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body as T;
  }
  const code = async (promise: PromiseLike<request.Response>) => (await promise).status;
  const key = () => `k${randomUUID().replace(/-/g, '')}`;
  const charges = () => t.app.get(ChargesService);
  const prevEnd = new Date(`${monthEnd(prev)}T06:00:00Z`);

  async function createChild(lastName: string) {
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
        }),
      201,
    );
    await giveIin(t, created.id);
    return created;
  }
  async function enroll(
    childId: string,
    o: { tariffId: string; groupId?: string; slotIds: string[]; start: string },
  ) {
    const s = await ok<{ id: string }>(
      as('admin')
        .post('/api/v1/enrollments')
        .send({
          childId,
          branchId: f.a1,
          coachId: f.c1,
          groupId: o.groupId ?? f.g1,
          tariffId: o.tariffId,
          slotIds: o.slotIds,
          startDate: o.start,
          durationMonths: 1,
          discount: { type: 'NONE' },
        }),
      201,
    );
    await t.prisma.childService.update({
      where: { id: s.id },
      data: { createdAt: new Date(`${prev}T06:00:00Z`) },
    });
    return s;
  }
  const pay = (childId: string, amount: string, who = 'admin') => {
    let req = as(who).post('/api/v1/finance/payments');
    for (const [k, v] of Object.entries({
      childId,
      amount,
      methodId: f.cash!,
      paidOn: day,
      requestKey: key(),
    }))
      req = req.field(k, v);
    return req;
  };
  const chargesOf = (childId: string) =>
    ok<ChargeListResponse>(as('admin').get('/api/v1/finance/charges').query({ childId }));
  const account = (childId: string) =>
    ok<AccountSummary>(as('admin').get(`/api/v1/finance/accounts/${childId}`));
  const reconcile = async (childId: string) => {
    const r = await ok<ReconciliationResult>(
      as('admin').get('/api/v1/finance/reconciliation').query({ from: prev, to: day, childId }),
    );
    expect(r.balanced).toBe(true);
    expect(r.left).toBe(r.right);
  };

  /** Первая дата месяца `m`, с которой по дням `weekdays` остаётся ровно `k` занятий. */
  function startWithLessons(m: string, weekdays: number[], k: number) {
    for (let d = m; d <= monthEnd(m); d = addDays(d, 1))
      if (countLessons(d, monthEnd(m), weekdays) === k) return d;
    throw new Error('нет даты');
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
      // Массовый перерасчёт есть, права «задним числом» и «зачёт после срока» — нет.
      network_manager: [P.FINANCE_READ, P.FINANCE_TARIFFS_MASS_RECALC, P.TARIFFS_READ],
    });
    const orgA = await t.prisma.organization.create({ data: { name: 'Сеть A', type: 'OWN' } });
    const a1 = await t.prisma.branch.create({
      data: {
        organizationId: orgA.id,
        name: 'Центральный',
        city: 'Алматы',
        timeZone: 'Asia/Almaty',
      },
    });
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
        },
      ],
      ['mgr', { email: 'mgr@test.local', role: 'network_manager' }],
    ];
    for (const [k, params] of users) {
      ids[k] = (await createUser(t.prisma, params)).id;
      tokens[k] = (await login(t.app, params.email)).accessToken;
    }
    const post = <T>(url: string, body: object) => ok<T>(as('admin').post(url).send(body), 201);
    const direction = await post<{ id: string }>('/api/v1/directions', { name: 'Гимнастика' });
    const c1 = await post<{ id: string }>('/api/v1/coaches', {
      fullName: 'Тренер Один',
      branchIds: [a1.id],
    });
    const group = (name: string, days: number[], startTime = '16:00', endTime = '17:30') =>
      post<{ id: string; slots: { id: string; dayOfWeek: number }[] }>('/api/v1/groups', {
        name,
        directionId: direction.id,
        level: 'BEGINNER',
        branchId: a1.id,
        hallId: hall.id,
        coachId: c1.id,
        slots: days.map((d) => ({ dayOfWeek: d, startTime, endTime })),
      });
    const g1 = await group('Вт-Чт', [2, 4]);
    const g3 = await group('Вт-Чт-Сб', [2, 4, 6], '18:00', '19:30');
    slots1 = g1.slots;
    slots3 = g3.slots;
    const tariff = (name: string, amount: string, extra: object = {}) =>
      post<{ id: string }>('/api/v1/tariffs', {
        name,
        category: 'GROUP',
        directionId: direction.id,
        level: 'BEGINNER',
        lessonsPerWeek: 2,
        lessonsPerMonth: 12,
        lessonDurationMinutes: 90,
        price: { amount, effectiveFrom: '2026-01-01', scope: 'NETWORK' },
        ...extra,
      });
    const t30 = await tariff('Групповой 30', '30000');
    const t20 = await tariff('Групповой 20', '20000');
    const trial = await post<{ id: string }>('/api/v1/tariffs', {
      name: 'Пробное',
      category: 'TRIAL',
      directionId: direction.id,
      level: 'BEGINNER',
      lessonsPerWeek: 1,
      lessonDurationMinutes: 60,
      price: { amount: '5000', effectiveFrom: '2026-01-01', scope: 'NETWORK' },
    });
    const cash = await post<{ id: string }>('/api/v1/finance/payment-methods', {
      organizationId: orgA.id,
      name: 'Наличные',
    });
    await t.prisma.organizationFinanceSettings.create({
      data: { organizationId: orgA.id, accrualStartMonth: new Date(`${prev}T00:00:00Z`) },
    });
    f = {
      orgA: orgA.id,
      a1: a1.id,
      hall: hall.id,
      c1: c1.id,
      g1: g1.id,
      g3: g3.id,
      t30: t30.id,
      t20: t20.id,
      trial: trial.id,
      cash: cash.id,
    };
  });

  const both = () => slots1.map((s) => s.id);

  /** Акт. пример: 30 000 за 12 занятий, K = 4 → первое начисление 10 000. */
  async function acceptanceChild(name: string) {
    const child = await createChild(name);
    const start = startWithLessons(prev, [2, 4], 4);
    const service = await enroll(child.id, { tariffId: f.t30!, slotIds: both(), start });
    await charges().runAccrual(prevEnd);
    return { child, service };
  }

  it('автозачёт: 10 000 → оплата 30 000 → остаток 20 000 → следующий месяц 30 000, к оплате 10 000', async () => {
    const { child, service } = await acceptanceChild('Автозачётова');
    let list = await chargesOf(child.id);
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ amount: '10000.00', remaining: '10000.00' });
    // Расчёт «К оплате»: родитель платит полную цену, остаток — на счёт.
    const payable = await ok<{
      fullPrice: string;
      monthCharge: string;
      expectedBalanceRemainder: string;
    }>(as('admin').get(`/api/v1/finance/services/${service.id}/payable`));
    expect(payable.fullPrice).toBe('30000.00');
    await ok(pay(child.id, '30000'), 201);
    expect(await account(child.id)).toMatchObject({ balance: '20000.00', debt: '0.00' });

    await charges().runAccrual(new Date());
    list = await chargesOf(child.id);
    const cur = list.items.find((c) => c.period === month.slice(0, 7))!;
    expect(cur).toMatchObject({ amount: '30000.00', paid: '20000.00', remaining: '10000.00' });
    expect(await account(child.id)).toMatchObject({ balance: '0.00', debt: '10000.00' });
    const alloc = await t.prisma.paymentAllocation.findMany({ where: { automatic: true } });
    expect(alloc).toHaveLength(1);
    expect(alloc[0]).toMatchObject({ source: 'BALANCE', paymentId: null, createdById: null });
    expect(alloc[0]!.amount.toFixed(2)).toBe('20000.00');
    // Платежей автозачёт не создаёт.
    expect(await t.prisma.payment.count({ where: { childId: child.id } })).toBe(1);
    expect(
      await t.prisma.auditLog.count({ where: { action: 'finance.balance_auto_offset' } }),
    ).toBe(1);
    const history = await ok<AccountEntry[]>(
      as('admin').get(`/api/v1/finance/accounts/${child.id}/history`),
    );
    expect(history.some((e) => e.description.startsWith('Автозачёт остатка'))).toBe(true);

    // Повторный запуск не создаёт второй зачёт.
    await charges().runAccrual(new Date());
    expect(await t.prisma.paymentAllocation.count({ where: { automatic: true } })).toBe(1);
    expect(await account(child.id)).toMatchObject({ balance: '0.00', debt: '10000.00' });
    await reconcile(child.id);
  });

  it('автозачёт не трогает резерв возврата и отключается настройкой', async () => {
    const { child } = await acceptanceChild('Резервова');
    await ok(pay(child.id, '30000'), 201);
    const payment = await t.prisma.payment.findFirstOrThrow({ where: { childId: child.id } });
    // Резерв 15 000 из остатка 20 000 → доступно 5 000.
    await ok(
      as('admin')
        .post('/api/v1/finance/refunds')
        .field('childId', child.id)
        .field('amount', '15000.00')
        .field('basis', 'OTHER')
        .field('reason', 'Возврат')
        .field('sourcePaymentId', payment.id)
        .field('requestKey', key()),
      201,
    );
    await charges().runAccrual(new Date());
    const alloc = await t.prisma.paymentAllocation.findMany({ where: { automatic: true } });
    expect(alloc.map((a) => a.amount.toFixed(2))).toEqual(['5000.00']);
    expect(await account(child.id)).toMatchObject({ balance: '15000.00', reserved: '15000.00' });
    await reconcile(child.id);

    // Настройка выключена — автозачёта нет.
    const off = await ok<FinanceSettingsView>(
      as('admin').put('/api/v1/finance/settings').send({
        organizationId: f.orgA,
        autoOffsetOnAccrual: false,
      }),
    );
    expect(off).toMatchObject({ autoOffsetOnAccrual: false, accrualStartMonth: prev.slice(0, 7) });
    const second = await createChild('Беззачётова');
    const start = startWithLessons(prev, [2, 4], 4);
    await enroll(second.id, { tariffId: f.t30!, slotIds: both(), start });
    await charges().runAccrual(prevEnd);
    await ok(pay(second.id, '30000'), 201);
    await charges().runAccrual(new Date());
    expect(
      await t.prisma.paymentAllocation.count({ where: { automatic: true, childId: second.id } }),
    ).toBe(0);
    expect(await account(second.id)).toMatchObject({ balance: '20000.00', debt: '30000.00' });
  });

  describe('перевод в середине месяца', () => {
    async function transfer(serviceId: string, tariffId: string) {
      const transferDate = addDays(day, 1) <= monthEnd(month) ? addDays(day, 1) : day;
      await ok(
        as('admin')
          .post(`/api/v1/services/${serviceId}/transfer`)
          .send({
            branchId: f.a1,
            coachId: f.c1,
            groupId: f.g3,
            tariffId,
            slotIds: [slots3[0]!.id, slots3[2]!.id],
            transferDate,
            reason: 'Другая группа',
            requestKey: randomUUID(),
          }),
        200,
      );
      const row = await t.prisma.serviceTransfer.findFirstOrThrow({ where: { serviceId } });
      return { row, transferDate };
    }
    async function setup(name: string) {
      const child = await createChild(name);
      const start = prev;
      const service = await enroll(child.id, { tariffId: f.t30!, slotIds: both(), start });
      await charges().runAccrual(new Date());
      await ok(pay(child.id, '60000'), 201);
      return { child, service };
    }

    it('тот же тариф и цена: за месяц ровно цена; части — с тренером и условиями', async () => {
      const { service } = await setup('Переводова-Один');
      const { row } = await transfer(service.id, f.t30!);
      const preview = await ok<TransferRecalcPreview>(
        as('admin').get(`/api/v1/finance/transfers/${row.id}/recalc-preview`),
      );
      expect(preview).toMatchObject({ total: '30000.00', sameTariff: true, difference: '0.00' });
      const sum = preview.segments.reduce((a, s) => a + Number(s.amount), 0);
      expect(sum).toBeCloseTo(30000, 2);
      for (const s of preview.segments) {
        expect(s.coachId).toBe(f.c1);
        expect(s.conditionId).toBeTruthy();
        expect(s.lessonsInMonth).toBeGreaterThan(0);
      }
      expect(preview.legacyDaysRule.cap).toBe('30000.00');
    });

    it('разные цены: части по занятиям месяца, проведение возвращает излишек на счёт', async () => {
      const { child, service } = await setup('Переводова-Два');
      const { row, transferDate } = await transfer(service.id, f.t20!);
      const preview = await ok<TransferRecalcPreview>(
        as('admin').get(`/api/v1/finance/transfers/${row.id}/recalc-preview`),
      );
      const n1 = countLessons(month, monthEnd(month), [2, 4]);
      const n2 = countLessons(month, monthEnd(month), [2, 6]);
      const l1 = transferDate > month ? countLessons(month, addDays(transferDate, -1), [2, 4]) : 0;
      const l2 = countLessons(transferDate, monthEnd(month), [2, 6]);
      const exact = (30000 * l1) / n1 + (20000 * l2) / n2;
      expect(Number(preview.total)).toBeCloseTo(exact, 2);
      expect(preview.sameTariff).toBe(false);
      const diff = Number(preview.difference);
      if (diff === 0) return;
      const r = await ok<RecalcView>(
        as('admin').post(`/api/v1/finance/transfers/${row.id}/recalc`),
        201,
      );
      await ok(
        as('admin')
          .post(`/api/v1/finance/recalculations/${r.id}/decision`)
          .send({ decision: 'APPROVE', comment: 'Согласовано' }),
        201,
      );
      const card = await ok<ChargeDetail>(
        as('admin').get(`/api/v1/finance/charges/${preview.charged!.chargeId}`),
      );
      expect(card.net).toBe(preview.total);
      expect(card.adjustmentsList.at(-1)?.kind).toBe('RECALC_TRANSFER');
      if (diff < 0) expect(Number((await account(child.id)).balance)).toBeCloseTo(-diff, 2);
      await reconcile(child.id);
    });

    it('начисление, созданное после перевода внутри месяца, содержит части и равно цене', async () => {
      const child = await createChild('Позднова');
      const service = await enroll(child.id, { tariffId: f.t30!, slotIds: both(), start: prev });
      // Начисление за прошлый месяц — до перевода; текущее — после (перевод в текущем месяце).
      await charges().runAccrual(prevEnd);
      await transfer(service.id, f.t30!);
      await charges().runAccrual(new Date());
      const cur = (await chargesOf(child.id)).items.find((c) => c.period === month.slice(0, 7));
      if (!cur) throw new Error('нет начисления');
      const card = await ok<ChargeDetail>(as('admin').get(`/api/v1/finance/charges/${cur.id}`));
      const transferDate = addDays(day, 1) <= monthEnd(month) ? addDays(day, 1) : day;
      if (transferDate > month && transferDate <= monthEnd(month)) {
        expect(card.calculation.mode).toBe('TRANSFER');
        expect(card.calculation.segments).toHaveLength(2);
      }
      expect(card.amount).toBe('30000.00');
    });
  });

  describe('новая цена задним числом', () => {
    const price = (amount: string, effectiveFrom: string) => ({
      amount,
      effectiveFrom,
      scope: 'NETWORK' as const,
    });
    async function retroSetup(name: string) {
      const child = await createChild(name);
      await enroll(child.id, { tariffId: f.t20!, slotIds: both(), start: prev });
      await charges().runAccrual(new Date());
      return { child };
    }
    const versions = () => t.prisma.tariffPriceVersion.count({ where: { tariffId: f.t20! } });
    const url = (suffix = '/preview') => `/api/v1/tariffs/${f.t20}/mass-recalc${suffix}`;

    it('право, предпросмотр, корректировки в текущем периоде, идемпотентность', async () => {
      const { child } = await retroSetup('Ценова');
      await ok(pay(child.id, '20000'), 201); // оплачен старый месяц
      const body = { retroactive: true, price: price('25000', prev) };
      // Без права «задним числом» — 403; без флага даты в прошлом не принимаются.
      expect(await code(as('mgr').post(url()).send(body))).toBe(403);
      expect(await code(as('adm').post(url()).send(body))).toBe(403);
      expect(
        await code(
          as('admin')
            .post(url())
            .send({ ...body, retroactive: false }),
        ),
      ).toBe(400);
      const preview = await ok<MassRecalcPreview>(as('admin').post(url()).send(body), 201);
      // Предпросмотр без существующей версии цены ничего не записывает.
      expect(await versions()).toBe(1);
      expect(preview).toMatchObject({
        retroactive: true,
        children: 1,
        services: 1,
        totalDifference: '10000.00',
      });
      expect(
        preview.charges.map((c) => [c.period, c.oldAmount, c.newAmount, c.difference]),
      ).toEqual([
        [prev.slice(0, 7), '20000.00', '25000.00', '5000.00'],
        [month.slice(0, 7), '20000.00', '25000.00', '5000.00'],
      ]);
      // Применение требует причины.
      const applyBody = {
        ...body,
        expectedServices: 1,
        expectedTotal: '10000.00',
        requestKey: key(),
      };
      expect(
        await code(
          as('mgr')
            .post(url(''))
            .send({ ...applyBody, reason: 'x' }),
        ),
      ).toBe(403);
      expect(
        await code(
          as('admin')
            .post(url(''))
            .send({ ...applyBody, reason: '' }),
        ),
      ).toBe(400);
      const applied = await ok<MassRecalcView>(
        as('admin')
          .post(url(''))
          .send({ ...applyBody, reason: 'Решение руководства №7' }),
        201,
      );
      expect(applied).toMatchObject({
        retroactive: true,
        adjustmentsTotal: '10000.00',
        previousPriceVersionId: expect.any(String),
      });
      // Применение создало ровно одну версию цены, на неё указывает запись перерасчёта.
      expect(await versions()).toBe(2);
      const created = await t.prisma.tariffPriceVersion.findUniqueOrThrow({
        where: { id: applied.priceVersionId },
      });
      expect(created.amount.toFixed(2)).toBe('25000.00');
      expect(created.effectiveFrom.toISOString().slice(0, 10)).toBe(prev);
      // Повтор того же запроса — тот же результат, без новых корректировок.
      const again = await ok<MassRecalcView>(
        as('admin')
          .post(url(''))
          .send({ ...applyBody, reason: 'Решение руководства №7' }),
        201,
      );
      expect(again.id).toBe(applied.id);
      expect(await versions()).toBe(2);
      const adjustments = await t.prisma.chargeAdjustment.findMany({
        where: { childId: child.id, kind: 'PRICE_CHANGE' },
      });
      expect(adjustments).toHaveLength(2);
      for (const a of adjustments) {
        expect(a.sourceKey).toMatch(new RegExp(`^price:${applied.id}:`));
        expect(a.postingPeriod.toISOString().slice(0, 10)).toBe(month);
        expect(a.reason).toContain('Решение руководства №7');
      }
      // Прошлое начисление не изменено: сумма та же, разница — корректировкой текущего периода.
      const list = await chargesOf(child.id);
      const past = list.items.find((c) => c.period === prev.slice(0, 7))!;
      expect(past).toMatchObject({ amount: '20000.00', adjustments: '5000.00', net: '25000.00' });
      expect(await account(child.id)).toMatchObject({ debt: '30000.00' });
      // Новая версия условий — с текущего месяца; история ребёнка.
      const conditions = await t.prisma.childServiceCondition.findMany({
        where: { service: { childId: child.id } },
        orderBy: { version: 'asc' },
      });
      expect(conditions).toHaveLength(2);
      expect(conditions[1]!.basePrice.toFixed(2)).toBe('25000.00');
      expect(conditions[1]!.validFrom.toISOString().slice(0, 10)).toBe(month);
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'finance.price_change_applied', entityId: child.id },
        }),
      ).toBe(1);
      // Новый ключ тех же изменений: двойной корректировки нет.
      expect(
        await code(
          as('admin')
            .post(url(''))
            .send({ ...applyBody, requestKey: key(), reason: 'Повтор' }),
        ),
      ).toBe(409);
      expect(await t.prisma.chargeAdjustment.count({ where: { kind: 'PRICE_CHANGE' } })).toBe(2);
      await reconcile(child.id);
    });

    it('снижение цены возвращает оплату на лицевой счёт', async () => {
      const { child } = await retroSetup('Дешёва');
      await ok(pay(child.id, '40000'), 201);
      const body = { retroactive: true, price: price('15000', month) };
      const preview = await ok<MassRecalcPreview>(as('admin').post(url()).send(body), 201);
      expect(preview.totalDifference).toBe('-5000.00');
      await ok(
        as('admin')
          .post(url(''))
          .send({
            ...body,
            reason: 'Снижение',
            expectedServices: preview.services,
            requestKey: key(),
          }),
        201,
      );
      // Оплачено 40 000 за два начисления по 20 000; текущее стало 15 000 → 5 000 на счёт.
      expect(await account(child.id)).toMatchObject({ balance: '5000.00', debt: '0.00' });
      await reconcile(child.id);
    });
  });

  describe('платное пробное', () => {
    // БД очищается перед каждым тестом, поэтому счётчик тоже сбрасывается: пробные занятия идут с 06:00
    // шагом 90 мин и обязаны закончиться до 16:00 — иначе в Вт/Чт/Сб (зона Asia/Almaty) они пересекаются
    // с занятиями групп фикстуры в том же зале у того же тренера (16:00–17:30, 18:00–19:30).
    let lessonSeq = 0;
    beforeEach(() => {
      lessonSeq = 0;
    });
    async function booking(childId: string, lessonDate: string, price: string | null = '5000') {
      const startMinute = 360 + 90 * lessonSeq++;
      if (startMinute + 60 > 960)
        throw new Error('Фикстура: пробные занятия должны заканчиваться до занятий групп (16:00)');
      const at = (m: number) =>
        new Date(new Date(`${lessonDate}T00:00:00Z`).getTime() + (m - 300) * 60_000);
      const lesson = await t.prisma.lesson.create({
        data: {
          organizationId: f.orgA!,
          branchId: f.a1!,
          hallId: f.hall!,
          coachId: f.c1!,
          groupId: f.g1!,
          kind: 'TRIAL',
          date: new Date(`${lessonDate}T00:00:00Z`),
          startMinute,
          endMinute: startMinute + 60,
          startsAt: at(startMinute),
          endsAt: at(startMinute + 60),
        },
      });
      const version = await t.prisma.tariffPriceVersion.findFirstOrThrow({
        where: { tariffId: f.trial! },
      });
      const b = await t.prisma.trialBooking.create({
        data: {
          organizationId: f.orgA!,
          branchId: f.a1!,
          childId,
          lessonId: lesson.id,
          groupId: f.g1!,
          coachId: f.c1!,
          tariffId: f.trial!,
          priceVersionId: version.id,
          price,
        },
      });
      await t.prisma.$transaction((tx) =>
        t.app.get(TrialBillingService).onBooked(tx, b.id, ids.admin!),
      );
      return b;
    }

    it('запись создаёт начисление TRIAL; цена 0 — без начисления; отмена обнуляет', async () => {
      const child = await createChild('Пробнова');
      const b = await booking(child.id, day);
      const free = await booking(child.id, day, '0');
      expect(free.id).not.toBe(b.id);
      const list = await chargesOf(child.id);
      expect(list.items).toHaveLength(1);
      expect(list.items[0]).toMatchObject({
        kind: 'TRIAL',
        amount: '5000.00',
        service: { id: null, category: 'TRIAL' },
      });
      const card = await ok<ChargeDetail>(
        as('admin').get(`/api/v1/finance/charges/${list.items[0]!.id}`),
      );
      expect(card).toMatchObject({ condition: null, trialBookingId: b.id });
      // Повторный вызов не дублирует начисление.
      await t.prisma.$transaction((tx) =>
        t.app.get(TrialBillingService).onBooked(tx, b.id, ids.admin!),
      );
      expect(await t.prisma.charge.count({ where: { childId: child.id } })).toBe(1);
      expect(await account(child.id)).toMatchObject({ debt: '5000.00' });
      // Отмена — начисление обнуляется, повтор безопасен.
      for (let i = 0; i < 2; i++)
        await t.prisma.$transaction((tx) =>
          t.app.get(TrialBillingService).onCancelled(tx, b.id, ids.admin!, 'Не придём'),
        );
      expect(await account(child.id)).toMatchObject({ debt: '0.00' });
      const adj = await t.prisma.chargeAdjustment.findMany({ where: { childId: child.id } });
      expect(adj.map((a) => a.kind)).toEqual(['TRIAL_CANCEL']);
      await reconcile(child.id);
    });

    it('оплаченное пробное: отмена возвращает деньги на счёт', async () => {
      const child = await createChild('Отменова');
      const b = await booking(child.id, day);
      await ok(pay(child.id, '5000'), 201);
      await t.prisma.$transaction((tx) =>
        t.app.get(TrialBillingService).onCancelled(tx, b.id, ids.admin!, 'Болезнь'),
      );
      expect(await account(child.id)).toMatchObject({ balance: '5000.00', debt: '0.00' });
      await reconcile(child.id);
    });

    async function paidTrialWithService(name: string, lessonDate: string) {
      const child = await createChild(name);
      const b = await booking(child.id, lessonDate);
      await ok(pay(child.id, '5000'), 201);
      const service = await enroll(child.id, { tariffId: f.t20!, slotIds: both(), start: prev });
      await charges().runAccrual(new Date());
      return { child, b, service };
    }

    it('зачёт оплаты пробного: один раз на ребёнка, деньги не создаются', async () => {
      const { child, b, service } = await paidTrialWithService('Зачётова', day);
      const cand = await ok<{ candidate: TrialOffsetCandidate }>(
        as('admin').get('/api/v1/finance/trial-offsets/candidate').query({ childId: child.id }),
      );
      expect(cand.candidate).toMatchObject({
        trialBookingId: b.id,
        amount: '5000.00',
        late: false,
      });
      const requestKey = key();
      const res = await ok<TrialOffsetResult>(
        as('adm')
          .post('/api/v1/finance/trial-offsets')
          .send({ trialBookingId: b.id, serviceId: service.id, requestKey }),
        201,
      );
      expect(res).toMatchObject({ amount: '5000.00', allocated: '5000.00', toBalance: '0.00' });
      expect(res.duplicate).toBe(false);
      // Платёж только один (реальный), пробное обнулено корректировкой, абонемент уменьшил долг.
      expect(await t.prisma.payment.count({ where: { childId: child.id } })).toBe(1);
      const acc = await account(child.id);
      expect(acc.balance).toBe('0.00');
      const trialCharge = await t.prisma.charge.findUniqueOrThrow({
        where: { trialBookingId: b.id },
      });
      const adj = await t.prisma.chargeAdjustment.findMany({ where: { chargeId: trialCharge.id } });
      expect(adj.map((a) => [a.kind, a.amount.toFixed(2)])).toEqual([['TRIAL_OFFSET', '-5000.00']]);
      // Повтор того же запроса — без второго зачёта; другой ключ — отказ.
      const dup = await ok<TrialOffsetResult>(
        as('adm')
          .post('/api/v1/finance/trial-offsets')
          .send({ trialBookingId: b.id, serviceId: service.id, requestKey }),
        201,
      );
      expect(dup.duplicate).toBe(true);
      expect(
        await code(
          as('admin')
            .post('/api/v1/finance/trial-offsets')
            .send({ trialBookingId: b.id, serviceId: service.id, requestKey: key() }),
        ),
      ).toBe(409);
      expect(await t.prisma.trialOffset.count({ where: { childId: child.id } })).toBe(1);
      expect(
        (
          await ok<{ candidate: unknown }>(
            as('admin').get('/api/v1/finance/trial-offsets/candidate').query({ childId: child.id }),
          )
        ).candidate,
      ).toBeNull();
      await reconcile(child.id);
    });

    it('поздний зачёт: без права и без причины отклоняется', async () => {
      const { child, b, service } = await paidTrialWithService('Позднева', addDays(day, -5));
      const cand = await ok<{ candidate: TrialOffsetCandidate }>(
        as('adm').get('/api/v1/finance/trial-offsets/candidate').query({ childId: child.id }),
      );
      expect(cand.candidate).toMatchObject({ late: true, canApplyLate: false });
      const send = (who: string, extra: object = {}) =>
        as(who)
          .post('/api/v1/finance/trial-offsets')
          .send({ trialBookingId: b.id, serviceId: service.id, requestKey: key(), ...extra });
      expect(await code(send('adm', { reason: 'Решение' }))).toBe(403);
      expect(await code(send('admin'))).toBe(400);
      expect(await t.prisma.trialOffset.count()).toBe(0);
      const ok2 = await ok<TrialOffsetResult>(send('admin', { reason: 'Решение директора' }), 201);
      expect(ok2.late).toBe(true);
      const row = await t.prisma.trialOffset.findFirstOrThrow({ where: { childId: child.id } });
      expect(row).toMatchObject({ late: true, reason: 'Решение директора' });
    });

    it('начисление TRIAL без услуги видно в должниках и отчётах, не ломает сверку', async () => {
      const child = await createChild('Пробныйдолжник');
      await booking(child.id, day);
      const debtors = await ok<{ items: { child: { id: string }; debt: string }[] }>(
        as('admin').get('/api/v1/finance/debtors'),
      );
      expect(debtors.items.find((x) => x.child.id === child.id)?.debt).toBe('5000.00');
      for (const kind of ['charges', 'debts', 'accounts', 'payment-methods']) {
        const rep = await ok<{ totals: Record<string, unknown>; rows: unknown[] }>(
          as('admin').get(`/api/v1/finance/reports/${kind}`).query({ from: prev, to: day }),
        );
        expect(rep.rows).toBeDefined();
        if (kind === 'charges') expect(rep.totals.amount).toBe('5000.00');
      }
      const byCategory = await ok<ChargeListResponse>(
        as('admin').get('/api/v1/finance/charges').query({ category: 'TRIAL' }),
      );
      expect(byCategory.items).toHaveLength(1);
      await reconcile(child.id);
    });

    it('зачёт: право проверяется раньше поиска; ключ повтора привязан к ребёнку; все начисления оплачены — без ошибки', async () => {
      // 403 раньше 404: нет права — несуществующая запись не раскрывается.
      expect(
        await code(
          as('mgr')
            .post('/api/v1/finance/trial-offsets')
            .send({ trialBookingId: randomUUID(), serviceId: randomUUID(), requestKey: key() }),
        ),
      ).toBe(403);
      const { child, b, service } = await paidTrialWithService('Оплаченнова', day);
      // Абонемент полностью оплачен до зачёта.
      await ok(pay(child.id, '40000'), 201);
      const res = await ok<TrialOffsetResult>(
        as('admin').post('/api/v1/finance/trial-offsets').send({
          trialBookingId: b.id,
          serviceId: service.id,
          requestKey: key(),
          reason: 'Секретная причина',
        }),
        201,
      );
      expect(res).toMatchObject({ allocated: '0.00', toBalance: '5000.00' });
      expect((await account(child.id)).balance).toBe('5000.00');
      // Свободный текст причины не попадает в аудит.
      const logs = await t.prisma.auditLog.findMany({
        where: { action: { startsWith: 'finance.trial_offset' } },
      });
      expect(logs.length).toBeGreaterThan(0);
      expect(JSON.stringify(logs.map((l) => l.diff))).not.toContain('Секретная');
      // Чужой ключ повтора другого ребёнка не считается повтором этого.
      const other = await paidTrialWithService('Другая', day);
      const first = await t.prisma.chargeAdjustment.findFirstOrThrow({
        where: { kind: 'TRIAL_OFFSET' },
      });
      const requestKey = first.sourceKey.split(':')[2]!;
      const r2 = await ok<TrialOffsetResult>(
        as('admin')
          .post('/api/v1/finance/trial-offsets')
          .send({ trialBookingId: other.b.id, serviceId: other.service.id, requestKey }),
        201,
      );
      expect(r2.duplicate).toBe(false);
    });

    it('зачёт требует начисления абонемента', async () => {
      const child = await createChild('Безабонементова');
      const b = await booking(child.id, day);
      await ok(pay(child.id, '5000'), 201);
      const service = await enroll(child.id, { tariffId: f.t20!, slotIds: both(), start: month });
      // Начислений услуги ещё нет.
      expect(
        await code(
          as('admin')
            .post('/api/v1/finance/trial-offsets')
            .send({ trialBookingId: b.id, serviceId: service.id, requestKey: key() }),
        ),
      ).toBe(409);
      expect(await t.prisma.chargeAdjustment.count({ where: { childId: child.id } })).toBe(0);
    });
  });

  describe('операция из запроса учёта (Замечания 1.9)', () => {
    async function accountingTask(childId: string, requestType: string) {
      const task = await ok<{ id: string }>(
        as('admin').post('/api/v1/tasks').send({
          kind: 'ACCOUNTING_REQUEST',
          requestType,
          branchId: f.a1,
          childId,
          title: 'Запрос учёта',
          basis: 'Основание',
          assigneeId: ids.admin,
        }),
        201,
      );
      await t.prisma.task.update({ where: { id: task.id }, data: { status: 'IN_PROGRESS' } });
      return task.id;
    }
    const payWith = (childId: string, taskId: string) =>
      pay(childId, '1000').field('taskId', taskId);

    it('оплата из «Проверка оплаты» закрывает задачу; повтор и чужой ребёнок отклоняются', async () => {
      const child = await createChild('Задачова');
      const other = await createChild('Чужая');
      const taskId = await accountingTask(child.id, 'PAYMENT_CHECK');
      // Задача другого ребёнка и неподходящий тип — 400.
      expect(await code(payWith(other.id, taskId))).toBe(400);
      const wrongType = await accountingTask(child.id, 'REFUND');
      expect(await code(payWith(child.id, wrongType))).toBe(400);
      expect(await t.prisma.payment.count()).toBe(0);
      const p = await ok<{ id: string }>(payWith(child.id, taskId), 201);
      const task = await t.prisma.task.findUniqueOrThrow({ where: { id: taskId } });
      expect(task).toMatchObject({ status: 'DONE', financialOperationRef: p.id });
      // Вторая операция по той же задаче — 409, платёж не создаётся.
      expect(await code(payWith(child.id, taskId))).toBe(409);
      expect(await t.prisma.payment.count()).toBe(1);
      const log = await t.prisma.auditLog.findFirstOrThrow({
        where: { action: 'finance.payment_created', entityId: p.id },
      });
      expect(JSON.stringify(log.diff)).toContain(taskId);
    });

    it('перерасчёт из запроса привязывается к существующей задаче и закрывает её при согласовании', async () => {
      const child = await createChild('Перерасчётова');
      await enroll(child.id, { tariffId: f.t20!, slotIds: both(), start: prev });
      await charges().runAccrual(new Date());
      const service = await t.prisma.childService.findFirstOrThrow({
        where: { childId: child.id },
      });
      const charge = (await chargesOf(child.id)).items.find((c) => c.period === month.slice(0, 7))!;
      const taskId = await accountingTask(child.id, 'VACATION_RECALC');
      const body = {
        kind: 'VACATION',
        childId: child.id,
        serviceId: service.id,
        periodFrom: month,
        periodTo: day,
        basis: 'Отпуск',
        chargeId: charge.id,
      };
      const other = await createChild('Чужаявторая');
      const otherTask = await accountingTask(other.id, 'VACATION_RECALC');
      expect(
        await code(
          as('admin')
            .post('/api/v1/finance/recalculations')
            .send({ ...body, taskId: otherTask, requestKey: key() }),
        ),
      ).toBe(400);
      const r = await ok<RecalcView>(
        as('admin')
          .post('/api/v1/finance/recalculations')
          .send({ ...body, taskId, requestKey: key() }),
        201,
      );
      expect(r.taskId).toBe(taskId);
      // Своей задачи не создано.
      expect(await t.prisma.task.count({ where: { childId: child.id } })).toBe(1);
      // Вторая операция по той же задаче — 409.
      expect(
        await code(
          as('admin')
            .post('/api/v1/finance/recalculations')
            .send({ ...body, periodFrom: day, taskId, requestKey: key() }),
        ),
      ).toBe(409);
      const approved = await ok<RecalcView>(
        as('admin')
          .post(`/api/v1/finance/recalculations/${r.id}/decision`)
          .send({ decision: 'APPROVE', amount: '1000', comment: 'Согласовано' }),
        201,
      );
      const task = await t.prisma.task.findUniqueOrThrow({ where: { id: taskId } });
      expect(task).toMatchObject({ status: 'DONE', financialOperationRef: approved.adjustmentId });
    });
  });
});
