import {
  PERMISSIONS,
  type PayrollPeriodView,
  type PayrollRunView,
  type PayrollStatementDetail,
  type PayrollStatementListResponse,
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
  createFranchiseOrganization,
} from './support/test-app.js';

/**
 * QA (независимая проверка): сценарии расчёта зарплаты на уровне запуска (ТЗ 2.3.5, 2.3.10–2.3.12, 2.3.15)
 * на реальной PostgreSQL (*_test). Фикстура повторяет payroll-calculation.integration.spec.ts.
 * Данные синтетические.
 */
const P = PERMISSIONS;
const now = new Date();
const cur = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
const iso = (d: Date) => d.toISOString().slice(0, 10);
const CUR = iso(cur).slice(0, 7);
const PREV = iso(prev).slice(0, 7);
const base = '/api/v1/payroll';

describe('QA: сценарии расчёта зарплаты (integration)', () => {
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

  async function mkCharge(
    period: Date,
    amount: string,
    coachId: string,
    last: string,
    calculation?: Record<string, unknown>,
  ) {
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
        calculation: (calculation ?? {
          mode: 'FULL',
          from: iso(period),
          to: iso(period),
          weekdays: [1],
        }) as never,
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

  const detailOf = async (month: string, employeeId: string) =>
    ok<PayrollStatementDetail>(
      as('admin').get(`${base}/statements/${(await stmtOf(month, employeeId)).id}`),
    );
  async function approve(month: string) {
    await ok(transition('calc', month, 'submit'));
    const p = await ok<PayrollPeriodView>(transition('admin', month, 'approve'));
    expect(p.status).toBe('APPROVED');
  }
  const day = (month: Date, d: number) =>
    new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), d));

  it('QA-28/29: историческая ставка — поздняя оплата прошлого месяца по ставке месяца начисления, текущий — по новой', async () => {
    // 30 % действует до конца PREV, с CUR — 40 %.
    await t.prisma.payrollRateVersion.updateMany({
      where: { employeeId: f.eCoach!, lessonKind: 'MAIN_GROUPS' },
      data: { validTo: day(cur, 0) },
    });
    await t.prisma.payrollRateVersion.create({
      data: {
        organizationId: f.orgA!,
        employeeId: f.eCoach!,
        lessonKind: 'MAIN_GROUPS',
        rateMode: 'PERCENT',
        percentValue: '40',
        validFrom: cur,
      },
    });
    const cPrev = await mkCharge(prev, '10000', f.coach!, 'Ставкин');
    await pay(cPrev, '10000');
    await ok(run('admin', PREV), 201);
    expect((await stmtOf(PREV, f.eCoach!)).accrued).toBe('3000.00');
    await approve(PREV);
    // Закрытый период: новый запуск PREV невозможен; читатель не запускает расчёт.
    expect(await conflict(run('admin', PREV))).toBe('409:PAYROLL_PERIOD_LOCKED');
    expect(await status(run('reader', CUR))).toBe(403);

    // Поздняя оплата по начислению PREV и обычная оплата CUR.
    const cPrev2 = await mkCharge(prev, '20000', f.coach!, 'Поздняков');
    await pay(cPrev2, '5000');
    const cCur = await mkCharge(cur, '10000', f.coach!, 'Текущев');
    await pay(cCur, '10000');
    await ok(run('admin', CUR), 201);
    const st = await detailOf(CUR, f.eCoach!);
    const prior = st.lines.filter((l) => l.block === 'PRIOR_PERIOD' && l.status === 'OK');
    expect(prior.map((l) => l.amount)).toEqual(['1500.00']); // 5000 × 30 % (ставка PREV)
    expect(st.accrued).toBe('5500.00'); // 10000 × 40 % + 1500
    // Утверждённая ведомость PREV не изменилась.
    expect((await stmtOf(PREV, f.eCoach!)).accrued).toBe('3000.00');
  });

  it('QA-22/23/24: переплата не входит в базу; зачёт остатка (BALANCE) входит; отзыв распределения до запуска — не входит', async () => {
    const c = await mkCharge(prev, '10000', f.coach!, 'Переплатов');
    // Оплата 15000, распределено 10000 (переплата 5000 — нераспределённый остаток).
    const payment = await t.prisma.payment.create({
      data: {
        organizationId: f.orgA!,
        branchId: f.branch!,
        childId: c.childId,
        methodId: f.method!,
        amount: '15000',
        paidOn: new Date(),
      },
    });
    await t.prisma.paymentAllocation.create({
      data: {
        organizationId: f.orgA!,
        childId: c.childId,
        chargeId: c.id,
        paymentId: payment.id,
        source: 'PAYMENT',
        amount: '10000',
        operationId: crypto.randomUUID(),
      },
    });
    // Ребёнок 2: зачёт с лицевого счёта 4000 (BALANCE).
    const c2 = await mkCharge(prev, '10000', f.coach!, 'Остатков');
    // Ранее поступившая оплата осталась на лицевом счёте и зачтена (BALANCE).
    await t.prisma.payment.create({
      data: {
        organizationId: f.orgA!,
        branchId: f.branch!,
        childId: c2.childId,
        methodId: f.method!,
        amount: '4000',
        paidOn: new Date(),
      },
    });
    await t.prisma.paymentAllocation.create({
      data: {
        organizationId: f.orgA!,
        childId: c2.childId,
        chargeId: c2.id,
        source: 'BALANCE',
        amount: '4000',
        operationId: crypto.randomUUID(),
      },
    });
    // Ребёнок 3: распределение отозвано (возврат/исправление) до запуска.
    const c3 = await mkCharge(prev, '10000', f.coach!, 'Отозванов');
    await pay(c3, '10000', new Date(Date.now() - 60_000));
    await ok(run('admin', PREV), 201);
    const st = await stmtOf(PREV, f.eCoach!);
    expect(st.actualBasis).toBe('14000.00'); // 10000 + 4000; переплата и отозванное не входят
    expect(st.accrued).toBe('4200.00'); // 14000 × 30 %
    expect(st.expectedIfAllPaid).toBe('9000.00');
  });

  it('QA-25: перевод внутри месяца (сегменты TRANSFER) делит оплату между тренерами; Σ частей = оплата', async () => {
    // Второму тренеру нужна ставка и условия, иначе его доля не начисляется.
    const from = prev;
    await t.prisma.payrollPayTerm.create({
      data: {
        organizationId: f.orgA!,
        employeeId: f.eCoach2!,
        payType: 'PERCENT_OF_PAYMENTS',
        validFrom: from,
      },
    });
    await t.prisma.payrollRateVersion.create({
      data: {
        organizationId: f.orgA!,
        employeeId: f.eCoach2!,
        lessonKind: 'MAIN_GROUPS',
        rateMode: 'PERCENT',
        percentValue: '50',
        validFrom: from,
      },
    });
    const c = await mkCharge(prev, '30000', f.coach!, 'Переводов', {
      mode: 'TRANSFER',
      from: iso(prev),
      to: iso(prev),
      segments: [
        { coachId: f.coach, amount: '10000.00' },
        { coachId: f.coach2, amount: '20000.00' },
      ],
    });
    await pay(c, '15000');
    await ok(run('admin', PREV), 201);
    const a = await stmtOf(PREV, f.eCoach!);
    const b = await stmtOf(PREV, f.eCoach2!);
    expect(a.actualBasis).toBe('5000.00');
    expect(b.actualBasis).toBe('10000.00');
    expect(a.accrued).toBe('1500.00'); // 5000 × 30 %
    expect(b.accrued).toBe('5000.00'); // 10000 × 50 %
  });

  it('QA-27/17: подтверждённая замена — строка замещающему по ставке «Замены»; неподтверждённая — нет; после утверждения не повторяется; поздно подтверждённая — в следующем периоде', async () => {
    const eSub = await t.prisma.employee.create({
      data: {
        organizationId: f.orgA!,
        lastName: 'Заменов',
        firstName: 'Тест',
        searchName: 'заменов тест',
        hiredOn: new Date('2026-01-01T00:00:00Z'),
      },
    });
    const sub = await t.prisma.coach.create({
      data: { organizationId: f.orgA!, fullName: 'Заменов З.', employeeId: eSub.id },
    });
    await t.prisma.coachBranch.create({
      data: { coachId: sub.id, branchId: f.branch!, organizationId: f.orgA! },
    });
    await t.prisma.payrollPayTerm.create({
      data: {
        organizationId: f.orgA!,
        employeeId: eSub.id,
        payType: 'PERCENT_OF_PAYMENTS',
        validFrom: prev,
      },
    });
    await t.prisma.payrollRateVersion.create({
      data: {
        organizationId: f.orgA!,
        employeeId: eSub.id,
        lessonKind: 'SUBSTITUTION',
        rateMode: 'FIXED_AMOUNT',
        amountValue: '2500',
        validFrom: prev,
      },
    });
    const hall = await t.prisma.hall.create({
      data: { organizationId: f.orgA!, branchId: f.branch!, name: 'Зал QA' },
    });
    // ПО1 (ADR-088): замена оплачивается только за «Проведённое» занятие — у занятия есть ребёнок и его отметка.
    const mkMarkedChild = async (lessonId: string, last: string) => {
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
      await t.prisma.lesson.update({ where: { id: lessonId }, data: { childId: child.id } });
      await t.prisma.attendanceMark.create({
        data: {
          organizationId: f.orgA!,
          branchId: f.branch!,
          lessonId,
          childId: child.id,
          status: 'PRESENT',
        },
      });
    };
    const mkLesson = async (d: number) => {
      const date = day(prev, d);
      const created = await t.prisma.lesson.create({
        data: {
          organizationId: f.orgA!,
          branchId: f.branch!,
          hallId: hall.id,
          coachId: sub.id,
          kind: 'ADDITIONAL',
          date,
          startMinute: 600,
          endMinute: 660,
          startsAt: new Date(date.getTime() + 5 * 3600_000),
          endsAt: new Date(date.getTime() + 6 * 3600_000),
        },
      });
      await mkMarkedChild(created.id, `Занятие${d}`);
      return created;
    };
    const mkSub = async (lessonId: string, confirmed: boolean) =>
      t.prisma.coachSubstitution.create({
        data: {
          organizationId: f.orgA!,
          branchId: f.branch!,
          lessonId,
          replacedCoachId: f.coach!,
          substituteCoachId: sub.id,
          basis: 'Больничный основного тренера',
          ...(confirmed
            ? {
                status: 'CONFIRMED',
                substituteConfirmedAt: new Date(),
                methodistConfirmedAt: new Date(),
                confirmedAt: new Date(),
                payrollEligible: true,
              }
            : { status: 'PENDING' }),
        },
      });
    const l1 = await mkLesson(10);
    const l2 = await mkLesson(11);
    const s1 = await mkSub(l1.id, true);
    await mkSub(l2.id, false);

    const r1 = await ok<PayrollRunView>(run('admin', PREV), 201);
    expect(r1.status).toBe('DONE');
    const subSt = await detailOf(PREV, eSub.id);
    const earned = subSt.lines.filter((l) => l.block === 'SUBSTITUTION_EARNED');
    expect(earned).toHaveLength(1); // только подтверждённая
    expect(earned[0]!.amount).toBe('2500.00');
    expect(earned[0]!.status).toBe('OK');
    const coachSt = await detailOf(PREV, f.eCoach!);
    const lost = coachSt.lines.filter((l) => l.block === 'SUBSTITUTION_LOST');
    expect(lost).toHaveLength(1);
    expect(lost[0]!.amount).toBe('0.00'); // удержание не утверждено (Q-PAY-04)
    expect(subSt.accrued).toBe('2500.00');
    await approve(PREV);

    // Следующий период: утверждённая замена не начисляется повторно.
    await ok(run('admin', CUR), 201);
    const curList = await statements('admin', CUR, `&employeeId=${eSub.id}`);
    if (curList.items.length) {
      const d = await detailOf(CUR, eSub.id);
      expect(d.lines.filter((l) => l.block === 'SUBSTITUTION_EARNED')).toHaveLength(0);
    }
    // Замена занятия PREV, подтверждённая после утверждения, — в CUR с пометкой прошлого периода.
    const l3 = await mkLesson(12);
    const s3 = await mkSub(l3.id, true);
    await ok(run('admin', CUR), 201);
    const d2 = await detailOf(CUR, eSub.id);
    const late = d2.lines.filter((l) => l.block === 'SUBSTITUTION_EARNED');
    expect(late).toHaveLength(1);
    expect(late[0]!.basis.substitutionId).toBe(s3.id);
    expect(late[0]!.amount).toBe('2500.00');
    expect(late.some((l) => l.basis.substitutionId === s1.id)).toBe(false);
    // Повторный запуск без изменений данных — тот же запуск.
    const cnt = await t.prisma.payrollRun.count();
    await ok(run('admin', CUR), 200);
    expect(await t.prisma.payrollRun.count()).toBe(cnt);
  });
  it('QA-27/срез: замена, подтверждённая после cutoff запуска, в него не входит и учитывается следующим запуском ровно один раз', async () => {
    const eSub = await t.prisma.employee.create({
      data: {
        organizationId: f.orgA!,
        lastName: 'Позднов',
        firstName: 'Тест',
        searchName: 'позднов тест',
        hiredOn: new Date('2026-01-01T00:00:00Z'),
      },
    });
    const sub = await t.prisma.coach.create({
      data: { organizationId: f.orgA!, fullName: 'Позднов П.', employeeId: eSub.id },
    });
    await t.prisma.coachBranch.create({
      data: { coachId: sub.id, branchId: f.branch!, organizationId: f.orgA! },
    });
    await t.prisma.payrollPayTerm.create({
      data: {
        organizationId: f.orgA!,
        employeeId: eSub.id,
        payType: 'PERCENT_OF_PAYMENTS',
        validFrom: prev,
      },
    });
    await t.prisma.payrollRateVersion.create({
      data: {
        organizationId: f.orgA!,
        employeeId: eSub.id,
        lessonKind: 'SUBSTITUTION',
        rateMode: 'FIXED_AMOUNT',
        amountValue: '2500',
        validFrom: prev,
      },
    });
    const hall = await t.prisma.hall.create({
      data: { organizationId: f.orgA!, branchId: f.branch!, name: 'Зал среза' },
    });
    const date = day(prev, 10);
    const lesson = await t.prisma.lesson.create({
      data: {
        organizationId: f.orgA!,
        branchId: f.branch!,
        hallId: hall.id,
        coachId: sub.id,
        kind: 'ADDITIONAL',
        date,
        startMinute: 600,
        endMinute: 660,
        startsAt: new Date(date.getTime() + 5 * 3600_000),
        endsAt: new Date(date.getTime() + 6 * 3600_000),
      },
    });
    // ПО1: занятие «Проведено» — у него есть ребёнок и его отметка.
    const markedChild = await t.prisma.child.create({
      data: {
        organizationId: f.orgA!,
        lastName: 'Срезов',
        firstName: 'Тест',
        searchName: 'срезов тест',
        birthDate: new Date('2018-05-05T00:00:00Z'),
        status: 'ACTIVE',
      },
    });
    await t.prisma.lesson.update({ where: { id: lesson.id }, data: { childId: markedChild.id } });
    await t.prisma.attendanceMark.create({
      data: {
        organizationId: f.orgA!,
        branchId: f.branch!,
        lessonId: lesson.id,
        childId: markedChild.id,
        status: 'PRESENT',
      },
    });
    // Управляемые моменты: срез первого запуска — раньше финального подтверждения замены.
    const nowMs = Date.now();
    const cutoffEarly = new Date(nowMs - 3 * 3600_000);
    const confirmedAt = new Date(nowMs - 2 * 3600_000);
    const s = await t.prisma.coachSubstitution.create({
      data: {
        organizationId: f.orgA!,
        branchId: f.branch!,
        lessonId: lesson.id,
        replacedCoachId: f.coach!,
        substituteCoachId: sub.id,
        basis: 'Больничный основного тренера',
        status: 'CONFIRMED',
        substituteConfirmedAt: new Date(nowMs - 4 * 3600_000),
        methodistConfirmedAt: confirmedAt,
        confirmedAt,
        payrollEligible: true,
      },
    });
    const earnedOf = async (month: string) => {
      const list = await statements('admin', month, `&employeeId=${eSub.id}`);
      if (!list.items.length) return [];
      return (await detailOf(month, eSub.id)).lines.filter(
        (l) => l.block === 'SUBSTITUTION_EARNED' && l.basis.substitutionId === s.id,
      );
    };

    // Запуск PREV со срезом до подтверждения — замены нет.
    await ok<PayrollRunView>(
      as('admin')
        .post(`${base}/periods/${PREV}/runs`)
        .send({ organizationId: f.orgA, requestKey: key(), cutoff: cutoffEarly.toISOString() }),
      201,
    );
    expect(await earnedOf(PREV)).toHaveLength(0);
    // Предпросмотр согласован с запуском: на тот же срез — без изменений, на «сейчас» — замена появляется.
    type Preview = { unchanged: boolean; totals: { accrued: string } | null };
    const previewAt = (cutoff?: string) =>
      ok<Preview>(
        as('admin')
          .post(`${base}/periods/${PREV}/preview`)
          .send({ organizationId: f.orgA, ...(cutoff ? { cutoff } : {}) }),
      );
    const early = await previewAt(cutoffEarly.toISOString());
    expect(early.unchanged).toBe(true);
    const nowPreview = await previewAt();
    expect(nowPreview.unchanged).toBe(false);
    expect((Number(nowPreview.totals!.accrued) - Number(early.totals!.accrued)).toFixed(2)).toBe(
      '2500.00',
    );

    // Повтор PREV с тем же ранним срезом воспроизводим (тот же результат, новый запуск не создаётся).
    const runsBefore = await t.prisma.payrollRun.count();
    await ok(
      as('admin')
        .post(`${base}/periods/${PREV}/runs`)
        .send({ organizationId: f.orgA, requestKey: key(), cutoff: cutoffEarly.toISOString() }),
      200,
    );
    expect(await t.prisma.payrollRun.count()).toBe(runsBefore);
    await approve(PREV);

    // Следующий период подхватывает позднюю замену прошлого месяца — ровно один раз.
    await ok(run('admin', CUR), 201);
    const late = await earnedOf(CUR);
    expect(late).toHaveLength(1);
    expect(late[0]!.amount).toBe('2500.00');
    const cnt = await t.prisma.payrollRun.count();
    await ok(run('admin', CUR), 200);
    expect(await t.prisma.payrollRun.count()).toBe(cnt);
    const current = (
      await t.prisma.payrollPeriod.findMany({
        where: { organizationId: f.orgA! },
        select: { currentRunId: true },
      })
    )
      .map((p) => p.currentRunId)
      .filter((x): x is string => !!x);
    expect(
      await t.prisma.payrollBasisItem.count({
        where: {
          substitutionId: s.id,
          employeeId: eSub.id,
          statement: { runId: { in: current } },
        },
      }),
    ).toBe(1);
  });
  it('QA-17/60: периоды утверждаются не по порядку — оплата прошлого месяца не начисляется дважды', async () => {
    const pp = new Date(Date.UTC(prev.getUTCFullYear(), prev.getUTCMonth() - 1, 1));
    const PP = iso(pp).slice(0, 7);
    // PP утверждён (даёт «первый утверждённый» месяц), PREV и CUR — черновики.
    await ok(run('admin', PP), 201);
    await approve(PP);
    const c = await mkCharge(prev, '10000', f.coach!, 'Двойнов');
    await pay(c, '10000');
    await ok(run('admin', PREV), 201);
    expect((await stmtOf(PREV, f.eCoach!)).accrued).toBe('3000.00');
    await ok(run('admin', CUR), 201);
    const curFirst = await stmtOf(CUR, f.eCoach!);
    // Утверждаем CUR раньше PREV.
    await approve(CUR);
    // PREV рассчитан до утверждения CUR: передать его без перерасчёта нельзя.
    expect(await conflict(transition('calc', PREV, 'submit'))).toBe('409:PAYROLL_RUN_STALE');
    await ok(run('admin', PREV), 201);
    const prevAfter = await stmtOf(PREV, f.eCoach!);
    // Σ по двум утверждённым/утверждаемым ведомостям = 3000 (оплата учтена один раз).
    const total = Number(curFirst.accrued) + Number(prevAfter.accrued);
    expect(total.toFixed(2)).toBe('3000.00');
  });
});
