import {
  PERMISSIONS,
  type CapacityRanking,
  type EmployeesAnalyticsDashboard,
  type KpiBranchAnalytics,
  type KpiBranchTable,
  type KpiCard,
  type KpiChildDrillResult,
  type KpiDashboard,
  type KpiFinanceBlock,
  type KpiGroupTable,
  type PermissionCode,
  type ReportDrillResult,
  type TrialsAnalyticsView,
} from '@izumrud/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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
 * Управленческая панель KPI (ТЗ 2.5.2–2.5.7, этап 7, пакет D) на реальной PostgreSQL (`*_test`):
 * значения карточек = первичные данные, детализация даёт ту же сумму/число, неутверждённая методика —
 * без числа, изоляция по организации/филиалу, рейтинги мощности согласованы с `CapacityService`.
 * Данные синтетические.
 */
const P = PERMISSIONS;
const api = '/api/v1';

const KPI: PermissionCode[] = [
  P.ANALYTICS_KPI_READ,
  P.ANALYTICS_EMPLOYEES_READ,
  P.ANALYTICS_REPORTS_READ,
  P.FINANCE_REPORTS_READ,
  P.CHILDREN_READ,
  P.ATTENDANCE_READ,
  P.BRANCHES_ANALYTICS_READ,
  P.CLIENT_WORK_ANALYTICS_READ,
  P.TRIALS_ANALYTICS_READ,
  P.COACHES_ANALYTICS_READ,
];

