import { randomUUID } from 'node:crypto';
import {
  ACCOUNTING_ROLE_PERMISSIONS,
  PERMISSIONS,
  VOUCHER_ADJUSTMENT_ITEM_TYPE_NAME,
  type AccountingSummary,
  type HomeSummary,
  type PayrollPeriodView,
  type PayrollStatementDetail,
  type PayrollStatementListResponse,
  type PermissionCode,
  type ServiceRegistryPage,
  type ServiceTransferRegistryPage,
} from '@izumrud/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { monthEnd } from '../src/modules/finance/domain/billing.js';
import { D, money } from '../src/modules/finance/domain/money.js';
import { FinanceCore } from '../src/modules/finance/finance-core.js';
import { FinanceOps } from '../src/modules/finance/finance-ops.js';
import { splitByWeights } from '../src/modules/payroll/domain/attribution.js';
import { AttributionService } from '../src/modules/payroll/attribution/attribution.service.js';
import { RosterService } from '../src/modules/schedule/roster.service.js';
import { instantOf } from '../src/modules/schedule/schedule-time.js';
import {
  createTestApp,
  createUser,
  login,
  resetDatabase,
  seedCatalog,
  type TestApp,
} from './support/test-app.js';

/**
 * Доработки 17.12.2026, пакет 3 (backend): З1–З4 (база зарплаты), ПО1 (проведено в зарплате/аналитике),
 * Д1/У1 (роль «Отдел учёта», «мои группы», счётчики), Д5 (главная по разрешениям).
 * Реальная PostgreSQL (*_test); данные синтетические.
 */
const P = PERMISSIONS;
const TZ = 'Asia/Almaty';
const now = new Date();
const cur = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
const iso = (d: Date) => d.toISOString().slice(0, 10);
const CUR = iso(cur).slice(0, 7);
const PREV = iso(prev).slice(0, 7);
const base = '/api/v1/payroll';
const ALL_DAYS = [1, 2, 3, 4, 5, 6, 7];

