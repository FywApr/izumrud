import {
  PERMISSIONS,
  type FinanceReport,
  type PermissionCode,
  type ReportDrillResult,
  type ReportExportView,
  type ReportResult,
  type ReportTemplateView,
} from '@izumrud/shared';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ReportEngineService } from '../src/modules/analytics/reports/report-engine.service.js';
import { ReportExportsService } from '../src/modules/analytics/reports/report-exports.service.js';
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
 * Движок аналитики и базовые отчёты (ТЗ 2.5.1, 2.5.8; ADR-064) на реальной PostgreSQL (`*_test`):
 * итоги = суммы первичных данных и существующих финансовых отчётов, изоляция организаций через
 * конструктор / детализацию / выгрузку / шаблоны, Excel = JSON. Данные синтетические.
 */
const P = PERMISSIONS;
const api = '/api/v1';
const XLSX_TYPE = 'spreadsheetml';

const ANALYTICS: PermissionCode[] = [
  P.ANALYTICS_REPORTS_READ,
  P.ANALYTICS_REPORTS_EXPORT,
  P.ANALYTICS_REPORT_TEMPLATES_MANAGE,
  P.ANALYTICS_BUILDER_USE,
  P.FINANCE_REPORTS_READ,
  P.CHILDREN_READ,
  P.ATTENDANCE_READ,
];