describe('Панель KPI и drill-down (integration, PostgreSQL)', () => {
  let t: TestApp;
  const storage = new FakeStorage();
  const tokens: Record<string, string> = {};
  const f: Record<string, string> = {};
  const http = () => request(t.app.getHttpServer());
  const month = currentMonth();
  const day = today();

  const get = (who: string, url: string) =>
    http().get(`${api}${url}`).set('Authorization', `Bearer ${tokens[who]}`);
  const post = (who: string, url: string, body: object) =>
    http().post(`${api}${url}`).set('Authorization', `Bearer ${tokens[who]}`).send(body);
  async function ok<T>(p: PromiseLike<request.Response>, status = 200): Promise<T> {
    const res = await p;
    if (res.status !== status)
      throw new Error(`expected ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body as T;
  }
  const status = async (p: PromiseLike<request.Response>) => (await p).status;
  const qs = (org: string, extra = '') => `?from=${month}&to=${day}&organizationId=${org}${extra}`;
  const cardOf = (d: { cards: KpiCard[] }, code: string) =>
    d.cards.find((c) => c.code === code) as KpiCard;

  async function addOrg(name: string, type: 'OWN' | 'FRANCHISE', key: string, branches: string[]) {
    const org = await t.prisma.organization.create({ data: { name, type } });
    if (type === 'FRANCHISE') await grantFranchisePackage(t.prisma, org.id);
    f[`org${key}`] = org.id;
    for (const [i, b] of branches.entries()) {
      const branch = await t.prisma.branch.create({
        data: { organizationId: org.id, name: b, city: 'Алматы', timeZone: 'Asia/Almaty' },
      });
      f[`br${key}${i + 1}`] = branch.id;
    }
  }
  async function addUser(
    key: string,
    params: Omit<Parameters<typeof createUser>[1], 'email'>,
  ): Promise<string> {
    const email = `${key.toLowerCase()}@test.local`;
    const user = await createUser(t.prisma, { ...params, email, fullName: `Польз ${key}` });
    tokens[key] = (await login(t.app, email)).accessToken;
    f[`user${key}`] = user.id;
    return user.id;
  }

  async function seedChild(
    key: string,
    orgKey: string,
    branchKey: string,
    status: 'ACTIVE' | 'COLD',
    amount: string,
  ) {
    const organizationId = f[`org${orgKey}`]!;
    const branchId = f[`br${branchKey}`]!;
    const child = await t.prisma.child.create({
      data: {
        organizationId,
        lastName: `Тестов${key}`,
        firstName: 'Ребёнок',
        birthDate: new Date('2018-01-01T00:00:00Z'),
        status,
        searchName: `тестов${key.toLowerCase()} ребенок`,
        createdAt: new Date('2026-01-01T00:00:00Z'),
      },
    });
    await t.prisma.childBranch.create({ data: { childId: child.id, branchId, organizationId } });
    const service = await t.prisma.childService.create({
      data: {
        organizationId,
        childId: child.id,
        branchId,
        groupId: f[`group${orgKey}`]!,
        coachId: f[`coach${orgKey}`]!,
        tariffId: f.tariff!,
        category: 'GROUP',
        startDate: new Date(`${month}T00:00:00Z`),
      },
    });
    const condition = await t.prisma.childServiceCondition.create({
      data: {
        serviceId: service.id,
        version: 1,
        kind: 'CREATED',
        validFrom: new Date(`${month}T00:00:00Z`),
        branchId,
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
        organizationId,
        branchId,
        childId: child.id,
        serviceId: service.id,
        conditionId: condition.id,
        tariffId: f.tariff!,
        priceVersionId: f.pv!,
        category: 'GROUP',
        kind: 'MONTHLY',
        period: new Date(`${month}T00:00:00Z`),
        accrualDate: new Date(`${month}T00:00:00Z`),
        amount,
        calculation: {},
        sourceKey: `test-${key}`,
      },
    });
    f[`child${key}`] = child.id;
    f[`service${key}`] = service.id;
    f[`charge${key}`] = charge.id;
    return child;
  }

  async function pay(key: string, orgKey: string, branchKey: string, amount: string) {
    const p = await t.prisma.payment.create({
      data: {
        organizationId: f[`org${orgKey}`]!,
        branchId: f[`br${branchKey}`]!,
        childId: f[`child${key}`]!,
        methodId: f[`method${orgKey}`]!,
        amount,
        paidOn: new Date(`${day}T00:00:00Z`),
      },
    });
    return p;
  }
  async function allocate(payId: string, key: string, orgKey: string, amount: string) {
    await t.prisma.paymentAllocation.create({
      data: {
        organizationId: f[`org${orgKey}`]!,
        childId: f[`child${key}`]!,
        chargeId: f[`charge${key}`]!,
        paymentId: payId,
        source: 'PAYMENT',
        amount,
        operationId: crypto.randomUUID(),
      },
    });
  }

  async function lesson(kind: 'REGULAR' | 'TRIAL', date: string, startMinute: number) {
    const [y, m, d] = date.split('-').map(Number) as [number, number, number];
    const startsAt = new Date(Date.UTC(y, m - 1, d, 0, startMinute - 300));
    return t.prisma.lesson.create({
      data: {
        organizationId: f.orgA!,
        branchId: f.brA1!,
        hallId: f.hallA!,
        coachId: f.coachA!,
        groupId: f.groupA!,
        kind,
        date: new Date(`${date}T00:00:00Z`),
        startMinute,
        endMinute: startMinute + 60,
        startsAt,
        endsAt: new Date(startsAt.getTime() + 3_600_000),
      },
    });
  }

  async function seedPayroll() {
    const emp = async (key: string, userId: string | null, name: string) => {
      const e = await t.prisma.employee.create({
        data: {
          organizationId: f.orgA!,
          lastName: name,
          firstName: 'Сотрудник',
          searchName: `${name.toLowerCase()} сотрудник`,
          hiredOn: new Date('2026-01-01T00:00:00Z'),
          userId,
        },
      });
      f[`emp${key}`] = e.id;
      return e;
    };
    await emp('Coach', null, 'Тренеров');
    await emp('Admin', f.userAdmA!, 'Админов');
    await emp('Mop', f.userMop!, 'Менеджеров');
    await emp('Other', null, 'Прочев');
    await t.prisma.coach.update({ where: { id: f.coachA! }, data: { employeeId: f.empCoach! } });
    for (const k of ['A1', 'A2'])
      await t.prisma.employeeAssignment.create({
        data: {
          organizationId: f.orgA!,
          employeeId: f.empAdmin!,
          branchId: f[`br${k}`]!,
          positionId: (
            await t.prisma.position.upsert({
              where: { organizationId_name: { organizationId: f.orgA!, name: 'Администратор' } },
              update: {},
              create: { organizationId: f.orgA!, name: 'Администратор' },
            })
          ).id,
          validFrom: new Date('2026-01-01T00:00:00Z'),
          isPrimary: k === 'A1',
        },
      });
    const period = await t.prisma.payrollPeriod.create({
      data: { organizationId: f.orgA!, month: new Date(`${month}T00:00:00Z`) },
    });
    const run = await t.prisma.payrollRun.create({
      data: {
        organizationId: f.orgA!,
        periodId: period.id,
        month: period.month,
        cutoffAt: new Date(),
        requestKey: 'kpi-run',
        startedById: f.userHq!,
      },
    });
    const stCoach = await t.prisma.payrollStatement.create({
      data: {
        organizationId: f.orgA!,
        runId: run.id,
        employeeId: f.empCoach!,
        month: period.month,
        accrued: '100000',
        taxes: '10000',
        net: '90000',
      },
    });
    await t.prisma.payrollStatement.create({
      data: {
        organizationId: f.orgA!,
        runId: run.id,
        employeeId: f.empAdmin!,
        month: period.month,
        accrued: '80000',
        taxes: '8000',
        net: '72000',
      },
    });
    await t.prisma.payrollRun.update({ where: { id: run.id }, data: { status: 'DONE' } });
    await t.prisma.payrollPeriod.update({
      where: { id: period.id },
      data: { currentRunId: run.id },
    });
    await t.prisma.payrollPeriod.update({
      where: { id: period.id },
      data: { status: 'ON_APPROVAL' },
    });
    await t.prisma.payrollPeriod.update({ where: { id: period.id }, data: { status: 'APPROVED' } });
    await t.prisma.payrollPayout.create({
      data: {
        organizationId: f.orgA!,
        statementId: stCoach.id,
        amount: '90000',
        paidOn: new Date(`${day}T00:00:00Z`),
        method: 'Банк',
        requestKey: 'kpi-payout-1',
        authorId: f.userHq!,
      },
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
    await resetDatabase(t.prisma);
    await seedCatalog(t.prisma, {
      administrator: KPI,
      branch_manager: KPI,
      sales_manager: [],
      renewal_manager: [P.ANALYTICS_KPI_READ, P.CHILDREN_READ],
    });
    await addOrg('Сеть A', 'OWN', 'A', ['Филиал A1', 'Филиал A2']);
    await addOrg('Франчайзи B', 'FRANCHISE', 'B', ['Филиал B1']);
    await addUser('Hq', { role: 'system_admin' });
    await addUser('AdmA', {
      role: 'administrator',
      scopeType: 'ORGANIZATION',
      organizationId: f.orgA!,
    });
    await addUser('MgrA1', {
      role: 'branch_manager',
      scopeType: 'BRANCH',
      organizationId: f.orgA!,
      branchId: f.brA1!,
    });
    await addUser('AdmB', {
      role: 'administrator',
      scopeType: 'ORGANIZATION',
      organizationId: f.orgB!,
    });
    await addUser('Mop', {
      role: 'sales_manager',
      scopeType: 'ORGANIZATION',
      organizationId: f.orgA!,
    });
    await addUser('Lim', {
      role: 'renewal_manager',
      scopeType: 'ORGANIZATION',
      organizationId: f.orgA!,
    });
    await addUser('Reader', { role: 'coach', scopeType: 'ORGANIZATION', organizationId: f.orgA! });

    const direction = await t.prisma.direction.create({ data: { name: 'Гимнастика' } });
    const tariff = await t.prisma.tariff.create({
      data: { name: 'Групповой (тест)', category: 'GROUP', directionId: direction.id },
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
      f[`hall${k}`] = hall.id;
      f[`coach${k}`] = coach.id;
      f[`group${k}`] = group.id;
      f[`method${k}`] = (
        await t.prisma.paymentMethod.create({ data: { organizationId, name: `Наличные ${k}` } })
      ).id;
    }

    // Организация A: child1 (A1, активен, продлён), child2 (A2, услуга завершена — отток), child3 (A1, COLD,
    // пробное + первая продажа). Организация B: child4.
    await seedChild('1', 'A', 'A1', 'ACTIVE', '30000');
    await seedChild('2', 'A', 'A2', 'ACTIVE', '25000');
    await seedChild('3', 'A', 'A1', 'COLD', '20000');
    await seedChild('4', 'B', 'B1', 'ACTIVE', '40000');

    // Продление: услуга child1 заканчивается в периоде и продолжена второй услугой.
    await t.prisma.childService.update({
      where: { id: f.service1! },
      data: { plannedEndDate: new Date(`${month}T00:00:00Z`) },
    });
    await t.prisma.childService.create({
      data: {
        organizationId: f.orgA!,
        childId: f.child1!,
        branchId: f.brA1!,
        coachId: f.coachA!,
        tariffId: f.tariff!,
        category: 'GROUP',
        startDate: new Date(`${month}T00:00:00Z`),
      },
    });
    // Отток: услуга child2 закрыта в начале периода.
    await t.prisma.childService.update({
      where: { id: f.service2! },
      data: { status: 'ENDED', endedOn: new Date(`${month}T00:00:00Z`), endReason: 'COMPLETED' },
    });
    // Закрепление за администратором (база ТЗ 2.4.3).
    for (const [child, branch] of [
      ['1', 'A1'],
      ['2', 'A2'],
    ] as const)
      await t.prisma.childResponsibleAdmin.create({
        data: {
          childId: f[`child${child}`]!,
          branchId: f[`br${branch}`]!,
          organizationId: f.orgA!,
          userId: f.userAdmA!,
          validFrom: new Date('2026-01-01T00:00:00Z'),
        },
      });

    await t.prisma.chargeAdjustment.create({
      data: {
        organizationId: f.orgA!,
        branchId: f.brA1!,
        childId: f.child1!,
        chargeId: f.charge1!,
        kind: 'RECALC_SICK',
        amount: '-5000',
        netBefore: '30000',
        netAfter: '25000',
        reason: 'Тест',
        postingPeriod: new Date(`${month}T00:00:00Z`),
        sourceKey: 'adj-1',
      },
    });
    const p1 = await pay('1', 'A', 'A1', '30000');
    await allocate(p1.id, '1', 'A', '25000');
    const p2 = await pay('2', 'A', 'A2', '10000');
    await allocate(p2.id, '2', 'A', '10000');
    const p4 = await pay('4', 'B', 'B1', '40000');
    await allocate(p4.id, '4', 'B', '40000');

    // Посещаемость: 3 отметки, 2 присутствовали.
    const l1 = await lesson('REGULAR', month, 600);
    for (const [c, s] of [
      ['1', 'PRESENT'],
      ['2', 'PRESENT'],
      ['3', 'ABSENT'],
    ] as const)
      await t.prisma.attendanceMark.create({
        data: {
          organizationId: f.orgA!,
          branchId: f.brA1!,
          lessonId: l1.id,
          childId: f[`child${c}`]!,
          status: s,
        },
      });

    // Пробное child3 (посетил) + первые продажи child1 и child3.
    const trialLesson = await lesson('TRIAL', month, 660);
    await t.prisma.trialBooking.create({
      data: {
        organizationId: f.orgA!,
        branchId: f.brA1!,
        childId: f.child3!,
        lessonId: trialLesson.id,
        groupId: f.groupA!,
        coachId: f.coachA!,
        status: 'ATTENDED',
        price: '3000',
      },
    });
    for (const [c, price] of [
      ['1', '30000'],
      ['3', '20000'],
    ] as const)
      await t.prisma.serviceSale.create({
        data: {
          serviceId: f[`service${c}`]!,
          childId: f[`child${c}`]!,
          saleType: 'FIRST_SALE',
          soldById: f.userMop!,
          attribution: 'SALES',
          finalPrice: price,
          branchId: f.brA1!,
          responsibleAdminId: f.userAdmA!,
        },
      });

    // Мощность A1: график зала (ежедневно 09:00–21:00) и один слот группы в понедельник 10:00–11:00.
    await t.prisma.hall.update({
      where: { id: f.hallA! },
      data: {
        availability: [1, 2, 3, 4, 5, 6, 7].map((d) => ({
          dayOfWeek: d,
          intervals: [{ from: '09:00', to: '21:00' }],
        })),
      },
    });
    await t.prisma.scheduleSlot.create({
      data: {
        groupId: f.groupA!,
        branchId: f.brA1!,
        hallId: f.hallA!,
        coachId: f.coachA!,
        dayOfWeek: 1,
        startMinute: 600,
        endMinute: 660,
        effectiveFrom: new Date('2026-01-01T00:00:00Z'),
      },
    });

    await seedPayroll();
  });

  // ------------------------------------------------------------------ карточки

  it('карточки: значения равны первичным данным; единицы, источник, методика, динамика', async () => {
    const d = await ok<KpiDashboard>(get('Hq', `/analytics/dashboard${qs(f.orgA!)}`));
    expect(d.cards).toHaveLength(10);
    expect(d.previousPeriod.to < d.period.from).toBe(true);
    for (const c of d.cards) {
      expect(c.source.length).toBeGreaterThan(0);
      expect(c.methodology.id.length).toBeGreaterThan(0);
      expect(c.period).toEqual(d.period);
    }

    // Действующие дети: ACTIVE + действующая основная услуга на конец периода — только child1.
    const active = cardOf(d, 'ACTIVE_CHILDREN');
    const primaryActive = await t.prisma.child.count({
      where: {
        organizationId: f.orgA!,
        status: 'ACTIVE',
        services: { some: { status: 'ACTIVE', category: 'GROUP' } },
      },
    });
    expect(primaryActive).toBe(1);
    expect(active.value).toBe(String(primaryActive));
    expect(active.unit).toBe('COUNT');

    // Продление 1/1, удержание 1/2, отток 1 (правила ТЗ 2.4.3).
    expect(cardOf(d, 'RENEWAL').value).toBe('100.0');
    expect(cardOf(d, 'RETENTION').value).toBe('50.0');
    expect(cardOf(d, 'RETENTION').components.find((c) => c.key === 'denominator')?.value).toBe('2');
    expect(cardOf(d, 'CHURN').value).toBe('1');

    // Задолженность: 30000−5000 оплачено 25000 → 0; child2 25000−10000 → 15000; child3 20000 → 20000.
    expect(cardOf(d, 'DEBT').value).toBe('35000.00');
    expect(cardOf(d, 'DEBT').previous?.period).toEqual(d.previousPeriod);

    // Посещаемость 2 из 3.
    const att = cardOf(d, 'AVG_ATTENDANCE');
    expect(att.value).toBe('66.7');
    expect(att.components.map((c) => c.value)).toEqual(['2', '3']);

    // Заполняемость групп = записи / лимит (CapacityService): в группе A 2 действующие услуги child1(1) и child3(1),
    // услуга child2 завершена, вторая услуга child1 — без группы.
    const enrolled = await t.prisma.childService.count({
      where: { groupId: f.groupA!, status: 'ACTIVE' },
    });
    const cap = (await t.prisma.group.findUniqueOrThrow({ where: { id: f.groupA! } })).capacity;
    const fill = cardOf(d, 'GROUP_FILL');
    expect(fill.components.map((c) => c.value)).toEqual([String(enrolled), String(cap)]);
    expect(fill.value).toBe(((enrolled / cap) * 100).toFixed(1));
    expect(fill.previous).toBeNull();

    // ФОТ = Σ ведомостей APPROVED/PAID.
    expect(cardOf(d, 'FOT').value).toBe('180000.00');
  });

  it('нулевая база: удержание/продление — «Нет данных», а не 0 %', async () => {
    const d = await ok<KpiDashboard>(get('AdmB', `/analytics/dashboard${qs(f.orgB!)}`));
    expect(cardOf(d, 'RETENTION').status).toBe('NO_DATA');
    expect(cardOf(d, 'RETENTION').value).toBeNull();
    expect(cardOf(d, 'RENEWAL').status).toBe('NO_DATA');
    expect(cardOf(d, 'AVG_ATTENDANCE').status).toBe('NO_DATA');
    expect(cardOf(d, 'ACTIVE_CHILDREN').value).toBe('1');
  });

  it('методика не утверждена: «новые клиенты» и «оборот основных услуг» — без числа', async () => {
    const d = await ok<KpiDashboard>(get('Hq', `/analytics/dashboard${qs(f.orgA!)}`));
    for (const code of ['NEW_CLIENTS', 'MAIN_SERVICES_TURNOVER']) {
      const c = cardOf(d, code);
      expect(c.status).toBe('METHODOLOGY_PENDING');
      expect(c.value).toBeNull();
      expect(c.delta).toBeNull();
      expect(c.methodology.questionId).toBe('Q-AN-01');
      expect(c.methodology.basis).toBe('PENDING');
    }
    const fin = await ok<KpiFinanceBlock>(get('Hq', `/analytics/dashboard/finance${qs(f.orgA!)}`));
    expect(fin.turnover.status).toBe('METHODOLOGY_PENDING');
    expect(fin.turnover.value).toBeNull();
    expect(fin.fot.withheld.status).toBe('METHODOLOGY_PENDING');
    expect(fin.fot.withheld.value).toBeNull();
    expect(fin.fot.byBranch.questionId).toBe('Q-AN-05');
    expect(fin.fot.fotToTurnover.value).toBeNull();
  });

  // ------------------------------------------------------------------ детализация

  it('детализация каталога: итог = значение карточки (долг, посещаемость, начислено, оплачено, остатки)', async () => {
    const d = await ok<KpiDashboard>(get('Hq', `/analytics/dashboard${qs(f.orgA!)}`));
    const debt = cardOf(d, 'DEBT');
    const debtDrill = await ok<ReportDrillResult>(
      post(
        'Hq',
        '/reports/drill',
        debt.drills[0]!.target.kind === 'REPORT_DRILL' ? debt.drills[0]!.target.request : {},
      ),
    );
    expect(debtDrill.sum).toBe(debt.value);
    expect(debtDrill.total).toBe(2);

    const att = cardOf(d, 'AVG_ATTENDANCE');
    const totals: number[] = [];
    for (const dr of att.drills) {
      if (dr.target.kind !== 'REPORT_DRILL') throw new Error('REPORT_DRILL expected');
      totals.push(
        (await ok<ReportDrillResult>(post('Hq', '/reports/drill', dr.target.request))).total,
      );
    }
    expect(totals).toEqual([3, 2]);

    const fin = await ok<KpiFinanceBlock>(get('Hq', `/analytics/dashboard/finance${qs(f.orgA!)}`));
    const charged = await t.prisma.charge.aggregate({
      where: { organizationId: f.orgA! },
      _sum: { amount: true },
    });
    const paid = await t.prisma.payment.aggregate({
      where: { organizationId: f.orgA! },
      _sum: { amount: true },
    });
    expect(fin.charged.value).toBe('75000.00');
    expect(Number(fin.charged.value)).toBe(Number(charged._sum.amount));
    expect(fin.paid.value).toBe('40000.00');
    expect(Number(fin.paid.value)).toBe(Number(paid._sum.amount));
    expect(fin.debt.value).toBe('35000.00');
    for (const card of [fin.charged, fin.paid, fin.positiveBalances]) {
      const target = card.drills[0]!.target;
      if (target.kind !== 'REPORT_DRILL') throw new Error('REPORT_DRILL expected');
      const r = await ok<ReportDrillResult>(post('Hq', '/reports/drill', target.request));
      expect(r.sum).toBe(card.value);
    }
    // Положительные остатки — отдельный показатель, не часть оплаченного/оборота.
    expect(fin.positiveBalances.methodology.id).toBe('POSITIVE_BALANCES_TZ_2_5_4');
    expect(fin.positiveBalances.value).not.toBeNull();
    expect(fin.positiveBalances.value).not.toBe(fin.paid.value);
    expect(fin.turnover.value).toBeNull();
  });

  it('детализация списка детей: число строк = значение/знаменатель карточки, без ПДн', async () => {
    const d = await ok<KpiDashboard>(get('Hq', `/analytics/dashboard${qs(f.orgA!)}`));
    const listTotal = async (code: string, card: string) => {
      const drill = cardOf(d, code).drills[0]!.target;
      expect(drill.kind).toBe('LIST');
      return ok<KpiChildDrillResult>(get('Hq', `/analytics/dashboard/drill/${card}${qs(f.orgA!)}`));
    };
    const active = await listTotal('ACTIVE_CHILDREN', 'active-children');
    expect(active.total).toBe(Number(cardOf(d, 'ACTIVE_CHILDREN').value));
    expect(active.rows.map((r) => r.childId)).toEqual([f.child1]);
    const retention = await listTotal('RETENTION', 'retention');
    expect(retention.total).toBe(2);
    expect(retention.flagged).toBe(1);
    const churn = await listTotal('CHURN', 'churn');
    expect(churn.total).toBe(Number(cardOf(d, 'CHURN').value));
    expect(churn.rows.map((r) => r.childId)).toEqual([f.child2]);
    const renewal = await listTotal('RENEWAL', 'renewal');
    expect(renewal.total).toBe(1);
    expect(JSON.stringify(active)).not.toMatch(/Тестов|lastName|iin|phone/i);
    expect(await status(get('Hq', `/analytics/dashboard/drill/bad${qs(f.orgA!)}`))).toBe(404);
  });

  // ------------------------------------------------------------------ таблицы

  it('таблица филиалов: значения, переход в аналитику филиала, ячейки с методикой — null и причина', async () => {
    const tb = await ok<KpiBranchTable>(get('Hq', `/analytics/dashboard/branches${qs(f.orgA!)}`));
    expect(tb.rows.map((r) => r.name)).toEqual(['Филиал A1', 'Филиал A2']);
    const a1 = tb.rows.find((r) => r.branchId === f.brA1)!;
    const a2 = tb.rows.find((r) => r.branchId === f.brA2)!;
    expect(a1.analyticsPath).toBe(`/analytics/branches/${f.brA1}`);
    expect(a1.children.value).toBe('1');
    expect(a2.children.value).toBe('0');
    expect(a1.groups.value).toBe('1');
    expect(a1.attendance.value).toBe('66.7');
    expect(a2.attendance.status).toBe('NO_DATA');
    expect(a1.retention.value).toBe('100.0');
    expect(a2.retention.value).toBe('0.0');
    expect(a1.debt.value).toBe('20000.00');
    expect(a2.debt.value).toBe('15000.00');
    expect(a1.mainServicesTurnover.status).toBe('METHODOLOGY_PENDING');
    expect(a1.mainServicesTurnover.value).toBeNull();
    expect(a1.mainServicesTurnover.questionId).toBe('Q-AN-01');
    // Σ долга по филиалам = карточка организации.
    const d = await ok<KpiDashboard>(get('Hq', `/analytics/dashboard${qs(f.orgA!)}`));
    expect(Number(a1.debt.value) + Number(a2.debt.value)).toBe(Number(cardOf(d, 'DEBT').value));
    // Загрузка залов A1: график есть → число; A2 без залов → нет данных.
    expect(a1.avgLoad.status).toBe('OK');
    expect(a2.avgLoad.status).toBe('NO_DATA');
  });

  it('таблица групп: лимит, записи, свободные места, пиковая загрузка и оборот — методика не утверждена', async () => {
    const tb = await ok<KpiGroupTable>(get('Hq', `/analytics/dashboard/groups${qs(f.orgA!)}`));
    expect(tb.total).toBe(1);
    const r = tb.rows[0]!;
    expect(r.groupId).toBe(f.groupA);
    expect(r.coach.id).toBe(f.coachA);
    expect(r.branch.id).toBe(f.brA1);
    const enrolled = await t.prisma.childService.count({
      where: { groupId: f.groupA!, status: 'ACTIVE' },
    });
    expect(r.children.value).toBe(String(enrolled));
    expect(r.limit.value).toBe('23');
    expect(r.freePlaces.value).toBe(String(23 - enrolled));
    expect(r.avgAttendance.value).toBe('66.7');
    expect(r.peakLoad.status).toBe('METHODOLOGY_PENDING');
    expect(r.peakLoad.value).toBeNull();
    expect(r.turnover.value).toBeNull();
    expect(r.renewal.value).toBe('100.0');
  });

  // ------------------------------------------------------------------ мощность

  it('рейтинги мощности согласованы с CapacityService; рекомендации — измеримые факты', async () => {
    const r = await ok<CapacityRanking>(
      get(
        'Hq',
        `/analytics/branches/capacity-ranking?organizationId=${f.orgA}&from=${month}&to=${day}`,
      ),
    );
    const cap = await ok<{
      totals: { availableHours: number; occupiedHours: number; freeHours: number };
      groups: { capacity: number; enrollments: number; freePlaces: number };
    }>(get('Hq', `/branches/${f.brA1}/capacity?from=${month}&to=${day}`));
    const row = r.largestReserve.find((x) => x.branchId === f.brA1)!;
    expect(row.availableHours).toBe(cap.totals.availableHours);
    expect(row.occupiedHours).toBe(cap.totals.occupiedHours);
    expect(row.freeHours).toBe(cap.totals.freeHours);
    expect(row.groupCapacity).toBe(cap.groups.capacity);
    expect(row.groupEnrollments).toBe(cap.groups.enrollments);
    expect(row.freePlaces).toBe(cap.groups.freePlaces);
    // A2 без залов и графика: в рейтинги не входит, перечислен в noData.
    expect(r.largestReserve.some((x) => x.branchId === f.brA2)).toBe(false);
    expect(r.noData.map((x) => x.branchId)).toContain(f.brA2);
    expect(r.limitedByHallsOrTime[0]?.branchId).toBe(f.brA1);
    // Порог не утверждён: флаги пусты; при явном пороге — выставляются.
    expect(r.thresholdStatus).toBe('METHODOLOGY_PENDING');
    expect(r.limitedByHallsOrTime[0]?.atOrAboveThreshold).toBeNull();
    const thr = await ok<CapacityRanking>(
      get(
        'Hq',
        `/analytics/branches/capacity-ranking?organizationId=${f.orgA}&from=${month}&to=${day}&loadThresholdPercent=0`,
      ),
    );
    expect(thr.limitedByHallsOrTime[0]?.atOrAboveThreshold).toBe(true);
    // Свободные окна: пн 09–10 и 11–21 + 6 дней по 12 часов.
    const windows = r.recommendations.filter((x) => x.code === 'FREE_HALL_WINDOW');
    expect(windows).toHaveLength(8);
    expect(windows[0]?.window).toMatchObject({ dayOfWeek: 1, startMinute: 540, endMinute: 600 });
    expect(r.recommendations.some((x) => x.code === 'GROUP_FREE_PLACES')).toBe(true);
  });

  it('аналитика филиала: карточки области филиала, мощность, группы; чужой филиал — 404', async () => {
    const b = await ok<KpiBranchAnalytics>(
      get('Hq', `/analytics/branches/${f.brA1}?from=${month}&to=${day}&organizationId=${f.orgA}`),
    );
    expect(b.branch.id).toBe(f.brA1);
    expect(cardOf(b.dashboard, 'ACTIVE_CHILDREN').value).toBe('1');
    expect(cardOf(b.dashboard, 'DEBT').value).toBe('20000.00');
    // ФОТ по филиалу — правило отнесения не утверждено.
    expect(cardOf(b.dashboard, 'FOT').status).toBe('METHODOLOGY_PENDING');
    expect(cardOf(b.dashboard, 'FOT').value).toBeNull();
    expect(b.capacity?.branchId).toBe(f.brA1);
    expect(b.groups.rows).toHaveLength(1);
    expect(await status(get('AdmB', `/analytics/branches/${f.brA1}?from=${month}&to=${day}`))).toBe(
      404,
    );
  });

  // ------------------------------------------------------------------ ФОТ

  it('ФОТ: общий, к выплате, выплачено/невыплачено, по ролям и месяцам; только с analytics.fot.read', async () => {
    const fin = await ok<KpiFinanceBlock>(get('Hq', `/analytics/dashboard/finance${qs(f.orgA!)}`));
    expect(fin.fot.status).toBe('OK');
    expect(fin.fot.accrued).toBe('180000.00');
    expect(fin.fot.net).toBe('162000.00');
    expect(fin.fot.paidOut).toBe('90000.00');
    expect(fin.fot.unpaid).toBe('72000.00');
    expect(fin.fot.byRole.map((x) => [x.category, x.accrued])).toEqual([
      ['COACH', '100000.00'],
      ['ADMINISTRATOR', '80000.00'],
    ]);
    expect(fin.fot.byMonth).toEqual([
      { month: month.slice(0, 7), accrued: '180000.00', net: '162000.00' },
    ]);
    // ФОТ-карточка = набор данных каталога = детализация ведомостей.
    const d = await ok<KpiDashboard>(get('Hq', `/analytics/dashboard${qs(f.orgA!)}`));
    const fot = cardOf(d, 'FOT');
    const target = fot.drills[0]!.target;
    if (target.kind !== 'REPORT_DRILL') throw new Error('REPORT_DRILL expected');
    expect((await ok<ReportDrillResult>(post('Hq', '/reports/drill', target.request))).sum).toBe(
      fot.value,
    );
    // Без analytics.fot.read/payroll.read — NO_ACCESS без числа.
    const adm = await ok<KpiFinanceBlock>(
      get('AdmA', `/analytics/dashboard/finance${qs(f.orgA!)}`),
    );
    expect(adm.fot.status).toBe('NO_ACCESS');
    expect(adm.fot.accrued).toBeNull();
    expect(JSON.stringify(adm)).not.toContain('180000');
    const admCards = await ok<KpiDashboard>(get('AdmA', `/analytics/dashboard${qs(f.orgA!)}`));
    expect(cardOf(admCards, 'FOT').status).toBe('NO_ACCESS');
    expect(cardOf(admCards, 'FOT').value).toBeNull();
  });

  // ------------------------------------------------------------------ сотрудники

  it('сотрудники: вкладки Тренеры/Администраторы/МОПы/Другие, показатели из существующих сервисов', async () => {
    const e = await ok<EmployeesAnalyticsDashboard>(
      get('Hq', `/analytics/employees${qs(f.orgA!)}`),
    );
    expect(e.tabs.map((x) => [x.category, x.headcount])).toEqual([
      ['COACH', 1],
      ['ADMINISTRATOR', 1],
      ['MOP', 1],
      ['OTHER', 1],
    ]);
    expect(e.classification.questionId).toBe('Q-AN-03');
    expect(e.timeTracker.status).toBe('NOT_CONNECTED');
    const admin = e.tabs[1]!.rows[0]!;
    expect(admin.renewal.value).toBe('100.0');
    expect(admin.retention.value).toBe('50.0');
    expect(admin.payrollAccrued.value).toBe('80000.00');
    expect(admin.branch?.id).toBe(f.brA1);
    expect(e.tabs[0]!.rows[0]!.payrollAccrued.value).toBe('100000.00');
    expect(e.tabs[2]!.rows[0]!.firstSales.value).toBe('2');
    // Без analytics.fot.read зарплатные суммы скрыты.
    const adm = await ok<EmployeesAnalyticsDashboard>(
      get('AdmA', `/analytics/employees${qs(f.orgA!)}`),
    );
    expect(
      adm.tabs.flatMap((x) => x.rows).every((r) => r.payrollAccrued.status === 'NO_ACCESS'),
    ).toBe(true);
    expect(JSON.stringify(adm)).not.toMatch(/100000|80000/);
    // Один сотрудник — в одной вкладке.
    expect(new Set(e.tabs.flatMap((x) => x.rows.map((r) => r.employeeId))).size).toBe(4);
  });

  // ------------------------------------------------------------------ пробные

  it('пробные и первые продажи: конверсия, платные пробные, показатели администраторов', async () => {
    const v = await ok<TrialsAnalyticsView>(get('Hq', `/analytics/trials${qs(f.orgA!)}`));
    expect(v.totals).toMatchObject({
      bookings: 1,
      attended: 1,
      firstSales: 1,
      conversion: '100.0',
    });
    expect(v.byBranch).toHaveLength(1);
    expect(v.byDay).toHaveLength(1);
    expect(v.byCoach[0]?.key).toBe(f.coachA);
    expect(v.byGroup[0]?.key).toBe(f.groupA);
    expect(v.paidTrials.count).toBe(1);
    expect(v.paidTrials.charged).toBe('0.00');
    const a = v.administrators.find((x) => x.adminId === f.userAdmA)!;
    expect(a.firstSales).toBe(2);
    expect(a.firstSalesAmount).toBe('50000.00');
    expect(a.renewal.value).toBe('100.0');
    expect(a.turnover.status).toBe('METHODOLOGY_PENDING');
    expect(a.eventSales.status).toBe('NOT_CONNECTED');
    expect(a.goodsSales.questionId).toBe('Q-AN-07');
    // Первые продажи в первичных данных.
    const primary = await t.prisma.serviceSale.count({ where: { saleType: 'FIRST_SALE' } });
    expect(a.firstSales).toBe(primary);
  });

  // ------------------------------------------------------------------ права и изоляция

  it('изоляция организаций: чужая организация — 404, без права — 403, карточки только своей организации', async () => {
    for (const url of [
      `/analytics/dashboard${qs(f.orgA!)}`,
      `/analytics/dashboard/branches${qs(f.orgA!)}`,
      `/analytics/dashboard/groups${qs(f.orgA!)}`,
      `/analytics/dashboard/finance${qs(f.orgA!)}`,
      `/analytics/dashboard/drill/active-children${qs(f.orgA!)}`,
      `/analytics/employees${qs(f.orgA!)}`,
      `/analytics/trials${qs(f.orgA!)}`,
      `/analytics/branches/capacity-ranking?organizationId=${f.orgA}`,
    ])
      expect(await status(get('AdmB', url)), url).toBe(404);
    // Без organizationId администратор B видит только B.
    const own = await ok<KpiDashboard>(get('AdmB', `/analytics/dashboard?from=${month}&to=${day}`));
    expect(own.organizationId).toBe(f.orgB);
    expect(cardOf(own, 'DEBT').value).toBe('0.00');
    expect(cardOf(own, 'ACTIVE_CHILDREN').value).toBe('1');
    // Нет права analytics.kpi.read.
    expect(await status(get('Reader', `/analytics/dashboard${qs(f.orgA!)}`))).toBe(403);
    expect(await status(get('Reader', `/analytics/employees${qs(f.orgA!)}`))).toBe(403);
    expect(await status(get('Reader', `/analytics/trials${qs(f.orgA!)}`))).toBe(403);
  });

  it('изоляция филиалов: менеджер филиала A1 не видит A2, ФОТ по филиалу не раскрывается', async () => {
    const d = await ok<KpiDashboard>(get('MgrA1', `/analytics/dashboard${qs(f.orgA!)}`));
    expect(cardOf(d, 'ACTIVE_CHILDREN').value).toBe('1'); // child1 (A1); child2 (A2) не учитывается
    expect(cardOf(d, 'DEBT').value).toBe('20000.00'); // только A1
    expect(cardOf(d, 'FOT').value).toBeNull();
    expect(cardOf(d, 'FOT').status).not.toBe('OK');
    const tb = await ok<KpiBranchTable>(
      get('MgrA1', `/analytics/dashboard/branches${qs(f.orgA!)}`),
    );
    expect(tb.rows.map((r) => r.branchId)).toEqual([f.brA1]);
    expect(
      await status(get('MgrA1', `/analytics/branches/${f.brA2}?from=${month}&to=${day}`)),
    ).toBe(404);
    const list = await ok<KpiChildDrillResult>(
      get('MgrA1', `/analytics/dashboard/drill/retention${qs(f.orgA!)}`),
    );
    expect(list.rows.every((r) => r.branchId === f.brA1)).toBe(true);
    const rank = await ok<CapacityRanking>(
      get('MgrA1', `/analytics/branches/capacity-ranking?organizationId=${f.orgA}`),
    );
    expect([...rank.largestReserve, ...rank.noData].every((r) => r.branchId === f.brA1)).toBe(true);
    // Попытка запросить филиал другой организации через область организации.
    expect(
      await status(get('MgrA1', `/analytics/dashboard${qs(f.orgA!, `&branchId=${f.brB1}`)}`)),
    ).toBe(404);
  });

  it('права источников: пользователь без finance/client_work видит NO_ACCESS без чисел', async () => {
    const d = await ok<KpiDashboard>(get('Lim', `/analytics/dashboard${qs(f.orgA!)}`));
    expect(cardOf(d, 'ACTIVE_CHILDREN').status).toBe('OK');
    for (const code of [
      'DEBT',
      'AVG_ATTENDANCE',
      'RENEWAL',
      'RETENTION',
      'CHURN',
      'GROUP_FILL',
      'FOT',
    ]) {
      expect(cardOf(d, code).status, code).toBe('NO_ACCESS');
      expect(cardOf(d, code).value, code).toBeNull();
    }
    const fin = await ok<KpiFinanceBlock>(get('Lim', `/analytics/dashboard/finance${qs(f.orgA!)}`));
    expect(
      [fin.charged, fin.paid, fin.debt, fin.positiveBalances].every(
        (c) => c.status === 'NO_ACCESS',
      ),
    ).toBe(true);
    expect(await status(get('Lim', `/analytics/dashboard/groups${qs(f.orgA!)}`))).toBe(403);
    // Неверный период.
    expect(
      await status(
        get('Hq', `/analytics/dashboard?from=${day}&to=${month}&organizationId=${f.orgA}`),
      ),
    ).toBe(day === month ? 200 : 400);
  });
});
