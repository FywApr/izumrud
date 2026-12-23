import { PERMISSIONS, type PermissionCode } from '@izumrud/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  FakeStorage,
  createTestApp,
  createUser,
  login,
  resetDatabase,
  seedCatalog,
  type TestApp,
} from './support/test-app.js';

/**
 * Ядро франчайзинга (этап 7, пакет F; ТЗ 2.5.9, 2.5.13; ADR-061). Реальная PostgreSQL (*_test), синтетические данные.
 */
const P = PERMISSIONS;
const api = '/api/v1';
const PDF = Buffer.from('%PDF-1.4\n% synthetic franchise document\n1 0 obj<<>>endobj\n%%EOF\n');

const FRANCHISE_ALL: PermissionCode[] = [
  P.FRANCHISE_READ,
  P.FRANCHISE_REGISTRATIONS_READ,
  P.FRANCHISE_REGISTRATIONS_MANAGE,
  P.FRANCHISE_REGISTRATIONS_REVIEW,
  P.FRANCHISE_APPROVE,
  P.FRANCHISE_PACKAGES_MANAGE,
  P.FRANCHISE_PROFILE_MANAGE,
  P.FRANCHISE_STATUS_MANAGE,
];

const company = {
  legalForm: 'TOO',
  legalName: 'ТОО Тестовый Франчайзи',
  bin: '990101000001',
  city: 'Астана',
  address: 'ул. Тестовая, 1',
  phone: '+77001112233',
};
const fullDraft = (packageVersionId: string, bin = company.bin) => ({
  company: { ...company, bin },
  head: { fullName: 'Тестов Тест Тестович', phone: '+77001112233' },
  contacts: [{ fullName: 'Контактов Контакт' }],
  branches: [
    { name: 'Филиал Север', city: 'Астана', address: 'ул. Север, 1' },
    { name: 'Филиал Юг', city: 'Астана', address: 'ул. Юг, 2', timeZone: 'Asia/Almaty' },
    { name: 'Филиал Центр', city: 'Астана', address: 'ул. Центр, 3' },
  ],
  bank: { bankName: 'Тест-банк', bik: 'TESTKZKX', iban: 'KZ00TEST000000000001' },
  licenses: [{ name: 'Лицензия тест', number: 'L-1' }],
  contract: { number: 'ФР-001', date: '2026-12-01' },
  packageVersionId,
});