describe('Движок аналитики и базовые отчёты (integration, PostgreSQL)', () => {
  let t: TestApp;
  const storage = new FakeStorage();
  const tokens: Record<string, string> = {};
  const f: Record<string, string> = {};
  const http = () => request(t.app.getHttpServer());
  const post = (who: string, url: string, body: object = {}) =>
    http().post(`${api}${url}`).set('Authorization', `Bearer ${tokens[who]}`).send(body);
  const get = (who: string, url: string) =>
    http().get(`${api}${url}`).set('Authorization', `Bearer ${tokens[who]}`);
  const del = (who: string, url: string) =>
    http().delete(`${api}${url}`).set('Authorization', `Bearer ${tokens[who]}`);
  const put = (who: string, url: string, body: object) =>
    http().put(`${api}${url}`).set('Authorization', `Bearer ${tokens[who]}`).send(body);

  const month = currentMonth();
  const day = today();
  const period = { from: month, to: day };

  async function ok<T>(p: PromiseLike<request.Response>, status = 200): Promise<T> {
    const res = await p;
    if (res.status !== status)
      throw new Error(`expected ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body as T;
  }
  const status = async (p: PromiseLike<request.Response>) => (await p).status;

  const binary = (req: request.Test) =>
    req
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .then(
        (res) =>
          res as unknown as { status: number; body: Buffer; headers: Record<string, string> },
      );

  async function readSheet(buffer: Buffer) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
    const ws = wb.worksheets[0]!;
    const rows: (string | number)[][] = [];
    ws.eachRow({ includeEmpty: false }, (row, n) => {
      if (n < 4) return;
      rows.push((row.values as unknown[]).slice(1).map((v) => (v ?? '') as string | number));
    });
    return rows;
  }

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

  async function addUser(key: string, params: Omit<Parameters<typeof createUser>[1], 'email'>) {
    const email = `${key.toLowerCase()}@test.local`;
    await createUser(t.prisma, { ...params, email });
    tokens[key] = (await login(t.app, email)).accessToken;
  }

  /** Ребёнок + услуга + начисление; оплаты/распределения — отдельно. */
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
    f[`charge${key}`] = charge.id;
    return { child, charge, organizationId, branchId };
  }

  async function payment(
    key: string,
    orgKey: string,
    branchKey: string,
    methodKey: string,
    amount: string,
  ) {
    return t.prisma.payment.create({
      data: {
        organizationId: f[`org${orgKey}`]!,
        branchId: f[`br${branchKey}`]!,
        childId: f[`child${key}`]!,
        methodId: f[`method${methodKey}`]!,
        amount,
        paidOn: new Date(`${day}T00:00:00Z`),
      },
    });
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

  beforeAll(async () => {
    t = await createTestApp({ storage });
  });
  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    storage.objects.clear();
    await resetDatabase(t.prisma);
    await seedCatalog(t.prisma, { administrator: ANALYTICS, branch_manager: ANALYTICS });
    await addOrg('Сеть A', 'OWN', 'A', ['Филиал A1', 'Филиал A2']);
    await addOrg('Франчайзи B', 'FRANCHISE', 'B', ['Филиал B1']);
    await addUser('hq', { role: 'system_admin' });
    await addUser('admA', {
      role: 'administrator',
      scopeType: 'ORGANIZATION',
      organizationId: f.orgA!,
    });
    await addUser('admA2', {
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
    await addUser('admB', {
      role: 'administrator',
      scopeType: 'ORGANIZATION',
      organizationId: f.orgB!,
    });
    // Пользователь с правом на отчёты, но без конструктора и без права источника ФОТ.
    await addUser('reader', {
      role: 'coach',
      scopeType: 'ORGANIZATION',
      organizationId: f.orgA!,
    });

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
      f[`coach${k}`] = coach.id;
      f[`group${k}`] = group.id;
      f[`method${k}`] = (
        await t.prisma.paymentMethod.create({ data: { organizationId, name: `Наличные ${k}` } })
      ).id;
    }
    f.methodCard = (
      await t.prisma.paymentMethod.create({ data: { organizationId: f.orgA!, name: 'Карта A' } })
    ).id;

    // Организация A: A1 — ребёнок 1 (30000, скидка -5000, оплачено 25000 + 5000 на счёт), ребёнок 3 (20000, долг);
    // A2 — ребёнок 2 (25000, оплачено 10000). Организация B: ребёнок 4 (40000 оплачено полностью).
    await seedChild('1', 'A', 'A1', 'ACTIVE', '30000');
    await seedChild('3', 'A', 'A1', 'COLD', '20000');
    await seedChild('2', 'A', 'A2', 'ACTIVE', '25000');
    await seedChild('4', 'B', 'B1', 'ACTIVE', '40000');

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
    const p1 = await payment('1', 'A', 'A1', 'A', '30000');
    await allocate(p1.id, '1', 'A', '25000');
    const p2 = await payment('2', 'A', 'A2', 'Card', '10000');
    await allocate(p2.id, '2', 'A', '10000');
    const p4 = await payment('4', 'B', 'B1', 'B', '40000');
    await allocate(p4.id, '4', 'B', '40000');
    await t.prisma.refund.create({
      data: {
        organizationId: f.orgA!,
        branchId: f.brA1!,
        childId: f.child1!,
        amount: '1000',
        sourcePaymentId: p1.id,
        basis: 'OTHER',
        reason: 'Тест',
      },
    });
  });

  const sum = (rows: { toString(): string }[]) =>
    rows.reduce<number>((a, r) => a + Number(r.toString()), 0).toFixed(2);

  // ---------------------------------------------------------------- итоги = первичные данные

  describe('итоги совпадают с первичными данными и существующими отчётами', () => {
    it('оплаты: итог конструктора = Σ payments.amount (по организации и в целом)', async () => {
      const all = await ok<ReportResult>(
        post('hq', '/reports/run', {
          dataset: 'payments',
          measures: ['amount', 'count'],
          rows: ['organization'],
          period,
        }),
      );
      const raw = await t.prisma.payment.aggregate({ _sum: { amount: true }, _count: true });
      expect(all.totals?.amount).toBe(sum([raw._sum.amount!]));
      expect(all.totals?.count).toBe(raw._count);
      const rowA = all.rows.find((r) => r.keys.organization === f.orgA)!;
      const rawA = await t.prisma.payment.aggregate({
        where: { organizationId: f.orgA! },
        _sum: { amount: true },
      });
      expect(rowA.values.amount).toBe(sum([rawA._sum.amount!]));
      // Сумма строк = итог (нет потерь/двойного счёта).
      expect(sum(all.rows.map((r) => r.values.amount as string))).toBe(all.totals?.amount);
    });

    it('начисления: показатели = отчёт «Начисления» финансов до тиына', async () => {
      const r = await ok<ReportResult>(
        post('admA', '/reports/run', {
          dataset: 'charges',
          measures: ['charged', 'adjustments', 'net', 'paid', 'remaining', 'count'],
          rows: ['branch', 'category'],
          period,
        }),
      );
      const fin = await ok<FinanceReport>(
        get('admA', `/finance/reports/charges?from=${period.from}&to=${period.to}`),
      );
      expect(r.totals?.charged).toBe(fin.totals.amount);
      expect(r.totals?.net).toBe(fin.totals.net);
      expect(r.totals?.paid).toBe(fin.totals.paid);
      expect(r.totals?.remaining).toBe(fin.totals.remaining);
      expect(r.totals?.count).toBe(fin.totals.count);
      // Σ первичных данных: 30000 + 20000 + 25000; перерасчёт -5000; оплачено 35000.
      expect(r.totals).toMatchObject({
        charged: '75000.00',
        adjustments: '-5000.00',
        net: '70000.00',
        paid: '35000.00',
        remaining: '35000.00',
      });
    });

    it('должники на дату и остатки счетов = отчёты «Должники» и «Лицевые счета»', async () => {
      const debts = await ok<ReportResult>(
        post('admA', '/reports/run', {
          dataset: 'debts',
          measures: ['debt', 'debtors'],
          rows: ['branch'],
          period: { from: day, to: day },
        }),
      );
      const finDebts = await ok<FinanceReport>(get('admA', `/finance/reports/debts?to=${day}`));
      expect(debts.totals?.debt).toBe(finDebts.totals.debt);
      expect(debts.totals?.debt).toBe('35000.00');
      expect(debts.totals?.debtors).toBe(finDebts.rows.length);

      const accounts = await ok<ReportResult>(
        post('admA', '/reports/run', {
          dataset: 'accounts',
          measures: ['balance', 'reserved'],
          rows: ['child_status'],
          period: { from: day, to: day },
        }),
      );
      const finAccounts = await ok<FinanceReport>(
        get('admA', `/finance/reports/accounts?to=${day}`),
      );
      expect(accounts.totals?.balance).toBe(finAccounts.totals.balance);
      expect(accounts.totals?.reserved).toBe(finAccounts.totals.reserved);
      expect(accounts.totals?.balance).toBe('5000.00');
    });

    it('сводная таблица: итог столбцов и строк сходится с первичными данными', async () => {
      const r = await ok<ReportResult>(
        post('hq', '/reports/run', {
          dataset: 'children',
          measures: ['children'],
          rows: ['organization'],
          columns: ['status'],
        }),
      );
      const total = Object.entries(r.totals!)
        .filter(([k]) => k.startsWith('cv:'))
        .reduce((a, [, v]) => a + Number(v), 0);
      expect(total).toBe(await t.prisma.child.count());
      expect(r.columns.some((c) => c.columnValue === 'COLD')).toBe(true);
    });

    it('детализация: записи ячейки суммируются в значение ячейки и принадлежат области', async () => {
      const query = { dataset: 'payments', measures: ['amount'], rows: ['branch'], period };
      const r = await ok<ReportResult>(post('admA', '/reports/run', query));
      const cell = r.rows.find((x) => x.keys.branch === f.brA1)!;
      const d = await ok<ReportDrillResult>(
        post('admA', '/reports/drill', { query, rowKeys: cell.keys, measure: 'amount' }),
      );
      expect(d.sum).toBe(cell.values.amount);
      expect(d.total).toBe(1);
      expect(d.rows.every((x) => typeof x.childCode === 'string')).toBe(true);
      // Итоговая строка — все оплаты области.
      const all = await ok<ReportDrillResult>(
        post('admA', '/reports/drill', { query, rowKeys: {}, measure: 'amount' }),
      );
      expect(all.sum).toBe(r.totals?.amount);
      // Детализация долга: только неоплаченные начисления, сумма = долг.
      const dq = {
        dataset: 'debts',
        measures: ['debt'],
        rows: ['branch'],
        period: { from: day, to: day },
      };
      const debts = await ok<ReportResult>(post('admA', '/reports/run', dq));
      const dd = await ok<ReportDrillResult>(
        post('admA', '/reports/drill', { query: dq, rowKeys: {}, measure: 'debt' }),
      );
      expect(dd.sum).toBe(debts.totals?.debt);
      expect(dd.total).toBe(2);
    });
  });

  // ---------------------------------------------------------------- изоляция организаций

  describe('изоляция организаций', () => {
    const payQuery = {
      dataset: 'payments',
      measures: ['amount', 'count'],
      rows: ['organization'],
      period,
    };

    it('пользователь организации B видит только свои цифры через конструктор', async () => {
      const r = await ok<ReportResult>(post('admB', '/reports/run', payQuery));
      expect(r.rows).toHaveLength(1);
      expect(r.rows[0]!.keys.organization).toBe(f.orgB);
      expect(r.totals?.amount).toBe('40000.00');
      // Явный запрос чужой организации — 404 (существование не раскрывается).
      expect(
        await status(post('admB', '/reports/run', { ...payQuery, organizationId: f.orgA })),
      ).toBe(404);
      // Фильтр по чужому филиалу не расширяет область: пусто.
      const filtered = await ok<ReportResult>(
        post('admB', '/reports/run', {
          ...payQuery,
          filters: [{ dimension: 'branch', op: 'eq', value: f.brA1 }],
        }),
      );
      expect(filtered.totals?.amount).toBe('0.00');
    });

    it('пользователь филиала видит только свой филиал; организация — обе, сеть — все', async () => {
      const q = { dataset: 'charges', measures: ['charged'], rows: ['branch'], period };
      const mgr = await ok<ReportResult>(post('mgrA1', '/reports/run', q));
      expect(mgr.rows.map((x) => x.keys.branch)).toEqual([f.brA1]);
      expect(mgr.totals?.charged).toBe('50000.00');
      const hq = await ok<ReportResult>(post('hq', '/reports/run', q));
      expect(hq.totals?.charged).toBe('115000.00');
      const children = await ok<ReportResult>(
        post('mgrA1', '/reports/run', {
          dataset: 'children',
          measures: ['children'],
          rows: ['branch'],
        }),
      );
      expect(children.rows.every((x) => x.keys.branch === f.brA1)).toBe(true);
    });

    it('детализация чужой организации невозможна: 404 и пустая выдача при подмене ключей строк', async () => {
      const query = { dataset: 'payments', measures: ['amount'], rows: ['branch'], period };
      expect(
        await status(
          post('admB', '/reports/drill', {
            query: { ...query, organizationId: f.orgA },
            rowKeys: {},
            measure: 'amount',
          }),
        ),
      ).toBe(404);
      const forged = await ok<ReportDrillResult>(
        post('admB', '/reports/drill', { query, rowKeys: { branch: f.brA1 }, measure: 'amount' }),
      );
      expect(forged.total).toBe(0);
      expect(forged.rows).toHaveLength(0);
    });

    it('выгрузка: чужая организация — 404, по умолчанию — только своя; Excel не содержит чужих цифр', async () => {
      const q = { dataset: 'payments', measures: ['amount'], rows: ['organization'], period };
      expect(
        await status(
          post('admB', '/reports/export', {
            requestKey: 'k-foreign',
            query: { ...q, organizationId: f.orgA },
          }),
        ),
      ).toBe(404);
      const res = await binary(post('admB', '/reports/export', { requestKey: 'k-own', query: q }));
      expect(res.status).toBe(200);
      const rows = await readSheet(res.body);
      const text = JSON.stringify(rows);
      expect(text).toContain('Франчайзи B');
      expect(text).not.toContain('Сеть A');
      expect(rows.flat()).toContain(40000);
    });

    it('шаблон другой организации/владельца недоступен: чтение, запуск, изменение, выгрузка — 404', async () => {
      const created = await ok<ReportTemplateView>(
        post('admA', '/reports/templates', {
          name: 'Оплаты по филиалам',
          config: { dataset: 'payments', measures: ['amount'], rows: ['branch'] },
        }),
        201,
      );
      expect(created.organizationId).toBe(f.orgA);
      for (const who of ['admB', 'admA2', 'hq']) {
        expect(await status(get(who, `/reports/templates/${created.id}`))).toBe(404);
        expect(await status(post(who, `/reports/templates/${created.id}/run`, period))).toBe(404);
        expect(await status(put(who, `/reports/templates/${created.id}`, { name: 'x' }))).toBe(404);
        expect(await status(del(who, `/reports/templates/${created.id}`))).toBe(404);
        expect(
          await status(
            post(who, '/reports/export', { requestKey: `t-${who}`, templateId: created.id }),
          ),
        ).toBe(404);
      }
      expect((await ok<ReportTemplateView[]>(get('admB', '/reports/templates'))).length).toBe(0);
      // Владелец — запускает; после потери доступа к организации (шаблон перенесён в чужую) — не получит.
      const run = await ok<ReportResult>(
        post('admA', `/reports/templates/${created.id}/run`, period),
      );
      expect(run.totals?.amount).toBe('40000.00');
      await t.prisma.reportTemplate.update({
        where: { id: created.id },
        data: { organizationId: f.orgB! },
      });
      expect(await status(get('admA', `/reports/templates/${created.id}`))).toBe(404);
    });

    it('шаблон не расширяет права: запуск под пользователем филиала даёт только его филиал', async () => {
      const created = await ok<ReportTemplateView>(
        post('mgrA1', '/reports/templates', {
          name: 'Начисления',
          organizationId: f.orgA,
          config: { dataset: 'charges', measures: ['charged'], rows: ['branch'] },
        }),
        201,
      );
      const run = await ok<ReportResult>(
        post('mgrA1', `/reports/templates/${created.id}/run`, period),
      );
      expect(run.rows.map((r) => r.keys.branch)).toEqual([f.brA1]);
    });
  });

  // ---------------------------------------------------------------- права, ошибки, лимиты

  describe('права, валидация и лимиты', () => {
    it('без analytics.builder.use конструктор закрыт (403), каталог и базовые отчёты — по своим правам', async () => {
      const q = { dataset: 'payments', measures: ['amount'], period };
      expect(await status(post('reader', '/reports/run', q))).toBe(403);
      expect(await status(get('reader', '/reports/catalog'))).toBe(403);
      const cat = await ok<{ datasets: { key: string }[] }>(get('admA', '/reports/catalog'));
      expect(cat.datasets.map((d) => d.key)).toContain('payments');
      expect(cat.datasets.map((d) => d.key)).not.toContain('payroll_fot');
    });

    it('ФОТ: недоступен без analytics.fot.read/payroll.read, для администратора организации — 403', async () => {
      const q = { dataset: 'payroll_fot', measures: ['accrued'], rows: ['month'] };
      expect(await status(post('admA', '/reports/run', q))).toBe(403);
      const hq = await ok<ReportResult>(post('hq', '/reports/run', q));
      expect(hq.totals?.accrued).toBe('0.00');
      const cat = await ok<{ datasets: { key: string }[] }>(get('hq', '/reports/catalog'));
      expect(cat.datasets.map((d) => d.key)).toContain('payroll_fot');
    });

    it('неизвестные ключи и значения — 400, SQL не выполняется; лимит строк — 413', async () => {
      const base = { dataset: 'payments', measures: ['amount'], rows: ['branch'], period };
      expect(await status(post('hq', '/reports/run', { ...base, dataset: 'users' }))).toBe(400);
      expect(
        await status(
          post('hq', '/reports/run', { ...base, measures: ['amount); DROP TABLE payments;--'] }),
        ),
      ).toBe(400);
      expect(await status(post('hq', '/reports/run', { ...base, rows: ['p.child_id'] }))).toBe(400);
      expect(
        await status(
          post('hq', '/reports/run', {
            ...base,
            filters: [{ dimension: 'branch', op: 'eq', value: "x' OR '1'='1" }],
          }),
        ),
      ).toBe(400);
      expect(
        await status(
          post('hq', '/reports/run', { ...base, period: { from: '2020-01-01', to: '2026-12-31' } }),
        ),
      ).toBe(400);
      expect(await t.prisma.payment.count()).toBe(3);
      const engine = t.app.get(ReportEngineService);
      engine.limits.maxRows = 1;
      try {
        const res = await post('hq', '/reports/run', {
          dataset: 'charges',
          measures: ['charged'],
          rows: ['branch'],
          period,
        });
        expect(res.status).toBe(413);
        expect(res.body.code).toBe('PAYLOAD_TOO_LARGE');
      } finally {
        engine.limits.maxRows = 5000;
      }
    });

    it('показатели с неутверждённой методикой отсутствуют в каталоге и отвергаются (с ID вопроса в каталоге)', async () => {
      const cat = await ok<{
        datasets: {
          key: string;
          unavailable: { questionId: string | null }[];
          measures: { key: string }[];
        }[];
      }>(get('hq', '/reports/catalog'));
      const att = cat.datasets.find((d) => d.key === 'attendance')!;
      expect(att.measures.map((m) => m.key)).not.toContain('attendance_rate');
      expect(att.unavailable.map((u) => u.questionId)).toContain('Q-AN-01');
      expect(
        await status(
          post('hq', '/reports/run', {
            dataset: 'attendance',
            measures: ['attendance_rate'],
            period,
          }),
        ),
      ).toBe(400);
    });

    it('персональные данные детей не попадают в результат конструктора и детализации', async () => {
      const q = { dataset: 'children', measures: ['children'], rows: ['status'] };
      const r = await ok<ReportResult>(post('hq', '/reports/run', q));
      const d = await ok<ReportDrillResult>(
        post('hq', '/reports/drill', { query: q, rowKeys: {}, measure: 'children' }),
      );
      const text = JSON.stringify([r, d]);
      expect(text).not.toContain('Тестов');
      expect(d.columns.map((c) => c.key)).toEqual(['childId', 'childCode', 'status', 'branch']);
    });
  });

  // ---------------------------------------------------------------- базовые отчёты

  describe('базовые отчёты 2.5.1', () => {
    it('список зависит от прав; запуск пресетов даёт данные и query для детализации', async () => {
      const list = await ok<{ key: string; source: string }[]>(get('admA', '/reports/base'));
      const keys = list.map((x) => x.key);
      expect(keys).toEqual(
        expect.arrayContaining([
          'children-by-status',
          'debtors-on-date',
          'payments-by-method',
          'finance-debtors',
        ]),
      );
      expect(keys).not.toContain('fot');
      const byStatus = await ok<ReportResult>(
        post('admA', '/reports/base/children-by-status/run', {}),
      );
      expect(byStatus.totals?.children).toBe(3);
      expect(byStatus.query?.dataset).toBe('children');
      const methods = await ok<ReportResult>(
        post('admA', '/reports/base/payments-by-method/run', { ...period }),
      );
      expect(methods.totals?.amount).toBe('40000.00');
      expect(methods.rows).toHaveLength(2);
      const branchFiltered = await ok<ReportResult>(
        post('admA', '/reports/base/charges-period/run', { ...period, branchId: f.brA1 }),
      );
      expect(branchFiltered.totals?.charged).toBe('50000.00');
      expect(await status(post('admA', '/reports/base/fot/run', {}))).toBe(403);
      expect(await status(post('admA', '/reports/base/finance-debtors/run', {}))).toBe(400);
      expect(await status(post('admA', '/reports/base/nope/run', {}))).toBe(404);
    });

    it('продления/удержание и загрузка филиалов запускаются с организацией; чужая организация — 404', async () => {
      const renew = await ok<ReportResult>(
        post('hq', '/reports/base/renewals-retention/run', { organizationId: f.orgA, ...period }),
      );
      expect(renew.dataset).toBe('client_work');
      const load = await ok<ReportResult>(
        post('hq', '/reports/base/branch-load/run', { organizationId: f.orgA }),
      );
      expect(load.rows.length).toBe(2);
      expect(await status(post('hq', '/reports/base/branch-load/run', {}))).toBe(400);
    });
  });

  // ---------------------------------------------------------------- Excel и фоновые выгрузки

  describe('Excel-выгрузка', () => {
    it('Excel = JSON: те же столбцы, строки, суммы и итог', async () => {
      const q = {
        dataset: 'charges',
        measures: ['charged', 'adjustments', 'net', 'paid', 'remaining', 'count'],
        rows: ['branch', 'category'],
        period,
      };
      const json = await ok<ReportResult>(post('admA', '/reports/run', q));
      const res = await binary(post('admA', '/reports/export', { requestKey: 'xl-1', query: q }));
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain(XLSX_TYPE);
      expect(res.headers['cache-control']).toContain('no-store');
      const sheet = await readSheet(res.body);
      const [header, ...data] = sheet;
      expect(header).toEqual(json.columns.map((c) => c.label));
      const expected = json.rows.map((r) =>
        json.columns.map((c) => {
          const v = r.values[c.key];
          return c.role === 'measure' ? Number(v) : v;
        }),
      );
      expect(data.slice(0, json.rows.length)).toEqual(expected);
      const totalsRow = data[json.rows.length]!;
      json.columns.forEach((c, i) => {
        if (c.role === 'measure') expect(totalsRow[i]).toBe(Number(json.totals![c.key]));
      });
    });

    it('базовый отчёт и шаблон выгружаются с теми же фильтрами; без права выгрузки — 403', async () => {
      const filters = [{ dimension: 'branch', op: 'eq', value: f.brA1 }];
      const json = await ok<ReportResult>(
        post('admA', '/reports/run', {
          dataset: 'payments',
          measures: ['amount'],
          rows: ['method'],
          filters,
          period,
        }),
      );
      const res = await binary(
        post('admA', '/reports/export', {
          requestKey: 'xl-2',
          query: { dataset: 'payments', measures: ['amount'], rows: ['method'], filters, period },
        }),
      );
      const sheet = await readSheet(res.body);
      expect(sheet.slice(1, 1 + json.rows.length).map((r) => r[1])).toEqual(
        json.rows.map((r) => Number(r.values.amount)),
      );
      const base = await binary(
        post('admA', '/reports/export', {
          requestKey: 'xl-3',
          baseReport: { key: 'children-by-status' },
        }),
      );
      expect(base.status).toBe(200);
      expect(
        await status(
          post('reader', '/reports/export', {
            requestKey: 'xl-4',
            baseReport: { key: 'children-by-status' },
          }),
        ),
      ).toBe(403);
    });

    it('большой отчёт — 202 и фоновая выгрузка: готова владельцу, чужому недоступна, повтор requestKey не дублирует', async () => {
      const engine = t.app.get(ReportEngineService);
      engine.limits.syncExportRows = 1;
      try {
        const q = {
          dataset: 'charges',
          measures: ['charged'],
          rows: ['branch', 'category'],
          period,
        };
        const accepted = await post('hq', '/reports/export', {
          requestKey: 'bg-1',
          organizationId: f.orgA,
          query: q,
        });
        expect(accepted.status).toBe(202);
        const job = accepted.body as ReportExportView;
        expect(job.organizationId).toBe(f.orgA);
        const again = await post('hq', '/reports/export', {
          requestKey: 'bg-1',
          organizationId: f.orgA,
          query: q,
        });
        expect(again.status).toBe(202);
        expect((again.body as ReportExportView).id).toBe(job.id);
        expect(await t.prisma.reportExport.count()).toBe(1);
        // Тот же ключ для другого запроса — конфликт идемпотентности.
        const clash = await post('hq', '/reports/export', {
          requestKey: 'bg-1',
          organizationId: f.orgA,
          query: { ...q, measures: ['net'] },
        });
        expect(clash.status).toBe(409);
        expect(clash.body.code).toBe('IDEMPOTENCY_KEY_REUSED');

        let view = job;
        for (let i = 0; i < 100 && view.status !== 'DONE' && view.status !== 'FAILED'; i += 1) {
          await new Promise((r) => setTimeout(r, 100));
          view = await ok<ReportExportView>(get('hq', `/reports/exports/${job.id}`));
        }
        expect(view.status).toBe('DONE');
        expect(view.downloadable).toBe(true);
        expect(view.rowCount).toBe(2);

        const file = await binary(get('hq', `/reports/exports/${job.id}/download`));
        expect(file.status).toBe(200);
        const sheet = await readSheet(file.body);
        expect(sheet[0]).toEqual(['Филиал', 'Категория услуги', 'Начислено, ₸']);
        // Чужой пользователь и пользователь другой организации файл не получают.
        for (const who of ['admB', 'admA']) {
          expect(await status(get(who, `/reports/exports/${job.id}`))).toBe(404);
          expect((await binary(get(who, `/reports/exports/${job.id}/download`))).status).toBe(404);
        }
        expect(
          await t.prisma.auditLog.count({
            where: {
              action: {
                in: [
                  'analytics.report.export_requested',
                  'analytics.report.exported',
                  'analytics.report.export_downloaded',
                ],
              },
            },
          }),
        ).toBe(3);
        expect(await t.prisma.notification.count({ where: { kind: 'REPORT_EXPORT_READY' } })).toBe(
          1,
        );
      } finally {
        engine.limits.syncExportRows = 5000;
      }
    });

    it('фоновая выгрузка заново проверяет права: отозванный доступ → FAILED, файл не создаётся', async () => {
      const q = {
        dataset: 'charges',
        measures: ['charged'],
        rows: ['branch'],
        period,
        organizationId: f.orgA,
      };
      const adm = await t.prisma.user.findUniqueOrThrow({ where: { email: 'adma@test.local' } });
      const row = await t.prisma.reportExport.create({
        data: {
          organizationId: f.orgA!,
          requestedById: adm.id,
          requestKey: 'revoked',
          title: 'Тест',
          query: { source: 'query', query: q },
        },
      });
      await t.prisma.accessAssignment.deleteMany({ where: { userId: adm.id } });
      await t.app.get(ReportExportsService).process(row.id);
      const after = await t.prisma.reportExport.findUniqueOrThrow({ where: { id: row.id } });
      expect(after.status).toBe('FAILED');
      expect(after.fileId).toBeNull();
      expect(storage.objects.size).toBe(0);
      // Повторное выполнение завершённой выгрузки ничего не делает (идемпотентность).
      await t.app.get(ReportExportsService).process(row.id);
      expect(
        (await t.prisma.reportExport.findUniqueOrThrow({ where: { id: row.id } })).status,
      ).toBe('FAILED');
    });
  });

  // ---------------------------------------------------------------- шаблоны и аудит

  describe('шаблоны отчётов', () => {
    it('создание валидирует конфиг по каталогу; общие шаблоны отклоняются (Q-AN-02); аудит на create/update/archive', async () => {
      const bad = await post('admA', '/reports/templates', {
        name: 'Плохой',
        config: { dataset: 'payments', measures: ['salary'], rows: ['branch'] },
      });
      expect(bad.status).toBe(400);
      expect(
        await status(
          post('admA', '/reports/templates', {
            name: 'Общий',
            visibility: 'ORGANIZATION',
            config: { dataset: 'payments', measures: ['amount'] },
          }),
        ),
      ).toBe(400);
      expect(
        await status(
          post('admA', '/reports/templates', {
            name: 'ФОТ',
            config: { dataset: 'payroll_fot', measures: ['accrued'] },
          }),
        ),
      ).toBe(403);
      expect(
        await status(
          post('reader', '/reports/templates', {
            name: 'Без права',
            config: { dataset: 'payments', measures: ['amount'] },
          }),
        ),
      ).toBe(403);

      const created = await ok<ReportTemplateView>(
        post('admA', '/reports/templates', {
          name: 'Оплаты',
          config: { dataset: 'payments', measures: ['amount'], rows: ['month'] },
        }),
        201,
      );
      const updated = await ok<ReportTemplateView>(
        put('admA', `/reports/templates/${created.id}`, {
          name: 'Оплаты по филиалам',
          config: { dataset: 'payments', measures: ['amount', 'count'], rows: ['branch'] },
        }),
      );
      expect(updated.version).toBe(2);
      // Сохранённый конфиг перепроверяется при запуске: подмена ключа в БД даёт 400, а не SQL.
      await t.prisma.reportTemplate.update({
        where: { id: created.id },
        data: {
          config: { dataset: 'payments', measures: ['amount'], rows: ['1; DROP TABLE users'] },
        },
      });
      expect(await status(post('admA', `/reports/templates/${created.id}/run`, period))).toBe(400);
      expect(await status(del('admA', `/reports/templates/${created.id}`))).toBe(204);
      expect(await status(get('admA', `/reports/templates/${created.id}`))).toBe(404);
      const actions = (
        await t.prisma.auditLog.findMany({
          where: { entityType: 'ReportTemplate' },
          orderBy: { createdAt: 'asc' },
        })
      ).map((a) => a.action);
      expect(actions).toEqual([
        'analytics.report_template.created',
        'analytics.report_template.updated',
        'analytics.report_template.archived',
      ]);
      expect(await t.prisma.reportTemplate.count({ where: { archivedAt: { not: null } } })).toBe(1);
    });
  });
});
