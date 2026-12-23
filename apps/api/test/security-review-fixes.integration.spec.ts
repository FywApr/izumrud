import {
  FEATURE_CODES,
  PERMISSIONS,
  type ApiClientIssued,
  type AuditAssignmentView,
  type FranchiseProfileView,
  type Paginated,
  type PermissionCode,
  type TransferActView,
} from '@izumrud/shared';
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
 * Исправления по security-ревью 22.12: чувствительные блоки карточки, логотип, гонки (вложения, назначения аудитов,
 * акты, выдача доступа), пагинация назначений, журнал обращений внешнего API. Реальная PostgreSQL *_test.
 */
const P = PERMISSIONS;
const api = '/api/v1';
const PDF = Buffer.from('%PDF-1.4\n% synthetic\n1 0 obj<<>>endobj\n%%EOF\n');
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const OWNER: PermissionCode[] = [
  P.FRANCHISE_READ,
  P.FRANCHISE_PROFILE_MANAGE,
  P.FRANCHISE_FULFILLMENT_READ,
  P.API_CLIENTS_MANAGE,
  P.ACCESS_MANAGE,
  P.AUDITS_READ,
];
const HQ_MANAGER: PermissionCode[] = [
  P.FRANCHISE_READ,
  P.FRANCHISE_FULFILLMENT_READ,
  P.FRANCHISE_FULFILLMENT_MANAGE,
];
const READER: PermissionCode[] = [P.FRANCHISE_READ];