describe('Франчайзинг: ядро (integration)', () => {
  let t: TestApp;
  const storage = new FakeStorage();
  const tokens: Record<string, string> = {};
  const f: Record<string, string> = {};
  const http = () => request(t.app.getHttpServer());
  const as = (who: string, method: 'get' | 'post' | 'patch' | 'put' | 'delete', url: string) =>
    http()[method](`${api}${url}`).set('Authorization', `Bearer ${tokens[who]}`);

  beforeAll(async () => {
    t = await createTestApp({ storage });
  });
  afterAll(async () => {
    await t.close();
  });

  async function addUser(key: string, params: Omit<Parameters<typeof createUser>[1], 'email'>) {
    const email = `${key.toLowerCase()}@test.local`;
    const u = await createUser(t.prisma, { ...params, email });
    f[`user${key}`] = u.id;
    tokens[key] = (await login(t.app, email)).accessToken;
  }

  async function makePackage(
    features: string[],
    model: Record<string, unknown> = { royaltyModel: 'NONE' },
  ) {
    const pkg = (
      await as('hq', 'post', '/franchise/packages')
        .send({ code: `pkg-${Math.random().toString(36).slice(2, 8)}`, name: 'Пакет' })
        .expect(201)
    ).body as { id: string };
    const ver = (
      await as('hq', 'post', `/franchise/packages/${pkg.id}/versions`)
        .send({ features, ...model })
        .expect(201)
    ).body as { id: string; version: number };
    return { packageId: pkg.id, versionId: ver.id };
  }

  async function makePackageIdOf(versionId: string) {
    return (await t.prisma.franchisePackageVersion.findUniqueOrThrow({ where: { id: versionId } }))
      .packageId;
  }

  /** Проводит заявку до подтверждения; возвращает id заявки и организации. */
  async function approvedFranchise(features: string[], bin = company.bin) {
    const { versionId } = await makePackage(features);
    const app = (
      await as('hq', 'post', '/franchise/applications').send(fullDraft(versionId, bin)).expect(201)
    ).body as { id: string };
    await as('hq', 'post', `/franchise/applications/${app.id}/submit`).expect(200);
    await as('hq', 'post', `/franchise/applications/${app.id}/start-review`).expect(200);
    const res = await as('hq', 'post', `/franchise/applications/${app.id}/approve`)
      .send({ documentsChecked: true })
      .expect(200);
    const view = (await as('hq', 'get', `/franchise/applications/${app.id}`).expect(200)).body as {
      packageId: string | null;
    };
    expect(view.packageId).toBe((await makePackageIdOf(versionId)) as string);
    return {
      applicationId: app.id,
      organizationId: (res.body as { organizationId: string }).organizationId,
      versionId,
    };
  }

  beforeEach(async () => {
    storage.objects.clear();
    await resetDatabase(t.prisma);
    const base = [
      P.CHILDREN_READ,
      P.FINANCE_READ,
      P.TASKS_READ,
      P.FRANCHISE_READ,
      P.TEMPLATES_MANAGE,
    ];
    await seedCatalog(t.prisma, {
      administrator: base,
      branch_manager: [...new Set([...base, ...FRANCHISE_ALL])],
    });
    const orgA = await t.prisma.organization.create({ data: { name: 'Сеть A', type: 'OWN' } });
    f.orgA = orgA.id;
    f.brA = (
      await t.prisma.branch.create({
        data: { organizationId: orgA.id, name: 'Филиал A', city: 'Алматы' },
      })
    ).id;
    await addUser('hq', { role: 'system_admin' });
    await addUser('admA', {
      role: 'administrator',
      scopeType: 'ORGANIZATION',
      organizationId: f.orgA!,
    });
    // Пользователь с franchise-правами, но областью ОРГАНИЗАЦИЯ: реестр сети недоступен.
    await addUser('orgMgrA', {
      role: 'branch_manager',
      scopeType: 'ORGANIZATION',
      organizationId: f.orgA!,
    });
  });

  describe('пакеты и версии', () => {
    it('валидирует модель роялти, нумерует версии, ставок по умолчанию нет; версия неизменяема', async () => {
      const pkg = (
        await as('hq', 'post', '/franchise/packages')
          .send({ code: 'basic', name: 'Базовый' })
          .expect(201)
      ).body as { id: string };
      await as('hq', 'post', '/franchise/packages')
        .send({ code: 'basic', name: 'Дубль' })
        .expect(409);
      const v = (body: Record<string, unknown>) =>
        as('hq', 'post', `/franchise/packages/${pkg.id}/versions`).send({
          features: ['children'],
          ...body,
        });
      await v({ royaltyModel: 'FIXED' }).expect(400); // нет суммы
      await v({ royaltyModel: 'NONE', percent: '5' }).expect(400);
      await v({ royaltyModel: 'PERCENT_OF_PAID_MAIN_REVENUE', percent: '101' }).expect(400);
      await v({ royaltyModel: 'FIXED_PLUS_PERCENT', fixedAmount: '1000' }).expect(400);
      const v1 = (await v({ royaltyModel: 'NONE' }).expect(201)).body as {
        version: number;
        fixedAmount: string | null;
      };
      expect(v1.version).toBe(1);
      expect(v1.fixedAmount).toBeNull();
      const v2 = (
        await v({
          royaltyModel: 'FIXED_PLUS_PERCENT',
          fixedAmount: '100000',
          percent: '7.5',
          royaltyStartDate: '2027-01-01',
          paymentTermDays: 10,
        }).expect(201)
      ).body as { id: string; version: number; fixedAmount: string; percent: string };
      expect(v2).toMatchObject({ version: 2, fixedAmount: '100000.00', percent: '7.5' });
      // версия неизменяема на уровне БД
      await expect(
        t.prisma.$executeRawUnsafe(
          `UPDATE franchise_package_versions SET percent = 1 WHERE id = '${v2.id}'`,
        ),
      ).rejects.toThrow();
      // аудит «было/стало» содержит параметры предыдущей и новой версии
      const log = await t.prisma.auditLog.findFirstOrThrow({
        where: { action: 'franchise.package.version_created', entityId: pkg.id },
        orderBy: { createdAt: 'desc' },
      });
      expect(JSON.stringify(log.diff)).toContain('FIXED_PLUS_PERCENT');
      expect(JSON.stringify(log.diff)).toContain('NONE');
      // права: администратор организации не управляет пакетами и не видит каталог пакетов сети
      await as('admA', 'post', '/franchise/packages').send({ code: 'x1', name: 'x' }).expect(403);
      await as('orgMgrA', 'post', '/franchise/packages')
        .send({ code: 'x2', name: 'x' })
        .expect(403);
      await as('orgMgrA', 'get', '/franchise/packages').expect(403);
    });
  });

  describe('регистрация франчайзи', () => {
    it('полный путь: черновик → отправка → проверка → подтверждение создаёт организацию, филиалы, пакет и аудит', async () => {
      const { versionId } = await makePackage(['children', 'finance']);
      const created = await as('hq', 'post', '/franchise/applications')
        .send({ company })
        .expect(201);
      const id = (created.body as { id: string }).id;
      // неполная заявка не отправляется
      const bad = await as('hq', 'post', `/franchise/applications/${id}/submit`).expect(400);
      expect(JSON.stringify(bad.body)).toContain('head');
      // шаги заполняются по частям; дубль названий филиалов отклоняется
      await as('hq', 'patch', `/franchise/applications/${id}`)
        .send({
          branches: [
            { name: 'А', city: 'Г', address: 'а' },
            { name: ' а ', city: 'Г', address: 'б' },
          ],
        })
        .expect(400);
      const draft = fullDraft(versionId);
      const { company: _c, ...rest } = draft;
      void _c;
      await as('hq', 'patch', `/franchise/applications/${id}`).send(rest).expect(200);
      // документ для проверки; хранится вне реестра files, скачивание только по праву
      const doc = await as('hq', 'post', `/franchise/applications/${id}/documents`)
        .field('kind', 'REGISTRATION_CERTIFICATE')
        .attach('file', PDF, { filename: 'cert.pdf', contentType: 'application/pdf' })
        .expect(201);
      const docId = (doc.body as { id: string }).id;
      expect(await t.prisma.storedFile.count()).toBe(0);
      const dl = await as(
        'hq',
        'get',
        `/franchise/applications/${id}/documents/${docId}/download`,
      ).expect(200);
      expect(dl.headers['cache-control']).toContain('no-store');
      await as('admA', 'get', `/franchise/applications/${id}/documents/${docId}/download`).expect(
        403,
      );
      await as(
        'orgMgrA',
        'get',
        `/franchise/applications/${id}/documents/${docId}/download`,
      ).expect(403);
      await as('hq', 'post', `/franchise/applications/${id}/documents`)
        .field('kind', 'OTHER')
        .attach('file', Buffer.from('MZ not a document'), { filename: 'a.exe' })
        .expect(415);

      await as('hq', 'post', `/franchise/applications/${id}/submit`).expect(200);
      await as('hq', 'post', `/franchise/applications/${id}/submit`).expect(409);
      await as('hq', 'patch', `/franchise/applications/${id}`)
        .send({ contract: { number: 'X' } })
        .expect(409);
      // подтверждение невозможно до проверки и без подтверждения проверки документов
      await as('hq', 'post', `/franchise/applications/${id}/approve`)
        .send({ documentsChecked: true })
        .expect(409);
      await as('hq', 'post', `/franchise/applications/${id}/start-review`).expect(200);
      await as('hq', 'post', `/franchise/applications/${id}/approve`).send({}).expect(400);
      expect(await t.prisma.organization.count({ where: { type: 'FRANCHISE' } })).toBe(0);

      const approved = await as('hq', 'post', `/franchise/applications/${id}/approve`)
        .send({ documentsChecked: true, comment: 'Документы в порядке' })
        .expect(200);
      const orgId = (approved.body as { organizationId: string }).organizationId;
      expect((approved.body as { status: string }).status).toBe('APPROVED');
      const org = await t.prisma.organization.findUniqueOrThrow({
        where: { id: orgId },
        include: { branches: true, franchiseProfile: true, franchiseAssignments: true },
      });
      expect(org.type).toBe('FRANCHISE');
      expect(org.branches.map((b) => b.name).sort()).toEqual([
        'Филиал Север',
        'Филиал Центр',
        'Филиал Юг',
      ]);
      expect(org.franchiseProfile).toMatchObject({
        bin: company.bin,
        status: 'ACTIVE',
        contractNumber: 'ФР-001',
      });
      expect(org.franchiseAssignments).toHaveLength(1);
      expect(org.franchiseAssignments[0]?.packageVersionId).toBe(versionId);
      const history = await as(
        'hq',
        'get',
        `/franchise/organizations/${orgId}/status-history`,
      ).expect(200);
      expect((history.body as unknown[]).length).toBe(1);
      // аудит: подтверждение + организация + 3 филиала; ПДн руководителя и банковские реквизиты не в аудите
      const logs = await t.prisma.auditLog.findMany({
        where: { OR: [{ organizationId: orgId }, { entityId: id }] },
      });
      const actions = logs.map((l) => l.action);
      expect(actions).toContain('franchise.registration.approved');
      expect(actions).toContain('organization.created');
      expect(actions.filter((a) => a === 'branch.created')).toHaveLength(3);
      const allAudit = JSON.stringify((await t.prisma.auditLog.findMany()).map((l) => l.diff));
      expect(allAudit).not.toContain('Тестов Тест Тестович');
      expect(allAudit).not.toContain('KZ00TEST');
      expect(allAudit).not.toContain('+77001112233');
      // существующая организация A не тронута
      expect(await t.prisma.branch.count({ where: { organizationId: f.orgA! } })).toBe(1);
      // повторное подтверждение и отклонение после — 409, второй организации нет
      await as('hq', 'post', `/franchise/applications/${id}/approve`)
        .send({ documentsChecked: true })
        .expect(409);
      await as('hq', 'post', `/franchise/applications/${id}/reject`)
        .send({ reason: 'поздно' })
        .expect(409);
      expect(await t.prisma.organization.count({ where: { type: 'FRANCHISE' } })).toBe(1);
    });

    it('отклонение: причина обязательна, организация не создаётся, подтвердить нельзя', async () => {
      const { versionId } = await makePackage(['children']);
      const id = (
        (await as('hq', 'post', '/franchise/applications').send(fullDraft(versionId)).expect(201))
          .body as { id: string }
      ).id;
      await as('hq', 'post', `/franchise/applications/${id}/submit`).expect(200);
      await as('hq', 'post', `/franchise/applications/${id}/reject`).send({}).expect(400);
      const rej = await as('hq', 'post', `/franchise/applications/${id}/reject`)
        .send({ reason: 'Нет лицензии' })
        .expect(200);
      expect(rej.body).toMatchObject({ status: 'REJECTED', decisionComment: 'Нет лицензии' });
      await as('hq', 'post', `/franchise/applications/${id}/start-review`).expect(409);
      await as('hq', 'post', `/franchise/applications/${id}/approve`)
        .send({ documentsChecked: true })
        .expect(409);
      expect(await t.prisma.organization.count({ where: { type: 'FRANCHISE' } })).toBe(0);
      const list = await as('hq', 'get', '/franchise/applications?status=REJECTED').expect(200);
      expect((list.body as { items: unknown[] }).items).toHaveLength(1);
    });

    it('конкурентное подтверждение: ровно одна организация; дубль БИН отклоняется', async () => {
      const { versionId } = await makePackage(['children']);
      const mk = async () => {
        const id = (
          (
            await as('hq', 'post', '/franchise/applications')
              .send(fullDraft(versionId, '990101000002'))
              .expect(201)
          ).body as { id: string }
        ).id;
        return id;
      };
      const id = await mk();
      await as('hq', 'post', `/franchise/applications/${id}/submit`).expect(200);
      await as('hq', 'post', `/franchise/applications/${id}/start-review`).expect(200);
      const results = await Promise.all(
        [1, 2, 3].map(() =>
          as('hq', 'post', `/franchise/applications/${id}/approve`).send({
            documentsChecked: true,
          }),
        ),
      );
      expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
      expect(await t.prisma.organization.count({ where: { type: 'FRANCHISE' } })).toBe(1);
      expect(await t.prisma.branch.count({ where: { organization: { type: 'FRANCHISE' } } })).toBe(
        3,
      );
      // та же организация (БИН) второй раз — конфликт при отправке
      const dup = await mk();
      await as('hq', 'post', `/franchise/applications/${dup}/submit`).expect(409);
    });

    it('реестр заявок и действия недоступны пользователям организации (даже с правом в роли)', async () => {
      await as('admA', 'get', '/franchise/applications').expect(403);
      await as('orgMgrA', 'get', '/franchise/applications').expect(403);
      await as('orgMgrA', 'post', '/franchise/applications').send({ company }).expect(403);
    });
  });

  describe('гейтинг пакета (ADR-061)', () => {
    it('выключенные функции дают 403 пользователю франчайзи, ГО не затронут; смена пакета действует сразу', async () => {
      const { organizationId, versionId } = await approvedFranchise(['children']);
      await addUser('admF', { role: 'administrator', scopeType: 'ORGANIZATION', organizationId });
      await as('admF', 'get', '/children').expect(200);
      await as('admF', 'get', '/finance/payments').expect(403);
      await as('hq', 'get', '/finance/payments').expect(200);
      await as('hq', 'get', '/children').expect(200);
      // ядро доступно: собственная карточка
      await as('admF', 'get', `/franchise/organizations/${organizationId}`).expect(200);

      const v2 = await makePackage(['children', 'finance']);
      await as('hq', 'put', `/franchise/organizations/${organizationId}/package`)
        .send({ packageVersionId: v2.versionId, reason: 'Расширение' })
        .expect(200);
      await as('admF', 'get', '/finance/payments').expect(200);
      // повтор той же версии — 409; история хранит обе
      await as('hq', 'put', `/franchise/organizations/${organizationId}/package`)
        .send({ packageVersionId: v2.versionId })
        .expect(409);
      const pk = (
        await as('hq', 'get', `/franchise/organizations/${organizationId}/package`).expect(200)
      ).body as { current: { packageVersion: { id: string } }; history: unknown[] };
      expect(pk.current.packageVersion.id).toBe(v2.versionId);
      expect(pk.history).toHaveLength(2);
      expect(versionId).not.toBe(v2.versionId);
      // франчайзи не может назначить себе пакет
      await as('admF', 'put', `/franchise/organizations/${organizationId}/package`)
        .send({ packageVersionId: versionId })
        .expect(403);
    });

    it('франчайзи без активного пакета: остаётся только ядро (fail-closed, Q-FR-07)', async () => {
      const org = await t.prisma.organization.create({
        data: { name: 'Франчайзи без пакета', type: 'FRANCHISE' },
      });
      await addUser('admNoPkg', {
        role: 'administrator',
        scopeType: 'ORGANIZATION',
        organizationId: org.id,
      });
      await as('admNoPkg', 'get', '/children').expect(403);
      await as('admNoPkg', 'get', '/finance/payments').expect(403);
      await as('admNoPkg', 'get', '/tasks').expect((r) => expect(r.status).not.toBe(403));
    });

    it('собственная организация (OWN) без пакета не затрагивается', async () => {
      await as('admA', 'get', '/children').expect(200);
      await as('admA', 'get', '/finance/payments').expect(200);
    });
  });

  describe('карточка франчайзи и статус', () => {
    it('история статуса неизменяема, причина обязательна; профиль редактируется с аудитом', async () => {
      const { organizationId } = await approvedFranchise(['children']);
      await as('hq', 'post', `/franchise/organizations/${organizationId}/status`)
        .send({ status: 'SUSPENDED' })
        .expect(400);
      await as('hq', 'post', `/franchise/organizations/${organizationId}/status`)
        .send({ status: 'ACTIVE', reason: 'x' })
        .expect(400);
      await as('hq', 'post', `/franchise/organizations/${organizationId}/status`)
        .send({ status: 'SUSPENDED', reason: 'Просрочка договора' })
        .expect(200);
      await as('hq', 'post', `/franchise/organizations/${organizationId}/status`)
        .send({ status: 'ARCHIVED', reason: 'Расторжение' })
        .expect(200);
      const hist = (
        await as('hq', 'get', `/franchise/organizations/${organizationId}/status-history`).expect(
          200,
        )
      ).body as { fromStatus: string | null; toStatus: string; reason: string }[];
      expect(hist.map((h) => `${h.fromStatus}>${h.toStatus}`)).toEqual([
        'SUSPENDED>ARCHIVED',
        'ACTIVE>SUSPENDED',
        'null>ACTIVE',
      ]);
      await expect(
        t.prisma.$executeRawUnsafe('DELETE FROM franchise_status_history'),
      ).rejects.toThrow();
      // статус не отключает вход (Q-FR-06 не решён)
      const card = (await as('hq', 'get', `/franchise/organizations/${organizationId}`).expect(200))
        .body as { status: string; branchesCount: number; currentPackage: unknown };
      expect(card).toMatchObject({ status: 'ARCHIVED', branchesCount: 3 });
      expect(card.currentPackage).not.toBeNull();
      const upd = await as('hq', 'patch', `/franchise/organizations/${organizationId}`)
        .send({ territory: 'Район Есиль', exclusiveZone: true, contractNumber: 'ФР-002' })
        .expect(200);
      expect(upd.body).toMatchObject({
        territory: 'Район Есиль',
        exclusiveZone: true,
        contractNumber: 'ФР-002',
      });
      await as('hq', 'patch', `/franchise/organizations/${organizationId}`)
        .send({ responsibleAdminUserId: f.useradmA })
        .expect(400);
      const log = await t.prisma.auditLog.findFirstOrThrow({
        where: { action: 'franchise.profile.updated' },
      });
      expect(JSON.stringify(log.diff)).toContain('ФР-002');
    });

    it('франчайзи видит только свою карточку; чужая и сетевой реестр недоступны', async () => {
      const a = await approvedFranchise(['children']);
      const b = await approvedFranchise(['children'], '990101000009');
      await addUser('admFa', {
        role: 'administrator',
        scopeType: 'ORGANIZATION',
        organizationId: a.organizationId,
      });
      await as('admFa', 'get', `/franchise/organizations/${a.organizationId}`).expect(200);
      await as('admFa', 'get', `/franchise/organizations/${b.organizationId}`).expect(404);
      await as('admFa', 'get', `/franchise/organizations/${b.organizationId}/package`).expect(404);
      const list = (await as('admFa', 'get', '/franchise/organizations').expect(200)).body as {
        items: { organizationId: string }[];
      };
      expect(list.items.map((i) => i.organizationId)).toEqual([a.organizationId]);
      await as('admFa', 'post', `/franchise/organizations/${a.organizationId}/status`)
        .send({ status: 'ARCHIVED', reason: 'x' })
        .expect(403);
      expect(
        (
          (await as('hq', 'get', '/franchise/organizations').expect(200)).body as {
            items: unknown[];
          }
        ).items,
      ).toHaveLength(2);
    });
  });

  describe('GET /organizations/accessible', () => {
    it('ГО — все активные организации; пользователь организации — только свои; без права — пусто', async () => {
      const fr = await approvedFranchise(['children', 'finance']);
      await addUser('admF', {
        role: 'administrator',
        scopeType: 'ORGANIZATION',
        organizationId: fr.organizationId,
      });
      const ids = async (who: string, perm: string) =>
        (
          (await as(who, 'get', `/organizations/accessible?permission=${perm}`).expect(200))
            .body as { id: string }[]
        )
          .map((o) => o.id)
          .sort();
      expect(await ids('hq', 'finance.read')).toEqual([f.orgA!, fr.organizationId].sort());
      expect(await ids('admA', 'finance.read')).toEqual([f.orgA!]);
      expect(await ids('admF', 'finance.read')).toEqual([fr.organizationId]);
      expect(await ids('admA', 'payroll.read')).toEqual([]);
      await as('hq', 'get', '/organizations/accessible?permission=nope.nope').expect(400);
      // гейтинг: у франчайзи без функции «finance» организации по finance.read нет
      const only = await approvedFranchise(['children'], '990101000010');
      await addUser('admOnly', {
        role: 'administrator',
        scopeType: 'ORGANIZATION',
        organizationId: only.organizationId,
      });
      expect(await ids('admOnly', 'finance.read')).toEqual([]);
    });
  });
});
