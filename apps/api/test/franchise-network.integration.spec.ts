import {
  PERMISSIONS,
  type AppealView,
  type FranchiseOverviewView,
  type KpiDashboard,
  type KpiFinanceBlock,
  type NetworkOverview,
  type Paginated,
  type PermissionCode,
  type RecommendationView,
} from '@izumrud/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { currentMonth, today } from '../src/modules/finance/finance-core.js';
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

/**
 * Контроль сети ГО (ТЗ 2.5.11), обзор карточки, рекомендации и обращения (ТЗ 2.5.12–2.5.13), территория.
 * Реальная PostgreSQL (*_test). Данные синтетические.
 */
const P = PERMISSIONS;
const api = '/api/v1';
const PDF = Buffer.from('%PDF-1.4\n% synthetic attachment\n1 0 obj<<>>endobj\n%%EOF\n');

const KPI: PermissionCode[] = [
  P.ANALYTICS_KPI_READ,
  P.FINANCE_REPORTS_READ,
  P.ATTENDANCE_READ,
  P.TRIALS_ANALYTICS_READ,
];
const FR_OWNER: PermissionCode[] = [
  P.FRANCHISE_READ,
  P.FRANCHISE_OVERVIEW_READ,
  P.FRANCHISE_RECOMMENDATIONS_READ,
  P.FRANCHISE_RECOMMENDATIONS_RESPOND,
  P.FRANCHISE_APPEALS_READ,
  P.FRANCHISE_APPEALS_CREATE,
  ...KPI,
];

