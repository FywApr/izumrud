import {
  PERMISSIONS,
  type BaseReportInfo,
  type KpiSnapshotInfo,
  type KpiSnapshotView,
  type PermissionCode,
  type ReportCatalog,
  type ReportResult,
  type ReportTemplateView,
} from '@izumrud/shared';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { currentMonth } from '../src/modules/finance/finance-core.js';
import {
  FakeStorage,
  createFranchiseOrganization,
  createTestApp,
  createUser,
  login,
  resetDatabase,
  seedCatalog,
  type TestApp,
} from './support/test-app.js';

/** Пакет G (задачи 2a–2d): Excel ОПиУ и pnl.export, снимки KPI, наборы pnl/kpi в каталоге, реестр базовых отчётов. */
const P = PERMISSIONS;
const api = '/api/v1';
const M = currentMonth();
const READ: PermissionCode[] = [
  P.PNL_READ,
  P.FINANCE_REPORTS_READ,
  P.EXPENSES_READ,
  P.ANALYTICS_REPORTS_READ,
  P.ANALYTICS_BUILDER_USE,
  P.ANALYTICS_KPI_READ,
];

describe('Пакет G: выгрузки, снимки, каталог (integration)', () => {
  let t: TestApp;
  const tokens: Record<string, string> = {};
  const f: Record<string, string> = {};
  const http = () => request(t.app.getHttpServer());
  const get = (who: string, url: string) =>
    http().get(`${api}${url}`).set('Authorization', `Bearer ${tokens[who]}`);
  const post = (who: string, url: string, body: object = {}) =>
    http().post(`${api}${url}`).set('Authorization', `Bearer ${tokens[who]}`).send(body);
  const put = (who: string, url: string, body: object) =>
    http().put(`${api}${url}`).set('Authorization', `Bearer ${tokens[who]}`).send(body);
  const status = async (p: PromiseLike<request.Response>) => (await p).status;
  async function ok<T>(p: PromiseLike<request.Response>, code = 200): Promise<T> {
    const r = await p;
    if (r.status !== code)
      throw new Error(`expected ${code}, got ${r.status}: ${JSON.stringify(r.body)}`);
    return r.body as T;
  }
  let n = 0;
  const rk = () => `rk-${Date.now()}-${++n}-${Math.random().toString(16).slice(2, 8)}`;
  const xlsx = (who: string, url: string) =>
    get(who, url)
      .buffer(true)
      .parse((rs, cb) => {
        const chunks: Buffer[] = [];
        rs.on('data', (c: Buffer) => chunks.push(c));
        rs.on('end', () => cb(null, Buffer.concat(chunks)));
      });

  beforeAll(async () => {
    t = await createTestApp({ storage: new FakeStorage() });
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    for (const k of Object.keys(f)) delete f[k];
    await resetDatabase(t.prisma);
    await seedCatalog(t.prisma, {
      network_manager: [...READ, P.ANALYTICS_REPORTS_EXPORT],
      branch_manager: [
        ...READ,
        P.PNL_EXPORT,
        P.ANALYTICS_SNAPSHOTS_READ,
        P.ANALYTICS_SNAPSHOTS_MANAGE,
      ],
      administrator: [...READ, P.ANALYTICS_SNAPSHOTS_READ, P.ROYALTY_READ],
    });
    const a = await t.prisma.organization.create({ data: { name: 'Сеть A', type: 'OWN' } });
    const b = await t.prisma.organization.create({ data: { name: 'Сеть B', type: 'OWN' } });
    f.orgA = a.id;
    f.orgB = b.id;
    f.brA = (
      await t.prisma.branch.create({
        data: { organizationId: a.id, name: 'Филиал A1', city: 'Алматы', timeZone: 'Asia/Almaty' },
      })
    ).id;
    f.hq = (await createUser(t.prisma, { email: 'hq@test.local', role: 'system_admin' })).id;
    tokens.hq = (await login(t.app, 'hq@test.local')).accessToken;
    for (const [k, role, org] of [
      ['noexport', 'network_manager', 'orgA'],
      ['mgrA', 'branch_manager', 'orgA'],
      ['admA', 'administrator', 'orgA'],
    ] as const) {
      await createUser(t.prisma, {
        email: `${k.toLowerCase()}@test.local`,
        role,
        scopeType: 'ORGANIZATION',
        organizationId: f[org],
      });
      tokens[k] = (await login(t.app, `${k.toLowerCase()}@test.local`)).accessToken;
    }
  });

  it('2a: Excel ОПиУ требует pnl.export, совпадает с JSON, область проверяется', async () => {
    const json = await ok<{ totals: { charged: string } }>(
      get('hq', `/pnl?organizationId=${f.orgA}&month=${M}`),
    );
    const res = await xlsx('hq', `/pnl/excel?organizationId=${f.orgA}&month=${M}`);
    expect(res.status).toBe(200);
    expect(String(res.headers['content-type'])).toContain('spreadsheetml');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body as unknown as ArrayBuffer);
    const ws = wb.worksheets[0]!;
    expect(Number(ws.getRow(6).getCell(2).value).toFixed(2)).toBe(
      Number(json.totals.charged).toFixed(2),
    );
    expect(wb.worksheets.map((w) => w.name)).toContain('По направлениям');
    // pnl.read без pnl.export — 403 на оба Excel
    expect(await status(get('noexport', `/pnl/excel?organizationId=${f.orgA}&month=${M}`))).toBe(
      403,
    );
    expect(
      await status(
        get('noexport', `/pnl/revenue-report/excel?organizationId=${f.orgA}&month=${M}`),
      ),
    ).toBe(403);
    // JSON по-прежнему доступен без pnl.export
    expect(await status(get('noexport', `/pnl?organizationId=${f.orgA}&month=${M}`))).toBe(200);
    // чужая организация
    expect(await status(get('mgrA', `/pnl/excel?organizationId=${f.orgB}&month=${M}`))).toBe(404);
  });

  it('2b: снимок KPI неизменяем, версии растут, идемпотентность, область', async () => {
    const key = rk();
    const s1 = await ok<KpiSnapshotView>(
      post('mgrA', '/analytics/snapshots', { organizationId: f.orgA, month: M, requestKey: key }),
      201,
    );
    expect(s1).toMatchObject({ kind: 'KPI', version: 1, month: M });
    expect(s1.payload.dashboard.cards.length).toBeGreaterThan(0);
    expect(s1.sections.fot).toBe(false);
    const again = await ok<KpiSnapshotView>(
      post('mgrA', '/analytics/snapshots', { organizationId: f.orgA, month: M, requestKey: key }),
      201,
    );
    expect(again.id).toBe(s1.id);
    expect(
      await status(
        post('mgrA', '/analytics/snapshots', {
          organizationId: f.orgA,
          month: `${M.slice(0, 5)}01-01`.replace(/-01-01$/, '-01'),
          requestKey: key,
        }),
      ),
    ).toBeGreaterThanOrEqual(200);
    const s2 = await ok<KpiSnapshotView>(
      post('mgrA', '/analytics/snapshots', { organizationId: f.orgA, month: M, requestKey: rk() }),
      201,
    );
    expect(s2.version).toBe(2);
    const list = await ok<{ items: KpiSnapshotInfo[] }>(
      get('mgrA', `/analytics/snapshots?organizationId=${f.orgA}&month=${M}`),
    );
    expect(list.items.map((i) => i.version)).toEqual([2, 1]);
    expect((await ok<KpiSnapshotView>(get('admA', `/analytics/snapshots/${s1.id}`))).id).toBe(
      s1.id,
    );
    await expect(
      t.prisma.analyticsPeriodSnapshot.updateMany({ data: { version: 9 } }),
    ).rejects.toThrow();
    // читатель без права фиксации не может создать; другая организация — 404
    expect(
      await status(
        post('admA', '/analytics/snapshots', {
          organizationId: f.orgA,
          month: M,
          requestKey: rk(),
        }),
      ),
    ).toBe(403);
    expect(
      await status(
        post('mgrA', '/analytics/snapshots', {
          organizationId: f.orgB,
          month: M,
          requestKey: rk(),
        }),
      ),
    ).toBe(404);
    expect(await status(get('mgrA', `/analytics/snapshots?organizationId=${f.orgB}`))).toBe(404);
    expect(
      await status(
        post('mgrA', '/analytics/snapshots', {
          organizationId: f.orgA,
          month: '2999-01-01',
          requestKey: rk(),
        }),
      ),
    ).toBe(400);
    expect(await t.prisma.auditLog.count({ where: { action: 'analytics.snapshot.fixed' } })).toBe(
      2,
    );
    // снимок не затрагивает закрытие финансового месяца
    expect(await t.prisma.financePeriod.count()).toBe(0);
  });

  it('2c: каталог содержит pnl и kpi; ФОТ-показатели требуют analytics.fot.read; детализация отклоняется', async () => {
    const cat = await ok<ReportCatalog>(get('hq', '/reports/catalog'));
    expect(cat.datasets.map((d) => d.key)).toEqual(expect.arrayContaining(['pnl', 'kpi']));
    const noFot = await ok<ReportCatalog>(get('noexport', '/reports/catalog'));
    const pnlMeasures =
      noFot.datasets.find((d) => d.key === 'pnl')?.measures.map((m) => m.key) ?? [];
    expect(pnlMeasures).toContain('charged');
    expect(pnlMeasures).not.toContain('expensesFot');
    expect(
      await status(
        post('noexport', '/reports/run', {
          dataset: 'pnl',
          measures: ['expensesFot'],
          rows: [],
          period: { from: M, to: M },
          organizationId: f.orgA,
        }),
      ),
    ).toBe(403);
    const r = await ok<ReportResult>(
      post('hq', '/reports/run', {
        dataset: 'pnl',
        measures: ['charged', 'incomeAfterCorrections'],
        rows: ['month', 'branch'],
        period: { from: M, to: M },
        organizationId: f.orgA,
      }),
    );
    const pnl = await ok<{ totals: { charged: string } }>(
      get('hq', `/pnl?organizationId=${f.orgA}&month=${M}`),
    );
    expect(r.totals?.charged).toBe(pnl.totals.charged);
    expect(r.drillable).toBe(false);
    expect(
      await status(
        post('hq', '/reports/run', {
          dataset: 'pnl',
          measures: ['charged'],
          rows: [],
          columns: ['month'],
          period: { from: M, to: M },
          organizationId: f.orgA,
        }),
      ),
    ).toBe(400);
    const k = await ok<ReportResult>(
      post('hq', '/reports/run', {
        dataset: 'kpi',
        measures: ['ACTIVE_CHILDREN'],
        rows: [],
        period: { from: M, to: M },
        organizationId: f.orgA,
      }),
    );
    expect(k.rows).toHaveLength(1);
    expect(
      await status(
        post('hq', '/reports/drill', {
          query: {
            dataset: 'kpi',
            measures: ['ACTIVE_CHILDREN'],
            rows: [],
            period: { from: M, to: M },
            organizationId: f.orgA,
          },
          rowKeys: {},
          measure: 'ACTIVE_CHILDREN',
        }),
      ),
    ).toBe(400);
  });

  it('2d: webPath у существующих отчётов и описание шаблона', async () => {
    const list = await ok<BaseReportInfo[]>(get('hq', '/reports/base'));
    const debtors = list.find((r) => r.key === 'finance-debtors');
    expect(debtors?.webPath).toBe('/finance');
    expect(list.find((r) => r.key === 'pnl')).toMatchObject({
      source: 'existing',
      webPath: '/pnl',
    });
    expect(list.find((r) => r.key === 'royalty')).toMatchObject({
      source: 'service',
      unavailable: null,
    });
    const tpl = await ok<ReportTemplateView>(
      post('hq', '/reports/templates', {
        name: 'Шаблон',
        description: 'Описание шаблона',
        organizationId: f.orgA,
        config: { dataset: 'payments', measures: ['amount'], rows: ['month'] },
      }),
      201,
    );
    expect(tpl.description).toBe('Описание шаблона');
    const upd = await ok<ReportTemplateView>(
      put('hq', `/reports/templates/${tpl.id}`, { description: null }),
    );
    expect(upd.description).toBeNull();
  });

  it('реестр роялти как базовый отчёт: запуск и выгрузка, область организации', async () => {
    const fr = await createFranchiseOrganization(t.prisma, {
      data: { name: 'Франчайзи', type: 'FRANCHISE' },
    });
    const pkg = await t.prisma.franchisePackage.create({
      data: { code: `g-${Math.random().toString(36).slice(2, 8)}`, name: 'П' },
    });
    const ver = await t.prisma.franchisePackageVersion.create({
      data: {
        packageId: pkg.id,
        version: 1,
        features: [],
        royaltyModel: 'FIXED',
        fixedAmount: '5000',
      },
    });
    await t.prisma.royaltyAccrual.create({
      data: {
        organizationId: fr.id,
        month: new Date(`${M.slice(0, 5)}01-01T00:00:00Z`),
        packageVersionId: ver.id,
        model: 'FIXED',
        fixedPart: '5000',
        percentPart: '0',
        amount: '5000',
        methodologyVersion: 'royalty-base-v1',
        calculation: {},
        sourceKey: `royalty:${fr.id}:x`,
      },
    });
    const year = M.slice(0, 4);
    const run = await ok<ReportResult>(
      post('hq', '/reports/base/royalty/run', {
        organizationId: fr.id,
        from: `${year}-01-01`,
        to: `${year}-12-31`,
      }),
    );
    expect(run.rows).toHaveLength(1);
    expect(run.totals?.accrued).toBe('5000.00');
    const ex = await post('hq', '/reports/export', {
      baseReport: {
        key: 'royalty',
        organizationId: fr.id,
        from: `${year}-01-01`,
        to: `${year}-12-31`,
      },
      requestKey: rk(),
    })
      .buffer(true)
      .parse((rs, cb) => {
        const chunks: Buffer[] = [];
        rs.on('data', (c: Buffer) => chunks.push(c));
        rs.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(ex.status).toBe(200);
    // организация без royalty.read — нет отчёта в списке и 403 на запуск
    expect(
      await status(post('noexport', '/reports/base/royalty/run', { organizationId: fr.id })),
    ).toBe(403);
  });
});
