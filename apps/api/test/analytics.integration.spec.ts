import {
  PERMISSIONS,
  type AnalyticsSettingsView,
  type ClientWorkReport,
  type ClientWorkSeries,
  type CoachMetricsReport,
} from '@izumrud/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ClientWorkService } from '../src/modules/children-parents/client-work/client-work.service.js';
import { RiskEvaluatorService } from '../src/modules/analytics/risk-evaluator.service.js';
import { RiskSnapshotsService } from '../src/modules/analytics/risk-snapshots.service.js';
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
 * Аналитика клиентской работы и риск (ТЗ 2.4.2, 2.4.3, 2.3.10; B7) на реальной PostgreSQL (*_test).
 * Данные синтетические. Период — фиксированный март 2026 (зона Asia/Almaty, UTC+5): границы суток
 * проверяются на реальных моментах (1-е, 20-е/21-е число).
 */
const P = PERMISSIONS;
const FROM = '2026-03-01';
const TO = '2026-03-31';
const base = '/api/v1/analytics';
const iso = (s: string) => new Date(s);

describe('Аналитика клиентской работы (integration)', () => {
  let t: TestApp;
  const tokens: Record<string, string> = {};
  const f: Record<string, string> = {};
  const uid: Record<string, string> = {};
  let seq = 0;
  const http = () => request(t.app.getHttpServer());
  const get = (who: string, url: string) =>
    http().get(url).set('Authorization', `Bearer ${tokens[who]}`);
  async function ok<T>(p: PromiseLike<request.Response>, status = 200): Promise<T> {
    const res = await p;
    if (res.status !== status)
      throw new Error(`expected ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body as T;
  }
  const status = async (p: PromiseLike<request.Response>) => (await p).status;
  const q = (extra = '') =>
    `${base}/client-work?from=${FROM}&to=${TO}&organizationId=${f.orgA}${extra}`;

  async function mkChild(
    last: string,
    st: 'ACTIVE' | 'TRIAL' | 'EXPELLED' = 'ACTIVE',
    org = f.orgA!,
  ) {
    const child = await t.prisma.child.create({
      data: {
        organizationId: org,
        lastName: last,
        firstName: 'Тест',
        searchName: `${last} тест`.toLowerCase(),
        birthDate: new Date('2018-05-05T00:00:00Z'),
        status: st,
        createdAt: iso('2026-01-01T00:00:00Z'),
      },
    });
    await t.prisma.childStatusHistory.create({
      data: { childId: child.id, newStatus: 'ACTIVE', changedAt: iso('2026-01-02T00:00:00Z') },
    });
    if (st !== 'ACTIVE')
      await t.prisma.childStatusHistory.create({
        data: {
          childId: child.id,
          previousStatus: 'ACTIVE',
          newStatus: st,
          changedAt: iso(st === 'EXPELLED' ? '2026-03-15T07:00:00Z' : '2026-01-03T00:00:00Z'),
        },
      });
    return child;
  }

  async function mkService(
    childId: string,
    p: {
      category?: 'GROUP' | 'VOUCHER' | 'INDIVIDUAL';
      start?: string;
      plannedEnd?: string | null;
      endedOn?: string | null;
      groupId?: string | null;
      coachId?: string | null;
      org?: string;
      branch?: string;
    } = {},
  ) {
    const org = p.org ?? f.orgA!;
    return t.prisma.childService.create({
      data: {
        organizationId: org,
        childId,
        branchId: p.branch ?? f.a1!,
        groupId: p.groupId ?? null,
        coachId: p.coachId ?? null,
        tariffId: f.tariff!,
        category: p.category ?? 'GROUP',
        startDate: new Date(`${p.start ?? '2026-01-01'}T00:00:00Z`),
        plannedEndDate:
          p.plannedEnd === null ? null : new Date(`${p.plannedEnd ?? '2026-03-31'}T00:00:00Z`),
        ...(p.endedOn
          ? {
              endedOn: new Date(`${p.endedOn}T00:00:00Z`),
              status: 'ENDED' as const,
              endReason: 'COMPLETED' as const,
            }
          : {}),
      },
    });
  }

  async function assign(
    childId: string,
    userId: string,
    validFrom: string,
    validTo: string | null = null,
    branch = f.a1!,
    org = f.orgA!,
  ) {
    return t.prisma.childResponsibleAdmin.create({
      data: {
        childId,
        branchId: branch,
        organizationId: org,
        userId,
        validFrom: iso(validFrom),
        validTo: validTo ? iso(validTo) : null,
      },
    });
  }

  async function mkCharge(
    childId: string,
    serviceId: string,
    amount: string,
    period = '2026-03-01',
    category: 'GROUP' | 'VOUCHER' | 'INDIVIDUAL' = 'GROUP',
  ) {
    const existing = await t.prisma.childServiceCondition.findFirst({ where: { serviceId } });
    const condition =
      existing ??
      (await t.prisma.childServiceCondition.create({
        data: {
          serviceId,
          version: 1,
          kind: 'CREATED',
          validFrom: new Date(`${period}T00:00:00Z`),
          branchId: f.a1!,
          tariffId: f.tariff!,
          priceVersionId: f.pv!,
          tariffSnapshot: {},
          durationMonths: 1,
          basePrice: amount,
          finalPrice: amount,
          parentAmount: amount,
        },
      }));
    return t.prisma.charge.create({
      data: {
        organizationId: f.orgA!,
        branchId: f.a1!,
        childId,
        serviceId,
        conditionId: condition.id,
        tariffId: f.tariff!,
        priceVersionId: f.pv!,
        category,
        kind: 'MONTHLY',
        period: new Date(`${period}T00:00:00Z`),
        accrualDate: new Date(`${period}T00:00:00Z`),
        amount,
        calculation: { mode: 'FULL' },
        sourceKey: `an:${++seq}`,
      },
    });
  }

  async function alloc(
    childId: string,
    chargeId: string,
    amount: string,
    o: {
      source?: 'PAYMENT' | 'BALANCE';
      paidOn?: string;
      createdAt?: string;
      revokedAt?: string;
    } = {},
  ) {
    const source = o.source ?? 'PAYMENT';
    if (source === 'BALANCE')
      await t.prisma.accountAdjustment.create({
        data: { organizationId: f.orgA!, childId, amount, reason: 'тестовый остаток' },
      });
    const payment =
      source === 'PAYMENT'
        ? await t.prisma.payment.create({
            data: {
              organizationId: f.orgA!,
              branchId: f.a1!,
              childId,
              methodId: f.method!,
              amount,
              paidOn: new Date(`${o.paidOn ?? '2026-03-05'}T00:00:00Z`),
            },
          })
        : null;
    return t.prisma.paymentAllocation.create({
      data: {
        organizationId: f.orgA!,
        childId,
        chargeId,
        paymentId: payment?.id ?? null,
        source,
        amount,
        operationId: crypto.randomUUID(),
        ...(o.createdAt ? { createdAt: iso(o.createdAt) } : {}),
        ...(o.revokedAt
          ? {
              revokedAt: iso(o.revokedAt),
              revokeReason: 'тест',
              revokeOperationId: crypto.randomUUID(),
            }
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
      administrator: [P.CLIENT_WORK_MANAGE],
      branch_manager: [P.CLIENT_WORK_ANALYTICS_READ, P.COACHES_ANALYTICS_READ],
      coach: [P.SCHEDULE_READ_OWN],
    });
    const orgA = await t.prisma.organization.create({ data: { name: 'Сеть A', type: 'OWN' } });
    const orgB = await createFranchiseOrganization(t.prisma, {
      data: { name: 'Франчайзи B', type: 'FRANCHISE' },
    });
    const mk = (organizationId: string, name: string) =>
      t.prisma.branch.create({
        data: { organizationId, name, city: 'Алматы', timeZone: 'Asia/Almaty' },
      });
    const a1 = await mk(orgA.id, 'Центральный');
    const a2 = await mk(orgA.id, 'Второй');
    const b1 = await mk(orgB.id, 'Франчайзи');
    const users: [string, Parameters<typeof createUser>[1]][] = [
      ['admin', { email: 'admin@test.local', role: 'system_admin' }],
      [
        'adm1',
        {
          email: 'adm1@test.local',
          role: 'administrator',
          scopeType: 'BRANCH',
          organizationId: orgA.id,
          branchId: a1.id,
        },
      ],
      [
        'adm2',
        {
          email: 'adm2@test.local',
          role: 'administrator',
          scopeType: 'BRANCH',
          organizationId: orgA.id,
          branchId: a1.id,
        },
      ],
      [
        'mgrA',
        {
          email: 'mgra@test.local',
          role: 'branch_manager',
          scopeType: 'ORGANIZATION',
          organizationId: orgA.id,
        },
      ],
      [
        'mgrA2',
        {
          email: 'mgra2@test.local',
          role: 'branch_manager',
          scopeType: 'BRANCH',
          organizationId: orgA.id,
          branchId: a2.id,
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
      [
        'coachU',
        {
          email: 'coach@test.local',
          role: 'coach',
          scopeType: 'BRANCH',
          organizationId: orgA.id,
          branchId: a1.id,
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
    Object.assign(f, {
      orgA: orgA.id,
      orgB: orgB.id,
      a1: a1.id,
      a2: a2.id,
      b1: b1.id,
      tariff: tariff.id,
      pv: pv.id,
      method: method.id,
    });
  });

  /** Набор данных марта 2026: см. комментарии у каждого ребёнка. */
  async function seedMarch() {
    const c: Record<string, string> = {};
    // c1: продлён (новая услуга с 1 апреля), контакт 23:59 31 марта по Алматы — внутри периода.
    c.c1 = (await mkChild('Первый')).id;
    await mkService(c.c1!);
    await mkService(c.c1!, { start: '2026-04-01', plannedEnd: '2026-04-30' });
    await assign(c.c1!, uid.adm1!, '2026-01-15T00:00:00Z');
    await t.prisma.childContact.create({
      data: {
        childId: c.c1!,
        adminUserId: uid.adm1!,
        contactedAt: iso('2026-03-31T18:59:00Z'),
        type: 'CALL',
        result: 'ок',
      },
    });
    // c2: не продлён; контакт ровно в 00:00 1 апреля по Алматы — вне периода.
    c.c2 = (await mkChild('Второй')).id;
    await mkService(c.c2!);
    await assign(c.c2!, uid.adm1!, '2026-01-15T00:00:00Z');
    await t.prisma.childContact.create({
      data: {
        childId: c.c2!,
        adminUserId: uid.adm1!,
        contactedAt: iso('2026-03-31T19:00:00Z'),
        type: 'CALL',
        result: 'ок',
      },
    });
    // c3: отчислен 15 марта — отток; не удержан.
    c.c3 = (await mkChild('Третий', 'EXPELLED')).id;
    await mkService(c.c3!, { endedOn: '2026-03-15' });
    await assign(c.c3!, uid.adm1!, '2026-01-15T00:00:00Z');
    // c4: две услуги (группа и ваучер) заканчиваются 31.03, продлена только ваучерная — клиент один раз.
    c.c4 = (await mkChild('Четвёртый')).id;
    await mkService(c.c4!, { category: 'GROUP' });
    await mkService(c.c4!, { category: 'VOUCHER' });
    await mkService(c.c4!, { category: 'VOUCHER', start: '2026-04-01', plannedEnd: '2026-04-30' });
    await assign(c.c4!, uid.adm1!, '2026-01-15T00:00:00Z');
    // c5: услуга без окончания, перевод группы — та же услуга: не отток.
    c.c5 = (await mkChild('Пятый')).id;
    await mkService(c.c5!, { plannedEnd: null });
    await assign(c.c5!, uid.adm1!, '2026-01-15T00:00:00Z');
    // c6: пробный, услуги нет — в закреплённых, но не клиент.
    c.c6 = (await mkChild('Шестой', 'TRIAL')).id;
    await assign(c.c6!, uid.adm1!, '2026-01-15T00:00:00Z');
    // c7: только индивидуальная услуга — не основная, не клиент.
    c.c7 = (await mkChild('Седьмой')).id;
    await mkService(c.c7!, { category: 'INDIVIDUAL', plannedEnd: null });
    await assign(c.c7!, uid.adm1!, '2026-01-15T00:00:00Z');
    // c8: у другого администратора.
    c.c8 = (await mkChild('Восьмой')).id;
    await mkService(c.c8!, { plannedEnd: null });
    await assign(c.c8!, uid.adm2!, '2026-01-15T00:00:00Z');
    // c9: закреплён за adm2 в 00:30 по Алматы 1 марта — после начала периода (не в базе на начало).
    c.c9 = (await mkChild('Девятый')).id;
    await mkService(c.c9!, { plannedEnd: null });
    await assign(c.c9!, uid.adm2!, '2026-02-28T19:30:00Z');
    // c10: закреплён за adm2 в 23:30 по Алматы 28 февраля — в базе на начало (граница).
    c.c10 = (await mkChild('Десятый')).id;
    await mkService(c.c10!, { plannedEnd: null });
    await assign(c.c10!, uid.adm2!, '2026-02-28T18:30:00Z');
    // c11: в другом филиале/организации — чужая область.
    c.c11 = (await mkChild('Чужой', 'ACTIVE', f.orgB!)).id;
    await mkService(c.c11!, { plannedEnd: null, org: f.orgB!, branch: f.b1! });
    await assign(c.c11!, uid.mgrB!, '2026-01-15T00:00:00Z', null, f.b1!, f.orgB!);
    Object.assign(f, c);
    return c;
  }

  describe('формулы на реальных данных', () => {
    it('удержание, продление, отток, покрытие; клиент считается один раз; перевод группы — не отток', async () => {
      await seedMarch();
      const r = await ok<ClientWorkReport>(get('admin', q(`&adminId=${uid.adm1}`)));
      const m = r.total;
      expect(m.assignedChildren).toBe(7); // c1..c7
      expect(m.activeClients).toBe(5); // c1,c2,c3,c4,c5 (c6 пробный, c7 не основная)
      // База 5, на конец действуют c1,c2,c4,c5 (c2 — до 31.03 включительно), c3 отчислен.
      expect(m.retention).toMatchObject({
        status: 'OK',
        percent: '80.0',
        numerator: 4,
        denominator: 5,
      });
      expect(m.retention.targetPercent).toBe('95.0');
      expect(m.retention.meetsTarget).toBe(false);
      expect(m.churn).toEqual({ count: 1, percent: '20.0', status: 'OK' });
      // Требовалось продление: c1, c2, c3 (ended_on внутри периода), c4 (две услуги — один раз); продлены c1, c4.
      expect(m.renewal).toMatchObject({
        status: 'OK',
        percent: '50.0',
        numerator: 2,
        denominator: 4,
      });
      // Контакт: c1 (23:59 31.03) — да; c2 (00:00 01.04 по Алматы) — нет. 1 из 7.
      expect(m.coverage).toMatchObject({ numerator: 1, denominator: 7, percent: '14.3' });
      expect(m.returningClients).toEqual({ status: 'METHOD_NOT_APPROVED', value: null });
      expect(m.taskCompletion.status).toBe('METHOD_NOT_APPROVED');
      expect(m.risks.status).toBe('NO_DATA');
      expect(r.byAdmin).toHaveLength(1);
      expect(r.byBranch.map((b) => b.branch?.name)).toEqual(['Центральный']);
    });

    it('граница суток по зоне филиала: закрепление 23:30 28.02 в базе, 00:30 01.03 — нет', async () => {
      await seedMarch();
      const r = await ok<ClientWorkReport>(get('admin', q(`&adminId=${uid.adm2}`)));
      // adm2: c8 (с января) и c10 (23:30 28.02 по Алматы) в базе; c9 (00:30 01.03) — нет.
      expect(r.total.assignedChildren).toBe(2);
      expect(r.total.retention).toMatchObject({ numerator: 2, denominator: 2, percent: '100.0' });
      expect(r.total.retention.meetsTarget).toBe(true);
    });

    it('без фильтра администратора: итог по области, ребёнок один раз; чужая организация не входит', async () => {
      await seedMarch();
      const r = await ok<ClientWorkReport>(get('admin', q()));
      expect(r.total.assignedChildren).toBe(9);
      expect(r.byAdmin.map((a) => a.admin?.id).sort()).toEqual([uid.adm1, uid.adm2].sort());
    });

    it('нулевая база → «Нет данных», не 0 %', async () => {
      await seedMarch();
      const r = await ok<ClientWorkReport>(get('admin', q(`&adminId=${uid.mgrA}`)));
      expect(r.total.assignedChildren).toBe(0);
      expect(r.total.retention).toMatchObject({
        status: 'NO_DATA',
        percent: null,
        meetsTarget: null,
      });
      expect(r.total.renewal.status).toBe('NO_DATA');
      expect(r.total.coverage.status).toBe('NO_DATA');
      expect(r.total.timelyPayment.status).toBe('NO_DATA');
    });

    it('своевременная оплата к 20-му: граница 20/21 числа и отзыв распределения', async () => {
      const c = await seedMarch();
      const mk = async (child: string, svcFilter?: object) => {
        const svc = await t.prisma.childService.findFirstOrThrow({
          where: { childId: child, category: 'GROUP', ...(svcFilter ?? {}) },
        });
        return mkCharge(child, svc.id, '10000.00');
      };
      const ch1 = await mk(c.c1!);
      const ch2 = await mk(c.c2!);
      const ch3 = await mk(c.c3!);
      const ch4 = await mk(c.c4!);
      // c1: платёж 20.03 — засчитан; c2: платёж 21.03 — нет; c3: отозвано 10.03 — нет.
      await alloc(c.c1!, ch1.id, '10000.00', { paidOn: '2026-03-20' });
      await alloc(c.c2!, ch2.id, '10000.00', { paidOn: '2026-03-21' });
      await alloc(c.c3!, ch3.id, '10000.00', {
        paidOn: '2026-03-05',
        revokedAt: '2026-03-10T10:00:00Z',
      });
      // c4: зачёт остатка 23:59 20.03 по Алматы — да (5000); 00:00 21.03 — нет (ещё 5000).
      await alloc(c.c4!, ch4.id, '5000.00', {
        source: 'BALANCE',
        createdAt: '2026-03-20T18:59:00Z',
      });
      await alloc(c.c4!, ch4.id, '5000.00', {
        source: 'BALANCE',
        createdAt: '2026-03-20T19:00:00Z',
      });
      // Не основная услуга и другой месяц в расчёт не входят.
      const svc7 = await t.prisma.childService.findFirstOrThrow({ where: { childId: c.c7! } });
      await mkCharge(c.c7!, svc7.id, '99999.00', '2026-03-01', 'INDIVIDUAL');
      const svc1 = await t.prisma.childService.findFirstOrThrow({ where: { childId: c.c1! } });
      await mkCharge(c.c1!, svc1.id, '77777.00', '2026-02-01');

      const r = await ok<ClientWorkReport>(get('admin', q(`&adminId=${uid.adm1}`)));
      expect(r.total.timelyPayment).toEqual({
        status: 'OK',
        percent: '37.5',
        numerator: '15000.00',
        denominator: '40000.00',
      });
      // Период без 20-го числа → нет данных.
      const noTwenty = await ok<ClientWorkReport>(
        get(
          'admin',
          `${base}/client-work?from=2026-03-01&to=2026-03-19&organizationId=${f.orgA}&adminId=${uid.adm1}`,
        ),
      );
      expect(noTwenty.total.timelyPayment.status).toBe('NO_DATA');
    });

    it('риски и устранённые риски — по снимкам; нет снимков → нет данных', async () => {
      const c = await seedMarch();
      const snap = (childId: string, date: string, reasons: string[]) =>
        t.prisma.childRiskSnapshot.create({
          data: { childId, organizationId: f.orgA!, date: new Date(`${date}T00:00:00Z`), reasons },
        });
      await snap(c.c1!, '2026-03-01', ['UNPAID_CHARGES']);
      await snap(c.c1!, '2026-03-31', []);
      await snap(c.c2!, '2026-03-01', ['OVERDUE_TASK']);
      await snap(c.c2!, '2026-03-31', ['OVERDUE_TASK']);
      await snap(c.c4!, '2026-03-31', []);
      // Снимок чужого администратора не влияет на adm1.
      await snap(c.c8!, '2026-03-31', ['UNPAID_CHARGES']);
      const r = await ok<ClientWorkReport>(get('admin', q(`&adminId=${uid.adm1}`)));
      expect(r.total.risks).toEqual({ status: 'OK', inPeriod: 2, atEnd: 1 });
      expect(r.total.resolvedRisks).toEqual({ status: 'OK', value: 1 });
    });

    it('помесячный ряд: две линии — продление и удержание', async () => {
      await seedMarch();
      const s = await ok<ClientWorkSeries>(
        get(
          'admin',
          `${base}/client-work/series?fromMonth=2026-02&toMonth=2026-03&organizationId=${f.orgA}&adminId=${uid.adm1}`,
        ),
      );
      expect(s.items.map((i) => i.month)).toEqual(['2026-02', '2026-03']);
      expect(s.items[1]!.retention.percent).toBe('80.0');
      expect(s.items[1]!.renewal.percent).toBe('50.0');
      // Февраль: услуги, заканчивающиеся в феврале, нет → продление «Нет данных».
      expect(s.items[0]!.renewal.status).toBe('NO_DATA');
      expect(
        await status(
          get(
            'admin',
            `${base}/client-work/series?fromMonth=2026-01&toMonth=2028-12&organizationId=${f.orgA}`,
          ),
        ),
      ).toBe(400);
    });
  });

  describe('права и область', () => {
    it('нет права → 403; чужая организация → 404; без организации при нескольких → 400', async () => {
      await seedMarch();
      expect(await status(get('nobody', q()))).toBe(403);
      expect(await status(get('coachU', q()))).toBe(403);
      expect(await status(get('mgrB', q()))).toBe(404);
      expect(await status(get('admin', `${base}/client-work?from=${FROM}&to=${TO}`))).toBe(400);
      expect(await status(get('mgrA', q('&branchId=' + f.b1)))).toBe(404);
    });

    it('руководитель организации видит свою область; руководитель другого филиала — 404 на чужой', async () => {
      await seedMarch();
      const r = await ok<ClientWorkReport>(get('mgrA', q()));
      expect(r.total.assignedChildren).toBe(9);
      expect(r.organizationId).toBe(f.orgA);
      // Руководитель филиала «Второй»: филиал a1 вне его области.
      expect(await status(get('mgrA2', q(`&branchId=${f.a1}`)))).toBe(404);
    });

    it('администратор (client_work.manage) видит только свою базу, чужого администратора — 403', async () => {
      await seedMarch();
      const r = await ok<ClientWorkReport>(get('adm1', q()));
      expect(r.total.assignedChildren).toBe(7);
      expect(r.byAdmin.map((a) => a.admin?.id)).toEqual([uid.adm1]);
      expect(await status(get('adm1', q(`&adminId=${uid.adm2}`)))).toBe(403);
      expect(await status(get('adm1', q(`&adminId=${uid.adm1}`)))).toBe(200);
    });

    it('валидация периода', async () => {
      expect(
        await status(
          get(
            'admin',
            `${base}/client-work?from=2026-03-31&to=2026-03-01&organizationId=${f.orgA}`,
          ),
        ),
      ).toBe(400);
      expect(
        await status(
          get('admin', `${base}/client-work?from=bad&to=2026-03-01&organizationId=${f.orgA}`),
        ),
      ).toBe(400);
      expect(
        await status(
          get(
            'admin',
            `${base}/client-work?from=2020-01-01&to=2026-03-01&organizationId=${f.orgA}`,
          ),
        ),
      ).toBe(400);
    });
  });

  describe('настройки аналитики', () => {
    it('по умолчанию цель 95 %, правила риска выключены; изменение — с аудитом и проверкой прав', async () => {
      const url = `${base}/settings?organizationId=${f.orgA}`;
      const def = await ok<AnalyticsSettingsView>(get('admin', url));
      expect(def).toMatchObject({
        retentionTargetPercent: '95.0',
        lowAttendanceRiskEnabled: false,
        noMedicalClearanceRiskEnabled: false,
      });
      const put = (who: string, body: object, u = url) =>
        http().put(u).set('Authorization', `Bearer ${tokens[who]}`).send(body);
      expect(await status(put('mgrA', { retentionTargetPercent: '90' }))).toBe(403);
      expect(await status(put('admin', { retentionTargetPercent: '120' }))).toBe(400);
      const upd = await ok<AnalyticsSettingsView>(
        put('admin', { retentionTargetPercent: '90.5', lowAttendanceRiskEnabled: true }),
      );
      expect(upd).toMatchObject({
        retentionTargetPercent: '90.5',
        lowAttendanceRiskEnabled: true,
        noMedicalClearanceRiskEnabled: false,
      });
      const audit = await t.prisma.auditLog.findMany({
        where: { action: 'analytics_settings.updated' },
      });
      expect(audit).toHaveLength(1);
      // Чтение: руководитель с analytics.read — да; чужая организация — 404; без права — 404.
      expect((await ok<AnalyticsSettingsView>(get('mgrA', url))).retentionTargetPercent).toBe(
        '90.5',
      );
      expect(await status(get('mgrB', url))).toBe(404);
      expect(await status(get('nobody', url))).toBe(404);
      // Цель попадает в отчёт.
      await seedMarch();
      const r = await ok<ClientWorkReport>(get('admin', q(`&adminId=${uid.adm2}`)));
      expect(r.retentionTargetPercent).toBe('90.5');
    });
  });

  describe('пакетная оценка риска', () => {
    async function setup() {
      const evaluator = t.app.get(RiskEvaluatorService);
      const work = t.app.get(ClientWorkService);
      const child = await mkChild('Рисковый');
      await mkService(child.id, { plannedEnd: null, start: '2026-01-01' });
      await assign(child.id, uid.adm1!, '2026-01-15T00:00:00Z');
      return { evaluator, work, child };
    }

    it('по умолчанию совпадает с одиночным расчётом ClientWorkService.risk()', async () => {
      const { evaluator, work, child } = await setup();
      // Просроченная задача, рабочий статус «риск», неоплаченное начисление прошлого месяца.
      await t.prisma.task.create({
        data: {
          organizationId: f.orgA!,
          branchId: f.a1!,
          kind: 'GENERAL',
          childId: child.id,
          title: 'Позвонить',
          basis: 'тест',
          status: 'IN_PROGRESS',
          dueAt: new Date(Date.now() - 3_600_000),
        },
      });
      const def = await t.prisma.workStatusDefinition.upsert({
        where: { name: 'Не ходит (тест)' },
        create: { name: 'Не ходит (тест)', color: '#aa0000', countsAsRisk: true },
        update: { countsAsRisk: true },
      });
      await t.prisma.childWorkStatus.create({ data: { childId: child.id, statusId: def.id } });
      const svc = await t.prisma.childService.findFirstOrThrow({ where: { childId: child.id } });
      await mkCharge(child.id, svc.id, '10000.00', '2026-01-01');
      const single = await work.risk(child.id, f.orgA!);
      const batch = await evaluator.evaluate(f.orgA!, [child.id]);
      expect(batch.get(child.id)).toEqual(single.reasons);
      expect(single.reasons.map((r) => r.reason)).toEqual([
        'WORK_STATUS_RISK',
        'OVERDUE_TASK',
        'UNPAID_CHARGES',
      ]);
      // LOW_ATTENDANCE / NO_MEDICAL_CLEARANCE не вычисляются (флаги выключены) и не показаны как отключённые.
      expect(single.disabled.map((d) => d.reason)).not.toContain('LOW_ATTENDANCE');
    });

    it('чужая организация не оценивается; пустой список — пустой результат', async () => {
      const { evaluator, child } = await setup();
      expect((await evaluator.evaluate(f.orgB!, [child.id])).size).toBe(0);
      expect((await evaluator.evaluate(f.orgA!, [])).size).toBe(0);
    });

    it('число обращений к БД не зависит от числа детей (нет N+1)', async () => {
      const { evaluator } = await setup();
      const ids: string[] = [];
      for (let i = 0; i < 25; i++) ids.push((await mkChild(`Массовый${i}`)).id);
      // Считаются обращения через $queryRaw и выборки по всем таблицам, которые читает оценщик.
      const targets: [Record<string, unknown>, string][] = [
        [t.prisma as never, '$queryRaw'],
        ...(
          [
            'child',
            'childService',
            'childWorkStatus',
            'task',
            'childContact',
            'childDocument',
          ] as const
        ).map(
          (m) =>
            [(t.prisma as never)[m] as Record<string, unknown>, 'findMany'] as [
              Record<string, unknown>,
              string,
            ],
        ),
      ];
      const count = async (n: number) => {
        let calls = 0;
        const originals = targets.map(([obj, name]) => {
          const orig = obj[name] as (...a: unknown[]) => unknown;
          obj[name] = (...a: unknown[]) => {
            calls++;
            return orig.apply(obj, a);
          };
          return orig;
        });
        try {
          await evaluator.evaluate(f.orgA!, ids.slice(0, n));
        } finally {
          targets.forEach(([obj, name], i) => {
            obj[name] = originals[i];
          });
        }
        return calls;
      };
      const small = await count(2);
      expect(small).toBeGreaterThan(0);
      expect(await count(25)).toBe(small);
    });

    async function lesson(
      childId: string,
      daysAgo: number,
      st: 'SCHEDULED' | 'CANCELLED' | 'HOLIDAY',
      mark: 'PRESENT' | 'ABSENT',
      extra: { cancelKind?: 'SCHOOL'; hour?: number } = {},
    ) {
      const day = new Date(Date.now() - daysAgo * 86_400_000);
      const date = day.toISOString().slice(0, 10);
      const startsAt = new Date(`${date}T0${extra.hour ?? 5}:00:00Z`);
      const l = await t.prisma.lesson.create({
        data: {
          organizationId: f.orgA!,
          branchId: f.a1!,
          hallId: f.hall!,
          coachId: f.coach!,
          groupId: f.group!,
          kind: 'REGULAR',
          status: st,
          date: new Date(`${date}T00:00:00Z`),
          startMinute: 600,
          endMinute: 660,
          startsAt,
          endsAt: new Date(startsAt.getTime() + 3_600_000),
          ...(extra.cancelKind ? { cancelKind: extra.cancelKind } : {}),
        },
      });
      await t.prisma.attendanceMark.create({
        data: { organizationId: f.orgA!, branchId: f.a1!, lessonId: l.id, childId, status: mark },
      });
      return l;
    }

    async function attendanceFixtures() {
      const dir = await t.prisma.direction.create({ data: { name: 'Гимнастика' } });
      const hall = await t.prisma.hall.create({
        data: { organizationId: f.orgA!, branchId: f.a1!, name: 'Зал' },
      });
      const coach = await t.prisma.coach.create({
        data: { organizationId: f.orgA!, fullName: 'Тренер Тест' },
      });
      const group = await t.prisma.group.create({
        data: {
          organizationId: f.orgA!,
          branchId: f.a1!,
          name: 'Группа посещаемости',
          directionId: dir.id,
          level: 'BEGINNER',
          coachId: coach.id,
          hallId: hall.id,
        },
      });
      f.hall = hall.id;
      f.coach = coach.id;
      f.group = group.id;
    }

    it('LOW_ATTENDANCE: выключено по умолчанию; при включении — знаменатель без праздников и отмен школой', async () => {
      const { evaluator } = await setup();
      await attendanceFixtures();
      const low = await mkChild('Редко');
      await mkService(low.id, { plannedEnd: null });
      const good = await mkChild('Часто');
      await mkService(good.id, { plannedEnd: null });
      // low: 1 из 5 проведённых — 20 % (риск). good: 3 из 4 — 75 % плюс «исключаемые» занятия с пропусками.
      await lesson(low.id, 2, 'SCHEDULED', 'PRESENT');
      for (const d of [3, 4, 5, 6]) await lesson(low.id, d, 'SCHEDULED', 'ABSENT');
      for (const d of [2, 3, 4]) await lesson(good.id, d, 'SCHEDULED', 'PRESENT', { hour: 8 });
      await lesson(good.id, 5, 'SCHEDULED', 'ABSENT', { hour: 8 });
      await lesson(good.id, 6, 'CANCELLED', 'ABSENT', { cancelKind: 'SCHOOL', hour: 7 });
      await lesson(good.id, 7, 'HOLIDAY', 'ABSENT');
      const hol = await lesson(good.id, 8, 'SCHEDULED', 'ABSENT', { hour: 8 }); // дата — школьный праздник
      await t.prisma.schoolHoliday.create({
        data: { organizationId: f.orgA!, date: hol.date, name: 'Праздник (тест)' },
      });
      // Занятие старше окна 30 дней не входит.
      await lesson(good.id, 40, 'SCHEDULED', 'ABSENT', { hour: 8 });

      let res = await evaluator.evaluate(f.orgA!, [low.id, good.id]);
      expect(res.get(low.id)).toEqual([]);
      expect(res.get(good.id)).toEqual([]);

      await ok(
        http()
          .put(`${base}/settings?organizationId=${f.orgA}`)
          .set('Authorization', `Bearer ${tokens.admin}`)
          .send({ lowAttendanceRiskEnabled: true }),
      );
      res = await evaluator.evaluate(f.orgA!, [low.id, good.id]);
      expect(res.get(low.id)).toEqual([
        { reason: 'LOW_ATTENDANCE', detail: '20.0 % (1 из 5) за 30 дн.' },
      ]);
      expect(res.get(good.id)).toEqual([]);
      // Карточка ребёнка (одиночный расчёт) показывает то же после включения.
      const single = await t.app.get(ClientWorkService).risk(low.id, f.orgA!);
      expect(single.reasons.map((r) => r.reason)).toContain('LOW_ATTENDANCE');
    });

    it('NO_MEDICAL_CLEARANCE: выключено по умолчанию; при включении — только ACTIVE без действующего допуска', async () => {
      const { evaluator, child } = await setup();
      const withDoc = await mkChild('Справка');
      const trial = await mkChild('Пробный', 'TRIAL');
      const file = await t.prisma.storedFile.create({
        data: {
          organizationId: f.orgA!,
          storageKey: 'k/1',
          originalName: 'a.pdf',
          contentType: 'application/pdf',
          sizeBytes: 1,
          checksumSha256: 'a'.repeat(64),
          category: 'child-document',
        },
      });
      await t.prisma.childDocument.create({
        data: {
          childId: withDoc.id,
          documentType: 'MEDICAL_CERTIFICATE',
          fileId: file.id,
          expiresAt: new Date(Date.now() + 90 * 86_400_000),
        },
      });
      const ids = [child.id, withDoc.id, trial.id];
      expect((await evaluator.evaluate(f.orgA!, ids)).get(child.id)).toEqual([]);
      await ok(
        http()
          .put(`${base}/settings?organizationId=${f.orgA}`)
          .set('Authorization', `Bearer ${tokens.admin}`)
          .send({ noMedicalClearanceRiskEnabled: true }),
      );
      const res = await evaluator.evaluate(f.orgA!, ids);
      expect(res.get(child.id)).toEqual([{ reason: 'NO_MEDICAL_CLEARANCE', detail: null }]);
      expect(res.get(withDoc.id)).toEqual([]);
      expect(res.get(trial.id)).toEqual([]);
    });
  });

  describe('снимки риска (задание планировщика)', () => {
    it('пишет только коды причин, идемпотентно, и снимает риск при устранении', async () => {
      const child = await mkChild('Снимок');
      await mkService(child.id, { plannedEnd: null });
      await assign(child.id, uid.adm1!, '2026-01-15T00:00:00Z');
      const task = await t.prisma.task.create({
        data: {
          organizationId: f.orgA!,
          branchId: f.a1!,
          kind: 'GENERAL',
          childId: child.id,
          title: 'T',
          basis: 'x',
          status: 'IN_PROGRESS',
          dueAt: new Date(Date.now() - 3_600_000),
        },
      });
      const svc = t.app.get(RiskSnapshotsService);
      const day = '2026-12-01';
      expect(await svc.runOrganization(f.orgA!, day)).toBe(1);
      expect(await svc.runOrganization(f.orgA!, day)).toBe(1);
      let rows = await t.prisma.childRiskSnapshot.findMany({ where: { childId: child.id } });
      expect(rows).toHaveLength(1);
      expect(rows[0]!.reasons).toEqual(['OVERDUE_TASK']);
      await t.prisma.task.update({ where: { id: task.id }, data: { status: 'DONE' } });
      await svc.runOrganization(f.orgA!, day);
      rows = await t.prisma.childRiskSnapshot.findMany({ where: { childId: child.id } });
      expect(rows).toHaveLength(1);
      expect(rows[0]!.reasons).toEqual([]);
    });
  });

  describe('показатели тренеров', () => {
    async function coachFixtures() {
      const direction = await t.prisma.direction.create({ data: { name: 'Гимнастика' } });
      const hall = await t.prisma.hall.create({
        data: { organizationId: f.orgA!, branchId: f.a1!, name: 'Зал' },
      });
      const coach = await t.prisma.coach.create({
        data: { organizationId: f.orgA!, fullName: 'Тренер Один', userId: uid.coachU! },
      });
      const other = await t.prisma.coach.create({
        data: { organizationId: f.orgA!, fullName: 'Тренер Два' },
      });
      const group = await t.prisma.group.create({
        data: {
          organizationId: f.orgA!,
          branchId: f.a1!,
          name: 'Группа',
          directionId: direction.id,
          level: 'BEGINNER',
          coachId: coach.id,
          hallId: hall.id,
          createdAt: new Date('2026-01-01T00:00:00Z'),
        },
      });
      await t.prisma.groupCoachAssignment.create({
        data: {
          organizationId: f.orgA!,
          groupId: group.id,
          coachId: coach.id,
          validFrom: new Date('2026-01-01T00:00:00Z'),
          source: 'CREATED',
        },
      });
      return { coach, other, group };
    }

    it('дети, группы, удержание, продление, долги — из реальных данных; область и права', async () => {
      const { coach, other, group } = await coachFixtures();
      const a = await mkChild('Тренируется');
      await mkService(a.id, { groupId: group.id });
      await mkService(a.id, { groupId: group.id, start: '2026-04-01', plannedEnd: '2026-04-30' });
      const b = await mkChild('Ушёл', 'EXPELLED');
      await mkService(b.id, { groupId: group.id, endedOn: '2026-03-15' });
      const solo = await mkChild('Другой');
      await mkService(solo.id, { plannedEnd: null, coachId: other.id });
      const svcA = await t.prisma.childService.findFirstOrThrow({ where: { childId: a.id } });
      await mkCharge(a.id, svcA.id, '10000.00', '2026-03-01');
      await alloc(
        a.id,
        (await t.prisma.charge.findFirstOrThrow({ where: { childId: a.id } })).id,
        '4000.00',
      );
      // Пробные и посещаемость тренера.
      const hall = await t.prisma.hall.findFirstOrThrow();
      const lessonAt = async (date: string, hour: number, kind: 'REGULAR' | 'TRIAL') => {
        const startsAt = new Date(`${date}T0${hour}:00:00Z`);
        return t.prisma.lesson.create({
          data: {
            organizationId: f.orgA!,
            branchId: f.a1!,
            hallId: hall.id,
            coachId: coach.id,
            groupId: group.id,
            kind,
            date: new Date(`${date}T00:00:00Z`),
            startMinute: 600,
            endMinute: 660,
            startsAt,
            endsAt: new Date(startsAt.getTime() + 3_600_000),
          },
        });
      };
      const l1 = await lessonAt('2026-03-10', 5, 'REGULAR');
      const l2 = await lessonAt('2026-03-11', 5, 'REGULAR');
      const lt = await lessonAt('2026-03-12', 5, 'TRIAL');
      for (const [l, st] of [
        [l1, 'PRESENT'],
        [l2, 'ABSENT'],
      ] as const)
        await t.prisma.attendanceMark.create({
          data: {
            organizationId: f.orgA!,
            branchId: f.a1!,
            lessonId: l.id,
            childId: a.id,
            status: st,
          },
        });
      await t.prisma.trialBooking.create({
        data: {
          organizationId: f.orgA!,
          branchId: f.a1!,
          childId: solo.id,
          lessonId: lt.id,
          groupId: group.id,
          coachId: coach.id,
          status: 'ATTENDED',
        },
      });

      const url = `${base}/coaches?from=${FROM}&to=${TO}&organizationId=${f.orgA}`;
      const rep = await ok<CoachMetricsReport>(get('admin', url));
      const m = rep.items.find((i) => i.coach.id === coach.id)!;
      expect(m.children).toBe(1); // a — действует; b отчислен
      expect(m.groups).toBe(1);
      expect(m.attendance).toMatchObject({
        status: 'OK',
        percent: '50.0',
        numerator: 1,
        denominator: 2,
      });
      expect(m.retention).toMatchObject({ percent: '50.0', numerator: 1, denominator: 2 });
      expect(m.renewal).toMatchObject({ percent: '50.0', numerator: 1, denominator: 2 });
      expect(m.trials).toEqual({ bookings: 1, attended: 1, noShow: 0 });
      expect(m.debts).toEqual({ children: 1, amount: '6000.00' });
      const o = rep.items.find((i) => i.coach.id === other.id)!;
      expect(o.children).toBe(1);
      expect(o.groups).toBe(0);
      expect(o.attendance.status).toBe('NO_DATA');

      // Один тренер.
      const one = await ok<CoachMetricsReport>(
        get('admin', `${base}/coaches/${coach.id}?from=${FROM}&to=${TO}&organizationId=${f.orgA}`),
      );
      expect(one.items).toHaveLength(1);
      // Руководитель без финансового права: колонка долгов скрыта.
      const mgr = await ok<CoachMetricsReport>(get('mgrA', url));
      expect(mgr.items.find((i) => i.coach.id === coach.id)!.debts).toBeNull();
      // Тренер — только свои данные; чужой тренер → 404; финансы скрыты.
      const own = await ok<CoachMetricsReport>(
        get('coachU', `${base}/coaches?from=${FROM}&to=${TO}`),
      );
      expect(own.items.map((i) => i.coach.id)).toEqual([coach.id]);
      expect(own.items[0]!.debts).toBeNull();
      expect(await status(get('coachU', `${base}/coaches/${other.id}?from=${FROM}&to=${TO}`))).toBe(
        404,
      );
      // Чужая организация и отсутствие прав.
      expect(await status(get('mgrB', url))).toBe(404);
      expect(await status(get('nobody', url))).toBe(403);
    });
  });
});