describe('Контроль сети, обзор карточки, рекомендации и обращения (integration)', () => {
  let t: TestApp;
  const storage = new FakeStorage();
  const tokens: Record<string, string> = {};
  const f: Record<string, string> = {};
  const http = () => request(t.app.getHttpServer());
  const as = (who: string) => ({
    get: (url: string) => http().get(`${api}${url}`).set('Authorization', `Bearer ${tokens[who]}`),
    post: (url: string) =>
      http().post(`${api}${url}`).set('Authorization', `Bearer ${tokens[who]}`),
    del: (url: string) =>
      http().delete(`${api}${url}`).set('Authorization', `Bearer ${tokens[who]}`),
  });
  async function ok<T>(p: PromiseLike<request.Response>, status = 200): Promise<T> {
    const res = await p;
    if (res.status !== status)
      throw new Error(`expected ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body as T;
  }
  const status = async (p: PromiseLike<request.Response>) => (await p).status;
  const month = currentMonth();
  const day = today();
  const period = `from=${month}&to=${day}`;

  async function addOrg(key: string, type: 'OWN' | 'FRANCHISE', city: string) {
    const org =
      type === 'FRANCHISE'
        ? await createFranchiseOrganization(t.prisma, { data: { name: `Орг ${key}`, type } })
        : await t.prisma.organization.create({ data: { name: `Орг ${key}`, type } });
    const branch = await t.prisma.branch.create({
      data: { organizationId: org.id, name: `Филиал ${key}`, city },
    });
    const child = await t.prisma.child.create({
      data: {
        organizationId: org.id,
        lastName: `Синтетиков${key}`,
        firstName: 'Тест',
        searchName: `синтетиков${key} тест`,
        birthDate: new Date('2018-05-05T00:00:00Z'),
        status: 'ACTIVE',
      },
    });
    await t.prisma.childBranch.create({
      data: { childId: child.id, branchId: branch.id, organizationId: org.id },
    });
    const method = await t.prisma.paymentMethod.create({
      data: { organizationId: org.id, name: `Наличные ${key}` },
    });
    Object.assign(f, {
      [`org${key}`]: org.id,
      [`br${key}`]: branch.id,
      [`child${key}`]: child.id,
      [`method${key}`]: method.id,
    });
    if (type === 'FRANCHISE')
      await t.prisma.franchiseProfile.create({
        data: {
          organizationId: org.id,
          legalForm: 'TOO',
          legalName: `ТОО ${key}`,
          bin: key === 'F1' ? '990101000001' : '990101000002',
          territory: 'Текст из договора',
        },
      });
    return org.id;
  }

  async function pay(key: string, amount: string) {
    await t.prisma.payment.create({
      data: {
        organizationId: f[`org${key}`]!,
        branchId: f[`br${key}`]!,
        childId: f[`child${key}`]!,
        methodId: f[`method${key}`]!,
        amount,
        paidOn: new Date(`${day}T00:00:00Z`),
      },
    });
  }

  beforeAll(async () => {
    t = await createTestApp({ storage });
    await resetDatabase(t.prisma);
    await seedCatalog(t.prisma, {
      administrator: FR_OWNER,
      network_manager: [P.FRANCHISE_NETWORK_READ],
    });
    await addOrg('O1', 'OWN', 'Астана');
    await addOrg('F1', 'FRANCHISE', 'Алматы');
    await addOrg('F2', 'FRANCHISE', 'Шымкент');
    await pay('O1', '10000.50');
    await pay('F1', '7000.25');
    await pay('F1', '1000.00');
    await pay('F2', '3000.00');
    await createUser(t.prisma, { email: 'sys@net.test', role: 'system_admin' });
    await createUser(t.prisma, {
      email: 'f1@net.test',
      role: 'administrator',
      scopeType: 'ORGANIZATION',
      organizationId: f.orgF1!,
    });
    await createUser(t.prisma, {
      email: 'f2@net.test',
      role: 'administrator',
      scopeType: 'ORGANIZATION',
      organizationId: f.orgF2!,
    });
    // Сетевая роль без права на источники: видит панель, но числа — «нет права».
    await createUser(t.prisma, { email: 'nm@net.test', role: 'network_manager' });
    // Организационное право сетевого чтения не даёт доступа к сети.
    await createUser(t.prisma, {
      email: 'o1net@net.test',
      role: 'network_manager',
      scopeType: 'ORGANIZATION',
      organizationId: f.orgO1!,
    });
    for (const [k, e] of [
      ['sys', 'sys@net.test'],
      ['f1', 'f1@net.test'],
      ['f2', 'f2@net.test'],
      ['nm', 'nm@net.test'],
      ['o1net', 'o1net@net.test'],
    ] as const)
      tokens[k] = (await login(t.app, e)).accessToken;
  });
  afterAll(async () => {
    await t?.close();
  });

  // ---------------------------------------------------------------- сетевая панель

  it('значения панели совпадают с сервисами-источниками (панель KPI, финансовый блок)', async () => {
    const net = await ok<NetworkOverview>(as('sys').get(`/franchise/network/overview?${period}`));
    expect(net.rows.map((r) => r.organizationName).sort()).toEqual(['Орг F1', 'Орг F2', 'Орг O1']);
    for (const key of ['O1', 'F1', 'F2']) {
      const row = net.rows.find((r) => r.organizationId === f[`org${key}`])!;
      const fin = await ok<KpiFinanceBlock>(
        as('sys').get(`/analytics/dashboard/finance?${period}&organizationId=${f[`org${key}`]}`),
      );
      expect(row.metrics.revenue.value).toBe(fin.paid.value);
      const dash = await ok<KpiDashboard>(
        as('sys').get(`/analytics/dashboard?${period}&organizationId=${f[`org${key}`]}`),
      );
      const card = (code: string) => dash.cards.find((c) => c.code === code)!;
      expect(row.metrics.activeChildren.value).toBe(
        card('ACTIVE_CHILDREN').status === 'OK' ? card('ACTIVE_CHILDREN').value : null,
      );
      expect(row.metrics.debt.value).toBe(card('DEBT').status === 'OK' ? card('DEBT').value : null);
      expect(row.metrics.attendance.value).toBe(
        card('AVG_ATTENDANCE').status === 'OK' ? card('AVG_ATTENDANCE').value : null,
      );
    }
    expect(net.rows.find((r) => r.organizationId === f.orgF1)!.metrics.revenue.value).toBe(
      '8000.25',
    );
    // Сравнение собственных и франчайзинговых: суммы по типам.
    expect(net.comparison.OWN.revenue.value).toBe('10000.50');
    expect(net.comparison.FRANCHISE.revenue.value).toBe('11000.25');
    // Honest-nulls: показатель без методики — null с причиной.
    const m = net.rows[0]!.metrics.franchiseKpi;
    expect(m.value).toBeNull();
    expect(m.reason).toContain('не утверждены');
    expect(net.comparison.FRANCHISE.franchiseKpi.value).toBeNull();
  });

  it('фильтры: тип, город (регион = город), организация, филиал', async () => {
    const fr = await ok<NetworkOverview>(
      as('sys').get(`/franchise/network/overview?${period}&type=FRANCHISE`),
    );
    expect(fr.rows.every((r) => r.type === 'FRANCHISE')).toBe(true);
    expect(fr.rows).toHaveLength(2);
    expect(fr.comparison.OWN.revenue.value).toBeNull();
    const city = await ok<NetworkOverview>(
      as('sys').get(`/franchise/network/overview?${period}&city=${encodeURIComponent('алматы')}`),
    );
    expect(city.rows.map((r) => r.organizationId)).toEqual([f.orgF1]);
    expect(city.rows[0]!.cities).toEqual(['Алматы']);
    const org = await ok<NetworkOverview>(
      as('sys').get(`/franchise/network/overview?${period}&organizationId=${f.orgF2}`),
    );
    expect(org.rows.map((r) => r.organizationId)).toEqual([f.orgF2]);
    const br = await ok<NetworkOverview>(
      as('sys').get(`/franchise/network/overview?${period}&branchId=${f.brF1}`),
    );
    expect(br.rows.map((r) => r.organizationId)).toEqual([f.orgF1]);
    expect(
      await status(
        as('sys').get(`/franchise/network/overview?${period}&branchId=${crypto.randomUUID()}`),
      ),
    ).toBe(404);
    expect(
      await status(as('sys').get(`/franchise/network/overview?from=2026-02-01&to=2026-01-01`)),
    ).toBe(400);
  });

  it('доступ: только область «Сеть»; организационное право и франчайзи — 403; без прав на источники — null с причиной', async () => {
    expect(await status(as('f1').get(`/franchise/network/overview?${period}`))).toBe(403);
    expect(await status(as('o1net').get(`/franchise/network/overview?${period}`))).toBe(403);
    const nm = await ok<NetworkOverview>(as('nm').get(`/franchise/network/overview?${period}`));
    const row = nm.rows.find((r) => r.organizationId === f.orgF1)!;
    expect(row.metrics.revenue).toMatchObject({ value: null });
    expect(row.metrics.revenue.reason).toBeTruthy();
    expect(row.metrics.auditsCompleted.value).toBeNull();
  });

  it('проблемы: просроченные отчёты, ограниченный режим и заблокированный запуск — со ссылками', async () => {
    const type = await t.prisma.franchiseReportType.create({
      data: { name: 'Месячный', periodicity: 'MONTHLY', dueDay: 5, mandatory: true, minFiles: 1 },
    });
    await t.prisma.franchiseReport.create({
      data: {
        organizationId: f.orgF1!,
        typeId: type.id,
        periodStart: new Date('2026-11-01T00:00:00Z'),
        periodEnd: new Date('2026-11-30T00:00:00Z'),
        mandatory: true,
        minFiles: 1,
        dueAt: new Date(Date.now() - 86_400_000),
        deadlineSetAt: new Date(Date.now() - 10 * 86_400_000),
      },
    });
    await t.prisma.franchiseLaunchStage.createMany({
      data: [
        {
          organizationId: f.orgF2!,
          code: 'DOCUMENTS',
          position: 2,
          status: 'IN_PROGRESS',
          plannedDate: new Date('2026-01-10T00:00:00Z'),
        },
        { organizationId: f.orgF2!, code: 'LAUNCH', position: 7, status: 'NOT_STARTED' },
      ],
    });
    const net = await ok<NetworkOverview>(as('sys').get(`/franchise/network/overview?${period}`));
    const kinds = net.problems.map(
      (p) =>
        `${p.kind}:${p.organizationId === f.orgF1 ? 'F1' : p.organizationId === f.orgF2 ? 'F2' : 'O'}`,
    );
    expect(kinds).toContain('OVERDUE_REPORT:F1');
    expect(kinds).toContain('RESTRICTED_MODE:F1');
    expect(kinds).toContain('LAUNCH_BLOCKED:F2');
    expect(kinds.filter((k) => k.endsWith(':O'))).toEqual([]);
    for (const p of net.problems) expect(p.link.startsWith('/')).toBe(true);
    expect(net.problems.find((p) => p.kind === 'OVERDUE_REPORT')!.link).toContain(f.orgF1);
  });

  // ---------------------------------------------------------------- обзор карточки

  it('обзор карточки: данные из источников; чужая организация — 404; без права на источник — NO_ACCESS', async () => {
    const o = await ok<FranchiseOverviewView>(
      as('f1').get(`/franchise/organizations/${f.orgF1}/overview?${period}`),
    );
    expect(o.organizationName).toBe('Орг F1');
    expect(o.sections.revenue).toMatchObject({ status: 'OK', data: { value: '8000.25' } });
    expect(o.sections.reporting.data).toMatchObject({ overdueMandatory: 1 });
    expect(o.sections.documents.status).toBe('OK');
    expect(o.warnings.map((w) => w.kind)).toContain('RESTRICTED_MODE');
    // Нет права на аудиты/академию/роялти → NO_ACCESS, а не нули.
    expect(o.sections.quality.status).toBe('NO_ACCESS');
    expect(o.sections.training.status).toBe('NO_ACCESS');
    expect(o.sections.obligations.status).toBe('NO_ACCESS');
    expect(
      await status(as('f2').get(`/franchise/organizations/${f.orgF1}/overview?${period}`)),
    ).toBe(404);
    expect(
      await status(as('f1').get(`/franchise/organizations/${f.orgO1}/overview?${period}`)),
    ).toBe(404);
    // ГО видит любого франчайзи.
    const hq = await ok<FranchiseOverviewView>(
      as('sys').get(`/franchise/organizations/${f.orgF2}/overview?${period}`),
    );
    expect(hq.sections.revenue.data).toMatchObject({ value: '3000.00' });
    expect(hq.sections.quality.status).toBe('OK');
    expect(
      await status(as('sys').get(`/franchise/organizations/${f.orgO1}/overview?${period}`)),
    ).toBe(404);
  });

  // ---------------------------------------------------------------- рекомендации ГО

  it('рекомендации: ГО создаёт (идемпотентно), франчайзи отвечает, история, изоляция, права', async () => {
    const body = {
      organizationId: f.orgF1,
      title: 'Обновить прайс',
      body: 'Применить новый прайс',
      requestKey: 'rec-1',
    };
    const r1 = await ok<RecommendationView>(
      as('sys').post('/franchise/recommendations').send(body),
      201,
    );
    const r1b = await ok<RecommendationView>(
      as('sys').post('/franchise/recommendations').send(body),
      201,
    );
    expect(r1b.id).toBe(r1.id);
    expect(r1).toMatchObject({ status: 'NOT_ANSWERED', statusLabel: 'Не отвечено' });
    expect(await t.prisma.franchiseRecommendation.count()).toBe(1);
    // Нельзя создать для OWN-организации и франчайзи не создаёт.
    expect(
      await status(
        as('sys')
          .post('/franchise/recommendations')
          .send({ ...body, organizationId: f.orgO1, requestKey: 'x' }),
      ),
    ).toBe(404);
    expect(
      await status(
        as('f1')
          .post('/franchise/recommendations')
          .send({ ...body, requestKey: 'y' }),
      ),
    ).toBe(403);
    // Уведомление франчайзи.
    const u1 = await t.prisma.user.findUniqueOrThrow({ where: { email: 'f1@net.test' } });
    expect(
      await t.prisma.notification.count({
        where: { kind: 'FRANCHISE_RECOMMENDATION', recipientUserId: u1.id },
      }),
    ).toBe(1);

    // Изоляция: F2 не видит и не отвечает.
    expect(await status(as('f2').get(`/franchise/recommendations/${r1.id}`))).toBe(404);
    expect(
      await status(
        as('f2').post(`/franchise/recommendations/${r1.id}/respond`).send({ status: 'ACCEPTED' }),
      ),
    ).toBe(404);
    const list2 = await ok<Paginated<RecommendationView>>(
      as('f2').get('/franchise/recommendations'),
    );
    expect(list2.items).toHaveLength(0);
    const list1 = await ok<Paginated<RecommendationView>>(
      as('f1').get('/franchise/recommendations'),
    );
    expect(list1.items.map((x) => x.id)).toEqual([r1.id]);
    // ГО не отвечает за франчайзи (ответ скрыт как 404); недопустимый статус — 400.
    expect(
      await status(
        as('sys').post(`/franchise/recommendations/${r1.id}/respond`).send({ status: 'ACCEPTED' }),
      ),
    ).toBe(404);
    expect(
      await status(
        as('f1')
          .post(`/franchise/recommendations/${r1.id}/respond`)
          .send({ status: 'NOT_ANSWERED' }),
      ),
    ).toBe(400);

    await ok(
      as('f1')
        .post(`/franchise/recommendations/${r1.id}/respond`)
        .send({ status: 'REJECTED', comment: 'Не подходит' }),
    );
    const answered = await ok<RecommendationView>(
      as('f1')
        .post(`/franchise/recommendations/${r1.id}/respond`)
        .send({ status: 'ACCEPTED_WITH_CHANGES', comment: 'Со своим сроком' }),
    );
    expect(answered).toMatchObject({
      status: 'ACCEPTED_WITH_CHANGES',
      statusLabel: 'Принято с корректировками',
    });
    const detail = await ok<RecommendationView>(
      as('sys').get(`/franchise/recommendations/${r1.id}`),
    );
    expect(detail.history!.map((h) => `${h.kind}:${h.status ?? ''}`)).toEqual([
      'CREATED:',
      'RESPONDED:REJECTED',
      'RESPONDED:ACCEPTED_WITH_CHANGES',
    ]);
    expect(detail.history![2]!.comment).toBe('Со своим сроком');
    // История неизменяема.
    await expect(
      t.prisma.franchiseRecommendationEvent.updateMany({ where: {}, data: { comment: 'x' } }),
    ).rejects.toThrow();
    // Вложение ГО; франчайзи его читает, F2 — нет.
    const file = await ok<{ id: string }>(
      as('sys').post(`/franchise/recommendations/${r1.id}/files`).attach('file', PDF, 'rec.pdf'),
      201,
    );
    expect(
      (await as('f1').get(`/franchise/recommendations/${r1.id}/files/${file.id}/download`)).status,
    ).toBe(200);
    expect(
      await status(as('f2').get(`/franchise/recommendations/${r1.id}/files/${file.id}/download`)),
    ).toBe(404);
    expect(
      await status(
        as('f1').post(`/franchise/recommendations/${r1.id}/files`).attach('file', PDF, 'x.pdf'),
      ),
    ).toBe(403);
    // Отзыв: после него ответ невозможен.
    await ok(
      as('sys').post(`/franchise/recommendations/${r1.id}/withdraw`).send({ comment: 'Устарела' }),
    );
    expect(
      await status(
        as('f1').post(`/franchise/recommendations/${r1.id}/respond`).send({ status: 'ACCEPTED' }),
      ),
    ).toBe(409);
  });

  // ---------------------------------------------------------------- обращения

  it('обращения: франчайзи создаёт, ГО отвечает и меняет статус, история, файлы, изоляция', async () => {
    const dto = {
      organizationId: f.orgF1,
      subject: 'Вопрос по пакету',
      body: 'Когда поставка?',
      requestKey: 'ap-1',
    };
    const a = await ok<AppealView>(as('f1').post('/franchise/appeals').send(dto), 201);
    const again = await ok<AppealView>(as('f1').post('/franchise/appeals').send(dto), 201);
    expect(again.id).toBe(a.id);
    expect(a).toMatchObject({ status: 'NEW', statusLabel: 'Новое' });
    // Нельзя от чужой организации и ГО не создаёт обращения.
    expect(
      await status(
        as('f2')
          .post('/franchise/appeals')
          .send({ ...dto, requestKey: 'ap-2' }),
      ),
    ).toBe(404);
    expect(
      await status(
        as('sys')
          .post('/franchise/appeals')
          .send({ ...dto, requestKey: 'ap-3' }),
      ),
    ).toBe(404);
    expect(await status(as('f2').get(`/franchise/appeals/${a.id}`))).toBe(404);
    expect(
      await status(as('f2').post(`/franchise/appeals/${a.id}/messages`).send({ body: 'чужое' })),
    ).toBe(404);
    // Франчайзи не меняет статус.
    expect(
      await status(as('f1').post(`/franchise/appeals/${a.id}/messages`).send({ status: 'CLOSED' })),
    ).toBe(403);
    // ГО отвечает: «Новое» → «В работе» → «Дан ответ».
    const hq1 = await ok<AppealView>(
      as('sys').post(`/franchise/appeals/${a.id}/messages`).send({ body: 'Смотрим' }),
    );
    expect(hq1.status).toBe('IN_PROGRESS');
    const hq2 = await ok<AppealView>(
      as('sys')
        .post(`/franchise/appeals/${a.id}/messages`)
        .send({ body: 'В пятницу', status: 'ANSWERED' }),
    );
    expect(hq2).toMatchObject({ status: 'ANSWERED' });
    expect(hq2.answeredAt).toBeTruthy();
    // Файл франчайзи.
    const file = await ok<{ id: string }>(
      as('f1').post(`/franchise/appeals/${a.id}/files`).attach('file', PDF, 'doc.pdf'),
      201,
    );
    expect(
      (await as('sys').get(`/franchise/appeals/${a.id}/files/${file.id}/download`)).status,
    ).toBe(200);
    expect(await status(as('f2').get(`/franchise/appeals/${a.id}/files/${file.id}/download`))).toBe(
      404,
    );
    // Ответ франчайзи возвращает в работу; закрытие — финально.
    const back = await ok<AppealView>(
      as('f1').post(`/franchise/appeals/${a.id}/messages`).send({ body: 'Уточнение' }),
    );
    expect(back.status).toBe('IN_PROGRESS');
    await ok(as('sys').post(`/franchise/appeals/${a.id}/messages`).send({ status: 'CLOSED' }));
    expect(
      await status(as('f1').post(`/franchise/appeals/${a.id}/messages`).send({ body: 'ещё' })),
    ).toBe(409);
    const detail = await ok<AppealView>(as('f1').get(`/franchise/appeals/${a.id}`));
    expect(detail.messages!.map((m) => `${m.side}:${m.kind}:${m.statusTo ?? ''}`)).toEqual([
      'FRANCHISEE:MESSAGE:NEW',
      'HQ:MESSAGE:',
      'HQ:STATUS:IN_PROGRESS',
      'HQ:MESSAGE:',
      'HQ:STATUS:ANSWERED',
      'FRANCHISEE:MESSAGE:',
      'FRANCHISEE:STATUS:IN_PROGRESS',
      'HQ:STATUS:CLOSED',
    ]);
    await expect(t.prisma.franchiseAppealMessage.deleteMany({})).rejects.toThrow();
    const hqList = await ok<Paginated<AppealView>>(
      as('sys').get('/franchise/appeals?status=CLOSED'),
    );
    expect(hqList.items).toHaveLength(1);
    expect(
      (await ok<Paginated<AppealView>>(as('f2').get('/franchise/appeals'))).items,
    ).toHaveLength(0);
    // Нет секретов/ПДн в аудите вложений.
    expect(await t.prisma.auditLog.count({ where: { action: 'franchise.appeal.created' } })).toBe(
      1,
    );
  });

  // ---------------------------------------------------------------- территория

  it('территория: только текст договора и вложения; запись — ГО, чтение — своя организация', async () => {
    const view = await ok<{ territory: string; attachments: unknown[]; note: string }>(
      as('f1').get(`/franchise/organizations/${f.orgF1}/territory`),
    );
    expect(view.territory).toBe('Текст из договора');
    expect(view.note).toContain('Состав и границы территории ТЗ не определяет');
    expect(view.note).not.toMatch(/Q-FR-/);
    expect(await status(as('f2').get(`/franchise/organizations/${f.orgF1}/territory`))).toBe(404);
    expect(
      await status(
        as('f1')
          .post(`/franchise/organizations/${f.orgF1}/territory/files`)
          .attach('file', PDF, 'map.pdf'),
      ),
    ).toBe(403);
    const file = await ok<{ id: string }>(
      as('sys')
        .post(`/franchise/organizations/${f.orgF1}/territory/files`)
        .attach('file', PDF, 'map.pdf'),
      201,
    );
    const after = await ok<{ attachments: { id: string }[] }>(
      as('f1').get(`/franchise/organizations/${f.orgF1}/territory`),
    );
    expect(after.attachments.map((x) => x.id)).toEqual([file.id]);
    expect(
      (
        await as('f1').get(
          `/franchise/organizations/${f.orgF1}/territory/files/${file.id}/download`,
        )
      ).status,
    ).toBe(200);
    expect(
      await status(
        as('f2').get(`/franchise/organizations/${f.orgF1}/territory/files/${file.id}/download`),
      ),
    ).toBe(404);
    expect(
      await status(as('sys').del(`/franchise/organizations/${f.orgF1}/territory/files/${file.id}`)),
    ).toBe(204);
  });
});
