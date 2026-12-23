import {
  PERMISSIONS,
  type ExpenseCategoryView,
  type ExpenseCreateResult,
  type ExpenseView,
  type PermissionCode,
  type PnlCorrectionsResult,
  type PnlDrillResult,
  type PnlFixationView,
  type PnlReport,
  type PnlRevenueReport,
} from '@izumrud/shared';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prevMonth } from '../src/modules/finance/domain/billing.js';
import { currentMonth, today } from '../src/modules/finance/finance-core.js';
import {
  FakeStorage,
  createTestApp,
  createUser,
  login,
  resetDatabase,
  grantFranchisePackage,
  seedCatalog,
  type TestApp,
} from './support/test-app.js';

/**
 * ОПиУ, реестр расходов, фиксация месяца (ТЗ 2.5.16; ADR-062, ADR-067) на реальной PostgreSQL (`*_test`).
 * Данные синтетические. Месяц отчёта — текущий; «прошлый» месяц — предыдущий.
 */
const P = PERMISSIONS;
const api = '/api/v1';
const M = currentMonth();
const PREV = prevMonth(M);
const DAY = today();
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');

const READER: PermissionCode[] = [P.PNL_READ, P.FINANCE_REPORTS_READ, P.EXPENSES_READ];
const WRITER: PermissionCode[] = [...READER, P.EXPENSES_MANAGE, P.PNL_EXPORT];