describe('Security-ревью 22.12 (integration)', () => {
  let t: TestApp;
  const storage = new FakeStorage();
  const tokens: Record<string, string> = {};
  const f: Record<string, string> = {};
  const http = () => request(t.app.getHttpServer());
  const as = (who: string, m: 'get' | 'post' | 'patch' | 'put' | 'delete', url: string) =>
    http()[m](`${api}${url}`).set('Authorization', `Bearer ${tokens[who]}`);

  beforeAll(async () => {
    t = await createTestApp({ storage });
  });
  afterAll(async () => {
    await t.close();
  });

  async function addUser(key: string, p: Omit<Parameters<typeof createUser>[1], 'email'>) {
    const u = await createUser(t.prisma, { ...p, email: `${key.toLowerCase()}@test.local` });
    f[`user${key}`] = u.id;
    tokens[key] = (await login(t.app, `${key.toLowerCase()}@test.local`)).accessToken;
  }

  beforeEach(async () => {
    storage.objects.clear();
    await resetDatabase(t.prisma);
    await seedCatalog(t.prisma, {
      administrator: OWNER,
      branch_manager: HQ_MANAGER,
      network_manager: READER,
    });
    await t.prisma.organization.create({ data: { name: 'ГО', type: 'OWN' } });
    for (const k of ['1', '2']) {
      const org = await t.prisma.organization.create({
        data: { name: `Франчайзи ${k}`, type: 'FRANCHISE' },
      });
      const pkg = await t.prisma.franchisePackage.create({
        data: { code: `pkg-${k}`, name: `Пакет ${k}` },
      });
      const version = await t.prisma.franchisePackageVersion.create({
        data: {
          packageId: pkg.id,
          version: 1,
          features: [...FEATURE_CODES],
          royaltyModel: 'NONE',
          items: {
            create: [{ position: 0, kind: 'MATERIAL', name: 'Маты', unit: 'шт.', quantity: '10' }],
          },
        },
      });
      await t.prisma.franchisePackageAssignment.create({
        data: {
          organizationId: org.id,
          packageVersionId: version.id,
          validFrom: new Date(Date.now() - 60_000),
        },
      });
      f[`org${k}`] = org.id;
      f[`br${k}`] = (
        await t.prisma.branch.create({ data: { organizationId: org.id, name: `Филиал ${k}` } })
      ).id;
      await t.prisma.franchiseProfile.create({
        data: {
          organizationId: org.id,
          legalForm: 'TOO',
          legalName: `ТОО Тест ${k}`,
          bin: `99010100000${k}`,
          city: 'Астана',
          bankDetails: { bankName: 'Тест-банк', bik: 'TESTKZKX', iban: 'KZ00TEST000000000001' },
          head: { fullName: 'Тестов Тест', phone: '+77001112233' },
          contacts: [{ fullName: 'Контактов Контакт', email: 'c@test.local' }],
        },
      });
      await addUser(`owner${k}`, {
        role: 'administrator',
        scopeType: 'ORGANIZATION',
        organizationId: org.id,
      });
      await addUser(`reader${k}`, {
        role: 'network_manager',
        scopeType: 'ORGANIZATION',
        organizationId: org.id,
      });
    }
    await addUser('hq', { role: 'system_admin' });
    await addUser('hqmgr', { role: 'branch_manager' });
    await addUser('hqreader', { role: 'network_manager' });
  });

  // ---------------------------------------------------------------- 1. чувствительные блоки

  describe('карточка франчайзи: банк, руководитель и контакты', () => {
    const card = (who: string, org = 'org1') =>
      as(who, 'get', `/franchise/organizations/${f[org]}`);

    it('видны только при franchise.profile.manage в области организации; иначе null/[]', async () => {
      const own = (await card('owner1').expect(200)).body as FranchiseProfileView;
      expect(own.bank?.iban).toBe('KZ00TEST000000000001');
      expect(own.head?.fullName).toBe('Тестов Тест');
      expect(own.contacts).toHaveLength(1);
      const sys = (await card('hq').expect(200)).body as FranchiseProfileView;
      expect(sys.bank).not.toBeNull();
      const reader = (await card('reader1').expect(200)).body as FranchiseProfileView;
      expect(reader).toMatchObject({ bank: null, head: null, contacts: [] });
      expect(reader.legalName).toBe('ТОО Тест 1');
      const net = (await card('hqreader').expect(200)).body as FranchiseProfileView;
      expect(net).toMatchObject({ bank: null, head: null, contacts: [] });
      // чужая организация — по-прежнему 404
      expect((await card('owner2', 'org1')).status).toBe(404);
    });

    it('список никогда не содержит банк, руководителя и контакты — даже у системного администратора', async () => {
      for (const who of ['hq', 'owner1', 'reader1']) {
        const res = await as(who, 'get', '/franchise/organizations').expect(200);
        const items = (res.body as Paginated<FranchiseProfileView>).items;
        expect(items.length).toBeGreaterThan(0);
        for (const it of items) expect(it).toMatchObject({ bank: null, head: null, contacts: [] });
        expect(JSON.stringify(res.body)).not.toContain('KZ00TEST000000000001');
      }
    });
  });

  // ---------------------------------------------------------------- 4. логотип

  it('logoFileId принимает только файл-логотип своей организации', async () => {
    const patch = (who: string, logoFileId: string, org = 'org1') =>
      as(who, 'patch', `/franchise/organizations/${f[org]}`).send({ logoFileId });
    // изображение, но не логотип
    const img = await t.prisma.storedFile.create({
      data: {
        organizationId: f.org1!,
        storageKey: 'k/other.png',
        originalName: 'other.png',
        contentType: 'image/png',
        sizeBytes: 10,
        checksumSha256: 'a'.repeat(64),
        category: 'franchise-attachment',
        uploadedById: f.userowner1!,
      },
    });
    expect((await patch('owner1', img.id)).status).toBe(400);
    await as('owner1', 'post', `/franchise/organizations/${f.org1}/logo`)
      .attach('file', PNG, { filename: 'logo.png', contentType: 'image/png' })
      .expect(200);
    const logo = await t.prisma.storedFile.findFirstOrThrow({
      where: { organizationId: f.org1, category: 'franchise-logo' },
    });
    await patch('owner1', logo.id).expect(200);
    // логотип другой организации
    await as('owner2', 'post', `/franchise/organizations/${f.org2}/logo`)
      .attach('file', PNG, { filename: 'logo.png', contentType: 'image/png' })
      .expect(200);
    const foreign = await t.prisma.storedFile.findFirstOrThrow({
      where: { organizationId: f.org2, category: 'franchise-logo' },
    });
    expect((await patch('owner1', foreign.id)).status).toBe(400);
  });

  // ---------------------------------------------------------------- 5. гонки

  it('лимит 20 вложений не обходится параллельными загрузками', async () => {
    const results = await Promise.all(
      Array.from({ length: 26 }, (_, i) =>
        as('hq', 'post', `/franchise/organizations/${f.org1}/territory/files`).attach('file', PDF, {
          filename: `m${i}.pdf`,
          contentType: 'application/pdf',
        }),
      ),
    );
    expect(results.filter((r) => r.status === 201).length).toBe(20);
    expect(results.filter((r) => r.status === 400).length).toBe(6);
    expect(await t.prisma.franchiseAttachment.count({ where: { ownerId: f.org1 } })).toBe(20);
  });

  describe('назначения аудитов', () => {
    const dayIso = (n: number) =>
      new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Almaty' }).format(
        new Date(Date.now() + n * 86_400_000),
      );
    async function template() {
      const r = await as('hq', 'post', '/checklists/templates').send({
        title: 'Аудит',
        purpose: 'AUDIT',
        organizationId: null,
        sections: [
          { title: 'Зал', items: [{ title: 'Чистота', answerType: 'CHECKBOX', required: true }] },
        ],
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      await as('hq', 'post', `/checklists/templates/${r.body.id}/publish`).expect(200);
      return r.body.id as string;
    }

    it('параллельное создание одинакового назначения даёт одну запись', async () => {
      const tpl = await template();
      const body = { templateId: tpl, organizationId: f.org1, branchId: f.br1, dueOn: dayIso(5) };
      const rs = await Promise.all(
        Array.from({ length: 6 }, () => as('hq', 'post', '/audits/assignments').send(body)),
      );
      expect(rs.map((r) => r.status).every((s) => s === 201)).toBe(true);
      expect(new Set(rs.map((r) => (r.body as AuditAssignmentView).id)).size).toBe(1);
      expect(await t.prisma.checklistAssignment.count({ where: { templateId: tpl } })).toBe(1);
    });

    it('список: страницы на уровне БД, статусы и просрочка корректны, без дублей между страницами', async () => {
      const tpl = await template();
      for (let i = 1; i <= 5; i++)
        await as('hq', 'post', '/audits/assignments')
          .send({ templateId: tpl, organizationId: f.org1, dueOn: dayIso(i) })
          .expect(201);
      // просроченное назначение вставляется напрямую (API не принимает прошедший срок)
      await t.prisma.checklistAssignment.create({
        data: {
          templateId: tpl,
          targetType: 'ORGANIZATION',
          organizationId: f.org2!,
          dueOn: new Date(`${dayIso(-3)}T00:00:00Z`),
          createdById: f.userhq!,
        },
      });
      const p1 = (await as('hq', 'get', '/audits/assignments?page=1&pageSize=4').expect(200))
        .body as Paginated<AuditAssignmentView> & { overdueTotal: number };
      const p2 = (await as('hq', 'get', '/audits/assignments?page=2&pageSize=4').expect(200))
        .body as Paginated<AuditAssignmentView>;
      expect(p1.meta).toMatchObject({ total: 6, totalPages: 2 });
      expect(p1.items).toHaveLength(4);
      expect(p2.items).toHaveLength(2);
      expect(p1.overdueTotal).toBe(1);
      expect(new Set([...p1.items, ...p2.items].map((x) => x.id)).size).toBe(6);
      expect(p1.items[0]).toMatchObject({ overdue: true, status: 'PENDING' });
      const od = (await as('hq', 'get', '/audits/assignments?overdue=true').expect(200))
        .body as Paginated<AuditAssignmentView>;
      expect(od.items).toHaveLength(1);
      const own = (await as('owner1', 'get', '/audits/assignments').expect(200))
        .body as Paginated<AuditAssignmentView>;
      expect(own.meta.total).toBe(5);
    });
  });

  describe('акт передачи: идемпотентность по requestKey', () => {
    async function deliver(): Promise<string> {
      const items = (
        await as('hq', 'get', `/franchise/organizations/${f.org1}/fulfillment`).expect(200)
      ).body.items as Array<{ id: string }>;
      const d = await as(
        'hqmgr',
        'post',
        `/franchise/organizations/${f.org1}/fulfillment/deliveries`,
      )
        .send({
          itemId: items[0]!.id,
          quantity: '3',
          deliveredOn: '2027-01-15',
          senderName: 'Склад\nГО',
          recipientName: 'Администратор',
          basis: 'Накладная 1',
        })
        .expect(201);
      return (d.body as { id: string }).id;
    }
    const act = (ids: string[], requestKey?: string) =>
      as('hqmgr', 'post', `/franchise/organizations/${f.org1}/fulfillment/acts`).send({
        deliveryIds: ids,
        ...(requestKey ? { requestKey } : {}),
      });

    it('повтор и параллельные запросы с одним ключом дают один акт; другой набор — 409; без ключа — как раньше', async () => {
      const d1 = await deliver();
      const rs = await Promise.all(Array.from({ length: 4 }, () => act([d1], 'key-1')));
      for (const r of rs) expect([200, 201], JSON.stringify(r.body)).toContain(r.status);
      expect(new Set(rs.map((r) => (r.body as TransferActView).id)).size).toBe(1);
      expect(await t.prisma.franchiseTransferAct.count()).toBe(1);
      const again = await act([d1], 'key-1');
      expect((again.body as TransferActView).id).toBe((rs[0]!.body as TransferActView).id);
      expect(await t.prisma.franchiseTransferAct.count()).toBe(1);
      // тот же ключ, другой набор передач
      const d2 = await deliver();
      expect((await act([d1, d2], 'key-1')).status).toBe(409);
      // без ключа — каждый вызов создаёт новый акт (контракт не менялся)
      await act([d1]).expect(201);
      await act([d1]).expect(201);
      expect(await t.prisma.franchiseTransferAct.count()).toBe(3);
    });
  });

  // ---------------------------------------------------------------- 6. выдача доступа под блокировкой роли

  it('выдача доступа перечитывает состав роли под блокировкой редактора ролей', async () => {
    // роль «coach» сейчас содержит только то, что есть у владельца; расширяем её разрешением, которого у него нет
    const role = await t.prisma.role.findUniqueOrThrow({ where: { code: 'coach' } });
    const base = await t.prisma.permission.findUniqueOrThrow({ where: { code: P.FRANCHISE_READ } });
    await t.prisma.rolePermission.create({ data: { roleId: role.id, permissionId: base.id } });
    await addUser('target', {
      role: 'network_manager',
      scopeType: 'ORGANIZATION',
      organizationId: f.org1!,
    });
    await t.prisma.employee.create({
      data: {
        organizationId: f.org1!,
        lastName: 'Целевой',
        firstName: 'Тест',
        searchName: 'целевой тест',
        hiredOn: new Date('2026-01-01T00:00:00Z'),
        userId: f.usertarget!,
      },
    });
    const extra = await t.prisma.permission.findUniqueOrThrow({
      where: { code: P.ROYALTY_ADJUST },
    });
    const body = {
      userId: f.usertarget,
      roleCode: 'coach',
      scopeType: 'ORGANIZATION',
      organizationId: f.org1,
    };
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const lockedP = new Promise<void>((r) => (locked = r));
    const editor = t.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`role_editor:${role.id}`}))`;
        locked();
        await held;
        await tx.rolePermission.create({ data: { roleId: role.id, permissionId: extra.id } });
      },
      { timeout: 20_000 },
    );
    await lockedP;
    // запрос стартует, пока роль «редактируется»: предварительная проверка пройдёт, итоговая — нет
    const pending = as('owner1', 'post', '/access-assignments').send(body);
    const settled = pending.then((r) => r);
    await new Promise((r) => setTimeout(r, 600));
    release();
    await editor;
    const res = await settled;
    expect(res.status, JSON.stringify(res.body)).toBe(403);
    expect(await t.prisma.accessAssignment.count({ where: { roleId: role.id } })).toBe(0);
  });

  // ---------------------------------------------------------------- 9. журнал обращений внешнего API

  it('внешний API: обращения ключа пишутся в журнал без тел ответов и ПДн', async () => {
    const issued = (
      await as('owner1', 'post', '/integrations/api-clients')
        .send({ organizationId: f.org1, name: 'crm', scopes: ['children.read'] })
        .expect(201)
    ).body as ApiClientIssued;
    await t.prisma.child.create({
      data: {
        organizationId: f.org1!,
        lastName: 'Фамилия',
        firstName: 'Тест',
        searchName: 'фамилия тест',
        birthDate: new Date('2018-05-05T00:00:00Z'),
        status: 'ACTIVE',
        iinEncrypted: 'x',
        iinHash: 'h'.padEnd(64, 'a'),
        iinKeyVersion: 1,
      },
    });
    await http()
      .get(`${api}/external/children`)
      .set('Authorization', `Bearer ${issued.token}`)
      .expect(200);
    await new Promise((r) => setTimeout(r, 300));
    const rows = await t.prisma.auditLog.findMany({ where: { action: 'external_api.read' } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ entityType: 'ApiClient', organizationId: f.org1 });
    const diff = JSON.stringify(rows[0]!.diff);
    expect(diff).toContain('/external/children');
    expect(diff).not.toContain('/external/api/'); // префикс не удваивается
    expect(diff).not.toContain('Фамилия');
    // неуспешная аутентификация не пишется
    await http().get(`${api}/external/children`).set('Authorization', 'Bearer garbage').expect(401);
    expect(await t.prisma.auditLog.count({ where: { action: 'external_api.read' } })).toBe(1);
  });
});