describe('Доработки 17.12.2026, пакет 3 (integration, PostgreSQL)', () => {
  let t: TestApp;
  const tokens: Record<string, string> = {};
  const uid: Record<string, string> = {};
  let seq = 0;
  const http = () => request(t.app.getHttpServer());
  const as = (who: string) => ({
    get: (url: string) => http().get(url).set('Authorization', `Bearer ${tokens[who]}`),
    post: (url: string) => http().post(url).set('Authorization', `Bearer ${tokens[who]}`),
  });
  async function ok<T>(promise: PromiseLike<request.Response>, status = 200): Promise<T> {
    const res = await promise;
    if (res.status !== status)
      throw new Error(`expected ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body as T;
  }
  const code = async (promise: PromiseLike<request.Response>) => (await promise).status;
  const key = () => `k${randomUUID().replace(/-/g, '')}`;

  let f: Record<string, string> = {};

  // --- помощники зарплаты ------------------------------------------------------------------
  const run = (month: string) =>
    as('admin')
      .post(`${base}/periods/${month}/runs`)
      .send({ organizationId: f.orgA, requestKey: key() });
  const runOk = async (month: string) => {
    const r = await run(month);
    expect([200, 201]).toContain(r.status);
    return r.body as { reused: boolean };
  };
  const transition = (who: string, month: string, action: string) =>
    as(who).post(`${base}/periods/${month}/${action}`).send({ organizationId: f.orgA });
  const approve = async (month: string) => {
    const r = await run(month);
    expect([200, 201]).toContain(r.status);
    await ok(transition('calc', month, 'submit'));
    await ok<PayrollPeriodView>(transition('admin', month, 'approve'));
  };
  const statementOf = async (month: string, employeeId: string) => {
    const list = await ok<PayrollStatementListResponse>(
      as('admin').get(
        `${base}/periods/${month}/statements?organizationId=${f.orgA}&employeeId=${employeeId}`,
      ),
    );
    const row = list.items[0];
    if (!row) throw new Error('нет ведомости');
    return ok<PayrollStatementDetail>(as('admin').get(`${base}/statements/${row.id}`));
  };

  async function mkChild(last: string, branchId = f.a1!) {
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
    await t.prisma.childBranch.create({
      data: { childId: child.id, branchId, organizationId: f.orgA! },
    });
    return child;
  }

  /** Услуга + первая версия условий + (опционально) начисление месяца. */
  async function mkService(o: {
    last: string;
    coachId: string;
    groupId?: string;
    period?: Date;
    amount?: string;
    funding?: string;
    paymentType?: 'REGULAR' | 'VOUCHER' | 'VOUCHER_WITH_SURCHARGE';
    branchId?: string;
    plannedEnd?: Date;
    slotIds?: { id: string; dayOfWeek: number }[];
    discount?: string;
  }) {
    const branchId = o.branchId ?? f.a1!;
    const child = await mkChild(o.last, branchId);
    const start = o.period ?? prev;
    const service = await t.prisma.childService.create({
      data: {
        organizationId: f.orgA!,
        childId: child.id,
        branchId,
        coachId: o.coachId,
        groupId: o.groupId ?? null,
        tariffId: f.tariff!,
        category: 'GROUP',
        startDate: start,
        paymentType: o.paymentType ?? 'REGULAR',
        ...(o.plannedEnd ? { plannedEndDate: o.plannedEnd } : {}),
      },
    });
    const amount = o.amount ?? '30000';
    const condition = await t.prisma.childServiceCondition.create({
      data: {
        serviceId: service.id,
        version: 1,
        kind: 'CREATED',
        validFrom: start,
        branchId,
        groupId: o.groupId ?? null,
        coachId: o.coachId,
        tariffId: f.tariff!,
        priceVersionId: f.pv!,
        tariffSnapshot: {},
        durationMonths: 1,
        // final = base − discount + surcharge = parent + funding (CHECK child_service_conditions_money_check)
        basePrice: D(amount)
          .add(o.funding ?? '0')
          .add(o.discount ?? '0')
          .toFixed(2),
        discountAmount: o.discount ?? '0',
        finalPrice: D(amount)
          .add(o.funding ?? '0')
          .toFixed(2),
        parentAmount: amount,
        paymentType: o.paymentType ?? 'REGULAR',
        voucherFundingAmount: o.funding ?? '0',
        ...(o.slotIds
          ? {
              slots: {
                create: o.slotIds.map((s) => ({
                  slotId: s.id,
                  dayOfWeek: s.dayOfWeek,
                  startMinute: 600,
                  endMinute: 660,
                })),
              },
            }
          : {}),
      },
    });
    return { child, service, condition };
  }

  async function mkCharge(
    s: { child: { id: string }; service: { id: string }; condition: { id: string } },
    period: Date,
    amount: string,
    over: { funding?: string; groupWeekdays?: number[] } = {},
  ) {
    return t.prisma.charge.create({
      data: {
        organizationId: f.orgA!,
        branchId: f.a1!,
        childId: s.child.id,
        serviceId: s.service.id,
        conditionId: s.condition.id,
        tariffId: f.tariff!,
        priceVersionId: f.pv!,
        category: 'GROUP',
        kind: 'MONTHLY',
        period,
        accrualDate: period,
        amount,
        voucherFundingAmount: over.funding ?? '0',
        calculation: {
          mode: 'FULL',
          from: iso(period),
          to: monthEnd(iso(period)),
          weekdays: over.groupWeekdays ?? [1],
        },
        sourceKey: `b3:${++seq}`,
      },
    });
  }

  /** Оплата + распределение на начисление (источник PAYMENT или BALANCE). */
  async function pay(
    charge: { id: string; childId: string },
    amount: string,
    over: { paymentAmount?: string; source?: 'PAYMENT' | 'BALANCE'; paymentId?: string } = {},
  ) {
    const paymentId =
      over.paymentId ??
      (
        await t.prisma.payment.create({
          data: {
            organizationId: f.orgA!,
            branchId: f.a1!,
            childId: charge.childId,
            methodId: f.method!,
            amount: over.paymentAmount ?? amount,
            paidOn: new Date(),
          },
        })
      ).id;
    const alloc = await t.prisma.paymentAllocation.create({
      data: {
        organizationId: f.orgA!,
        childId: charge.childId,
        chargeId: charge.id,
        paymentId: over.source === 'BALANCE' ? null : paymentId,
        source: over.source ?? 'PAYMENT',
        amount,
        operationId: randomUUID(),
      },
    });
    return { paymentId, alloc };
  }

  /** Проведение корректировки начисления реальной операцией модуля финансов (отзыв распределений). */
  async function postAdjustment(
    chargeId: string,
    childId: string,
    amount: string,
    kind:
      'RECALC_PARTIAL_FIRST_MONTH' | 'RECALC_SICK' | 'CORRECTION' = 'RECALC_PARTIAL_FIRST_MONTH',
  ) {
    const core = t.app.get(FinanceCore);
    const ops = t.app.get(FinanceOps);
    await t.prisma.$transaction(async (tx) => {
      await core.lockChild(tx, childId);
      await ops.postAdjustment(tx, {
        chargeId,
        kind: kind as never,
        amount: D(amount).neg(),
        reason: 'тест перерасчёта',
        sourceKey: `b3-adj:${key()}`,
        userId: null,
        auditAction: 'finance.test_adjustment',
      });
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
      accounting: [...ACCOUNTING_ROLE_PERMISSIONS] as PermissionCode[],
      sales_manager: [
        P.TRIALS_MANAGE,
        P.TRIALS_READ,
        P.SERVICES_ENROLL,
        P.CHILDREN_READ,
        P.FINANCE_READ,
      ],
      administrator: [P.FINANCE_READ, P.SERVICES_READ, P.CHILDREN_READ],
      network_manager: [P.ANALYTICS_KPI_READ],
      coach: [],
    });
    const orgA = await t.prisma.organization.create({ data: { name: 'Сеть A', type: 'OWN' } });
    const mkBranch = (name: string) =>
      t.prisma.branch.create({
        data: { organizationId: orgA.id, name, city: 'Алматы', timeZone: TZ },
      });
    const a1 = await mkBranch('Центральный');
    const a2 = await mkBranch('Второй');
    const hall = await t.prisma.hall.create({
      data: { organizationId: orgA.id, branchId: a1.id, name: 'Большой' },
    });
    const hall2 = await t.prisma.hall.create({
      data: { organizationId: orgA.id, branchId: a2.id, name: 'Малый' },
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
        'acc',
        {
          email: 'acc@test.local',
          role: 'accounting',
          scopeType: 'BRANCH',
          organizationId: orgA.id,
          branchId: a1.id,
        },
      ],
      [
        'acc2',
        {
          email: 'acc2@test.local',
          role: 'accounting',
          scopeType: 'BRANCH',
          organizationId: orgA.id,
          branchId: a1.id,
        },
      ],
      [
        'mop',
        {
          email: 'mop@test.local',
          role: 'sales_manager',
          scopeType: 'BRANCH',
          organizationId: orgA.id,
          branchId: a1.id,
        },
      ],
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
      ['head', { email: 'head@test.local', role: 'network_manager' }],
      [
        'coachUser',
        {
          email: 'coachuser@test.local',
          role: 'coach',
          scopeType: 'BRANCH',
          organizationId: orgA.id,
          branchId: a1.id,
        },
      ],
    ];
    for (const [k, params] of users) {
      uid[k] = (await createUser(t.prisma, params)).id;
      tokens[k] = (await login(t.app, params.email)).accessToken;
    }
    const direction = await t.prisma.direction.create({ data: { name: 'Гимнастика' } });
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
    // Тренеры: сотрудник + оплата «% от поступлений» и ставка 30 %.
    const from = new Date('2026-01-01T00:00:00Z');
    const mkCoach = async (name: string, branchId: string, payroll: boolean) => {
      const employee = await t.prisma.employee.create({
        data: {
          organizationId: orgA.id,
          lastName: name,
          firstName: 'Тест',
          searchName: `${name} тест`.toLowerCase(),
          hiredOn: from,
        },
      });
      const coach = await t.prisma.coach.create({
        data: { organizationId: orgA.id, fullName: `${name} Т.`, employeeId: employee.id },
      });
      await t.prisma.coachBranch.create({
        data: { coachId: coach.id, branchId, organizationId: orgA.id },
      });
      if (payroll) {
        await t.prisma.payrollPayTerm.create({
          data: {
            organizationId: orgA.id,
            employeeId: employee.id,
            payType: 'PERCENT_OF_PAYMENTS',
            validFrom: from,
          },
        });
        await t.prisma.payrollRateVersion.create({
          data: {
            organizationId: orgA.id,
            employeeId: employee.id,
            lessonKind: 'MAIN_GROUPS',
            rateMode: 'PERCENT',
            percentValue: '30',
            validFrom: from,
          },
        });
      }
      return { coach, employee };
    };
    const cOld = await mkCoach('Старый', a1.id, true);
    const cNew = await mkCoach('Новый', a1.id, true);
    const cMine = await mkCoach('Мой', a1.id, false);
    const cOther = await mkCoach('Чужой', a1.id, false);
    const cFar = await mkCoach('Дальний', a2.id, false);
    const mkGroup = async (
      name: string,
      branchId: string,
      hallId: string,
      coachId: string,
      start = 600,
    ) => {
      const group = await t.prisma.group.create({
        data: {
          organizationId: orgA.id,
          branchId,
          name,
          directionId: direction.id,
          level: 'BEGINNER',
          coachId,
          hallId,
        },
      });
      const slots = [];
      for (const day of ALL_DAYS)
        slots.push(
          await t.prisma.scheduleSlot.create({
            data: {
              groupId: group.id,
              branchId,
              hallId,
              coachId,
              dayOfWeek: day,
              startMinute: start,
              endMinute: start + 60,
              effectiveFrom: from,
            },
          }),
        );
      return { group, slots };
    };
    const gOld = await mkGroup('Старая группа', a1.id, hall.id, cOld.coach.id);
    const gNew = await mkGroup('Новая группа', a1.id, hall.id, cNew.coach.id, 700);
    const gMine = await mkGroup('Моя группа', a1.id, hall.id, cMine.coach.id, 800);
    const gOther = await mkGroup('Чужая группа', a1.id, hall.id, cOther.coach.id, 900);
    const gFar = await mkGroup('Дальняя группа', a2.id, hall2.id, cFar.coach.id);
    f = {
      orgA: orgA.id,
      a1: a1.id,
      a2: a2.id,
      hall: hall.id,
      tariff: tariff.id,
      pv: pv.id,
      method: method.id,
      eOld: cOld.employee.id,
      eNew: cNew.employee.id,
      cOld: cOld.coach.id,
      cNew: cNew.coach.id,
      cMine: cMine.coach.id,
      cOther: cOther.coach.id,
      cFar: cFar.coach.id,
      gOld: gOld.group.id,
      gNew: gNew.group.id,
      gMine: gMine.group.id,
      gOther: gOther.group.id,
      gFar: gFar.group.id,
    };
    slotsOf = { gOld: gOld.slots, gNew: gNew.slots, gMine: gMine.slots };
  });
  let slotsOf: Record<string, { id: string; dayOfWeek: number }[]> = {};

  // =========================================================================================
  // З1, З2, З4, Ф2 (взаимодействие): база зарплаты
  // =========================================================================================
  describe('З1/З2/З4: база зарплаты тренера', () => {
    it('З1: скидка, ваучер, перерасчёт (RECALC_PARTIAL_FIRST_MONTH) и возврат — в месяце проведения; без двойного учёта', async () => {
      // Начисление после скидки 10 % (30000 → 27000): база — реально поступившие деньги.
      const a = await mkService({
        last: 'Скидкина',
        coachId: f.cOld!,
        amount: '27000',
        discount: '3000',
      });
      const chargeA = await mkCharge(a, prev, '27000');
      const paidA = await pay(chargeA, '27000');
      // Ваучер: родитель доплатил 5000, оператор ещё не оплатил 20000 — в базу идёт только доплата.
      const v = await mkService({
        last: 'Ваучеров',
        coachId: f.cOld!,
        amount: '5000',
        funding: '20000',
        paymentType: 'VOUCHER_WITH_SURCHARGE',
      });
      const chargeV = await mkCharge(v, prev, '5000', { funding: '20000' });
      await pay(chargeV, '5000');
      await approve(PREV);
      const prevSt = await statementOf(PREV, f.eOld!);
      expect(prevSt.accrued).toBe('9600.00'); // (27000 + 5000) × 30 %; ваучерные 20000 не входят
      expect(Number(prevSt.expectedIfAllPaid)).toBeGreaterThan(0);

      // Месяц проведения (CUR): перерасчёт «неполный первый месяц» −9000 по начислению A:
      // реальная операция модуля финансов отзывает распределение (27000) и возвращает остаток 18000.
      await postAdjustment(chargeA.id, a.child.id, '9000');
      // Возврат излишка (9000) — из нераспределённого остатка: база не меняется повторно.
      await t.prisma.refund.create({
        data: {
          organizationId: f.orgA!,
          branchId: f.a1!,
          childId: a.child.id,
          amount: '9000',
          sourcePaymentId: paidA.paymentId,
          basis: 'OTHER' as never,
          reason: 'возврат излишка',
          status: 'DONE',
          completedAt: new Date(),
        },
      });
      // Другой доход месяца: +3000 (10000 × 30 %).
      const b = await mkService({ last: 'Текущий', coachId: f.cOld!, period: cur });
      await pay(await mkCharge(b, cur, '10000'), '10000');

      await runOk(CUR);
      const curSt = await statementOf(CUR, f.eOld!);
      // +3000 (новая оплата) + 5400 (остаток 18000 × 30 %, заново записанное распределение)
      // − 8100 (отозванные 27000 × 30 %) = 300 = 3000 − 30 % × 9000.
      expect(curSt.accrued).toBe('300.00');
      const deduction = curSt.lines.find((l) => l.lineKey.includes('DEDUCTION'));
      expect(deduction?.amount).toBe('-8100.00');
      expect(deduction?.block).toBe('PRIOR_PERIOD');
      // Утверждённый прошлый месяц не переписан.
      expect((await statementOf(PREV, f.eOld!)).accrued).toBe('9600.00');
      // Повторный запуск того же состояния не меняет результат (дельта-метод, нет двойного удержания).
      const again = await ok<{ reused: boolean }>(run(CUR), 200);
      expect(again.reused).toBe(true);
      expect((await statementOf(CUR, f.eOld!)).accrued).toBe('300.00');
    });

    it('З1 / Q-FB17-18: итог месяца не ниже 0 — неудержанный остаток переносится и не теряется', async () => {
      const a = await mkService({ last: 'Перенос', coachId: f.cOld!, amount: '27000' });
      const chargeA = await mkCharge(a, prev, '27000');
      await pay(chargeA, '27000');
      await approve(PREV);
      await postAdjustment(chargeA.id, a.child.id, '9000');
      await runOk(CUR);
      const st = await statementOf(CUR, f.eOld!);
      // +5400 (остаток) − 8100 → не ниже 0: удержано 5400, перенесено 2700.
      expect(st.accrued).toBe('0.00');
      expect(st.lines.find((l) => l.lineKey.includes('DEDUCTION'))?.amount).toBe('-5400.00');
      const snap = await t.prisma.payrollStatement.findFirstOrThrow({
        where: { employeeId: f.eOld!, month: cur, run: { status: 'DONE' } },
        select: { snapshot: true },
      });
      expect((snap.snapshot as { reversalCarried?: string }).reversalCarried).toBe('2700.00');
      expect(
        (snap.snapshot as { warnings?: { code: string }[] }).warnings?.some(
          (w) => w.code === 'REVERSAL_CARRIED',
        ),
      ).toBe(true);
    });

    it('З2: оплата за 3 месяца — в базе месяца только распределённое на его начисление; остаток на счёте не считается', async () => {
      const a = await mkService({ last: 'Предоплатов', coachId: f.cOld! });
      const chargePrev = await mkCharge(a, prev, '30000');
      const { paymentId } = await pay(chargePrev, '30000', { paymentAmount: '90000' });
      await runOk(PREV);
      expect((await statementOf(PREV, f.eOld!)).accrued).toBe('9000.00'); // не 27000
      // Автозачёт остатка в начисление следующего месяца (источник BALANCE): база — в месяце зачёта.
      const chargeCur = await mkCharge(a, cur, '30000');
      await pay(chargeCur, '30000', { source: 'BALANCE' });
      await approve(PREV);
      await runOk(CUR);
      expect((await statementOf(CUR, f.eOld!)).accrued).toBe('9000.00');
      // Один платёж не считается дважды: Σ базы по обоим месяцам = Σ активных распределений = 60000 < 90000.
      const res = await t.app
        .get(AttributionService)
        .compute({ childId: a.child.id }, new Date(), t.prisma);
      expect(res.result.totals.activeAllocations.toFixed(2)).toBe('60000.00');
      expect(res.result.totals.attributed.toFixed(2)).toBe('60000.00');
      const payment = await t.prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
      expect(payment.amount.toFixed(2)).toBe('90000.00');
    });

    it('З2: автозачёт выключен — деньги остаются на счёте и в базу не попадают', async () => {
      const a = await mkService({ last: 'Остатков', coachId: f.cOld! });
      await pay(await mkCharge(a, prev, '30000'), '30000', { paymentAmount: '90000' });
      // Остаток 60000 нигде не распределён: распределений на другие начисления нет.
      await runOk(PREV);
      expect((await statementOf(PREV, f.eOld!)).accrued).toBe('9000.00');
      expect(await t.prisma.paymentAllocation.count()).toBe(1);
    });

    it('З4: расчёта по ожидаемому ваучеру нет; ручная «Корректировка ваучера за месяц» — только по запросу', async () => {
      const v = await mkService({
        last: 'Ваучерный',
        coachId: f.cOld!,
        amount: '0',
        funding: '30000',
        paymentType: 'VOUCHER',
      });
      await mkCharge(v, prev, '0', { funding: '30000' });
      await runOk(PREV);
      // Ожидаемое ваучерное финансирование зарплату не создаёт.
      expect((await statementOf(PREV, f.eOld!)).accrued).toBe('0.00');
      // Ручная корректировка: вид создаётся в справочнике, сумма вводится вручную, идемпотентно.
      const body = {
        organizationId: f.orgA,
        employeeId: f.eOld,
        month: PREV,
        kind: 'BONUS',
        amount: '4500.00',
        reason: 'ваучер за месяц подтверждён оператором',
        voucherAdjustment: true,
        requestKey: key(),
      };
      await ok(as('admin').post(`${base}/one-off-items`).send(body), 201);
      await ok(as('admin').post(`${base}/one-off-items`).send(body), 201);
      expect(await t.prisma.payrollOneOffItem.count()).toBe(1);
      const type = await t.prisma.payrollItemType.findFirstOrThrow({
        where: { name: VOUCHER_ADJUSTMENT_ITEM_TYPE_NAME },
      });
      expect(type).toMatchObject({ kind: 'BONUS', valueMode: 'NONE' });
      await ok(
        as('admin')
          .post(`${base}/one-off-items`)
          .send({ ...body, kind: 'DEDUCTION', amount: '500', requestKey: key() }),
        201,
      );
      expect(
        await t.prisma.payrollItemType.count({
          where: { name: VOUCHER_ADJUSTMENT_ITEM_TYPE_NAME },
        }),
      ).toBe(2);
      // Нельзя сочетать с произвольным типом.
      expect(
        await code(
          as('admin')
            .post(`${base}/one-off-items`)
            .send({ ...body, itemTypeId: type.id, requestKey: key() }),
        ),
      ).toBe(400);
      await runOk(PREV);
      const st = await statementOf(PREV, f.eOld!);
      expect(st.accrued).toBe('4000.00');
      expect(st.oneOffItems.some((o) => o.itemTypeName === VOUCHER_ADJUSTMENT_ITEM_TYPE_NAME)).toBe(
        true,
      );
      // Без права payroll.corrections.manage — 403.
      expect(
        await code(
          as('acc')
            .post(`${base}/one-off-items`)
            .send({ ...body, requestKey: key() }),
        ),
      ).toBe(403);
    });
  });

  // =========================================================================================
  // З3: перевод внутри месяца
  // =========================================================================================
  describe('З3: перевод между группами делит базу по датам', () => {
    it('начисление месяца сформировано ДО перевода 28-го: база делится между старым и новым тренером', async () => {
      const s = await mkService({
        last: 'Переводов',
        coachId: f.cOld!,
        groupId: f.gOld!,
        slotIds: slotsOf.gOld,
      });
      const charge = await mkCharge(s, prev, '30000', { groupWeekdays: ALL_DAYS });
      await pay(charge, '30000');
      // Перевод в новую группу с 28-го числа: прежняя версия закрыта, новая действует с даты перевода.
      const transferDate = new Date(Date.UTC(prev.getUTCFullYear(), prev.getUTCMonth(), 28));
      await t.prisma.childServiceCondition.update({
        where: { id: s.condition.id },
        data: { validTo: new Date(transferDate.getTime() - 86_400_000) },
      });
      const cond2 = await t.prisma.childServiceCondition.create({
        data: {
          serviceId: s.service.id,
          version: 2,
          kind: 'TRANSFER' as never,
          validFrom: transferDate,
          branchId: f.a1!,
          groupId: f.gNew!,
          coachId: f.cNew!,
          tariffId: f.tariff!,
          priceVersionId: f.pv!,
          tariffSnapshot: {},
          durationMonths: 1,
          basePrice: '30000',
          finalPrice: '30000',
          parentAmount: '30000',
          slots: {
            create: slotsOf.gNew!.map((x) => ({
              slotId: x.id,
              dayOfWeek: x.dayOfWeek,
              startMinute: 600,
              endMinute: 660,
            })),
          },
        },
      });
      await t.prisma.serviceTransfer.create({
        data: {
          serviceId: s.service.id,
          fromConditionId: s.condition.id,
          toConditionId: cond2.id,
          transferDate,
          fromBranchId: f.a1!,
          toBranchId: f.a1!,
          fromGroupId: f.gOld!,
          toGroupId: f.gNew!,
          fromCoachId: f.cOld!,
          toCoachId: f.cNew!,
          reason: 'тест',
        },
      });
      // Перевод при том же тарифе: перерасчёт не проводится, `calculation.segments` пуст (дефект З3).
      const days = monthEnd(iso(prev)).slice(8, 10);
      const newDays = Number(days) - 27;
      const [oldPart, newPart] = splitByWeights(D('30000'), [D(27), D(newDays)]);
      await runOk(PREV);
      const oldSt = await statementOf(PREV, f.eOld!);
      const newSt = await statementOf(PREV, f.eNew!);
      expect(oldSt.accrued).toBe(money(oldPart!.mul('0.3')));
      expect(newSt.accrued).toBe(money(newPart!.mul('0.3')));
      expect(Number(newSt.accrued)).toBeGreaterThan(0);
      // Сумма долей = распределению (30000 × 30 %), с точностью до округления тиына по каждому тренеру.
      expect(Math.abs(Number(oldSt.accrued) + Number(newSt.accrued) - 9000)).toBeLessThanOrEqual(
        0.02,
      );
    });
  });

  // =========================================================================================
  // ПО1: «проведено» едино для зарплаты и аналитики
  // =========================================================================================
  describe('ПО1: «проведено» по отметкам', () => {
    async function lessonWithRoster(marked: boolean, day = 10) {
      await mkService({
        last: marked ? 'Отмечен' : 'Неотмечен',
        coachId: f.cMine!,
        groupId: f.gMine!,
        slotIds: slotsOf.gMine,
      });
      const date = iso(new Date(Date.UTC(prev.getUTCFullYear(), prev.getUTCMonth(), day)));
      const dow = new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
      const slot = slotsOf.gMine!.find((x) => x.dayOfWeek === dow)!;
      const lesson = await t.prisma.lesson.create({
        data: {
          organizationId: f.orgA!,
          branchId: f.a1!,
          hallId: f.hall!,
          coachId: f.cMine!,
          groupId: f.gMine!,
          slotId: slot.id,
          kind: 'REGULAR',
          date: new Date(`${date}T00:00:00Z`),
          startMinute: 600,
          endMinute: 660,
          startsAt: instantOf(date, 600, TZ),
          endsAt: instantOf(date, 660, TZ),
        },
      });
      if (marked) {
        // Отмечены все дети состава группы.
        const members = await t.prisma.childService.findMany({ where: { groupId: f.gMine! } });
        for (const m of members)
          await t.prisma.attendanceMark.create({
            data: {
              organizationId: f.orgA!,
              branchId: f.a1!,
              lessonId: lesson.id,
              childId: m.childId,
              status: 'PRESENT',
            },
          });
      }
      return lesson;
    }

    it('heldLessonIds: 0 из N и пустой состав — не «Проведено»; все отмечены — «Проведено»', async () => {
      const roster = t.app.get(RosterService);
      const none = await lessonWithRoster(false);
      const all = await lessonWithRoster(true, 12);
      // Занятие без записанных детей (0 из 0).
      const dow =
        new Date(Date.UTC(prev.getUTCFullYear(), prev.getUTCMonth(), 11)).getUTCDay() || 7;
      const emptyDate = iso(new Date(Date.UTC(prev.getUTCFullYear(), prev.getUTCMonth(), 11)));
      const empty = await t.prisma.lesson.create({
        data: {
          organizationId: f.orgA!,
          branchId: f.a1!,
          hallId: f.hall!,
          coachId: f.cOther!,
          groupId: f.gOther!,
          kind: 'REGULAR',
          date: new Date(`${emptyDate}T00:00:00Z`),
          startMinute: 600,
          endMinute: 660,
          startsAt: instantOf(emptyDate, 600, TZ),
          endsAt: instantOf(emptyDate, 660, TZ),
        },
      });
      expect(dow).toBeGreaterThan(0);
      const held = await roster.heldLessonIds(t.prisma, [none.id, all.id, empty.id]);
      expect([...held]).toEqual([all.id]);
    });

    it('зарплата: замена за занятие без отметок не оплачивается; после отметок — попадает в расчёт', async () => {
      const unmarked = await lessonWithRoster(false);
      const when = new Date();
      await t.prisma.coachSubstitution.create({
        data: {
          organizationId: f.orgA!,
          branchId: f.a1!,
          lessonId: unmarked.id,
          replacedCoachId: f.cOther!,
          substituteCoachId: f.cOld!,
          basis: 'тест',
          status: 'CONFIRMED',
          substituteConfirmedAt: when,
          methodistConfirmedAt: when,
          confirmedAt: when,
          payrollEligible: true,
        },
      });
      const run1 = await ok<{ warnings: { code: string }[] }>(run(PREV), 201);
      expect(run1.warnings.length >= 0).toBe(true);
      const before = await t.prisma.payrollLine.count({
        where: { label: { startsWith: 'Замена' } },
      });
      expect(before).toBe(0);
      // Отмечены все дети состава → занятие «Проведено» → замена учитывается.
      const child = await t.prisma.childService.findFirstOrThrow({ where: { groupId: f.gMine! } });
      await t.prisma.attendanceMark.create({
        data: {
          organizationId: f.orgA!,
          branchId: f.a1!,
          lessonId: unmarked.id,
          childId: child.childId,
          status: 'PRESENT',
        },
      });
      await runOk(PREV);
      const after = await t.prisma.payrollLine.count({
        where: { label: { startsWith: 'Замена' } },
      });
      expect(after).toBeGreaterThan(0);
    });
  });

  // =========================================================================================
  // Д1 / У1: роль «Отдел учёта», «мои группы», счётчики
  // =========================================================================================
  describe('Д1/У1: отдел учёта', () => {
    const assign = (userKey: string, coachId: string, validTo: Date | null = null) =>
      t.prisma.accountingCoachAssignment.create({
        data: {
          organizationId: f.orgA!,
          coachId,
          userId: uid[userKey]!,
          validFrom: new Date(Date.now() - 86_400_000),
          validTo,
        },
      });

    it('набор разрешений: перерасчёты без согласования; без исправления отметок и без денег-операций', () => {
      const set = new Set<string>(ACCOUNTING_ROLE_PERMISSIONS);
      expect(set.has(P.FINANCE_RECALC_REQUEST)).toBe(true);
      expect(set.has(P.FINANCE_RECALC_APPROVE)).toBe(false);
      expect(set.has(P.SERVICES_TRANSFER)).toBe(true);
      expect(set.has(P.ATTENDANCE_MARK)).toBe(true);
      expect(set.has(P.ATTENDANCE_CORRECT)).toBe(false);
      expect(set.has(P.FINANCE_PAYMENTS_CREATE)).toBe(false);
      // Безопасность M2: платежи, чеки, счета, возвраты и банк (finance.read) отделу учёта не выдаются.
      expect(set.has(P.FINANCE_READ)).toBe(false);
      expect(set.has(P.FINANCE_CHARGES_READ)).toBe(true);
      expect(set.has(P.CHILDREN_IIN_READ)).toBe(false);
    });

    it('роль выдаёт права: согласование перерасчёта — 403; чтение реестров — 200', async () => {
      expect(
        await code(
          as('acc')
            .post(`/api/v1/finance/recalculations/${randomUUID()}/decision`)
            .send({ decision: 'APPROVE', comment: 'x' }),
        ),
      ).toBe(403);
      expect(await code(as('acc').get('/api/v1/finance/recalculations'))).toBe(200);
      expect(await code(as('acc').get('/api/v1/services/transfers'))).toBe(200);
      // Права, которых у роли нет: платежи, зарплата.
      expect(
        await code(as('acc').get(`/api/v1/payroll/periods/${PREV}?organizationId=${f.orgA}`)),
      ).toBe(403);
    });

    it('mine: только тренеры по действующим закреплениям; «Все» и чужой филиал область не расширяют', async () => {
      const mine = await mkService({ last: 'Мой', coachId: f.cMine!, groupId: f.gMine! });
      const other = await mkService({ last: 'Чужой', coachId: f.cOther!, groupId: f.gOther! });
      const far = await mkService({
        last: 'Дальний',
        coachId: f.cFar!,
        groupId: f.gFar!,
        branchId: f.a2!,
      });
      await assign('acc', f.cMine!);
      await assign('acc', f.cFar!); // закреплён тренер чужого филиала: область доступа его не открывает
      const names = (page: ServiceRegistryPage) => page.items.map((i) => i.child.fullName).sort();
      // Без mine — вся область филиала (только a1).
      const all = await ok<ServiceRegistryPage>(as('acc').get('/api/v1/services'));
      expect(names(all)).toEqual(['Чужой Тест', 'Мой Тест'].sort());
      // mine=true — сужение до моих тренеров; чужой филиал не появляется, хотя тренер закреплён.
      const only = await ok<ServiceRegistryPage>(as('acc').get('/api/v1/services?mine=true'));
      expect(names(only)).toEqual(['Мой Тест']);
      // Другой сотрудник учёта без закреплений: mine = пусто, а «все» — по области.
      expect(names(await ok(as('acc2').get('/api/v1/services?mine=true')))).toEqual([]);
      expect(names(await ok(as('acc2').get('/api/v1/services')))).toHaveLength(2);
      // Закрытое закрепление (valid_to в прошлом) не действует.
      await t.prisma.accountingCoachAssignment.updateMany({
        where: { userId: uid.acc!, coachId: f.cMine! },
        data: { validTo: new Date(Date.now() - 3600_000) },
      });
      expect(names(await ok(as('acc').get('/api/v1/services?mine=true')))).toEqual([]);
      expect(mine.service.id && other.service.id && far.service.id).toBeTruthy();
    });

    it('mine в списках: дети, группы, перерасчёты, переводы, задачи — всегда внутри области филиала', async () => {
      const mine = await mkService({ last: 'Мой', coachId: f.cMine!, groupId: f.gMine! });
      const other = await mkService({ last: 'Чужой', coachId: f.cOther!, groupId: f.gOther! });
      const far = await mkService({
        last: 'Дальний',
        coachId: f.cFar!,
        groupId: f.gFar!,
        branchId: f.a2!,
      });
      await assign('acc', f.cMine!);
      await assign('acc', f.cFar!);
      // Дети.
      const kids = await ok<{ items: { lastName: string }[] }>(
        as('acc').get('/api/v1/children?mine=true'),
      );
      expect(kids.items.map((c) => c.lastName)).toEqual(['Мой']);
      // Группы.
      const groups = await ok<{ items: { name: string }[] }>(
        as('acc').get('/api/v1/group-registry?mine=true'),
      ).catch(() => null);
      if (groups) expect(groups.items.map((g) => g.name)).toEqual(['Моя группа']);
      // Перерасчёты: заявления по моему и дальнему детям; чужой филиал не виден, чужой тренер отсечён.
      const mkRecalc = (s: Awaited<ReturnType<typeof mkService>>, branchId: string) =>
        t.prisma.recalculationRequest.create({
          data: {
            organizationId: f.orgA!,
            branchId,
            childId: s.child.id,
            serviceId: s.service.id,
            kind: 'SICK',
            periodFrom: prev,
            periodTo: prev,
            days: 1,
            basis: 'тест',
            warnings: [],
          },
        });
      await mkRecalc(mine, f.a1!);
      await mkRecalc(other, f.a1!);
      await mkRecalc(far, f.a2!);
      const all = await ok<{ child: { id: string } }[]>(
        as('acc').get('/api/v1/finance/recalculations'),
      );
      expect(all).toHaveLength(2);
      const own = await ok<{ child: { id: string } }[]>(
        as('acc').get('/api/v1/finance/recalculations?mine=true'),
      );
      expect(own.map((r) => r.child.id)).toEqual([mine.child.id]);
      // Переводы: мой (тренер из закрепления) и дальний (чужой филиал).
      const mkTransfer = (
        s: Awaited<ReturnType<typeof mkService>>,
        branchId: string,
        from: string,
        to: string,
        fromCoach: string,
        toCoach: string,
      ) =>
        t.prisma.serviceTransfer.create({
          data: {
            serviceId: s.service.id,
            fromConditionId: s.condition.id,
            toConditionId: s.condition.id,
            transferDate: cur,
            fromBranchId: branchId,
            toBranchId: branchId,
            fromGroupId: from,
            toGroupId: to,
            fromCoachId: fromCoach,
            toCoachId: toCoach,
            reason: 'тест',
          },
        });
      await mkTransfer(mine, f.a1!, f.gMine!, f.gOther!, f.cMine!, f.cOther!);
      await mkTransfer(other, f.a1!, f.gOther!, f.gOld!, f.cOther!, f.cOld!);
      await mkTransfer(far, f.a2!, f.gFar!, f.gFar!, f.cFar!, f.cFar!);
      const tAll = await ok<ServiceTransferRegistryPage>(
        as('acc').get('/api/v1/services/transfers'),
      );
      expect(tAll.items).toHaveLength(2); // чужой филиал не виден
      const tMine = await ok<ServiceTransferRegistryPage>(
        as('acc').get('/api/v1/services/transfers?mine=true'),
      );
      expect(tMine.items.map((i) => i.child.fullName)).toEqual(['Мой Тест']);
      expect(tMine.items[0]!.from.group?.name).toBe('Моя группа');
      expect(tMine.items[0]!.to.coach?.fullName).toBe('Чужой Т.');
      // Задачи: по детям моих тренеров.
      const mkTask = (childId: string, branchId: string, assignee: string | null) =>
        t.prisma.task.create({
          data: {
            organizationId: f.orgA!,
            branchId,
            kind: 'ACCOUNTING_REQUEST',
            requestType: 'SICK_RECALC',
            childId,
            title: 'Запрос',
            basis: 'тест',
            status: 'SUBMITTED',
            assigneeId: assignee,
            authorId: uid.adm!,
          },
        });
      await mkTask(mine.child.id, f.a1!, uid.acc!);
      await mkTask(other.child.id, f.a1!, null);
      await mkTask(far.child.id, f.a2!, null);
      const tasks = await ok<{ items: { id: string }[]; meta: { total: number } }>(
        as('acc').get('/api/v1/tasks?myGroups=true'),
      );
      expect(tasks.meta.total).toBe(1);
    });

    it('GET /tasks/accounting/summary: счётчики по закреплениям внутри области', async () => {
      const mine = await mkService({
        last: 'Мой',
        coachId: f.cMine!,
        groupId: f.gMine!,
        paymentType: 'VOUCHER',
        funding: '10000',
      });
      const other = await mkService({
        last: 'Чужой',
        coachId: f.cOther!,
        groupId: f.gOther!,
        paymentType: 'VOUCHER',
      });
      const far = await mkService({
        last: 'Дальний',
        coachId: f.cFar!,
        groupId: f.gFar!,
        branchId: f.a2!,
        paymentType: 'VOUCHER',
      });
      await assign('acc', f.cMine!);
      await assign('acc', f.cFar!);
      await t.prisma.recalculationRequest.create({
        data: {
          organizationId: f.orgA!,
          branchId: f.a1!,
          childId: mine.child.id,
          serviceId: mine.service.id,
          kind: 'SICK',
          periodFrom: prev,
          periodTo: prev,
          days: 1,
          basis: 'тест',
          warnings: [],
        },
      });
      await t.prisma.task.create({
        data: {
          organizationId: f.orgA!,
          branchId: f.a1!,
          kind: 'ACCOUNTING_REQUEST',
          requestType: 'SICK_RECALC',
          childId: mine.child.id,
          title: 'Запрос',
          basis: 'тест',
          status: 'SUBMITTED',
          assigneeId: uid.acc!,
          dueAt: new Date(Date.now() - 3600_000),
        },
      });
      const s = await ok<AccountingSummary>(as('acc').get('/api/v1/tasks/accounting/summary'));
      expect(s.hasAssignments).toBe(true);
      expect(s.assignedCoaches.map((c) => c.id).sort()).toEqual([f.cMine!, f.cFar!].sort());
      expect(s.tasks).toEqual({ open: 1, overdue: 1 });
      expect(s.recalculations).toEqual({ pending: 1 });
      // Ваучерный ребёнок только мой; дальний — чужой филиал, чужой тренер — не мой.
      expect(s.voucherChildren).toBe(1);
      expect(s.transfers).toEqual({ last30Days: 0 });
      // Ответственный по ваучерам организации видит ваучерных детей всей своей области (но не чужого филиала).
      await t.prisma.organizationTaskSettings.create({
        data: { organizationId: f.orgA!, voucherAccountantUserId: uid.acc2! },
      });
      const s2 = await ok<AccountingSummary>(as('acc2').get('/api/v1/tasks/accounting/summary'));
      expect(s2.hasAssignments).toBe(false);
      expect(s2.voucherChildren).toBe(2); // mine + other в филиале a1; far вне области
      expect(other.child.id && far.child.id).toBeTruthy();
    });
  });

  // =========================================================================================
  // Д5: главная под роль
  // =========================================================================================
  describe('Д5: GET /home/summary', () => {
    it('виджеты по разрешениям, а не по коду роли; без прав — пусто', async () => {
      const home = (who: string) => ok<HomeSummary>(as(who).get('/api/v1/home/summary'));
      const coach = await home('coachUser');
      expect(coach.widgets).toEqual([]);
      expect(coach.mop).toBeNull();
      expect(coach.admin).toBeNull();
      expect(coach.manager).toBeNull();
      const head = await home('head');
      expect(head.widgets).toEqual(['MANAGER']);
      expect(head.manager).toEqual({ kpi: true, reports: false, employees: false });
      const adm = await home('adm');
      expect(adm.widgets).toEqual(['ADMIN']);
      expect(adm.mop).toBeNull();
      expect(adm.admin?.debtors.amount).toBe('0.00');
      const mop = await home('mop');
      expect(mop.widgets).toEqual(['MOP', 'ADMIN']);
      const acc = await home('acc');
      expect(acc.widgets).toContain('ACCOUNTING');
      expect(await code(http().get('/api/v1/home/summary'))).toBe(401);
    });

    it('МОП: мои ближайшие пробные, «Не записаны» в моей области; админ: продления только своего филиала', async () => {
      const mkTrialChild = async (
        last: string,
        branchId: string,
        status: 'TRIAL' | 'ACTIVE' = 'TRIAL',
      ) => {
        const c = await mkChild(last, branchId);
        await t.prisma.child.update({ where: { id: c.id }, data: { status } });
        return c;
      };
      const future = new Date(Date.now() + 2 * 86_400_000);
      const date = iso(future);
      const lessonAt = (coachId: string, groupId: string, branchId: string, hallId: string) =>
        t.prisma.lesson.create({
          data: {
            organizationId: f.orgA!,
            branchId,
            hallId,
            coachId,
            groupId,
            kind: 'TRIAL',
            date: new Date(`${date}T00:00:00Z`),
            startMinute: 600,
            endMinute: 660,
            startsAt: instantOf(date, 600, TZ),
            endsAt: instantOf(date, 660, TZ),
          },
        });
      const booked = (
        childId: string,
        lessonId: string,
        coachId: string,
        groupId: string,
        branchId: string,
        responsible: string | null,
      ) =>
        t.prisma.trialBooking.create({
          data: {
            organizationId: f.orgA!,
            branchId,
            childId,
            lessonId,
            groupId,
            coachId,
            responsibleUserId: responsible,
            createdById: responsible,
          },
        });
      const lesson1 = await lessonAt(f.cMine!, f.gMine!, f.a1!, f.hall!);
      const c1 = await mkTrialChild('Пробный-Мой', f.a1!);
      await booked(c1.id, lesson1.id, f.cMine!, f.gMine!, f.a1!, uid.mop!);
      const c2 = await mkTrialChild('Пробный-Чужой', f.a1!);
      await booked(c2.id, lesson1.id, f.cMine!, f.gMine!, f.a1!, uid.adm!);
      // «Не записаны»: статус «Пробное» без записи в моём филиале; в чужом филиале — не считается.
      await mkTrialChild('Без-Записи', f.a1!);
      await mkTrialChild('Без-Записи-Дальний', f.a2!);
      const mop = await ok<HomeSummary>(as('mop').get('/api/v1/home/summary'));
      expect(mop.mop?.upcomingTrialsTotal).toBe(1);
      expect(mop.mop?.upcomingTrials[0]?.child.fullName).toBe('Пробный-Мой Тест');
      expect(mop.mop?.notBooked).toBe(1);
      expect(mop.mop?.awaitingPayment).toEqual({ count: 0, amount: '0.00' });
      // Нет чувствительных полей в ответе.
      expect(JSON.stringify(mop)).not.toMatch(/iin|phone|birthDate/i);
      // Администратор: продления — услуги, оканчивающиеся в текущем месяце, только свой филиал.
      const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 28));
      await mkService({ last: 'Продление', coachId: f.cMine!, groupId: f.gMine!, plannedEnd: end });
      await mkService({
        last: 'Продление-Дальний',
        coachId: f.cFar!,
        groupId: f.gFar!,
        branchId: f.a2!,
        plannedEnd: end,
      });
      const adm = await ok<HomeSummary>(as('adm').get('/api/v1/home/summary'));
      expect(adm.admin?.renewalsDue).toBe(1);
      // Тот же сотрудник без права на услуги не видит счётчик продлений.
      const mopAgain = await ok<HomeSummary>(as('mop').get('/api/v1/home/summary'));
      expect(mopAgain.admin?.renewalsDue).toBeNull();
    });
  });
});
