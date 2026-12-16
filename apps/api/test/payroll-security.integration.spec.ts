import {
  PERMISSIONS,
  type PayrollPeriodView,
  type PayrollPayoutResult,
  type PayrollStatementDetail,
  type PayrollStatementListResponse,
  type PayrollWarning,
  type PayslipListResponse,
} from '@izumrud/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createTestApp,
  createUser,
  login,
  resetDatabase,
  seedCatalog,
  type TestApp,
} from './support/test-app.js';

/**
 * Исправления security review по зарплате (M1, M3, L1, L2, L6) на реальной PostgreSQL (*_test).
 * Данные синтетические. Месяц PREV: тренер 30 % от оплат, оклады у остальных.
 */
const P = PERMISSIONS;
const now = new Date();
const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
const iso = (d: Date) => d.toISOString().slice(0, 10);
const PREV = iso(prev).slice(0, 7);
const TODAY = iso(now);
const base = '/api/v1/payroll';

describe('Зарплата: разделение обязанностей и утечки сумм (integration)', () => {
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
  const coded = async (p: PromiseLike<request.Response>) => {
    const res = await p;
    return `${res.status}:${(res.body as { code?: string }).code}`;
  };
  const key = () => `sec-${Date.now()}-${++seq}`;
  const transition = (who: string, action: string) =>
    as(who).post(`${base}/periods/${PREV}/${action}`).send({ organizationId: f.orgA });
  const runCalc = () =>
    as('admin')
      .post(`${base}/periods/${PREV}/runs`)
      .send({ organizationId: f.orgA, requestKey: key() });
  const stmtOf = async (employeeId: string) =>
    (
      await ok<PayrollStatementListResponse>(
        as('admin').get(
          `${base}/periods/${PREV}/statements?organizationId=${f.orgA}&employeeId=${employeeId}`,
        ),
      )
    ).items[0]!;
  const oneOff = (who: string, employeeId: string) =>
    as(who).post(`${base}/one-off-items`).send({
      organizationId: f.orgA,
      employeeId,
      month: PREV,
      kind: 'BONUS',
      amount: '1000',
      reason: 'премия (тест)',
      requestKey: key(),
    });
  const payout = (who: string, statementId: string, amount: string) =>
    as(who)
      .post(`${base}/statements/${statementId}/payouts`)
      .send({ amount, paidOn: TODAY, method: 'Банковский перевод', requestKey: key() });
  const reverse = (who: string, statementId: string, payoutId: string) =>
    as(who)
      .post(`${base}/statements/${statementId}/payouts/${payoutId}/cancel`)
      .send({ reason: 'ошибка', requestKey: key() });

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
        sourceKey: `sec:${++seq}`,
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

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await resetDatabase(t.prisma);
    await seedCatalog(t.prisma, {
      // Рассчитывает и утверждает, но сумм не видит (нет payroll.read).
      branch_manager: [P.PAYROLL_CALCULATE, P.PAYROLL_APPROVE],
      // Бухгалтер: суммы, разовые/корректировки, выплаты, утверждение.
      network_manager: [
        P.PAYROLL_READ,
        P.PAYROLL_CALCULATE,
        P.PAYROLL_APPROVE,
        P.PAYROLL_CORRECTIONS_MANAGE,
        P.PAYROLL_PAYOUTS_MANAGE,
      ],
      coach: [P.PAYROLL_READ_OWN],
    });
    const orgA = await t.prisma.organization.create({ data: { name: 'Сеть A', type: 'OWN' } });
    const branch = await t.prisma.branch.create({
      data: { organizationId: orgA.id, name: 'Центральный', timeZone: 'Asia/Almaty' },
    });
    const branch2 = await t.prisma.branch.create({
      data: { organizationId: orgA.id, name: 'Северный', timeZone: 'Asia/Almaty' },
    });
    const org = (role: Parameters<typeof createUser>[1]['role']) => ({
      role,
      scopeType: 'ORGANIZATION' as const,
      organizationId: orgA.id,
    });
    const br = (branchId: string) => ({
      role: 'coach' as const,
      scopeType: 'BRANCH' as const,
      organizationId: orgA.id,
      branchId,
    });
    const users: [string, Parameters<typeof createUser>[1]][] = [
      ['admin', { email: 'admin@sec.test', role: 'system_admin' }],
      ['calc', { email: 'calc@sec.test', ...org('branch_manager') }],
      ['acc', { email: 'acc@sec.test', ...org('network_manager') }],
      ['acc2', { email: 'acc2@sec.test', ...org('network_manager') }],
      ['coach', { email: 'coach@sec.test', ...org('coach') }],
      ['brOwn', { email: 'brown@sec.test', ...br(branch.id) }],
      ['brOther', { email: 'brother@sec.test', ...br(branch2.id) }],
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
    const position = await t.prisma.position.create({
      data: { organizationId: orgA.id, name: 'Специалист' },
    });
    const emp = async (last: string, userId: string, branchId: string) => {
      const e = await t.prisma.employee.create({
        data: {
          organizationId: orgA.id,
          lastName: last,
          firstName: 'Тест',
          searchName: `${last} тест`.toLowerCase(),
          hiredOn: new Date('2026-01-01T00:00:00Z'),
          userId,
        },
      });
      await t.prisma.employeeAssignment.create({
        data: {
          organizationId: orgA.id,
          employeeId: e.id,
          branchId,
          positionId: position.id,
          validFrom: new Date('2026-01-01T00:00:00Z'),
        },
      });
      return e;
    };
    const eCoach = await emp('Тренеров', uid.coach!, branch.id);
    const eAcc = await emp('Бухгалтерова', uid.acc!, branch.id);
    const eBrOwn = await emp('Филиалов', uid.brOwn!, branch.id);
    const eBrOther = await emp('Чужефилиалов', uid.brOther!, branch.id);
    const coach = await t.prisma.coach.create({
      data: { organizationId: orgA.id, fullName: 'Тренеров Т.', employeeId: eCoach.id },
    });
    await t.prisma.coachBranch.create({
      data: { coachId: coach.id, branchId: branch.id, organizationId: orgA.id },
    });
    await t.prisma.payrollPayTerm.create({
      data: {
        organizationId: orgA.id,
        employeeId: eCoach.id,
        payType: 'PERCENT_OF_PAYMENTS',
        validFrom: prev,
      },
    });
    for (const e of [eAcc, eBrOwn, eBrOther])
      await t.prisma.payrollPayTerm.create({
        data: {
          organizationId: orgA.id,
          employeeId: e.id,
          payType: 'FIXED',
          baseSalary: '100000',
          validFrom: prev,
        },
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
      branch: branch.id,
      tariff: tariff.id,
      pv: pv.id,
      method: method.id,
      coach: coach.id,
      eCoach: eCoach.id,
      eAcc: eAcc.id,
      eBrOwn: eBrOwn.id,
      eBrOther: eBrOther.id,
    });
  });

  async function calculatedAndApproved() {
    await chargeAndPay('30000', '10000', 'Ахметов');
    await ok(runCalc(), 201);
    await ok(transition('calc', 'submit'));
    await ok(transition('admin', 'approve'));
  }

  it('M1: разовые и корректировки по собственной карточке — 403 PAYROLL_SELF_ACTION_FORBIDDEN; по чужой — разрешены', async () => {
    await chargeAndPay('30000', '10000', 'Ахметов');
    // Разовая премия себе — 403, без записи и аудита.
    expect(await coded(oneOff('acc', f.eAcc!))).toBe('403:PAYROLL_SELF_ACTION_FORBIDDEN');
    expect(await t.prisma.payrollOneOffItem.count()).toBe(0);
    // Коллеге — можно; коллега не может отменить разовую по себе.
    const own = await ok<{ id: string }>(oneOff('acc2', f.eAcc!), 201);
    expect(
      await coded(
        as('acc').post(`${base}/one-off-items/${own.id}/cancel`).send({ reason: 'отмена' }),
      ),
    ).toBe('403:PAYROLL_SELF_ACTION_FORBIDDEN');
    await ok(oneOff('acc', f.eCoach!), 201);

    await ok(runCalc(), 201);
    const stAcc = await stmtOf(f.eAcc!);
    const stCoach = await stmtOf(f.eCoach!);
    const salaryKey = (
      await ok<PayrollStatementDetail>(as('acc').get(`${base}/statements/${stAcc.id}`))
    ).lines.find((l) => l.block === 'SALARY')!.lineKey;
    const correction = (who: string, id: string, lineKey: string) =>
      as(who)
        .post(`${base}/statements/${id}/corrections`)
        .send({ lineKey, newAmount: '150000', reason: 'тест', requestKey: key() });
    expect(await coded(correction('acc', stAcc.id, salaryKey))).toBe(
      '403:PAYROLL_SELF_ACTION_FORBIDDEN',
    );
    expect(await t.prisma.payrollAdjustment.count()).toBe(0);
    const coachKey = (
      await ok<PayrollStatementDetail>(as('acc').get(`${base}/statements/${stCoach.id}`))
    ).lines.find((l) => l.block !== 'CORRECTION' && l.amount !== null)!.lineKey;
    await ok(correction('acc', stCoach.id, coachKey), 201);
    expect(await t.prisma.auditLog.count({ where: { action: 'payroll.correction_created' } })).toBe(
      1,
    );
  });

  it('M1: выплата и отмена выплаты по собственной ведомости — 403; по чужой — разрешены', async () => {
    await calculatedAndApproved();
    const stAcc = await stmtOf(f.eAcc!);
    const stCoach = await stmtOf(f.eCoach!);
    expect(await coded(payout('acc', stAcc.id, '1000'))).toBe('403:PAYROLL_SELF_ACTION_FORBIDDEN');
    expect(await t.prisma.payrollPayout.count()).toBe(0);
    // Коллега выплачивает бухгалтеру; бухгалтер не может отменить выплату себе.
    const paid = await ok<PayrollPayoutResult>(payout('acc2', stAcc.id, '1000'), 201);
    expect(await coded(reverse('acc', stAcc.id, paid.payout.id))).toBe(
      '403:PAYROLL_SELF_ACTION_FORBIDDEN',
    );
    const other = await ok<PayrollPayoutResult>(payout('acc', stCoach.id, '500'), 201);
    await ok(reverse('acc', stCoach.id, other.payout.id), 201);
    expect(await t.prisma.payrollPayout.count()).toBe(3);
  });

  it('L6: утверждает не передавший период (PAYROLL_SELF_APPROVAL_FORBIDDEN); период со своей ведомостью — PAYROLL_SELF_ACTION_FORBIDDEN', async () => {
    await chargeAndPay('30000', '10000', 'Ахметов');
    await ok(runCalc(), 201);
    await ok(transition('calc', 'submit'));
    expect(await coded(transition('calc', 'approve'))).toBe('403:PAYROLL_SELF_APPROVAL_FORBIDDEN');
    expect(await coded(transition('acc', 'approve'))).toBe('403:PAYROLL_SELF_ACTION_FORBIDDEN');
    const period = await t.prisma.payrollPeriod.findFirstOrThrow();
    expect(period.status).toBe('ON_APPROVAL');
    expect(await t.prisma.auditLog.count({ where: { action: 'payroll.period_approved' } })).toBe(0);
    const view = await ok<PayrollPeriodView>(transition('admin', 'approve'));
    expect(view.status).toBe('APPROVED');
  });

  it('M3: суммы в предупреждениях расчёта видны только с payroll.read (предпросмотр, запуск, обзор периода, старые запуски)', async () => {
    await chargeAndPay('30000', '10000', 'Ахметов');
    await ok(runCalc(), 201);
    const stCoach = await stmtOf(f.eCoach!);
    const line = (
      await ok<PayrollStatementDetail>(as('acc').get(`${base}/statements/${stCoach.id}`))
    ).lines.find((l) => l.block !== 'CORRECTION' && l.amount === '3000.00')!;
    await ok(
      as('acc').post(`${base}/statements/${stCoach.id}/corrections`).send({
        lineKey: line.lineKey,
        newAmount: '3500',
        reason: 'тест',
        requestKey: key(),
      }),
      201,
    );
    // Строка меняется после корректировки → CORRECTION_STALE.
    await chargeAndPay('30000', '10000', 'Бекова');
    const stale = (ws: PayrollWarning[]) => ws.find((w) => w.code === 'CORRECTION_STALE')!;
    const amountsRe = /\d+\.\d{2}/;

    const previewOf = (who: string) =>
      ok<{ warnings: PayrollWarning[]; totals: unknown }>(
        as(who).post(`${base}/periods/${PREV}/preview`).send({ organizationId: f.orgA }),
      );
    const full = stale((await previewOf('acc')).warnings);
    expect(full.params).toEqual({
      lineKey: line.lineKey,
      oldValue: '3000.00',
      newValue: '6000.00',
    });
    expect(full.message).not.toMatch(amountsRe);
    const masked = await previewOf('calc');
    expect(masked.totals).toBeNull();
    expect(stale(masked.warnings).params).toEqual({ lineKey: line.lineKey });
    expect(JSON.stringify(masked.warnings)).not.toMatch(/3000|6000|3500/);

    // Запуск и обзор периода пользователем без payroll.read.
    const run = await ok<{ id: string; warnings: PayrollWarning[] }>(
      as('calc')
        .post(`${base}/periods/${PREV}/runs`)
        .send({ organizationId: f.orgA, requestKey: key() }),
      201,
    );
    expect(stale(run.warnings).params).toEqual({ lineKey: line.lineKey });
    const viewOf = (who: string) =>
      ok<PayrollPeriodView>(as(who).get(`${base}/periods/${PREV}?organizationId=${f.orgA}`));
    expect(JSON.stringify((await viewOf('calc')).currentRun!.warnings)).not.toMatch(/3000|6000/);
    expect(stale((await viewOf('acc')).currentRun!.warnings).params?.newValue).toBe('6000.00');

    expect(stale((await viewOf('acc')).currentRun!.warnings).message).not.toMatch(amountsRe);
    // Тексты запусков, сохранённых до исправления (с суммами), маскируются — periods.service.spec.ts.
  });

  it('L1: своя ведомость по payroll.read.own — безопасная проекция (без basisItems, снимка, корректировок, авторов)', async () => {
    await chargeAndPay('30000', '10000', 'Ахметов');
    await ok(oneOff('acc', f.eCoach!), 201);
    await ok(runCalc(), 201);
    const stCoach = await stmtOf(f.eCoach!);
    const coachKey = (
      await ok<PayrollStatementDetail>(as('acc').get(`${base}/statements/${stCoach.id}`))
    ).lines.find((l) => l.block !== 'CORRECTION' && l.amount !== null)!.lineKey;
    await ok(
      as('acc').post(`${base}/statements/${stCoach.id}/corrections`).send({
        lineKey: coachKey,
        newAmount: '3500',
        reason: 'внутреннее основание',
        requestKey: key(),
      }),
      201,
    );
    await ok(runCalc(), 201);
    await ok(
      as('acc')
        .post(`${base}/statements/${(await stmtOf(f.eCoach!)).id}/comments`)
        .send({ text: 'Хорошая работа' }),
      201,
    );
    await ok(transition('calc', 'submit'));
    await ok(transition('admin', 'approve'));
    const id = (await stmtOf(f.eCoach!)).id;

    const managed = await ok<PayrollStatementDetail>(as('acc').get(`${base}/statements/${id}`));
    expect(managed.projection).toBe('FULL');
    expect(managed.lines.some((l) => l.basisItems.length > 0)).toBe(true);
    expect(managed.corrections.length + managed.oneOffItems.length).toBeGreaterThan(0);

    const mine = await ok<PayrollStatementDetail>(as('coach').get(`${base}/statements/${id}`));
    expect(mine.projection).toBe('OWN');
    expect(mine.net).toBe(managed.net);
    expect(mine.lines.map((l) => [l.lineKey, l.amount])).toEqual(
      managed.lines.map((l) => [l.lineKey, l.amount]),
    );
    expect(mine.lines.every((l) => l.basisItems.length === 0 && l.note === null)).toBe(true);
    expect(mine.snapshot).toEqual({});
    expect(mine.corrections).toEqual([]);
    expect(mine.oneOffItems).toEqual([]);
    expect(mine.comments).toHaveLength(1);
    expect(mine.comments[0]).toMatchObject({ text: 'Хорошая работа', authorId: '' });
    const body = JSON.stringify(mine);
    expect(body).not.toContain(uid.acc!);
    expect(body).not.toContain('внутреннее основание');
    expect(body).not.toContain('премия (тест)');
    const allowed = new Set([
      'kpi',
      'plan',
      'fact',
      'weightPercent',
      'fund',
      'achievement',
      'baseSalary',
      'attributed',
      'items',
      'base',
      'payments',
      'refunds',
      'perChild',
      'children',
      'payer',
      'lessonDate',
      'referenceAmount',
    ]);
    for (const l of mine.lines) for (const k of Object.keys(l.basis)) expect(allowed).toContain(k);
  });

  it('L2: payroll.read.own, выданное на филиал назначения сотрудника, открывает свои ведомости; на чужой филиал — нет', async () => {
    await calculatedAndApproved();
    const stOwn = await stmtOf(f.eBrOwn!);
    const stOther = await stmtOf(f.eBrOther!);

    const mineList = await ok<{ id: string }[]>(as('brOwn').get(`${base}/me/statements`));
    expect(mineList.map((s) => s.id)).toEqual([stOwn.id]);
    const slips = await ok<PayslipListResponse>(as('brOwn').get(`${base}/me/payslips`));
    expect(slips.linked).toBe(true);
    expect(slips.items.map((s) => s.id)).toEqual([stOwn.id]);
    await ok(as('brOwn').get(`${base}/me/payslips/${stOwn.id}`));
    expect(
      (await ok<PayrollStatementDetail>(as('brOwn').get(`${base}/statements/${stOwn.id}`)))
        .projection,
    ).toBe('OWN');
    // Чужая ведомость в том же филиале — 404 (существование не раскрывается).
    expect((await as('brOwn').get(`${base}/statements/${stOther.id}`)).status).toBe(404);

    // Право на филиал, где сотрудник не назначен, своих ведомостей не открывает.
    expect(await ok<unknown[]>(as('brOther').get(`${base}/me/statements`))).toEqual([]);
    expect((await ok<PayslipListResponse>(as('brOther').get(`${base}/me/payslips`))).linked).toBe(
      false,
    );
    expect((await as('brOther').get(`${base}/statements/${stOther.id}`)).status).toBe(404);
  });
});
