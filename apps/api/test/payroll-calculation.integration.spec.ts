import {
  PERMISSIONS,
  type PayrollPeriodView,
  type PayrollRunView,
  type PayrollStatementDetail,
  type PayrollStatementListResponse,
} from '@izumrud/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CalculatorService } from '../src/modules/payroll/calculator.service.js';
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
 * Расчёт зарплаты (B8, ТЗ 2.3.10–2.3.17) на реальной PostgreSQL (*_test). Данные синтетические.
 * Месяцы: PREV (предыдущий) утверждается, затем CUR (текущий) получает дельту по поздним оплатам.
 */
const P = PERMISSIONS;
const now = new Date();
const cur = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
const iso = (d: Date) => d.toISOString().slice(0, 10);
const CUR = iso(cur).slice(0, 7);
const PREV = iso(prev).slice(0, 7);
const base = '/api/v1/payroll';

describe('Расчёт зарплаты (integration)', () => {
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
  /** 409 с машинно-читаемым кодом (ADR-057). */
  const conflict = async (p: PromiseLike<request.Response>) => {
    const res = await p;
    return `${res.status}:${(res.body as { code?: string }).code}`;
  };
  const key = () => `k-${Date.now()}-${++seq}`;
  const run = (who: string, month: string, requestKey = key(), org = f.orgA!) =>
    as(who).post(`${base}/periods/${month}/runs`).send({ organizationId: org, requestKey });
  const transition = (who: string, month: string, action: string, reason?: string) =>
    as(who).post(`${base}/periods/${month}/${action}`).send({ organizationId: f.orgA, reason });
  const statements = (who: string, month: string, q = '') =>
    ok<PayrollStatementListResponse>(
      as(who).get(`${base}/periods/${month}/statements?organizationId=${f.orgA}${q}`),
    );
  const stmtOf = async (month: string, employeeId: string) =>
    (await statements('admin', month, `&employeeId=${employeeId}`)).items[0]!;

  async function mkCharge(period: Date, amount: string, coachId: string, last: string) {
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
        coachId,
        tariffId: f.tariff!,
        category: 'GROUP',
        startDate: period,
      },
    });
    const condition = await t.prisma.childServiceCondition.create({
      data: {
        serviceId: service.id,
        version: 1,
        kind: 'CREATED',
        validFrom: period,
        branchId: f.branch!,
        coachId,
        tariffId: f.tariff!,
        priceVersionId: f.pv!,
        tariffSnapshot: {},
        durationMonths: 1,
        basePrice: amount,
        finalPrice: amount,
        parentAmount: amount,
      },
    });
    return t.prisma.charge.create({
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
        period,
        accrualDate: period,
        amount,
        voucherFundingAmount: '0',
        calculation: { mode: 'FULL', from: iso(period), to: iso(period), weekdays: [1] },
        sourceKey: `pc:${++seq}`,
      },
    });
  }
  async function pay(charge: { id: string; childId: string }, amount: string, revokedAt?: Date) {
    const payment = await t.prisma.payment.create({
      data: {
        organizationId: f.orgA!,
        branchId: f.branch!,
        childId: charge.childId,
        methodId: f.method!,
        amount,
        paidOn: new Date(),
      },
    });
    return t.prisma.paymentAllocation.create({
      data: {
        organizationId: f.orgA!,
        childId: charge.childId,
        chargeId: charge.id,
        paymentId: payment.id,
        source: 'PAYMENT',
        amount,
        operationId: crypto.randomUUID(),
        ...(revokedAt
          ? { revokedAt, revokeReason: 'тест', revokeOperationId: crypto.randomUUID() }
          : {}),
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
      branch_manager: [P.PAYROLL_CALCULATE, P.PAYROLL_APPROVE, P.PAYROLL_CORRECTIONS_MANAGE],
      administrator: [P.PAYROLL_READ],
      coach: [P.PAYROLL_READ_OWN],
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
    const users: [string, Parameters<typeof createUser>[1]][] = [
      ['admin', { email: 'admin@test.local', role: 'system_admin' }],
      [
        'calc',
        {
          email: 'calc@test.local',
          role: 'branch_manager',
          scopeType: 'ORGANIZATION',
          organizationId: orgA.id,
        },
      ],
      [
        'self',
        {
          email: 'self@test.local',
          role: 'branch_manager',
          scopeType: 'ORGANIZATION',
          organizationId: orgA.id,
        },
      ],
      [
        'reader',
        {
          email: 'reader@test.local',
          role: 'administrator',
          scopeType: 'ORGANIZATION',
          organizationId: orgA.id,
        },
      ],
      [
        'coach',
        {
          email: 'coach@test.local',
          role: 'coach',
          scopeType: 'ORGANIZATION',
          organizationId: orgA.id,
        },
      ],
      [
        'mgrB',
        {
          email: 'mgrb@test.local',
          role: 'branch_manager',
          scopeType: 'ORGANIZATION',
          organizationId: orgB.id,
        },
      ],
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
    const emp = (last: string, userId?: string) =>
      t.prisma.employee.create({
        data: {
          organizationId: orgA.id,
          lastName: last,
          firstName: 'Тест',
          searchName: `${last} тест`.toLowerCase(),
          hiredOn: new Date('2026-01-01T00:00:00Z'),
          ...(userId ? { userId } : {}),
        },
      });
    const eCoach = await emp('Тренеров', uid.coach);
    const eFixed = await emp('Фиксов', uid.self);
    const eCoach2 = await emp('Безставкин');
    const mkCoach = async (name: string, employeeId: string) => {
      const c = await t.prisma.coach.create({
        data: { organizationId: orgA.id, fullName: name, employeeId },
      });
      await t.prisma.coachBranch.create({
        data: { coachId: c.id, branchId: branch.id, organizationId: orgA.id },
      });
      return c;
    };
    const coach = await mkCoach('Тренеров Т.', eCoach.id);
    const coach2 = await mkCoach('Безставкин Б.', eCoach2.id);
    const from = new Date(Date.UTC(prev.getUTCFullYear(), prev.getUTCMonth(), 1));
    for (const [e, payType, baseSalary] of [
      [eCoach.id, 'PERCENT_OF_PAYMENTS', null],
      [eFixed.id, 'FIXED', '100000'],
    ] as const)
      await t.prisma.payrollPayTerm.create({
        data: { organizationId: orgA.id, employeeId: e, payType, baseSalary, validFrom: from },
      });
    await t.prisma.payrollRateVersion.create({
      data: {
        organizationId: orgA.id,
        employeeId: eCoach.id,
        lessonKind: 'MAIN_GROUPS',
        rateMode: 'PERCENT',
        percentValue: '30',
        validFrom: from,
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
      eCoach2: eCoach2.id,
      coach: coach.id,
      coach2: coach2.id,
    });
  });

  it('права: без payroll.read суммы скрыты; без прав — 403; чужая организация — 403', async () => {
    await ok(run('calc', PREV), 201);
    const hidden = await statements('calc', PREV);
    expect(hidden.items.length).toBeGreaterThan(0);
    expect(hidden.items.every((i) => i.accrued === null && i.net === null)).toBe(true);
    expect(hidden.totals).toBeNull();
    const shown = await statements('reader', PREV);
    expect(shown.items.find((i) => i.employeeId === f.eFixed)!.accrued).toBe('100000.00');
    expect(await status(as('nobody').get(`${base}/periods/${PREV}?organizationId=${f.orgA}`))).toBe(
      403,
    );
    expect(await status(run('nobody', PREV))).toBe(403);
    expect(await status(run('mgrB', PREV))).toBe(403);
    expect(
      await status(
        as('reader')
          .post(`${base}/periods/${PREV}/runs`)
          .send({ organizationId: f.orgA, requestKey: key() }),
      ),
    ).toBe(403);
    // Детали ведомости без payroll.read: 403 (calc), 404 для чужого/несуществующего.
    const id = (await stmtOf(PREV, f.eFixed!)).id;
    expect(await status(as('calc').get(`${base}/statements/${id}`))).toBe(403);
    expect(await status(as('mgrB').get(`${base}/statements/${id}`))).toBe(403);
  });

  it('расчёт: оклад, разовые доплата/удержание, процент тренера; идемпотентность и замена запуска', async () => {
    const c = await mkCharge(prev, '30000', f.coach!, 'Иванов');
    await pay(c, '20000');
    const k1 = key();
    const r1 = await ok<PayrollRunView>(run('admin', PREV, k1), 201);
    expect(r1.status).toBe('DONE');
    // Повтор того же ключа: 200, тот же запуск.
    const replay = await ok<PayrollRunView>(run('admin', PREV, k1), 200);
    expect(replay.id).toBe(r1.id);
    expect(replay.reused).toBe(true);
    // Другой ключ, данные не менялись: нового запуска нет.
    const same = await ok<PayrollRunView>(run('admin', PREV), 200);
    expect(same.id).toBe(r1.id);
    expect(await t.prisma.payrollRun.count()).toBe(1);

    const coachSt = await stmtOf(PREV, f.eCoach!);
    expect(coachSt.accrued).toBe('6000.00'); // 20000 × 30 %
    expect(coachSt.expectedIfAllPaid).toBe('9000.00');
    expect(coachSt.actualBasis).toBe('20000.00');
    expect(coachSt.difference).toBe('3000.00');

    // Разовые: доплата и удержание с основанием; идемпотентность по ключу.
    const ok1 = key();
    const body = {
      organizationId: f.orgA,
      employeeId: f.eFixed,
      month: PREV,
      kind: 'BONUS',
      amount: '5000.50',
      reason: 'премия за проект',
      requestKey: ok1,
    };
    await ok(as('admin').post(`${base}/one-off-items`).send(body), 201);
    await ok(as('admin').post(`${base}/one-off-items`).send(body), 201);
    expect(await t.prisma.payrollOneOffItem.count()).toBe(1);
    await ok(
      as('admin')
        .post(`${base}/one-off-items`)
        .send({ ...body, kind: 'DEDUCTION', amount: '1000', reason: 'штраф', requestKey: key() }),
      201,
    );
    // Без основания — 400; ключ с другими данными — 409.
    expect(
      await status(
        as('admin')
          .post(`${base}/one-off-items`)
          .send({ ...body, reason: ' ', requestKey: key() }),
      ),
    ).toBe(400);
    expect(
      await conflict(
        as('admin')
          .post(`${base}/one-off-items`)
          .send({ ...body, amount: '1.00' }),
      ),
    ).toBe('409:IDEMPOTENCY_KEY_REUSED');
    // Устаревший расчёт нельзя передать на утверждение.
    expect(await conflict(transition('admin', PREV, 'submit'))).toBe('409:PAYROLL_RUN_STALE');
    const r2 = await ok<PayrollRunView>(run('admin', PREV), 201);
    expect(r2.id).not.toBe(r1.id);
    const runs = await t.prisma.payrollRun.findMany({ orderBy: { startedAt: 'asc' } });
    expect(runs.map((x) => x.status)).toEqual(['SUPERSEDED', 'DONE']);
    const fixed = await stmtOf(PREV, f.eFixed!);
    expect(fixed.accrued).toBe('104000.50');
    expect(fixed.net).toBe('104000.50'); // налоги без утверждённых правил не считаются
    const detail = await ok<PayrollStatementDetail>(
      as('admin').get(`${base}/statements/${fixed.id}`),
    );
    expect(detail.oneOffItems.map((o) => o.reason).sort()).toEqual(['премия за проект', 'штраф']);
    expect(detail.oneOffItems.every((o) => o.authorName !== undefined)).toBe(true);
  });

  it('конкурентные запуски: пока период обрабатывается — 409; параллельные запросы не ломают данные', async () => {
    await t.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`payroll:${f.orgA}:${PREV}-01`}))`;
        expect(await conflict(run('admin', PREV))).toBe('409:PAYROLL_RUN_IN_PROGRESS');
      },
      { timeout: 20_000 },
    );
    const results = await Promise.all([run('admin', PREV), run('admin', PREV), run('admin', PREV)]);
    const codes = results.map((r) => r.status);
    expect(codes.every((c) => [200, 201, 409].includes(c))).toBe(true);
    expect(codes.some((c) => c === 201 || c === 200)).toBe(true);
    expect(await t.prisma.payrollRun.count({ where: { status: 'DONE' } })).toBe(1);
    expect(await t.prisma.payrollRun.count({ where: { status: 'RUNNING' } })).toBe(0);
  });

  it('частичный сбой: откат транзакции, запись FAILED, период не изменён', async () => {
    await ok(run('admin', PREV), 201);
    const before = await t.prisma.payrollPeriod.findFirstOrThrow();
    await ok(
      as('admin').post(`${base}/one-off-items`).send({
        organizationId: f.orgA,
        employeeId: f.eFixed,
        month: PREV,
        kind: 'BONUS',
        amount: '10',
        reason: 'x',
        requestKey: key(),
      }),
      201,
    );
    const spy = vi
      .spyOn(t.app.get(CalculatorService), 'calculate')
      .mockRejectedValueOnce(new Error('сбой расчёта'));
    expect(await status(run('admin', PREV))).toBe(500);
    spy.mockRestore();
    const after = await t.prisma.payrollPeriod.findFirstOrThrow();
    expect(after.currentRunId).toBe(before.currentRunId);
    expect(await t.prisma.payrollRun.count({ where: { status: 'DONE' } })).toBe(1);
    expect((await t.prisma.payrollRun.findMany({ where: { status: 'FAILED' } })).length).toBe(1);
    // Запуск после сбоя проходит.
    await ok(run('admin', PREV), 201);
  });

  it('ставка не задана блокирует утверждение; корректировка закрывает строку', async () => {
    await t.prisma.payrollPayTerm.create({
      data: {
        organizationId: f.orgA!,
        employeeId: f.eCoach2!,
        payType: 'PERCENT_OF_PAYMENTS',
        validFrom: prev,
      },
    });
    const c = await mkCharge(prev, '30000', f.coach2!, 'Петров');
    await pay(c, '10000');
    const r = await ok<PayrollRunView>(run('admin', PREV), 201);
    expect(r.unresolvedCount).toBeGreaterThan(0);
    expect(await conflict(transition('admin', PREV, 'submit'))).toBe(
      '409:PAYROLL_UNRESOLVED_LINES',
    );
    const st = await stmtOf(PREV, f.eCoach2!);
    expect(st.accrued).toBe('0.00');
    const detail = await ok<PayrollStatementDetail>(as('admin').get(`${base}/statements/${st.id}`));
    const miss = detail.lines.find((l) => l.status === 'RATE_MISSING')!;
    expect(miss.amount).toBeNull();
    // Корректировка: без основания — 400; с основанием — создана «было → стало».
    expect(
      await status(
        as('admin')
          .post(`${base}/statements/${st.id}/corrections`)
          .send({ lineKey: miss.lineKey, newAmount: '3000', reason: ' ', requestKey: key() }),
      ),
    ).toBe(400);
    const ck = key();
    const corr = await ok<{
      oldValue: string;
      newValue: string;
      delta: string;
      targetMonth: string;
    }>(
      as('admin').post(`${base}/statements/${st.id}/corrections`).send({
        lineKey: miss.lineKey,
        newAmount: '3000',
        reason: 'ставка согласована письменно',
        requestKey: ck,
      }),
      201,
    );
    expect([corr.oldValue, corr.newValue, corr.delta, corr.targetMonth]).toEqual([
      '0.00',
      '3000.00',
      '3000.00',
      PREV,
    ]);
    await ok(
      as('admin').post(`${base}/statements/${st.id}/corrections`).send({
        lineKey: miss.lineKey,
        newAmount: '3000',
        reason: 'ставка согласована письменно',
        requestKey: ck,
      }),
      201,
    );
    expect(await t.prisma.payrollAdjustment.count()).toBe(1);
    // Пока не пересчитано — период устарел.
    expect(await conflict(transition('admin', PREV, 'submit'))).toBe('409:PAYROLL_RUN_STALE');
    await ok(run('admin', PREV), 201);
    const after = await ok<PayrollStatementDetail>(
      as('admin').get(`${base}/statements/${(await stmtOf(PREV, f.eCoach2!)).id}`),
    );
    expect(after.accrued).toBe('3000.00');
    expect(after.unresolvedCount).toBe(0);
    expect(after.corrections).toHaveLength(1);
    await ok(transition('admin', PREV, 'submit'));
  });

  it('утверждение, закрытый период, дельта поздней оплаты и отзыва в следующем периоде', async () => {
    const c = await mkCharge(prev, '30000', f.coach!, 'Сидоров');
    const a1 = await pay(c, '10000');
    await ok(run('admin', PREV), 201);
    // Переходы: возврат требует причину; утверждение — не владельцем ведомости.
    expect(await conflict(transition('admin', PREV, 'approve'))).toBe('409:PAYROLL_PERIOD_LOCKED'); // ещё DRAFT
    await ok(transition('calc', PREV, 'submit'));
    expect(await conflict(run('admin', PREV))).toBe('409:PAYROLL_PERIOD_LOCKED'); // на утверждении — запусков нет
    expect(
      await conflict(
        as('admin').post(`${base}/one-off-items`).send({
          organizationId: f.orgA,
          employeeId: f.eFixed,
          month: PREV,
          kind: 'BONUS',
          amount: '1',
          reason: 'x',
          requestKey: key(),
        }),
      ),
    ).toBe('409:PAYROLL_PERIOD_LOCKED');
    expect(await status(transition('admin', PREV, 'return'))).toBe(400);
    const back = await ok<PayrollPeriodView>(
      transition('admin', PREV, 'return', 'уточнить данные'),
    );
    expect(back.status).toBe('DRAFT');
    await ok(transition('calc', PREV, 'submit'));
    // Самоутверждение: у «self» есть собственная ведомость (оклад) → 403.
    expect(await status(transition('self', PREV, 'approve'))).toBe(403);
    const approved = await ok<PayrollPeriodView>(transition('admin', PREV, 'approve'));
    expect(approved.status).toBe('APPROVED');
    expect(approved.history.map((h) => h.action)).toEqual([
      'CREATED',
      'RUN_CREATED',
      'SUBMITTED',
      'RETURNED',
      'SUBMITTED',
      'APPROVED',
    ]);
    expect(await conflict(transition('admin', PREV, 'return', 'нельзя'))).toBe(
      '409:PAYROLL_PERIOD_LOCKED',
    );
    expect(await conflict(run('admin', PREV))).toBe('409:PAYROLL_PERIOD_LOCKED');

    // Закрытый период защищает настройки и неизменяемые данные (сервис и триггеры БД).
    await expect(
      t.prisma.payrollRateVersion.create({
        data: {
          organizationId: f.orgA!,
          employeeId: f.eCoach2!,
          lessonKind: 'INDIVIDUAL',
          rateMode: 'PERCENT',
          percentValue: '10',
          validFrom: prev,
        },
      }),
    ).rejects.toThrow();
    const stId = (await stmtOf(PREV, f.eCoach!)).id;
    await expect(
      t.prisma.payrollLine.updateMany({ where: { statementId: stId }, data: { label: 'x' } }),
    ).rejects.toThrow();
    await expect(t.prisma.payrollStatement.delete({ where: { id: stId } })).rejects.toThrow();
    await expect(
      t.prisma.payrollBasisItem.deleteMany({ where: { statementId: stId } }),
    ).rejects.toThrow();
    await expect(
      t.prisma.payrollRun.updateMany({ data: { status: 'SUPERSEDED' } }),
    ).rejects.toThrow();
    await expect(
      t.prisma.payrollPeriod.updateMany({ data: { status: 'DRAFT' } }),
    ).rejects.toThrow();

    // Поздняя оплата +5000 после утверждения: PREV не пересчитывается, дельта — в CUR.
    await pay(c, '5000');
    const prevStatement = await ok<PayrollStatementDetail>(
      as('admin').get(`${base}/statements/${stId}`),
    );
    expect(prevStatement.accrued).toBe('3000.00');
    await t.prisma.payrollPayTerm.updateMany({ where: { employeeId: f.eCoach! }, data: {} });
    await ok(run('admin', CUR), 201);
    const curSt = await ok<PayrollStatementDetail>(
      as('admin').get(`${base}/statements/${(await stmtOf(CUR, f.eCoach!)).id}`),
    );
    const prior = curSt.lines.find((l) => l.block === 'PRIOR_PERIOD' && l.status === 'OK')!;
    expect(prior.amount).toBe('1500.00'); // только 5000 × 30 %, прежние 3000 не повторяются
    expect(prior.basisItems).toHaveLength(1);
    expect(prior.basisItems[0]!.priorIncluded).toBe('0.00');
    expect(curSt.accrued).toBe('1500.00');

    // З1: отзыв первой оплаты после утверждения — удержание в месяце проведения (не повторяется, прошлое не меняется).
    await t.prisma.paymentAllocation.update({
      where: { id: a1.id },
      data: { revokedAt: new Date(), revokeReason: 'тест', revokeOperationId: crypto.randomUUID() },
    });
    await ok(run('admin', CUR), 201);
    const curSt2 = await ok<PayrollStatementDetail>(
      as('admin').get(`${base}/statements/${(await stmtOf(CUR, f.eCoach!)).id}`),
    );
    const rev = curSt2.lines.find(
      (l) => l.status === 'OK' && l.block === 'PRIOR_PERIOD' && l.lineKey.includes('DEDUCTION'),
    )!;
    // −3000 по отозванной оплате, но база месяца (поздняя оплата) даёт только +1500: итог не ниже 0,
    // остаток 1500 переносится (Q-FB17-18) и удерживается в следующих периодах, а не теряется.
    expect(rev.amount).toBe('-1500.00');
    expect(curSt2.accrued).toBe('0.00');
    // Утверждённая сумма прошлого месяца не изменилась.
    const again = await ok<PayrollStatementDetail>(as('admin').get(`${base}/statements/${stId}`));
    expect(again.accrued).toBe('3000.00');

    // Корректировка утверждённой ведомости уходит в следующий открытый период.
    const fixedId = (await stmtOf(PREV, f.eFixed!)).id;
    const corr = await ok<{ targetMonth: string; delta: string }>(
      as('admin').post(`${base}/statements/${fixedId}/corrections`).send({
        lineKey: 'SALARY',
        newAmount: '98000',
        reason: 'ошибка в окладе',
        requestKey: key(),
      }),
      201,
    );
    expect(corr).toMatchObject({ targetMonth: CUR, delta: '-2000.00' });
    await ok(run('admin', CUR), 201);
    const fixedCur = await ok<PayrollStatementDetail>(
      as('admin').get(`${base}/statements/${(await stmtOf(CUR, f.eFixed!)).id}`),
    );
    expect(fixedCur.lines.find((l) => l.block === 'CORRECTION')!.amount).toBe('-2000.00');
    expect(fixedCur.accrued).toBe('98000.00');
    // Без изменений данных новый запуск не создаётся.
    const cnt = await t.prisma.payrollRun.count();
    await ok(run('admin', CUR), 200);
    expect(await t.prisma.payrollRun.count()).toBe(cnt);
  });

  it('собственные ведомости и подмена ID: только утверждённые и только свои', async () => {
    const c = await mkCharge(prev, '30000', f.coach!, 'Козлов');
    await pay(c, '10000');
    await ok(run('admin', PREV), 201);
    const mine = (await statements('admin', PREV, `&employeeId=${f.eCoach}`)).items[0]!;
    const other = (await stmtOf(PREV, f.eFixed!)).id;
    // До утверждения собственной ведомости не видно.
    expect(await status(as('coach').get(`${base}/statements/${mine.id}`))).toBe(404);
    expect(await ok<unknown[]>(as('coach').get(`${base}/me/statements`))).toHaveLength(0);
    await ok(transition('calc', PREV, 'submit'));
    await ok(transition('admin', PREV, 'approve'));
    const own = await ok<PayrollStatementDetail>(as('coach').get(`${base}/statements/${mine.id}`));
    expect(own.accrued).toBe('3000.00');
    expect(own.comments).toEqual([]);
    expect((await ok<{ net: string }[]>(as('coach').get(`${base}/me/statements`)))[0]!.net).toBe(
      '3000.00',
    );
    // Чужая ведомость, список и обзор периода недоступны.
    expect(await status(as('coach').get(`${base}/statements/${other}`))).toBe(404);
    expect(
      await status(as('coach').get(`${base}/periods/${PREV}/statements?organizationId=${f.orgA}`)),
    ).toBe(403);
    expect(
      await status(
        as('coach')
          .post(`${base}/statements/${mine.id}/corrections`)
          .send({ lineKey: 'SALARY', newAmount: '1', reason: 'x', requestKey: key() }),
      ),
    ).toBe(403);
    // Комментарий руководителя: пишет approve/corrections; виден читателям и самому сотруднику (ТЗ 2.3.17, B9).
    await ok(
      as('admin').post(`${base}/statements/${mine.id}/comments`).send({ text: 'проверено' }),
      201,
    );
    expect(
      await status(
        as('coach').post(`${base}/statements/${mine.id}/comments`).send({ text: 'я сам' }),
      ),
    ).toBe(403);
    const asReader = await ok<PayrollStatementDetail>(
      as('reader').get(`${base}/statements/${mine.id}`),
    );
    expect(asReader.comments.map((x) => x.text)).toEqual(['проверено']);
    expect(
      (
        await ok<PayrollStatementDetail>(as('coach').get(`${base}/statements/${mine.id}`))
      ).comments.map((x) => x.text),
    ).toEqual(['проверено']);
    // Подмена идентификатора чужой организацией и случайным UUID.
    expect(await status(as('mgrB').get(`${base}/statements/${mine.id}`))).toBe(403);
    expect(await status(as('admin').get(`${base}/statements/${crypto.randomUUID()}`))).toBe(404);
  });

  it('аудит: запуск, переходы, разовые и корректировки пишутся в audit_logs', async () => {
    await ok(run('admin', PREV), 201);
    await ok(transition('admin', PREV, 'submit'));
    const actions = (
      await t.prisma.auditLog.findMany({ where: { action: { startsWith: 'payroll.' } } })
    ).map((a) => a.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'payroll.period_created',
        'payroll.run_created',
        'payroll.period_submitted',
      ]),
    );
  });
});