describe('ОПиУ, расходы и снимки периодов (integration, PostgreSQL)', () => {
  let t: TestApp;
  const storage = new FakeStorage();
  const tokens: Record<string, string> = {};
  const f: Record<string, string> = {};
  const http = () => request(t.app.getHttpServer());
  const get = (who: string, url: string) =>
    http().get(`${api}${url}`).set('Authorization', `Bearer ${tokens[who]}`);
  const post = (who: string, url: string, body: object = {}) =>
    http().post(`${api}${url}`).set('Authorization', `Bearer ${tokens[who]}`).send(body);
  const put = (who: string, url: string, body: object) =>
    http().put(`${api}${url}`).set('Authorization', `Bearer ${tokens[who]}`).send(body);
  const patch = (who: string, url: string, body: object) =>
    http().patch(`${api}${url}`).set('Authorization', `Bearer ${tokens[who]}`).send(body);

  async function ok<T>(p: PromiseLike<request.Response>, status = 200): Promise<T> {
    const res = await p;
    if (res.status !== status)
      throw new Error(`expected ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body as T;
  }
  const status = async (p: PromiseLike<request.Response>) => (await p).status;
  let key = 0;
  const rk = () => `req-key-${Date.now()}-${++key}-${Math.random().toString(16).slice(2, 8)}`;

  const report = (who: string, org = f.orgA, extra = '') =>
    ok<PnlReport>(get(who, `/pnl?organizationId=${org}&month=${M}${extra}`));
  const revenue = (who: string, org = f.orgA) =>
    ok<PnlRevenueReport>(get(who, `/pnl/revenue-report?organizationId=${org}&month=${M}`));

  async function createExpense(
    who: string,
    over: Record<string, string | undefined> = {},
    file: Buffer | null = PDF,
  ) {
    let r = http()
      .post(`${api}/expenses`)
      .set('Authorization', `Bearer ${tokens[who]}`)
      .field('organizationId', over.organizationId ?? f.orgA!)
      .field('categoryId', over.categoryId ?? f.catRent!)
      .field('period', over.period ?? M)
      .field('expenseDate', over.expenseDate ?? DAY)
      .field('amount', over.amount ?? '10000.00')
      .field('basis', over.basis ?? 'Договор аренды №1')
      .field('requestKey', over.requestKey ?? rk());
    if (over.branchId !== '') r = r.field('branchId', over.branchId ?? f.brA1!);
    if (over.acknowledgeDuplicate) r = r.field('acknowledgeDuplicate', over.acknowledgeDuplicate);
    if (file) r = r.attach('file', file, { filename: 'basis.pdf', contentType: 'application/pdf' });
    return r;
  }

  async function addOrg(name: string, type: 'OWN' | 'FRANCHISE', k: string, branches: string[]) {
    const org = await t.prisma.organization.create({ data: { name, type } });
    if (type === 'FRANCHISE') await grantFranchisePackage(t.prisma, org.id);
    f[`org${k}`] = org.id;
    for (const [i, b] of branches.entries()) {
      f[`br${k}${i + 1}`] = (
        await t.prisma.branch.create({
          data: { organizationId: org.id, name: b, city: 'Алматы', timeZone: 'Asia/Almaty' },
        })
      ).id;
    }
  }
  async function addUser(k: string, params: Omit<Parameters<typeof createUser>[1], 'email'>) {
    const email = `${k.toLowerCase()}@test.local`;
    await createUser(t.prisma, { ...params, email });
    tokens[k] = (await login(t.app, email)).accessToken;
  }

  /** Ребёнок + услуга + начисление (period) в филиале; направление — по тарифу. */
  async function seedCharge(
    k: string,
    orgKey: string,
    branchKey: string,
    tariffKey: 'tariff' | 'tariffNoDir',
    amount: string,
    period = M,
    calculation: object = {},
  ) {
    const organizationId = f[`org${orgKey}`]!;
    const branchId = f[`br${branchKey}`]!;
    const tariffId = f[tariffKey]!;
    let childId = f[`child${k}`];
    if (!childId) {
      const child = await t.prisma.child.create({
        data: {
          organizationId,
          lastName: `Тестов${k}`,
          firstName: 'Ребёнок',
          birthDate: new Date('2018-01-01T00:00:00Z'),
          status: 'ACTIVE',
          searchName: `тестов${k.toLowerCase()} ребенок`,
        },
      });
      await t.prisma.childBranch.create({ data: { childId: child.id, branchId, organizationId } });
      childId = child.id;
      f[`child${k}`] = childId;
    }
    const service = await t.prisma.childService.create({
      data: {
        organizationId,
        childId,
        branchId,
        groupId: f[`group${orgKey}`]!,
        coachId: f[`coach${orgKey}`]!,
        tariffId,
        category: 'GROUP',
        startDate: new Date(`${period}T00:00:00Z`),
      },
    });
    const condition = await t.prisma.childServiceCondition.create({
      data: {
        serviceId: service.id,
        version: 1,
        kind: 'CREATED',
        validFrom: new Date(`${period}T00:00:00Z`),
        branchId,
        tariffId,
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
        organizationId,
        branchId,
        childId,
        serviceId: service.id,
        conditionId: condition.id,
        tariffId,
        priceVersionId: f.pv!,
        category: 'GROUP',
        kind: 'MONTHLY',
        period: new Date(`${period}T00:00:00Z`),
        accrualDate: new Date(`${period}T00:00:00Z`),
        amount,
        calculation,
        sourceKey: `pnl-${k}-${period}-${Math.random().toString(16).slice(2, 8)}`,
      },
    });
    f[`charge${k}`] = charge.id;
    return charge;
  }

  const adjust = (
    k: string,
    kind: 'RECALC_SICK' | 'WRITE_OFF' | 'CORRECTION',
    amount: string,
    reason = 'Тестовая корректировка',
    orgKey = 'A',
    branchKey = 'A1',
    period = M,
  ) =>
    t.prisma.chargeAdjustment.create({
      data: {
        organizationId: f[`org${orgKey}`]!,
        branchId: f[`br${branchKey}`]!,
        childId: f[`child${k}`]!,
        chargeId: f[`charge${k}`]!,
        kind,
        amount,
        netBefore: '100000',
        netAfter: (100000 + Number(amount)).toFixed(2),
        reason,
        postingPeriod: new Date(`${period}T00:00:00Z`),
        sourceKey: `adj-${k}-${Math.random().toString(16).slice(2, 10)}`,
        createdById: f.hqUser,
      },
    });

  async function pay(k: string, orgKey: string, branchKey: string, amount: string) {
    return t.prisma.payment.create({
      data: {
        organizationId: f[`org${orgKey}`]!,
        branchId: f[`br${branchKey}`]!,
        childId: f[`child${k}`]!,
        methodId: f[`method${orgKey}`]!,
        amount,
        paidOn: new Date(`${DAY}T00:00:00Z`),
      },
    });
  }
  const allocate = (paymentId: string, k: string, orgKey: string, amount: string) =>
    t.prisma.paymentAllocation.create({
      data: {
        organizationId: f[`org${orgKey}`]!,
        childId: f[`child${k}`]!,
        chargeId: f[`charge${k}`]!,
        paymentId,
        source: 'PAYMENT',
        amount,
        operationId: crypto.randomUUID(),
      },
    });

  async function seedPayroll(status: 'DRAFT' | 'APPROVED' | 'ON_APPROVAL' | 'PAID') {
    const employee = await t.prisma.employee.create({
      data: {
        organizationId: f.orgA!,
        lastName: 'Сотрудников',
        firstName: 'Тест',
        searchName: 'сотрудников тест',
        hiredOn: new Date('2026-01-01T00:00:00Z'),
      },
    });
    const period = await t.prisma.payrollPeriod.create({
      data: { organizationId: f.orgA!, month: new Date(`${M}T00:00:00Z`), status },
    });
    const run = await t.prisma.payrollRun.create({
      data: {
        organizationId: f.orgA!,
        periodId: period.id,
        month: new Date(`${M}T00:00:00Z`),
        status: 'RUNNING',
        cutoffAt: new Date(),
        requestKey: `run-${rk()}`.slice(0, 80),
        startedById: f.hqUser!,
      },
    });
    const st = await t.prisma.payrollStatement.create({
      data: {
        organizationId: f.orgA!,
        runId: run.id,
        employeeId: employee.id,
        month: new Date(`${M}T00:00:00Z`),
        accrued: '40000.00',
        taxes: '4000.00',
        net: '36000.00',
      },
    });
    await t.prisma.payrollLine.create({
      data: {
        organizationId: f.orgA!,
        statementId: st.id,
        lineKey: 'TAX:EMPLOYER:test',
        block: 'TAX',
        label: 'Налог работодателя',
        amount: '3000.00',
        basis: { payer: 'EMPLOYER' },
      },
    });
    await t.prisma.payrollLine.create({
      data: {
        organizationId: f.orgA!,
        statementId: st.id,
        lineKey: 'TAX:EMPLOYEE:test',
        block: 'TAX',
        label: 'Налог сотрудника',
        amount: '4000.00',
        basis: { payer: 'EMPLOYEE' },
      },
    });
    await t.prisma.payrollRun.update({
      where: { id: run.id },
      data: { status: 'DONE', finishedAt: new Date() },
    });
    f.payrollPeriod = period.id;
    f.payrollRun = run.id;
    return period;
  }
  async function approvePayroll(status: 'APPROVED' | 'PAID' = 'APPROVED') {
    const cur = await t.prisma.payrollPeriod.findUniqueOrThrow({ where: { id: f.payrollPeriod! } });
    if (cur.status === 'DRAFT')
      await t.prisma.payrollPeriod.update({
        where: { id: f.payrollPeriod! },
        data: { status: 'ON_APPROVAL', currentRunId: f.payrollRun! },
      });
    await t.prisma.payrollPeriod.update({
      where: { id: f.payrollPeriod! },
      data: { status: 'APPROVED', approvedAt: new Date() },
    });
    if (status === 'PAID')
      await t.prisma.payrollPeriod.update({
        where: { id: f.payrollPeriod! },
        data: { status: 'PAID', paidAt: new Date() },
      });
  }

  beforeAll(async () => {
    t = await createTestApp({ storage });
  });
  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    storage.objects.clear();
    for (const k of Object.keys(f)) delete f[k];
    await resetDatabase(t.prisma);
    await seedCatalog(t.prisma, {
      administrator: WRITER,
      branch_manager: WRITER,
      coach: [P.PNL_READ],
      network_manager: [...WRITER, P.PNL_FIX, P.PAYROLL_READ, P.ANALYTICS_FOT_READ],
    });
    await addOrg('Сеть A', 'OWN', 'A', ['Филиал A1', 'Филиал A2']);
    await addOrg('Франчайзи B', 'FRANCHISE', 'B', ['Филиал B1']);
    f.hqUser = (await createUser(t.prisma, { email: 'hq@test.local', role: 'system_admin' })).id;
    tokens.hq = (await login(t.app, 'hq@test.local')).accessToken;
    await addUser('admA', {
      role: 'administrator',
      scopeType: 'ORGANIZATION',
      organizationId: f.orgA!,
    });
    await addUser('mgrA1', {
      role: 'branch_manager',
      scopeType: 'BRANCH',
      organizationId: f.orgA!,
      branchId: f.brA1!,
    });
    await addUser('mgrA2', {
      role: 'branch_manager',
      scopeType: 'BRANCH',
      organizationId: f.orgA!,
      branchId: f.brA2!,
    });
    await addUser('admB', {
      role: 'administrator',
      scopeType: 'ORGANIZATION',
      organizationId: f.orgB!,
    });
    await addUser('onlyPnl', { role: 'coach', scopeType: 'ORGANIZATION', organizationId: f.orgA! });
    await addUser('netA', {
      role: 'network_manager',
      scopeType: 'ORGANIZATION',
      organizationId: f.orgA!,
    });

    const direction = await t.prisma.direction.create({ data: { name: 'Гимнастика' } });
    f.dir = direction.id;
    const tariff = await t.prisma.tariff.create({
      data: { name: 'Групповой (тест)', category: 'GROUP', directionId: direction.id },
    });
    const tariffNoDir = await t.prisma.tariff.create({
      data: { name: 'Разовый (тест)', category: 'GROUP' },
    });
    const pv = await t.prisma.tariffPriceVersion.create({
      data: {
        tariffId: tariff.id,
        amount: '30000',
        effectiveFrom: new Date('2026-01-01T00:00:00Z'),
        scope: 'NETWORK',
      },
    });
    f.tariff = tariff.id;
    f.tariffNoDir = tariffNoDir.id;
    f.pv = pv.id;
    for (const k of ['A', 'B'] as const) {
      const branchId = f[`br${k}1`]!;
      const organizationId = f[`org${k}`]!;
      const hall = await t.prisma.hall.create({
        data: { organizationId, branchId, name: `Зал ${k}` },
      });
      const coach = await t.prisma.coach.create({
        data: { organizationId, fullName: `Тренер ${k}` },
      });
      const group = await t.prisma.group.create({
        data: {
          organizationId,
          branchId,
          name: `Группа ${k}`,
          directionId: direction.id,
          level: 'BEGINNER',
          coachId: coach.id,
          hallId: hall.id,
        },
      });
      f[`coach${k}`] = coach.id;
      f[`group${k}`] = group.id;
      f[`method${k}`] = (
        await t.prisma.paymentMethod.create({ data: { organizationId, name: `Наличные ${k}` } })
      ).id;
    }
    // Группа/тренер для филиала A2 не нужны: услуги ребёнка A2 используют группу A1 (синтетика).
    const cats = await ok<ExpenseCategoryView[]>(
      get('hq', `/expense-categories?organizationId=${f.orgA}`),
    );
    f.catRent = cats.find((c) => c.code === 'RENT')!.id;
    f.catOther = cats.find((c) => c.code === 'OTHER')!.id;

    // Организация A, месяц M:
    //  c1 (A1, направление): 30000 (скидка 1000), перерасчёт −3000, оплата 30000 → 27000 зачтено, остаток 3000 → возврат 3000.
    //  c2 (A1, без направления): 20000, списание долга −2000, оплата 5000 → долг 13000.
    //  c3 (A2, направление): 10000, оплата 15000 → зачтено 10000, положительный остаток 5000.
    //  cB (организация B): 99999.
    await seedCharge('1', 'A', 'A1', 'tariff', '30000', M, { discountAmount: '1000.00' });
    await seedCharge('2', 'A', 'A1', 'tariffNoDir', '20000');
    await seedCharge('3', 'A', 'A2', 'tariff', '10000');
    await seedCharge('B', 'B', 'B1', 'tariff', '99999');
    await adjust('1', 'RECALC_SICK', '-3000.00', 'Справка о болезни');
    await adjust('2', 'WRITE_OFF', '-2000.00', 'Безнадёжный долг');
    const p1 = await pay('1', 'A', 'A1', '30000');
    await allocate(p1.id, '1', 'A', '27000');
    await t.prisma.refund.create({
      data: {
        organizationId: f.orgA!,
        branchId: f.brA1!,
        childId: f.child1!,
        amount: '3000.00',
        basis: 'OTHER',
        reason: 'Возврат остатка после перерасчёта',
        sourcePaymentId: p1.id,
        status: 'DONE',
        completedAt: new Date(),
      },
    });
    const p2 = await pay('2', 'A', 'A1', '5000');
    await allocate(p2.id, '2', 'A', '5000');
    const p3 = await pay('3', 'A', 'A2', '15000');
    await allocate(p3.id, '3', 'A', '10000');
  });

  // ------------------------------------------------------------------------------------------
  it('доход = начисления за оказанные услуги месяца; оплачено/долг/возврат/остатки — справочно; возврат не вычитается повторно', async () => {
    const r = await report('hq');
    const t0 = r.totals;
    expect(t0.charged).toBe('60000.00'); // 30000 + 20000 + 10000, организация B не входит
    expect(t0.discounts).toBe('1000.00'); // справочно: уже внутри charged
    expect(t0.recalculations).toBe('-3000.00');
    expect(t0.writeOffs).toBe('-2000.00'); // справочно, доход не уменьшает (Q-FIN-OPIU-01)
    // Возврат 3000 — следствие перерасчёта −3000: доход уменьшен ровно один раз.
    expect(t0.incomeAfterCorrections).toBe('57000.00');
    expect(t0.refunds).toBe('3000.00');
    expect(t0.paid).toBe('50000.00'); // оплачено ≠ начислено
    expect(t0.debt).toBe('13000.00'); // c2: 20000 − 2000 − 5000
    expect(r.positiveBalances).toBe('5000.00'); // остаток c3; не доход
    expect(r.classificationApproved).toBe(false);
    expect(r.unavailable.find((u) => u.field === 'chargedQuestioned')?.questionId).toBe(
      'Q-FIN-OPIU-02',
    );
    // Разрез филиал × направление, «Без направления».
    const a1 = r.rows.find((x) => x.level === 'BRANCH' && x.branchId === f.brA1)!;
    expect(a1.figures.charged).toBe('50000.00');
    const dirRows = r.rows.filter((x) => x.level === 'DIRECTION' && x.branchId === f.brA1);
    expect(dirRows.map((x) => [x.directionName, x.figures.charged])).toEqual([
      ['Гимнастика', '30000.00'],
      ['Без направления', '20000.00'],
    ]);
    expect(dirRows[0]!.figures.paid).toBeNull(); // платёж не привязан к направлению
    // Все суммы — строки с двумя знаками.
    for (const v of Object.values(r.totals)) if (v !== null) expect(v).toMatch(/^-?\d+\.\d{2}$/);
  });

  it('детализация: сумма первичных операций равна ячейке отчёта; область сохраняется', async () => {
    const r = await report('hq');
    const cases: [string, string][] = [
      ['CHARGED', r.totals.charged],
      ['RECALCULATIONS', r.totals.recalculations],
      ['WRITE_OFFS', r.totals.writeOffs],
      ['DISCOUNTS', r.totals.discounts],
      ['PAID', r.totals.paid!],
      ['REFUNDS', r.totals.refunds!],
      ['DEBT', r.totals.debt],
    ];
    for (const [metric, expected] of cases) {
      const d = await ok<PnlDrillResult>(
        get('hq', `/pnl/drill?organizationId=${f.orgA}&month=${M}&metric=${metric}`),
      );
      expect(d.totalAmount, metric).toBe(expected);
      expect(d.items.length, metric).toBeGreaterThan(0);
      // Первичные записи — только организации A.
      expect(d.items.every((i) => i.id !== f.chargeB)).toBe(true);
    }
    const dir = await ok<PnlDrillResult>(
      get('hq', `/pnl/drill?organizationId=${f.orgA}&month=${M}&metric=CHARGED&directionId=none`),
    );
    expect(dir.totalAmount).toBe('20000.00');
    // Руководитель филиала A1 видит в детализации только свой филиал.
    const mine = await ok<PnlDrillResult>(
      get('mgrA1', `/pnl/drill?organizationId=${f.orgA}&month=${M}&metric=CHARGED`),
    );
    expect(mine.totalAmount).toBe('50000.00');
    expect(mine.items.every((i) => i.branchId === f.brA1)).toBe(true);
    // Оплата по направлению не определена.
    expect(
      await status(
        get(
          'hq',
          `/pnl/drill?organizationId=${f.orgA}&month=${M}&metric=PAID&directionId=${f.dir}`,
        ),
      ),
    ).toBe(400);
  });

  it('ФОТ — только из проведённого расчёта (APPROVED/PAID); без права payroll+analytics.fot суммы не раскрываются', async () => {
    await seedPayroll('DRAFT');
    let r = await report('hq');
    expect(r.fot?.status).toBe('NOT_POSTED');
    expect(r.totals.expensesFot).toBe('0.00');
    expect(r.warnings.some((w) => w.code === 'PAYROLL_NOT_POSTED')).toBe(true);
    await t.prisma.payrollPeriod.update({
      where: { id: f.payrollPeriod! },
      data: { status: 'ON_APPROVAL', currentRunId: f.payrollRun! },
    });
    r = await report('hq');
    expect(r.fot?.status).toBe('NOT_POSTED');
    await approvePayroll('APPROVED');
    r = await report('hq');
    expect(r.fot?.status).toBe('POSTED');
    expect(r.fot?.accrued).toBe('40000.00');
    expect(r.fot?.employerTaxes).toBe('3000.00'); // налог сотрудника в расходы работодателя не входит
    expect(r.totals.expensesFot).toBe('43000.00');
    expect(r.totals.financialResult).toBe('14000.00'); // 57000 − 43000
    const d = await ok<PnlDrillResult>(
      get('hq', `/pnl/drill?organizationId=${f.orgA}&month=${M}&metric=FOT`),
    );
    expect(d.totalAmount).toBe('43000.00');
    // Администратор организации без payroll.read/analytics.fot.read: ФОТ и результат недоступны.
    const adm = await report('admA');
    expect(adm.fot).toBeNull();
    expect(adm.totals.expensesFot).toBeNull();
    expect(adm.totals.financialResult).toBeNull();
    expect(adm.unavailable.some((u) => u.field === 'fot' && u.reason === 'NO_PERMISSION')).toBe(
      true,
    );
    expect(
      await status(get('admA', `/pnl/drill?organizationId=${f.orgA}&month=${M}&metric=FOT`)),
    ).toBe(403);
    // Право уровня организации у network-менеджера организации A даёт ФОТ.
    expect((await report('netA')).fot?.status).toBe('POSTED');
  });

  it('реестр расходов: файл обязателен, запись неизменяема, сторно, учёт в ОПиУ, идемпотентность', async () => {
    expect((await createExpense('admA', {}, null)).status).toBe(400);
    const key = rk();
    const first = await ok<ExpenseCreateResult>(
      createExpense('admA', { requestKey: key, amount: '12345.67' }),
      201,
    );
    const again = await ok<ExpenseCreateResult>(createExpense('admA', { requestKey: key }), 201);
    expect(again.expense.id).toBe(first.expense.id);
    expect(await t.prisma.expense.count()).toBe(1);
    expect(first.expense.hasFile).toBe(true);
    let r = await report('admA');
    expect(r.totals.expensesRegistry).toBe('12345.67');
    expect(r.totals.financialResult).toBeNull(); // ФОТ недоступен без права → результат не определён

    // Неизменяемость на уровне БД.
    await expect(
      t.prisma.$executeRawUnsafe(`UPDATE expenses SET amount = 1 WHERE id = '${first.expense.id}'`),
    ).rejects.toThrow(/неизменяема/);
    await expect(
      t.prisma.$executeRawUnsafe(`DELETE FROM expenses WHERE id = '${first.expense.id}'`),
    ).rejects.toThrow(/неизменяема/);

    // Сторно: причина обязательна; одно сторно на запись; сторно нельзя сторнировать.
    expect(
      await status(post('admA', `/expenses/${first.expense.id}/reverse`, { reason: '' })),
    ).toBe(400);
    const rev = await ok<ExpenseView>(
      post('admA', `/expenses/${first.expense.id}/reverse`, {
        reason: 'Ошибка ввода',
        requestKey: 'rev-key-1',
      }),
      201,
    );
    expect(rev.amount).toBe('-12345.67');
    // Повтор того же запроса (тот же ключ) возвращает исходное сторно, а не 409.
    const revAgain = await ok<ExpenseView>(
      post('admA', `/expenses/${first.expense.id}/reverse`, {
        reason: 'Ошибка ввода',
        requestKey: 'rev-key-1',
      }),
      201,
    );
    expect(revAgain.id).toBe(rev.id);
    expect(rev.reversesId).toBe(first.expense.id);
    expect(
      await status(post('admA', `/expenses/${first.expense.id}/reverse`, { reason: 'ещё раз' })),
    ).toBe(409);
    expect(
      await status(post('admA', `/expenses/${rev.id}/reverse`, { reason: 'сторно сторно' })),
    ).toBe(409);
    r = await report('admA');
    expect(r.totals.expensesRegistry).toBe('0.00');
    const list = await ok<{ items: ExpenseView[]; total: string }>(
      get('admA', `/expenses?organizationId=${f.orgA}&period=${M}`),
    );
    expect(list.items.length).toBe(2);
    expect(list.total).toBe('0.00');
    expect(list.items.find((i) => i.id === first.expense.id)?.reversedById).toBe(rev.id);
    // Исправление = сторно + новая запись.
    await ok(createExpense('admA', { amount: '12000.00' }), 201);
    expect((await report('admA')).totals.expensesRegistry).toBe('12000.00');
    // Аудит в той же транзакции.
    expect(await t.prisma.auditLog.count({ where: { action: 'expense.create' } })).toBe(2);
    expect(await t.prisma.auditLog.count({ where: { action: 'expense.reverse' } })).toBe(1);
  });

  it('ограничения БД реестра: знак суммы, файл, филиал организации, зеркальное сторно', async () => {
    const file = await t.prisma.storedFile.create({
      data: {
        organizationId: f.orgA!,
        storageKey: `k-${rk()}`,
        originalName: 'a.pdf',
        contentType: 'application/pdf',
        sizeBytes: 3,
        checksumSha256: 'a'.repeat(64),
        category: 'expense-basis',
      },
    });
    const base = {
      organizationId: f.orgA!,
      categoryId: f.catRent!,
      period: new Date(`${M}T00:00:00Z`),
      expenseDate: new Date(`${DAY}T00:00:00Z`),
      basis: 'x',
    };
    await expect(
      t.prisma.expense.create({ data: { ...base, amount: '0', fileId: file.id } }),
    ).rejects.toThrow();
    await expect(
      t.prisma.expense.create({ data: { ...base, amount: '-5', fileId: file.id } }),
    ).rejects.toThrow();
    await expect(t.prisma.expense.create({ data: { ...base, amount: '5' } })).rejects.toThrow(); // без файла
    await expect(
      t.prisma.expense.create({
        data: { ...base, amount: '5', fileId: file.id, branchId: f.brB1 },
      }),
    ).rejects.toThrow(/филиал/); // чужой филиал
    await expect(
      t.prisma.expense.create({
        data: {
          ...base,
          amount: '5',
          fileId: file.id,
          period: new Date(`${M.slice(0, 8)}15T00:00:00Z`),
        },
      }),
    ).rejects.toThrow(); // не первое число месяца
    const e = await t.prisma.expense.create({ data: { ...base, amount: '5', fileId: file.id } });
    await expect(
      t.prisma.expense.create({ data: { ...base, amount: '-4', reversesId: e.id, basis: 'r' } }),
    ).rejects.toThrow(/зеркалировать/); // сторно не равно исходной
  });

  it('общесетевые расходы показываются отдельно и не распределяются без метода; метод — только по праву', async () => {
    await ok(
      createExpense('hq', { branchId: '', amount: '8000.00', basis: 'Общий маркетинг' }),
      201,
    );
    await ok(createExpense('hq', { branchId: f.brA1!, amount: '2000.00' }), 201);
    let r = await report('hq');
    expect(r.totals.expensesNetworkWide).toBe('8000.00');
    expect(r.totals.expensesRegistry).toBe('2000.00');
    expect(r.allocation.method).toBeNull();
    expect(r.allocation.byBranch).toEqual([]);
    expect(
      r.rows
        .filter((x) => x.level === 'BRANCH')
        .every((x) => x.figures.expensesAllocatedNetwork === null),
    ).toBe(true);
    expect(r.warnings.some((w) => w.code === 'NETWORK_EXPENSES_NOT_ALLOCATED')).toBe(true);
    expect(
      r.unavailable.some(
        (u) => u.field === 'networkWideAllocation' && u.questionId === 'Q-FIN-OPIU-03',
      ),
    ).toBe(true);
    // Включить без метода нельзя.
    expect(
      await status(
        put('hq', '/pnl/allocation-settings', {
          organizationId: f.orgA,
          method: null,
          enabled: true,
        }),
      ),
    ).toBe(400);
    // Без права pnl.settings.manage — 403.
    expect(
      await status(
        put('admA', '/pnl/allocation-settings', {
          organizationId: f.orgA,
          method: 'EQUAL',
          enabled: true,
        }),
      ),
    ).toBe(403);
    // Метод выбран, но выключен — распределения нет.
    await ok(
      put('hq', '/pnl/allocation-settings', {
        organizationId: f.orgA,
        method: 'EQUAL',
        enabled: false,
      }),
    );
    r = await report('hq');
    expect(r.allocation.byBranch).toEqual([]);
    await ok(
      put('hq', '/pnl/allocation-settings', {
        organizationId: f.orgA,
        method: 'EQUAL',
        enabled: true,
      }),
    );
    r = await report('hq');
    expect(r.allocation.byBranch.map((a) => a.amount)).toEqual(['4000.00', '4000.00']);
    // Общесетевой расход: ввод и просмотр — только область организации.
    expect((await createExpense('mgrA1', { branchId: '', amount: '1.00' })).status).toBe(404);
    const nets = await ok<{ items: ExpenseView[] }>(
      get('mgrA1', `/expenses?organizationId=${f.orgA}&scope=NETWORK_WIDE`),
    );
    expect(nets.items).toEqual([]);
    expect((await report('mgrA1')).totals.expensesNetworkWide).toBeNull();
    expect(
      await status(
        get('mgrA1', `/pnl/drill?organizationId=${f.orgA}&month=${M}&metric=EXPENSES_NETWORK_WIDE`),
      ),
    ).toBe(403);
  });

  it('ручной ввод зарплаты: отдельное право, контроль дублей, отдельная строка с предупреждением', async () => {
    // Зарплатную статью создаёт только обладатель права ручного ввода.
    expect(
      await status(
        post('admA', '/expense-categories', {
          organizationId: f.orgA,
          name: 'Зарплата (ручной ввод)',
          isPayroll: true,
        }),
      ),
    ).toBe(403);
    const cat = await ok<ExpenseCategoryView>(
      post('hq', '/expense-categories', {
        organizationId: f.orgA,
        name: 'Зарплата (ручной ввод)',
        isPayroll: true,
      }),
      201,
    );
    expect(cat.isPayroll).toBe(true);
    // Администратор без expenses.payroll_manual не может вводить зарплатную статью.
    expect((await createExpense('admA', { categoryId: cat.id })).status).toBe(403);
    // Зарплата уже проведена → предупреждение (409), подтверждение → запись.
    await seedPayroll('DRAFT');
    await approvePayroll('APPROVED');
    const blocked = await createExpense('hq', { categoryId: cat.id, amount: '500.00' });
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe('POSSIBLE_DUPLICATE');
    expect(await t.prisma.expense.count()).toBe(0);
    const done = await ok<ExpenseCreateResult>(
      createExpense('hq', { categoryId: cat.id, amount: '500.00', acknowledgeDuplicate: 'true' }),
      201,
    );
    expect(done.warnings.map((w) => w.code)).toContain('PAYROLL_ALREADY_ACCOUNTED');
    expect(done.expense.isPayroll).toBe(true);
    const r = await report('hq');
    expect(r.totals.expensesPayrollManual).toBe('500.00');
    expect(r.totals.expensesRegistry).toBe('0.00');
    expect(r.warnings.some((w) => w.code === 'PAYROLL_DOUBLE_ACCOUNTING')).toBe(true);
    // Сторно ручной зарплаты — тоже только по праву.
    expect(
      await status(post('admA', `/expenses/${done.expense.id}/reverse`, { reason: 'x' })),
    ).toBe(403);
  });

  it('справочник статей: 6 базовых, расширение, архив, уникальность', async () => {
    const list = await ok<ExpenseCategoryView[]>(
      get('admA', `/expense-categories?organizationId=${f.orgA}`),
    );
    expect(
      list
        .filter((c) => c.isBase)
        .map((c) => c.name)
        .sort(),
    ).toEqual(
      [
        'Аренда',
        'Коммунальные услуги',
        'Маркетинг',
        'Материалы',
        'Обслуживание',
        'Прочие расходы',
      ].sort(),
    );
    expect(
      await status(post('admA', '/expense-categories', { organizationId: f.orgA, name: 'Новая' })),
    ).toBe(403); // нет права manage
    const created = await ok<ExpenseCategoryView>(
      post('hq', '/expense-categories', { organizationId: f.orgA, name: 'Охрана' }),
      201,
    );
    expect(
      await status(post('hq', '/expense-categories', { organizationId: f.orgA, name: 'охрана' })),
    ).toBe(409);
    expect(await status(patch('hq', `/expense-categories/${f.catRent}`, { name: 'Другая' }))).toBe(
      409,
    ); // базовую не переименовать
    await ok(patch('hq', `/expense-categories/${created.id}`, { status: 'ARCHIVED' }));
    expect((await createExpense('admA', { categoryId: created.id })).status).toBe(400); // в архиве
    // Статьи организации B недоступны пользователю A.
    expect(await status(get('admA', `/expense-categories?organizationId=${f.orgB}`))).toBe(404);
    // Статья чужой организации не используется при вводе.
    const catB = (
      await ok<ExpenseCategoryView[]>(get('hq', `/expense-categories?organizationId=${f.orgB}`))
    )[0]!;
    expect((await createExpense('admA', { categoryId: catB.id })).status).toBe(400);
  });

  it('фиксация: неизменяемый снимок без блокировки; три колонки; корректировки после фиксации; повтор — новая версия', async () => {
    await ok(createExpense('hq', { amount: '1000.00' }), 201);
    expect(
      await status(
        post('admA', '/pnl/fixations', { organizationId: f.orgA, month: M, requestKey: rk() }),
      ),
    ).toBe(403); // нет pnl.fix
    expect(
      await status(
        post('mgrA1', '/pnl/fixations', { organizationId: f.orgA, month: M, requestKey: rk() }),
      ),
    ).toBe(403);
    await seedPayroll('DRAFT');
    await approvePayroll('APPROVED');
    const before = await report('hq');
    const key = rk();
    const fx = await ok<PnlFixationView>(
      post('hq', '/pnl/fixations', { organizationId: f.orgA, month: M, requestKey: key }),
      201,
    );
    expect(fx.version).toBe(1);
    expect(fx.warnings.some((w) => w.code === 'FINANCE_MONTH_OPEN')).toBe(true); // фиксация не требует закрытия
    const rep = await ok<PnlFixationView>(
      post('hq', '/pnl/fixations', { organizationId: f.orgA, month: M, requestKey: key }),
      201,
    );
    expect(rep.id).toBe(fx.id); // идемпотентность
    expect(await t.prisma.analyticsPeriodSnapshot.count()).toBe(1);
    const stored = await t.prisma.analyticsPeriodSnapshot.findUniqueOrThrow({
      where: { id: fx.id },
    });

    // Работа продолжается без блокировки: новое начисление, перерасчёт, расход, платёж.
    await seedCharge('4', 'A', 'A2', 'tariff', '7000');
    await adjust('2', 'RECALC_SICK', '-1000.00', 'Поздняя справка', 'A', 'A1');
    await ok(createExpense('hq', { amount: '400.00', basis: 'Поздний счёт' }), 201);
    await t.prisma.payment.create({
      data: {
        organizationId: f.orgA!,
        branchId: f.brA1!,
        childId: f.child1!,
        methodId: f.methodA!,
        amount: '100',
        paidOn: new Date(`${DAY}T00:00:00Z`),
      },
    });

    // Снимок не изменился ни на байт и неизменяем на уровне БД.
    const after = await t.prisma.analyticsPeriodSnapshot.findUniqueOrThrow({
      where: { id: fx.id },
    });
    expect(JSON.stringify(after.payload)).toBe(JSON.stringify(stored.payload));
    expect(after.fixedAt.getTime()).toBe(stored.fixedAt.getTime());
    await expect(
      t.prisma.$executeRawUnsafe(
        `UPDATE analytics_period_snapshots SET payload = '{}' WHERE id = '${fx.id}'`,
      ),
    ).rejects.toThrow(/неизменяема/);
    await expect(
      t.prisma.$executeRawUnsafe(`DELETE FROM analytics_period_snapshots WHERE id = '${fx.id}'`),
    ).rejects.toThrow(/неизменяема/);

    const r = await report('hq');
    const cols = r.totalsFixation!;
    expect(r.fixation?.version).toBe(1);
    expect(cols.atFixation.charged).toBe(before.totals.charged);
    expect(cols.atFixation.incomeAfterCorrections).toBe(before.totals.incomeAfterCorrections);
    expect(cols.atFixation.financialResult).toBe(before.totals.financialResult);
    expect(cols.afterFixation.charged).toBe('7000.00');
    expect(cols.afterFixation.recalculations).toBe('-1000.00');
    expect(cols.afterFixation.incomeAfterCorrections).toBe('6000.00');
    expect(cols.afterFixation.expensesRegistry).toBe('400.00');
    expect(cols.afterFixation.financialResult).toBe('5600.00'); // +6000 доход − 400 расход
    expect(cols.total.incomeAfterCorrections).toBe('63000.00');
    expect(r.totals.incomeAfterCorrections).toBe(cols.total.incomeAfterCorrections);
    for (const row of r.rows) {
      const sum =
        Number(row.fixation!.atFixation.charged) + Number(row.fixation!.afterFixation.charged);
      expect(sum.toFixed(2)).toBe(Number(row.fixation!.total.charged).toFixed(2));
    }

    // Блок корректировок после фиксации: ребёнок, филиал, исходный месяц, сумма, причина, автор.
    const cor = await ok<PnlCorrectionsResult>(
      get('hq', `/pnl/corrections?organizationId=${f.orgA}&month=${M}&mode=AFTER_FIXATION`),
    );
    expect(cor.fixation?.version).toBe(1);
    const adjItem = cor.items.find((i) => i.source === 'CHARGE_ADJUSTMENT')!;
    expect(adjItem.amount).toBe('-1000.00');
    expect(adjItem.reason).toBe('Поздняя справка');
    expect(adjItem.childName).toContain('Тестов2');
    expect(adjItem.branchName).toBe('Филиал A1');
    expect(adjItem.sourceMonth).toBe(M);
    expect(adjItem.author?.id).toBe(f.hqUser);
    expect(cor.items.find((i) => i.source === 'LATE_CHARGE')?.amount).toBe('7000.00');
    expect(cor.items.find((i) => i.source === 'EXPENSE')?.amount).toBe('-400.00');
    expect(
      cor.items.every((i) => i.source !== 'CHARGE_ADJUSTMENT' || i.hasBasisFile === false),
    ).toBe(true);
    expect(cor.limitations.join(' ')).toContain('нет поля «файл-основание»');
    expect(cor.limitations.join(' ')).not.toMatch(/Q-FIN-/);
    expect(cor.totalAmount).toBe(cols.afterFixation.financialResult); // блок = колонка

    // Исходный снимок доступен отдельно и равен «На дату фиксации».
    const snap = await ok<PnlReport>(get('hq', `/pnl/fixations/${fx.id}`));
    expect(snap.mode).toBe('SNAPSHOT');
    expect(snap.totals).toEqual(cols.atFixation);

    // Повторная фиксация — версия 2; версия 1 не меняется; колонки считаются от последней.
    const fx2 = await ok<PnlFixationView>(
      post('hq', '/pnl/fixations', { organizationId: f.orgA, month: M, requestKey: rk() }),
      201,
    );
    expect(fx2.version).toBe(2);
    expect(fx2.versions.map((v) => v.version)).toEqual([1, 2]);
    const r2 = await report('hq');
    expect(r2.fixation?.version).toBe(2);
    expect(r2.totalsFixation!.afterFixation.charged).toBe('0.00');
    const v1 = await report('hq', f.orgA, '&version=1');
    expect(v1.totalsFixation!.atFixation.charged).toBe(before.totals.charged);
    expect((await ok<PnlReport>(get('hq', `/pnl/fixations/${fx.id}`))).totals).toEqual(
      cols.atFixation,
    );
    expect(await t.prisma.auditLog.count({ where: { action: 'pnl.fix' } })).toBe(2);
    // Фиксация не зависит от закрытия финансового месяца и утверждения зарплаты: период зарплаты не менялся.
    const pp = await t.prisma.payrollPeriod.findUniqueOrThrow({ where: { id: f.payrollPeriod! } });
    expect(pp.status).toBe('APPROVED');
    expect(await t.prisma.financePeriod.count()).toBe(0);
  });

  it('зарплата, проведённая после фиксации, — корректировка после фиксации (ФОТ в снимке не было)', async () => {
    await seedPayroll('DRAFT');
    const fx = await ok<PnlFixationView>(
      post('hq', '/pnl/fixations', { organizationId: f.orgA, month: M, requestKey: rk() }),
      201,
    );
    expect((await report('hq')).totalsFixation!.atFixation.expensesFot).toBe('0.00');
    await approvePayroll('APPROVED');
    const r = await report('hq');
    expect(r.totalsFixation!.afterFixation.expensesFot).toBe('43000.00');
    const cor = await ok<PnlCorrectionsResult>(
      get(
        'hq',
        `/pnl/corrections?organizationId=${f.orgA}&month=${M}&mode=AFTER_FIXATION&version=${fx.version}`,
      ),
    );
    expect(cor.items.find((i) => i.source === 'PAYROLL_POSTING')?.amount).toBe('-43000.00');
    expect(cor.totalAmount).toBe(r.totalsFixation!.afterFixation.financialResult);
  });

  it('корректировки прошлых периодов внесены в месяце внесения: зафиксированный прошлый месяц + поздняя корректировка и начисление', async () => {
    await seedCharge('P', 'A', 'A1', 'tariff', '12000', PREV);
    await adjust('P', 'RECALC_SICK', '-500.00', 'До фиксации', 'A', 'A1', PREV);
    const fx = await ok<PnlFixationView>(
      post('hq', '/pnl/fixations', { organizationId: f.orgA, month: PREV, requestKey: rk() }),
      201,
    );
    expect(fx.month).toBe(PREV);
    await adjust('P', 'CORRECTION', '-700.00', 'Отчисление задним числом', 'A', 'A1', M);
    await seedCharge('Q', 'A', 'A2', 'tariff', '3000', PREV); // позднее начисление за зафиксированный месяц
    // В месяце внесения: блок «ребёнок, филиал, исходный месяц, сумма, причина, автор».
    const entered = await ok<PnlCorrectionsResult>(
      get('hq', `/pnl/corrections?organizationId=${f.orgA}&month=${M}`),
    );
    expect(entered.mode).toBe('ENTERED_IN_MONTH');
    const adjItem = entered.items.find((i) => i.source === 'CHARGE_ADJUSTMENT')!;
    expect(adjItem.sourceMonth).toBe(PREV);
    expect(adjItem.enteredMonth).toBe(M);
    expect(adjItem.reason).toBe('Отчисление задним числом');
    expect(entered.items.some((i) => i.reason === 'До фиксации')).toBe(false);
    expect(entered.items.find((i) => i.source === 'LATE_CHARGE')?.amount).toBe('3000.00');
    // Справочная колонка отчёта месяца внесения равна блоку; в доход месяца внесения не входит.
    const cur = await report('hq');
    expect(cur.totals.priorPeriodCorrections).toBe('2300.00'); // −700 + 3000
    const drill = await ok<PnlDrillResult>(
      get('hq', `/pnl/drill?organizationId=${f.orgA}&month=${M}&metric=PRIOR_PERIOD`),
    );
    expect(drill.totalAmount).toBe('2300.00');
    expect(cur.totals.charged).toBe('60000.00');
    // Три колонки зафиксированного прошлого месяца: корректировка и позднее начисление попали «после фиксации».
    const prev = await ok<PnlReport>(get('hq', `/pnl?organizationId=${f.orgA}&month=${PREV}`));
    expect(prev.totalsFixation!.atFixation.incomeAfterCorrections).toBe('11500.00');
    expect(prev.totalsFixation!.afterFixation.incomeAfterCorrections).toBe('2300.00');
    expect(prev.totalsFixation!.total.incomeAfterCorrections).toBe('13800.00');
    // Режим AFTER_FIXATION для прошлого месяца даёт те же две записи.
    const after = await ok<PnlCorrectionsResult>(
      get('hq', `/pnl/corrections?organizationId=${f.orgA}&month=${PREV}&mode=AFTER_FIXATION`),
    );
    expect(after.items.length).toBe(2);
    expect(after.totalAmount).toBe('2300.00');
    // Незафиксированный месяц: режим AFTER_FIXATION недоступен.
    expect(
      await status(
        get('hq', `/pnl/corrections?organizationId=${f.orgA}&month=${M}&mode=AFTER_FIXATION`),
      ),
    ).toBe(404);
  });

  it('параллельные фиксации и сторно: версии уникальны, второе сторно отклоняется', async () => {
    const [a, b] = await Promise.all([
      post('hq', '/pnl/fixations', { organizationId: f.orgA, month: M, requestKey: rk() }),
      post('hq', '/pnl/fixations', { organizationId: f.orgA, month: M, requestKey: rk() }),
    ]);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect([a.body.version, b.body.version].sort()).toEqual([1, 2]);
    const e = await ok<ExpenseCreateResult>(createExpense('hq'), 201);
    const rs = await Promise.all([
      post('hq', `/expenses/${e.expense.id}/reverse`, { reason: 'гонка 1' }),
      post('hq', `/expenses/${e.expense.id}/reverse`, { reason: 'гонка 2' }),
    ]);
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await t.prisma.expense.count({ where: { reversesId: e.expense.id } })).toBe(1);
  });

  it('Excel «Отчёт по выручке для ОПиУ» равен JSON; права и область проверяются при выгрузке', async () => {
    const json = await revenue('hq');
    const res = await get('hq', `/pnl/revenue-report/excel?organizationId=${f.orgA}&month=${M}`)
      .buffer(true)
      .parse((rs, cb) => {
        const chunks: Buffer[] = [];
        rs.on('data', (c: Buffer) => chunks.push(c));
        rs.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    expect(String(res.headers['content-type'])).toContain('spreadsheetml');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body as unknown as ArrayBuffer);
    const ws = wb.worksheets[0]!;
    const cell = (r: number, c: number) => ws.getRow(r).getCell(c).value;
    const keys = json.columns.map((c) => c.key);
    json.rows.forEach((row, i) => {
      const r = 6 + i;
      keys.forEach((k, ci) => {
        const v = cell(r, ci + 3);
        if (k === 'chargedQuestioned') return expect(v).toBe('н/д');
        const expected = row.figures[k as keyof typeof row.figures];
        if (expected === null) expect(v === '' || v === null).toBe(true);
        else expect(Number(v).toFixed(2)).toBe(Number(expected).toFixed(2));
      });
    });
    const totalsRow = 6 + json.rows.length;
    expect(cell(totalsRow, 1)).toBe('Итого');
    expect(Number(cell(totalsRow, 3)).toFixed(2)).toBe(json.totals.charged);
    expect(json.unavailable.some((u) => u.questionId === 'Q-FIN-OPIU-02')).toBe(true);
    // Повторная проверка RBAC на выгрузке.
    expect(
      await status(get('admB', `/pnl/revenue-report/excel?organizationId=${f.orgA}&month=${M}`)),
    ).toBe(404);
    expect(
      await status(get('onlyPnl', `/pnl/revenue-report/excel?organizationId=${f.orgA}&month=${M}`)),
    ).toBe(403); // нет права источника
    const mine = await get('mgrA1', `/pnl/revenue-report/excel?organizationId=${f.orgA}&month=${M}`)
      .buffer(true)
      .parse((rs, cb) => {
        const chunks: Buffer[] = [];
        rs.on('data', (c: Buffer) => chunks.push(c));
        rs.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    const wb2 = new ExcelJS.Workbook();
    await wb2.xlsx.load(mine.body as unknown as ArrayBuffer);
    const names: string[] = [];
    wb2.worksheets[0]!.eachRow((row, n) => {
      if (n >= 6) names.push(String(row.getCell(1).value ?? ''));
    });
    expect(names.some((n) => n.includes('A2'))).toBe(false);
    expect(names.some((n) => n.includes('A1'))).toBe(true);
    // Для зафиксированного месяца — три листа.
    await ok(
      post('hq', '/pnl/fixations', { organizationId: f.orgA, month: M, requestKey: rk() }),
      201,
    );
    const fixed = await get('hq', `/pnl/revenue-report/excel?organizationId=${f.orgA}&month=${M}`)
      .buffer(true)
      .parse((rs, cb) => {
        const chunks: Buffer[] = [];
        rs.on('data', (c: Buffer) => chunks.push(c));
        rs.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    const wb3 = new ExcelJS.Workbook();
    await wb3.xlsx.load(fixed.body as unknown as ArrayBuffer);
    expect(wb3.worksheets.map((w) => w.name)).toEqual([
      'Итого с учётом корректировок',
      'На дату фиксации',
      'Корректировки после фиксации',
    ]);
  });

  it('изоляция организаций и филиалов: отчёт, реестр, файл, фиксация, детализация, выгрузка', async () => {
    const e = await ok<ExpenseCreateResult>(createExpense('hq', { branchId: f.brA1! }), 201);
    const fx = await ok<PnlFixationView>(
      post('hq', '/pnl/fixations', { organizationId: f.orgA, month: M, requestKey: rk() }),
      201,
    );
    // Организация B: чужие данные недоступны ни по одному маршруту.
    expect(await status(get('admB', `/pnl?organizationId=${f.orgA}&month=${M}`))).toBe(404);
    expect(
      await status(get('admB', `/pnl/revenue-report?organizationId=${f.orgA}&month=${M}`)),
    ).toBe(404);
    expect(
      await status(get('admB', `/pnl/drill?organizationId=${f.orgA}&month=${M}&metric=CHARGED`)),
    ).toBe(404);
    expect(await status(get('admB', `/pnl/corrections?organizationId=${f.orgA}&month=${M}`))).toBe(
      404,
    );
    expect(await status(get('admB', `/pnl/fixations?organizationId=${f.orgA}&month=${M}`))).toBe(
      404,
    );
    expect(await status(get('admB', `/pnl/fixations/${fx.id}`))).toBe(404);
    expect(await status(get('admB', `/expenses?organizationId=${f.orgA}`))).toBe(404);
    expect(await status(get('admB', `/expenses/${e.expense.id}`))).toBe(404);
    expect(await status(get('admB', `/expenses/${e.expense.id}/file`))).toBe(404);
    expect(
      await status(post('admB', `/expenses/${e.expense.id}/reverse`, { reason: 'чужой' })),
    ).toBe(404);
    expect((await createExpense('admB', { organizationId: f.orgA! })).status).toBe(404);
    expect(
      (
        await createExpense('admB', {
          organizationId: f.orgB!,
          branchId: f.brA1!,
          categoryId: undefined,
        })
      ).status,
    ).toBeGreaterThanOrEqual(400);
    expect(
      await status(
        post('admB', '/pnl/fixations', { organizationId: f.orgA, month: M, requestKey: rk() }),
      ),
    ).toBe(403);
    // Свой отчёт B содержит только свои данные.
    const b = await report('admB', f.orgB);
    expect(b.totals.charged).toBe('99999.00');
    // Руководитель филиала A1: только свой филиал, без чужих строк, общесетевых и ФОТ.
    const mine = await report('mgrA1');
    expect(mine.scope.orgLevel).toBe(false);
    expect(mine.rows.every((r) => r.branchId === f.brA1)).toBe(true);
    expect(mine.totals.charged).toBe('50000.00');
    expect(mine.fot).toBeNull();
    expect(mine.positiveBalances).toBeNull();
    expect(
      await status(get('mgrA1', `/pnl?organizationId=${f.orgA}&branchId=${f.brA2}&month=${M}`)),
    ).toBe(404);
    // Исходный снимок в области филиала содержит только его строки.
    const snap = await ok<PnlReport>(get('mgrA1', `/pnl/fixations/${fx.id}`));
    expect(snap.rows.every((r) => r.branchId === f.brA1)).toBe(true);
    expect(snap.totals.charged).toBe('50000.00');
    // Расход филиала A1 не виден менеджеру A2; файл — тоже.
    expect(await status(get('mgrA2', `/expenses/${e.expense.id}`))).toBe(404);
    expect(await status(get('mgrA2', `/expenses/${e.expense.id}/file`))).toBe(404);
    expect((await get('mgrA1', `/expenses/${e.expense.id}/file`)).status).toBe(200);
    expect(
      (await ok<{ items: ExpenseView[] }>(get('mgrA2', `/expenses?organizationId=${f.orgA}`)))
        .items,
    ).toEqual([]);
    expect(
      await status(post('mgrA2', `/expenses/${e.expense.id}/reverse`, { reason: 'чужой' })),
    ).toBe(404);
    expect((await createExpense('mgrA2', { branchId: f.brA1! })).status).toBe(404);
    // Без права источника (finance.reports.read) — 403, даже при pnl.read.
    expect(await status(get('onlyPnl', `/pnl?organizationId=${f.orgA}&month=${M}`))).toBe(403);
    // Фиксировать может только область организации с полным набором прав.
    expect(
      await status(
        post('netA', '/pnl/fixations', { organizationId: f.orgA, month: M, requestKey: rk() }),
      ),
    ).toBe(201);
    expect(
      await status(
        post('mgrA1', '/pnl/fixations', { organizationId: f.orgA, month: M, requestKey: rk() }),
      ),
    ).toBe(403);
  });

  it('валидация входа и неизвестные величины', async () => {
    expect(await status(get('hq', `/pnl?organizationId=${f.orgA}&month=2026-13`))).toBe(400);
    expect(await status(get('hq', `/pnl?organizationId=${f.orgA}`))).toBe(400);
    expect(
      await status(get('hq', `/pnl/drill?organizationId=${f.orgA}&month=${M}&metric=NOPE`)),
    ).toBe(400);
    // Сеть из двух организаций: без organizationId отчёт не выбирает «первую попавшуюся» (ADR-061).
    expect(await status(get('hq', `/pnl?month=${M}`))).toBe(400);
    expect((await createExpense('hq', { amount: '0' })).status).toBe(400);
    expect((await createExpense('hq', { amount: '12.345' })).status).toBe(400);
    expect((await createExpense('hq', { basis: '   ' })).status).toBe(400);
    expect((await createExpense('hq', undefined, Buffer.from('not a document'))).status).toBe(415);
  });
});
