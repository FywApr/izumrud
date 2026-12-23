import {
  PERMISSIONS,
  type PayrollPeriodView,
  type PayrollPayoutRegisterItem,
  type PayrollPayoutResult,
  type PayrollStatementListResponse,
  type PayrollStatementPayouts,
  type PayslipDetail,
  type PayslipListResponse,
} from '@izumrud/shared';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createTestApp,
  createUser,
  login,
  resetDatabase,
  seedCatalog,
  type TestApp,
  createFranchiseOrganization,
} from './support/test-app.js';

/**
 * Выплаты, расчётный лист и выгрузки (B9; ТЗ 2.3.12, 2.3.16, 2.3.17) на реальной PostgreSQL (*_test).
 * Данные синтетические. Месяц PREV рассчитывается и утверждается, затем регистрируются выплаты.
 */
const P = PERMISSIONS;
const now = new Date();
const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
const iso = (d: Date) => d.toISOString().slice(0, 10);
const PREV = iso(prev).slice(0, 7);
const TODAY = iso(now);
const base = '/api/v1/payroll';

const binary = (res: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

describe('Выплаты, расчётный лист и выгрузки (integration)', () => {
  let t: TestApp;
  const tokens: Record<string, string> = {};
  const uid: Record<string, string> = {};
  const f: Record<string, string> = {};
  let seq = 0;
  const http = () => request(t.app.getHttpServer());
  const as = (who: string) => ({
    get: (url: string) => http().get(url).set('Authorization', `Bearer ${tokens[who]}`),
    post: (url: string) => http().post(url).set('Authorization', `Bearer ${tokens[who]}`),
  });
  async function ok<T>(p: PromiseLike<request.Response>, status = 200): Promise<T> {
    const res = await p;
    if (res.status !== status)
      throw new Error(`expected ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body as T;
  }
  const status = async (p: PromiseLike<request.Response>) => (await p).status;
  const conflict = async (p: PromiseLike<request.Response>) => {
    const res = await p;
    return `${res.status}:${(res.body as { code?: string }).code}`;
  };
  const key = () => `po-${Date.now()}-${++seq}`;
  const transition = (who: string, action: string) =>
    as(who).post(`${base}/periods/${PREV}/${action}`).send({ organizationId: f.orgA });
  const stmtOf = async (employeeId: string) =>
    (
      await ok<PayrollStatementListResponse>(
        as('admin').get(
          `${base}/periods/${PREV}/statements?organizationId=${f.orgA}&employeeId=${employeeId}`,
        ),
      )
    ).items[0]!;
  const payout = (who: string, statementId: string, amount: string, extra: object = {}) =>
    as(who)
      .post(`${base}/statements/${statementId}/payouts`)
      .send({ amount, paidOn: TODAY, method: 'Банковский перевод', requestKey: key(), ...extra });
  const reverse = (who: string, statementId: string, payoutId: string, extra: object = {}) =>
    as(who)
      .post(`${base}/statements/${statementId}/payouts/${payoutId}/cancel`)
      .send({ reason: 'ошибочная сумма', requestKey: key(), ...extra });
  const periodView = () =>
    ok<PayrollPeriodView>(as('admin').get(`${base}/periods/${PREV}?organizationId=${f.orgA}`));

  async function chargeAndPay(amount: string, paid: string, last: string) {
    const child = await t.prisma.child.create({
      data: {
        organizationId: f.orgA!,
        lastName: last,
        firstName: 'Тест',
        searchName: `${last} тест`.toLowerCase(),
        birthDate: new Date('2018-05-05T00:00:00Z'),
        status: 'ACTIVE',
      },
    });
    const service = await t.prisma.childService.create({
      data: {
        organizationId: f.orgA!,
        childId: child.id,
        branchId: f.branch!,
        coachId: f.coach!,
        tariffId: f.tariff!,
        category: 'GROUP',
        startDate: prev,
      },
    });
    const condition = await t.prisma.childServiceCondition.create({
      data: {
        serviceId: service.id,
        version: 1,
        kind: 'CREATED',
        validFrom: prev,
        branchId: f.branch!,
        coachId: f.coach!,
        tariffId: f.tariff!,
        priceVersionId: f.pv!,
        tariffSnapshot: {},
        durationMonths: 1,
        basePrice: amount,
        finalPrice: amount,
        parentAmount: amount,
      },
    });
    const charge = await t.prisma.charge.create({
      data: {
        organizationId: f.orgA!,
        branchId: f.branch!,
        childId: child.id,
        serviceId: service.id,
        conditionId: condition.id,
        tariffId: f.tariff!,
        priceVersionId: f.pv!,
        category: 'GROUP',
        kind: 'MONTHLY',
        period: prev,
        accrualDate: prev,
        amount,
        voucherFundingAmount: '0',
        calculation: { mode: 'FULL', from: iso(prev), to: iso(prev), weekdays: [1] },
        sourceKey: `po:${++seq}`,
      },
    });
    const payment = await t.prisma.payment.create({
      data: {
        organizationId: f.orgA!,
        branchId: f.branch!,
        childId: child.id,
        methodId: f.method!,
        amount: paid,
        paidOn: new Date(),
      },
    });
    await t.prisma.paymentAllocation.create({
      data: {
        organizationId: f.orgA!,
        childId: child.id,
        chargeId: charge.id,
        paymentId: payment.id,
        source: 'PAYMENT',
        amount: paid,
        operationId: crypto.randomUUID(),
      },
    });
  }

  /** Расчёт PREV: тренер 30 % от 10000 = 3000; оклад 100000. Возвращает идентификаторы ведомостей. */
  async function calculate() {
    await chargeAndPay('30000', '10000', 'Ахметов');
    await ok(
      as('admin')
        .post(`${base}/periods/${PREV}/runs`)
        .send({ organizationId: f.orgA, requestKey: key() }),
      201,
    );
    f.stFixed = (await stmtOf(f.eFixed!)).id;
    f.stCoach = (await stmtOf(f.eCoach!)).id;
  }
  async function approve() {
    await ok(transition('calc', 'submit'));
    await ok(transition('admin', 'approve'));
  }

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await resetDatabase(t.prisma);
    await seedCatalog(t.prisma, {
      branch_manager: [P.PAYROLL_CALCULATE, P.PAYROLL_APPROVE, P.PAYROLL_EXPORT],
      network_manager: [P.PAYROLL_READ, P.PAYROLL_PAYOUTS_MANAGE, P.PAYROLL_EXPORT],
      administrator: [P.PAYROLL_READ],
      coach: [P.PAYROLL_READ_OWN],
      sales_manager: [P.PAYROLL_READ_OWN],
      renewal_manager: [P.PAYROLL_READ_OWN],
    });
    const orgA = await t.prisma.organization.create({ data: { name: 'Сеть A', type: 'OWN' } });
    const orgB = await createFranchiseOrganization(t.prisma, {
      data: { name: 'Франчайзи B', type: 'FRANCHISE' },
    });
    const branch = await t.prisma.branch.create({
      data: {
        organizationId: orgA.id,
        name: 'Центральный',
        city: 'Алматы',
        timeZone: 'Asia/Almaty',
      },
    });
    const org = (role: Parameters<typeof createUser>[1]['role'], organizationId: string) => ({
      role,
      scopeType: 'ORGANIZATION' as const,
      organizationId,
    });
    const users: [string, Parameters<typeof createUser>[1]][] = [
      ['admin', { email: 'admin@test.local', role: 'system_admin' }],
      ['calc', { email: 'calc@test.local', ...org('branch_manager', orgA.id) }],
      ['payer', { email: 'payer@test.local', ...org('network_manager', orgA.id) }],
      ['reader', { email: 'reader@test.local', ...org('administrator', orgA.id) }],
      ['coach', { email: 'coach@test.local', ...org('coach', orgA.id) }],
      ['fixedU', { email: 'fixed@test.local', ...org('sales_manager', orgA.id) }],
      ['mgrB', { email: 'mgrb@test.local', ...org('network_manager', orgB.id) }],
      ['unlinked', { email: 'unlinked@test.local', ...org('renewal_manager', orgA.id) }],
      ['nobody', { email: 'nobody@test.local' }],
    ];
    for (const [k, params] of users) {
      uid[k] = (await createUser(t.prisma, params)).id;
      tokens[k] = (await login(t.app, params.email)).accessToken;
    }
    const tariff = await t.prisma.tariff.create({
      data: { name: 'Групповой (тест)', category: 'GROUP' },
    });
    const pv = await t.prisma.tariffPriceVersion.create({
      data: {
        tariffId: tariff.id,
        amount: '30000',
        effectiveFrom: new Date('2026-01-01T00:00:00Z'),
        scope: 'NETWORK',
      },
    });
    const method = await t.prisma.paymentMethod.create({
      data: { organizationId: orgA.id, name: 'Наличные' },
    });
    const emp = (last: string, userId: string) =>
      t.prisma.employee.create({
        data: {
          organizationId: orgA.id,
          lastName: last,
          firstName: 'Тест',
          searchName: `${last} тест`.toLowerCase(),
          hiredOn: new Date('2026-01-01T00:00:00Z'),
          userId,
        },
      });
    const eCoach = await emp('Тренеров', uid.coach!);
    const eFixed = await emp('Окладов', uid.fixedU!);
    const coach = await t.prisma.coach.create({
      data: { organizationId: orgA.id, fullName: 'Тренеров Т.', employeeId: eCoach.id },
    });
    await t.prisma.coachBranch.create({
      data: { coachId: coach.id, branchId: branch.id, organizationId: orgA.id },
    });
    for (const [e, payType, baseSalary] of [
      [eCoach.id, 'PERCENT_OF_PAYMENTS', null],
      [eFixed.id, 'FIXED', '100000'],
    ] as const)
      await t.prisma.payrollPayTerm.create({
        data: { organizationId: orgA.id, employeeId: e, payType, baseSalary, validFrom: prev },
      });
    await t.prisma.payrollRateVersion.create({
      data: {
        organizationId: orgA.id,
        employeeId: eCoach.id,
        lessonKind: 'MAIN_GROUPS',
        rateMode: 'PERCENT',
        percentValue: '30',
        validFrom: prev,
      },
    });
    Object.assign(f, {
      orgA: orgA.id,
      orgB: orgB.id,
      branch: branch.id,
      tariff: tariff.id,
      pv: pv.id,
      method: method.id,
      eCoach: eCoach.id,
      eFixed: eFixed.id,
      coach: coach.id,
    });
  });

  it('выплаты только после утверждения; утверждение выплат не создаёт; права и валидация', async () => {
    await calculate();
    // Черновик и «на утверждении» — 409.
    expect(await conflict(payout('payer', f.stFixed!, '100'))).toBe(
      '409:PAYROLL_PAYOUT_NOT_ALLOWED',
    );
    await ok(transition('calc', 'submit'));
    expect(await conflict(payout('payer', f.stFixed!, '100'))).toBe(
      '409:PAYROLL_PAYOUT_NOT_ALLOWED',
    );
    expect((await periodView()).payoutCounts).toBeNull();
    await ok(transition('admin', 'approve'));
    expect(await t.prisma.payrollPayout.count()).toBe(0);
    expect((await periodView()).payoutCounts).toEqual({
      TO_PAY: 2,
      IN_PROGRESS: 0,
      PAID: 0,
      NOT_REQUIRED: 0,
    });
    const list = await ok<PayrollStatementListResponse>(
      as('payer').get(`${base}/periods/${PREV}/statements?organizationId=${f.orgA}`),
    );
    expect(list.items.map((i) => [i.payoutStatus, i.paid, i.remaining]).sort()).toEqual([
      ['TO_PAY', '0.00', '100000.00'],
      ['TO_PAY', '0.00', '3000.00'],
    ]);
    // Фильтр по статусу выплаты.
    const filtered = await ok<PayrollStatementListResponse>(
      as('payer').get(
        `${base}/periods/${PREV}/statements?organizationId=${f.orgA}&payoutStatus=IN_PROGRESS`,
      ),
    );
    expect(filtered.items).toHaveLength(0);

    // Права: без payroll.payouts.manage — 403; чужая организация — 403; нет ведомости — 404.
    for (const who of ['reader', 'calc', 'coach', 'mgrB', 'nobody'])
      expect(await status(payout(who, f.stFixed!, '100'))).toBe(403);
    expect(await status(payout('payer', crypto.randomUUID(), '100'))).toBe(404);
    expect(await status(as('mgrB').get(`${base}/statements/${f.stFixed}/payouts`))).toBe(403);
    expect(await status(as('calc').get(`${base}/statements/${f.stFixed}/payouts`))).toBe(403);
    expect(
      await status(as('calc').get(`${base}/periods/${PREV}/payouts?organizationId=${f.orgA}`)),
    ).toBe(403);

    // Валидация: сумма > 0, два знака, дата не в будущем, способ обязателен.
    const future = iso(new Date(Date.now() + 3 * 24 * 3600 * 1000));
    expect(await status(payout('payer', f.stFixed!, '0'))).toBe(400);
    expect(await status(payout('payer', f.stFixed!, '-5'))).toBe(400);
    expect(await status(payout('payer', f.stFixed!, '1.001'))).toBe(400);
    expect(await status(payout('payer', f.stFixed!, '10', { paidOn: future }))).toBe(400);
    expect(await status(payout('payer', f.stFixed!, '10', { paidOn: '2026-13-01' }))).toBe(400);
    expect(await status(payout('payer', f.stFixed!, '10', { method: '  ' }))).toBe(400);
    expect(await t.prisma.payrollPayout.count()).toBe(0);
  });

  it('частичные выплаты, идемпотентность, Σ ≤ «К выплате» (сервис, конкурентность, триггер БД)', async () => {
    await calculate();
    await approve();
    const k1 = key();
    const first = await ok<PayrollPayoutResult>(
      payout('payer', f.stFixed!, '60000', { requestKey: k1, reference: 'п/п 15' }),
      201,
    );
    expect(first.statement.summary).toEqual({
      status: 'IN_PROGRESS',
      paid: '60000.00',
      remaining: '40000.00',
    });
    expect(first.payout).toMatchObject({
      kind: 'PAYOUT',
      amount: '60000.00',
      reference: 'п/п 15',
      authorId: uid.payer,
    });
    // Повтор того же ключа — 200, новой записи нет; тот же ключ с другими данными — 409.
    const again = await ok<PayrollPayoutResult>(
      payout('payer', f.stFixed!, '60000', { requestKey: k1, reference: 'п/п 15' }),
      200,
    );
    expect(again.reused).toBe(true);
    expect(again.payout.id).toBe(first.payout.id);
    expect(await conflict(payout('payer', f.stFixed!, '1', { requestKey: k1 }))).toBe(
      '409:IDEMPOTENCY_KEY_REUSED',
    );
    expect(await t.prisma.payrollPayout.count()).toBe(1);
    // Превышение остатка — 409.
    expect(await conflict(payout('payer', f.stFixed!, '40000.01'))).toBe(
      '409:PAYROLL_PAYOUT_LIMIT_EXCEEDED',
    );

    // Конкурентные выплаты по 15000 при остатке 40000: проходят ровно две.
    const results = await Promise.all(
      Array.from({ length: 5 }, () => payout('payer', f.stFixed!, '15000')),
    );
    const codes = results.map((r) => r.status).sort();
    expect(codes).toEqual([201, 201, 409, 409, 409]);
    expect(
      results
        .filter((r) => r.status === 409)
        .every((r) => (r.body as { code: string }).code === 'PAYROLL_PAYOUT_LIMIT_EXCEEDED'),
    ).toBe(true);
    const sum = await t.prisma.payrollPayout.aggregate({
      where: { statementId: f.stFixed! },
      _sum: { amount: true },
    });
    expect(sum._sum.amount!.toFixed(2)).toBe('90000.00');
    // Параллельные повторы одного ключа создают одну запись.
    const rk = key();
    const dup = await Promise.all(
      Array.from({ length: 3 }, () => payout('payer', f.stFixed!, '100', { requestKey: rk })),
    );
    expect(dup.every((r) => r.status === 201 || r.status === 200)).toBe(true);
    expect(await t.prisma.payrollPayout.count({ where: { requestKey: rk } })).toBe(1);

    // Триггер БД: превышение, изменение и удаление запрещены даже в обход сервиса.
    const row = await t.prisma.payrollPayout.findFirstOrThrow({ where: { requestKey: k1 } });
    await expect(
      t.prisma.payrollPayout.create({
        data: {
          organizationId: f.orgA!,
          statementId: f.stFixed!,
          amount: '50000',
          paidOn: new Date(),
          method: 'x',
          requestKey: key(),
          authorId: uid.admin!,
        },
      }),
    ).rejects.toThrow();
    await expect(
      t.prisma.payrollPayout.update({ where: { id: row.id }, data: { amount: '1' } }),
    ).rejects.toThrow();
    await expect(t.prisma.payrollPayout.delete({ where: { id: row.id } })).rejects.toThrow();
    // Чужая организация в обход сервиса: составной FK / триггер.
    await expect(
      t.prisma.payrollPayout.create({
        data: {
          organizationId: f.orgB!,
          statementId: f.stFixed!,
          amount: '1',
          paidOn: new Date(),
          method: 'x',
          requestKey: key(),
          authorId: uid.admin!,
        },
      }),
    ).rejects.toThrow();
  });

  it('отмена выплаты отдельной записью; статусы; переход периода в «Выплачено»', async () => {
    await calculate();
    await approve();
    const a = await ok<PayrollPayoutResult>(payout('payer', f.stFixed!, '70000'), 201);
    // Отмена: причина обязательна; права; исходная запись не меняется.
    expect(await status(reverse('payer', f.stFixed!, a.payout.id, { reason: ' ' }))).toBe(400);
    expect(await status(reverse('reader', f.stFixed!, a.payout.id))).toBe(403);
    expect(await status(reverse('payer', f.stCoach!, a.payout.id))).toBe(404);
    const rk = key();
    const r = await ok<PayrollPayoutResult>(
      reverse('payer', f.stFixed!, a.payout.id, { requestKey: rk }),
      201,
    );
    expect(r.payout).toMatchObject({
      kind: 'REVERSAL',
      amount: '-70000.00',
      reversesId: a.payout.id,
      reason: 'ошибочная сумма',
    });
    expect(r.statement.summary).toEqual({ status: 'TO_PAY', paid: '0.00', remaining: '100000.00' });
    expect(r.statement.items.find((i) => i.id === a.payout.id)!.reversed).toBe(true);
    const original = await t.prisma.payrollPayout.findUniqueOrThrow({ where: { id: a.payout.id } });
    expect(original.amount.toFixed(2)).toBe('70000.00');
    // Повтор ключа — 200; повторная отмена — 409; отмена отмены — 404.
    expect(
      (await ok<PayrollPayoutResult>(reverse('payer', f.stFixed!, a.payout.id, { requestKey: rk })))
        .reused,
    ).toBe(true);
    expect(await conflict(reverse('payer', f.stFixed!, a.payout.id))).toBe(
      '409:PAYROLL_PAYOUT_NOT_ALLOWED',
    );
    expect(await status(reverse('payer', f.stFixed!, r.payout.id))).toBe(404);

    // Полная выплата оклада: ведомость «Выплачено», период ещё APPROVED (тренер не выплачен).
    const full = await ok<PayrollPayoutResult>(payout('payer', f.stFixed!, '100000'), 201);
    expect(full.statement.summary.status).toBe('PAID');
    expect(full.periodStatus).toBe('APPROVED');
    const part = await ok<PayrollPayoutResult>(payout('payer', f.stCoach!, '1000'), 201);
    expect(part.statement.summary.status).toBe('IN_PROGRESS');
    expect(part.periodStatus).toBe('APPROVED');
    const last = await ok<PayrollPayoutResult>(payout('payer', f.stCoach!, '2000'), 201);
    expect(last.statement.summary.status).toBe('PAID');
    expect(last.periodStatus).toBe('PAID');
    const pv = await periodView();
    expect(pv.status).toBe('PAID');
    expect(pv.payoutCounts).toEqual({ TO_PAY: 0, IN_PROGRESS: 0, PAID: 2, NOT_REQUIRED: 0 });
    expect(pv.history.at(-1)!.action).toBe('PAID');
    // После закрытия периода новые выплаты и отмены не принимаются.
    expect(await conflict(payout('payer', f.stCoach!, '1'))).toBe('409:PAYROLL_PAYOUT_NOT_ALLOWED');
    expect(await conflict(reverse('payer', f.stCoach!, last.payout.id))).toBe(
      '409:PAYROLL_PAYOUT_NOT_ALLOWED',
    );

    // Реестр выплат периода и сводка ведомости.
    const reg = await ok<PayrollPayoutRegisterItem[]>(
      as('payer').get(`${base}/periods/${PREV}/payouts?organizationId=${f.orgA}`),
    );
    expect(reg).toHaveLength(5);
    expect(reg.filter((x) => x.kind === 'REVERSAL')).toHaveLength(1);
    expect(new Set(reg.map((x) => x.personnelNumber)).size).toBe(2);
    const sp = await ok<PayrollStatementPayouts>(
      as('reader').get(`${base}/statements/${f.stCoach}/payouts`),
    );
    expect(sp.summary).toEqual({ status: 'PAID', paid: '3000.00', remaining: '0.00' });

    // Аудит в той же транзакции: регистрация, отмена, закрытие периода.
    const actions = (
      await t.prisma.auditLog.findMany({ where: { action: { startsWith: 'payroll.' } } })
    ).map((x) => x.action);
    expect(actions.filter((x) => x === 'payroll.payout_registered')).toHaveLength(4);
    expect(actions).toEqual(
      expect.arrayContaining(['payroll.payout_reversed', 'payroll.period_paid']),
    );
  });

  it('расчётный лист: только свой, только после утверждения; чужой — 404; PDF без шаблона — 409', async () => {
    await calculate();
    // Разовые доплата и удержание у сотрудника с окладом (итоги «бонусы/удержания» считает сервер).
    for (const [kind, amount] of [
      ['BONUS', '5000.50'],
      ['DEDUCTION', '1000'],
    ])
      await ok(
        as('admin').post(`${base}/one-off-items`).send({
          organizationId: f.orgA,
          employeeId: f.eFixed,
          month: PREV,
          kind,
          amount,
          reason: 'тест',
          requestKey: key(),
        }),
        201,
      );
    await ok(
      as('admin')
        .post(`${base}/periods/${PREV}/runs`)
        .send({ organizationId: f.orgA, requestKey: key() }),
      201,
    );
    f.stFixed = (await stmtOf(f.eFixed!)).id;
    f.stCoach = (await stmtOf(f.eCoach!)).id;
    // До утверждения листов нет; связь с сотрудником есть.
    expect(await ok<PayslipListResponse>(as('coach').get(`${base}/me/payslips`))).toEqual({
      linked: true,
      items: [],
    });
    // Учётная запись без карточки сотрудника: linked = false.
    expect(await ok<PayslipListResponse>(as('unlinked').get(`${base}/me/payslips`))).toEqual({
      linked: false,
      items: [],
    });
    expect(await status(as('coach').get(`${base}/me/payslips/${f.stCoach}`))).toBe(404);
    await approve();
    await ok(
      as('admin').post(`${base}/statements/${f.stCoach}/comments`).send({ text: 'проверено' }),
      201,
    );
    await ok(payout('payer', f.stCoach!, '1000'), 201);

    const mineRes = await ok<PayslipListResponse>(as('coach').get(`${base}/me/payslips`));
    expect(mineRes.linked).toBe(true);
    const mine = mineRes.items;
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({
      id: f.stCoach,
      month: PREV,
      accrued: '3000.00',
      net: '3000.00',
      paid: '1000.00',
      remaining: '2000.00',
      payoutStatus: 'IN_PROGRESS',
      periodStatus: 'APPROVED',
    });
    const d = await ok<PayslipDetail>(as('coach').get(`${base}/me/payslips/${f.stCoach}`));
    expect(d.comments.map((c) => c.text)).toEqual(['проверено']);
    expect(d.comments[0]!.authorName).toBeTruthy();
    expect(d.coach).toMatchObject({
      expectedIfAllPaid: '9000.00',
      actualBasis: '10000.00',
      debtShortfall: '6000.00',
      lessons: [],
      substitutions: [],
    });
    expect(d.coach!.children).toEqual([
      { childName: 'Ахметов Тест', attributedAmount: '10000.00', earnedAmount: '3000.00' },
    ]);
    expect(d.payouts).toEqual([
      {
        kind: 'PAYOUT',
        amount: '1000.00',
        paidOn: TODAY,
        method: 'Банковский перевод',
        reversed: false,
      },
    ]);
    expect(d.history.map((h) => h.action)).toEqual(['SUBMITTED', 'APPROVED']);
    // Сотрудник с окладом: без блока тренера; видит только свой лист.
    const fixed = await ok<PayslipDetail>(as('fixedU').get(`${base}/me/payslips/${f.stFixed}`));
    expect(fixed.coach).toBeNull();
    expect([fixed.accrued, fixed.bonuses, fixed.deductions, fixed.net]).toEqual([
      '104000.50',
      '5000.50',
      '1000.00',
      '104000.50',
    ]);
    expect([d.bonuses, d.deductions]).toEqual(['0.00', '0.00']);
    expect(await status(as('coach').get(`${base}/me/payslips/${f.stFixed}`))).toBe(404);
    expect(await status(as('fixedU').get(`${base}/me/payslips/${f.stCoach}`))).toBe(404);
    expect(await status(as('coach').get(`${base}/me/payslips/${crypto.randomUUID()}`))).toBe(404);
    expect(await status(as('coach').get(`${base}/me/payslips/${f.stFixed}/pdf`))).toBe(404);
    // Без payroll.read.own — 403; руководительский PDF — только с payroll.read своей организации.
    expect(await status(as('reader').get(`${base}/me/payslips`))).toBe(403);
    expect(await status(as('coach').get(`${base}/statements/${f.stFixed}/payslip/pdf`))).toBe(403);
    expect(await status(as('mgrB').get(`${base}/statements/${f.stFixed}/payslip/pdf`))).toBe(403);

    // PDF: шаблона PAYSLIP нет — 409 «Шаблон не загружен».
    const noTpl = await as('coach').get(`${base}/me/payslips/${f.stCoach}/pdf`);
    expect(noTpl.status).toBe(409);
    expect((noTpl.body as { code: string }).code).toBe('TEMPLATE_NOT_UPLOADED');
    expect(JSON.stringify(noTpl.body)).toContain('Шаблон не загружен');
    expect(await status(as('reader').get(`${base}/statements/${f.stCoach}/payslip/pdf`))).toBe(409);
    // С действующим шаблоном — PDF; общий генератор документов этот тип не формирует.
    const tpl = await t.prisma.documentTemplate.create({
      data: { organizationId: f.orgA!, type: 'PAYSLIP', name: 'Расчётный лист (тест)' },
    });
    await t.prisma.documentTemplateVersion.create({
      data: {
        templateId: tpl.id,
        version: 1,
        content:
          'Расчётный лист {{payslip.period}}\n{{payslip.employee}}\nК выплате: {{payslip.net}}\n{{payslip.lines}}\n{{payslip.coach}}\n{{payslip.comment}}',
      },
    });
    const pdf = await as('coach')
      .get(`${base}/me/payslips/${f.stCoach}/pdf`)
      .buffer(true)
      .parse(binary);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
    expect(pdf.headers['cache-control']).toContain('no-store');
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    const mgr = await as('reader')
      .get(`${base}/statements/${f.stCoach}/payslip/pdf`)
      .buffer(true)
      .parse(binary);
    expect(mgr.status).toBe(200);
    expect(await t.prisma.auditLog.count({ where: { action: 'payroll.payslip_pdf' } })).toBe(2);
    // Аудит PDF не содержит сумм.
    const audit = await t.prisma.auditLog.findFirstOrThrow({
      where: { action: 'payroll.payslip_pdf' },
    });
    expect(Object.keys(audit.diff as object).sort()).toEqual([
      'month',
      'templateId',
      'templateVersion',
    ]);
  });

  it('список ведомостей: группы, долг учеников, по видам занятий, KPI (ТЗ 2.3.16); скрытие сумм', async () => {
    // Группы тренера: история назначений B6 за месяц; группа без истории — по текущему тренеру.
    const direction = await t.prisma.direction.create({ data: { name: 'Гимнастика (тест)' } });
    const hall = await t.prisma.hall.create({
      data: { organizationId: f.orgA!, branchId: f.branch!, name: 'Зал' },
    });
    const mkGroup = (name: string) =>
      t.prisma.group.create({
        data: {
          organizationId: f.orgA!,
          branchId: f.branch!,
          name,
          directionId: direction.id,
          level: 'BEGINNER',
          coachId: f.coach!,
          hallId: hall.id,
        },
      });
    const gNow = await mkGroup('Бета');
    const gNoHistory = await mkGroup('Альфа');
    const gOld = await mkGroup('Старая');
    await t.prisma.groupCoachAssignment.create({
      data: {
        organizationId: f.orgA!,
        groupId: gNow.id,
        coachId: f.coach!,
        validFrom: prev,
        source: 'CREATED',
      },
    });
    const before = new Date(Date.UTC(prev.getUTCFullYear(), prev.getUTCMonth() - 2, 1));
    const beforeEnd = new Date(Date.UTC(prev.getUTCFullYear(), prev.getUTCMonth(), 0));
    await t.prisma.groupCoachAssignment.create({
      data: {
        organizationId: f.orgA!,
        groupId: gOld.id,
        coachId: f.coach!,
        validFrom: before,
        validTo: beforeEnd,
        source: 'CREATED',
      },
    });
    // Сотрудник «Сдельная (KPI)» с шаблоном мотивации.
    const eKpi = await t.prisma.employee.create({
      data: {
        organizationId: f.orgA!,
        lastName: 'Кипиаев',
        firstName: 'Тест',
        searchName: 'кипиаев тест',
        hiredOn: new Date('2026-01-01T00:00:00Z'),
      },
    });
    const tpl = await ok<{ id: string }>(
      as('admin')
        .post(`${base}/motivation-templates`)
        .send({
          organizationId: f.orgA,
          name: 'Администратор (тест)',
          validFrom: PREV,
          baseSalary: '150000',
          kpi: [
            { kpi: 'RETENTION', enabled: true, plan: '95', weightPercent: '30', fund: '50000' },
            { kpi: 'RENEWAL', enabled: true, plan: '80', weightPercent: '30', fund: '50000' },
            {
              kpi: 'TIMELY_PAYMENT',
              enabled: true,
              plan: '100',
              weightPercent: '40',
              fund: '50000',
            },
          ],
        }),
      201,
    );
    await ok(
      as('admin')
        .post(`${base}/pay-terms/${eKpi.id}`)
        .send({ payType: 'PIECE_KPI', validFrom: PREV, motivationTemplateId: tpl.id }),
      201,
    );
    // Второй ребёнок тренера не оплатил: долг 20000 + 30000.
    await calculate();
    await chargeAndPay('30000', '0.01', 'Должников');

    const list = (who: string) =>
      ok<PayrollStatementListResponse>(
        as(who).get(`${base}/periods/${PREV}/statements?organizationId=${f.orgA}`),
      );
    // Повторный расчёт с учётом второго начисления (данные изменились — новый запуск).
    await ok(
      as('admin')
        .post(`${base}/periods/${PREV}/runs`)
        .send({ organizationId: f.orgA, requestKey: key() }),
      201,
    );
    const full = await list('payer');
    const byEmp = (id: string) => full.items.find((i) => i.employeeId === id)!;
    const coach = byEmp(f.eCoach!);
    expect(coach.groups!.map((g) => g.name)).toEqual(['Альфа', 'Бета']);
    expect(coach.groups!.map((g) => g.id).sort()).toEqual([gNoHistory.id, gNow.id].sort());
    // Долг = (30000 − 10000) + (30000 − 0.01) — суммы родителей до ставки.
    expect(coach.studentDebt).toBe('49999.99');
    expect(coach.byLessonKind).toEqual([{ kind: 'MAIN_GROUPS', amount: '3000.00' }]);
    expect(coach.kpi).toBeNull();
    const fixed = byEmp(f.eFixed!);
    expect([fixed.groups, fixed.studentDebt, fixed.byLessonKind, fixed.kpi]).toEqual([
      null,
      null,
      null,
      null,
    ]);
    const kpi = byEmp(eKpi.id);
    expect(kpi.groups).toBeNull();
    expect(kpi.studentDebt).toBeNull();
    expect(kpi.kpi!.map((k) => [k.kind, k.plan])).toEqual([
      ['RETENTION', '95.0000'],
      ['RENEWAL', '80.0000'],
      ['TIMELY_PAYMENT', '100.0000'],
    ]);
    expect(kpi.kpi!.every((k) => typeof k.status === 'string' && k.amount !== null)).toBe(true);

    // Без payroll.read: группы и план/факт видны, суммы — нет.
    const hidden = await list('calc');
    const hc = hidden.items.find((i) => i.employeeId === f.eCoach)!;
    expect(hc.groups).toHaveLength(2);
    expect(hc.studentDebt).toBeNull();
    expect(hc.byLessonKind).toBeNull();
    const hk = hidden.items.find((i) => i.employeeId === eKpi.id)!;
    expect(hk.kpi!.every((k) => k.amount === null && k.plan !== null)).toBe(true);
  });

  it('Excel: фильтры, область и скрытие сумм без payroll.read; реестр выплат', async () => {
    await calculate();
    await approve();
    await ok(payout('payer', f.stFixed!, '100000', { reference: '=HYPERLINK("x")' }), 201);
    const xlsx = (who: string, q: string) =>
      as(who)
        .get(`${base}/periods/${PREV}/export?organizationId=${f.orgA}&${q}`)
        .buffer(true)
        .parse(binary);
    const sheet = async (res: request.Response) => {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(new Uint8Array(res.body as Buffer).buffer);
      const ws = wb.worksheets[0]!;
      const rows: unknown[][] = [];
      ws.eachRow((r) => rows.push((r.values as unknown[]).slice(1)));
      return rows;
    };

    // Без payroll.export — 403; чужая организация — 403; без прав модуля — 403.
    expect((await xlsx('reader', 'kind=statements')).status).toBe(403);
    expect((await xlsx('mgrB', 'kind=statements')).status).toBe(403);
    expect((await xlsx('nobody', 'kind=statements')).status).toBe(403);
    expect((await xlsx('payer', 'kind=unknown')).status).toBe(400);

    // С суммами (payroll.read).
    const full = await xlsx('payer', 'kind=statements');
    expect(full.status).toBe(200);
    expect(full.headers['content-type']).toContain('spreadsheetml');
    expect(full.headers['content-disposition']).toContain(`payroll-statements-${PREV}.xlsx`);
    const rows = await sheet(full);
    const header = rows.find((r) => r[0] === 'Сотрудник')!;
    expect(header).toEqual(expect.arrayContaining(['Начислено', 'К выплате', 'Выплачено']));
    const fixedRow = rows.find((r) => String(r[0]).startsWith('Окладов'))!;
    expect(fixedRow).toEqual(expect.arrayContaining([100000, 'Выплачено']));
    expect(rows.filter((r) => /^(Окладов|Тренеров)/.test(String(r[0])))).toHaveLength(2);

    // Фильтры экрана применяются к выгрузке.
    const one = await sheet(await xlsx('payer', `kind=statements&employeeId=${f.eCoach}`));
    expect(one.filter((r) => /^(Окладов|Тренеров)/.test(String(r[0])))).toHaveLength(1);
    const paidOnly = await sheet(await xlsx('payer', 'kind=statements&payoutStatus=PAID'));
    const names = paidOnly.filter((r) => /^(Окладов|Тренеров)/.test(String(r[0])));
    expect(names.map((r) => String(r[0]).split(' ')[0])).toEqual(['Окладов']);

    // Без payroll.read: суммы не выгружаются; реестр выплат — 403.
    const hidden = await sheet(await xlsx('calc', 'kind=statements'));
    const hHeader = hidden.find((r) => r[0] === 'Сотрудник')!;
    expect(hHeader).not.toContain('Начислено');
    expect(hHeader).not.toContain('К выплате');
    expect(JSON.stringify(hidden)).not.toContain('100000');
    expect((await xlsx('calc', 'kind=payouts')).status).toBe(403);

    // Реестр выплат; значения, похожие на формулы, экранируются.
    const reg = await xlsx('payer', 'kind=payouts');
    expect(reg.headers['content-disposition']).toContain(`payroll-payouts-${PREV}.xlsx`);
    const regRows = await sheet(reg);
    const op = regRows.find((r) => r[2] === 'Выплата')!;
    expect(op).toEqual(expect.arrayContaining([100000, '\'=HYPERLINK("x")']));
    const exported = await t.prisma.auditLog.findMany({ where: { action: 'payroll.exported' } });
    expect(exported.length).toBeGreaterThanOrEqual(5);
  });
});
