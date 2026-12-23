import { PERMISSIONS, type PermissionCode } from '@izumrud/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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

/** Исполнение пакета «положено / передано / получено», акты (ТЗ 2.5.17; ADR-069). Реальная PostgreSQL *_test. */
const P = PERMISSIONS;
const api = '/api/v1';

const FR_ADMIN: PermissionCode[] = [
  P.FRANCHISE_READ,
  P.FRANCHISE_LAUNCH_READ,
  P.FRANCHISE_LAUNCH_MANAGE,
  P.FRANCHISE_FULFILLMENT_READ,
  P.FRANCHISE_FULFILLMENT_CONFIRM,
  P.TASKS_READ,
  P.TASKS_PROCESS,
];
const BRANCH_STAFF: PermissionCode[] = [P.TASKS_READ];
const NO_ACCESS: PermissionCode[] = [P.BRANCHES_READ];

describe('Исполнение пакета (integration, PostgreSQL)', () => {
  let t: TestApp;
  const storage = new FakeStorage();
  const tokens: Record<string, string> = {};
  const f: Record<string, string> = {};
  const http = () => request(t.app.getHttpServer());
  const as = (who: string, m: 'get' | 'post' | 'patch' | 'put', url: string) =>
    http()[m](`${api}${url}`).set('Authorization', `Bearer ${tokens[who]}`);

  beforeAll(async () => {
    t = await createTestApp({ storage });
  });
  afterAll(async () => {
    await t.close();
  });

  async function addUser(key: string, p: Omit<Parameters<typeof createUser>[1], 'email'>) {
    const email = `${key.toLowerCase()}@test.local`;
    const u = await createUser(t.prisma, { ...p, email });
    f[`user${key}`] = u.id;
    tokens[key] = (await login(t.app, email)).accessToken;
  }

  async function addFranchise(k: string, bin: string) {
    const org = await createFranchiseOrganization(t.prisma, {
      data: { name: `Франчайзи ${k}`, type: 'FRANCHISE' },
    });
    f[`org${k}`] = org.id;
    f[`br${k}`] = (
      await t.prisma.branch.create({
        data: { organizationId: org.id, name: `Филиал ${k}`, city: 'Астана' },
      })
    ).id;
    await addUser(`fr${k}`, {
      role: 'administrator',
      scopeType: 'ORGANIZATION',
      organizationId: org.id,
    });
    await addUser(`staff${k}`, {
      role: 'branch_manager',
      scopeType: 'BRANCH',
      organizationId: org.id,
      branchId: f[`br${k}`]!,
    });
    await t.prisma.franchiseProfile.create({
      data: {
        organizationId: org.id,
        legalForm: 'TOO',
        legalName: `ТОО ${k}`,
        bin,
        responsibleAdminUserId: f[`userfr${k}`]!,
        createdAt: new Date('2026-10-10T00:00:00Z'),
      },
    });
  }

  beforeEach(async () => {
    storage.objects.clear();
    await resetDatabase(t.prisma);
    await seedCatalog(t.prisma, {
      administrator: FR_ADMIN,
      branch_manager: BRANCH_STAFF,
      coach: NO_ACCESS,
    });
    await t.prisma.organization.create({ data: { name: 'ГО', type: 'OWN' } });
    await addUser('hq', { role: 'system_admin' });
    await addUser('none', { role: 'coach', scopeType: 'NETWORK' });
    await addFranchise('1', '990101000001');
    await addFranchise('2', '990101000002');
  });

  const ITEMS = [
    {
      kind: 'MATERIAL',
      name: 'Спортивные маты',
      unit: 'шт.',
      quantity: '10',
      dueOffsetDays: 30,
      responsible: 'Менеджер снабжения',
    },
    { kind: 'DIGITAL_ACCESS', name: 'Доступ к CRM', unit: 'шт.', quantity: '1' },
    { kind: 'EQUIPMENT', name: 'Брусья', unit: 'компл.', quantity: '2.5' },
    { kind: 'SERVICE', name: 'Обучение персонала', unit: 'услуга', quantity: '1' },
  ];

  /** Версия пакета с позициями создаётся через API и назначается организациям. */
  async function setupPackage(orgs: string[] = ['org1']) {
    const pkg = await as('hq', 'post', '/franchise/packages').send({
      code: 'standard',
      name: 'Стандарт',
    });
    expect(pkg.status).toBe(201);
    const v = await as('hq', 'post', `/franchise/packages/${pkg.body.id}/versions`).send({
      features: [],
      royaltyModel: 'NONE',
      items: ITEMS,
    });
    expect(v.status).toBe(201);
    f.version = v.body.id;
    for (const o of orgs) {
      const r = await as('hq', 'put', `/franchise/organizations/${f[o]}/package`).send({
        packageVersionId: v.body.id,
      });
      expect(r.status).toBe(200);
    }
    const items = await as('hq', 'get', `/franchise/package-versions/${v.body.id}/items`);
    for (const it of items.body as Array<{ id: string; name: string }>)
      f[`item:${it.name}`] = it.id;
    return v.body.id as string;
  }
  const itemId = (name: string) => f[`item:${name}`]!;
  const MATS = 'Спортивные маты';
  const base = (org = 'org1') => `/franchise/organizations/${f[org]}/fulfillment`;
  async function deliver(
    qty: string,
    name = MATS,
    extra: Record<string, unknown> = {},
    who = 'hq',
    org = 'org1',
  ) {
    return as(who, 'post', `${base(org)}/deliveries`).send({
      itemId: itemId(name),
      quantity: qty,
      deliveredOn: '2027-01-15',
      senderName: 'Склад ГО',
      recipientName: 'Администратор франчайзи',
      basis: 'Накладная 1',
      ...extra,
    });
  }
  async function row(name: string, org = 'org1') {
    const r = await as('hq', 'get', base(org));
    return (r.body.items as Array<Record<string, string>>).find((i) => i.name === name)!;
  }

  describe('Позиции пакета', () => {
    it('позиции входят в версию, неизменяемы; валидация количества', async () => {
      const versionId = await setupPackage();
      const items = await as('hq', 'get', `/franchise/package-versions/${versionId}/items`);
      expect(
        items.body.map((i: { name: string; quantity: string }) => [i.name, i.quantity]),
      ).toEqual([
        [MATS, '10.000'],
        ['Доступ к CRM', '1.000'],
        ['Брусья', '2.500'],
        ['Обучение персонала', '1.000'],
      ]);
      await expect(
        t.prisma.franchisePackageItem.update({
          where: { id: itemId(MATS) },
          data: { quantity: 99 },
        }),
      ).rejects.toThrow();
      await expect(
        t.prisma.franchisePackageItem.delete({ where: { id: itemId(MATS) } }),
      ).rejects.toThrow();
      // Добавить позицию в уже созданную версию нельзя (версия неизменяема).
      await expect(
        t.prisma.franchisePackageItem.create({
          data: {
            packageVersionId: versionId,
            position: 9,
            kind: 'MATERIAL',
            name: 'Поздняя',
            unit: 'шт.',
            quantity: 1,
          },
        }),
      ).rejects.toThrow();
      const pkg = await t.prisma.franchisePackage.findFirstOrThrow();
      const bad = await as('hq', 'post', `/franchise/packages/${pkg.id}/versions`).send({
        features: [],
        royaltyModel: 'NONE',
        items: [{ kind: 'MATERIAL', name: 'X', unit: 'шт.', quantity: '0' }],
      });
      expect(bad.status).toBe(400);
      expect(await t.prisma.franchisePackageVersion.count({ where: { packageId: pkg.id } })).toBe(
        1,
      );
      // Список позиций — только область «Сеть».
      expect(
        (await as('fr1', 'get', `/franchise/package-versions/${versionId}/items`)).status,
      ).toBe(403);
    });
  });

  describe('Положено / передано / получено / остаток', () => {
    it('частичные передачи и подтверждение получателем; изоляция организаций', async () => {
      await setupPackage();
      const s0 = await row(MATS);
      expect(s0).toMatchObject({
        entitled: '10.000',
        delivered: '0.000',
        received: '0.000',
        remaining: '10.000',
      });
      expect(s0.dueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      const d1 = await deliver('4');
      expect(d1.status).toBe(201);
      expect(d1.body).toMatchObject({ quantity: '4.000', confirmed: false, voided: false });
      await deliver('3');
      expect(await row(MATS)).toMatchObject({
        delivered: '7.000',
        received: '0.000',
        remaining: '10.000',
      });
      // Подтверждает получатель (франчайзи), а не тот, кто внёс передачу.
      expect(
        (await as('hq', 'post', `/franchise/fulfillment/deliveries/${d1.body.id}/confirm`).send({}))
          .status,
      ).toBe(409);
      expect(
        (
          await as('fr2', 'post', `/franchise/fulfillment/deliveries/${d1.body.id}/confirm`).send(
            {},
          )
        ).status,
      ).toBe(404);
      expect(
        (
          await as(
            'staff1',
            'post',
            `/franchise/fulfillment/deliveries/${d1.body.id}/confirm`,
          ).send({})
        ).status,
      ).toBe(403);
      const ok = await as(
        'fr1',
        'post',
        `/franchise/fulfillment/deliveries/${d1.body.id}/confirm`,
      ).send({ comment: 'Принято' });
      expect(ok.status).toBe(200);
      expect(ok.body).toMatchObject({ confirmed: true, confirmationComment: 'Принято' });
      expect(
        (
          await as('fr1', 'post', `/franchise/fulfillment/deliveries/${d1.body.id}/confirm`).send(
            {},
          )
        ).status,
      ).toBe(200);
      expect(await t.prisma.franchiseDeliveryConfirmation.count()).toBe(1);
      expect(await row(MATS)).toMatchObject({
        delivered: '7.000',
        received: '4.000',
        remaining: '6.000',
      });
      // Франчайзи видит своё исполнение, но не регистрирует передачи; чужая организация закрыта.
      expect((await as('fr1', 'get', base())).status).toBe(200);
      expect((await deliver('1', MATS, {}, 'fr1')).status).toBe(403);
      expect((await as('fr2', 'get', base())).status).toBe(404);
      expect((await as('fr2', 'get', `${base()}/deliveries`)).status).toBe(404);
      expect((await as('fr2', 'get', `${base()}/changes`)).status).toBe(404);
      expect((await as('none', 'get', base())).status).toBe(403);
      // Позиция, не назначенная организации, не передаётся.
      expect((await deliver('1', MATS, {}, 'hq', 'org2')).status).toBe(404);
      const list = await as('fr1', 'get', `${base()}/deliveries`);
      expect(list.body.items).toHaveLength(2);
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'franchise.fulfillment.receipt_confirmed' },
        }),
      ).toBe(1);
    });

    it('сверх положенного нельзя, пока не зарегистрировано изменение пакета (API и БД)', async () => {
      await setupPackage();
      expect((await deliver('11')).status).toBe(409);
      expect((await deliver('6')).status).toBe(201);
      const over = await deliver('5');
      expect(over.status).toBe(409);
      expect(over.body.message).toContain('осталось передать 4.000');
      // Защита на уровне БД.
      await expect(
        t.prisma.franchiseDelivery.create({
          data: {
            organizationId: f.org1!,
            itemId: itemId(MATS),
            quantity: 5,
            deliveredOn: new Date('2027-01-15'),
            senderName: 'a',
            recipientName: 'b',
            basis: 'c',
          },
        }),
      ).rejects.toThrow();
      // Изменение пакета (+2) открывает лимит; история сохраняется; меньше переданного — нельзя.
      const change = await as('hq', 'post', `${base()}/changes`).send({
        itemId: itemId(MATS),
        delta: '2',
        reason: 'Допсоглашение',
      });
      expect(change.status).toBe(201);
      expect(change.body).toHaveLength(1);
      expect((await deliver('6')).status).toBe(201);
      expect(await row(MATS)).toMatchObject({ entitled: '12.000', delivered: '12.000' });
      expect(
        (
          await as('hq', 'post', `${base()}/changes`).send({
            itemId: itemId(MATS),
            delta: '-1',
            reason: 'Ошибка',
          })
        ).status,
      ).toBe(409);
      expect(
        (
          await as('hq', 'post', `${base()}/changes`).send({
            itemId: itemId(MATS),
            delta: '0',
            reason: 'x',
          })
        ).status,
      ).toBe(400);
      expect(
        (await as('hq', 'post', `${base()}/changes`).send({ itemId: itemId(MATS), delta: '1' }))
          .status,
      ).toBe(400);
      expect(
        (
          await as('fr1', 'post', `${base()}/changes`).send({
            itemId: itemId(MATS),
            delta: '1',
            reason: 'r',
          })
        ).status,
      ).toBe(403);
      await expect(t.prisma.franchiseEntitlementChange.deleteMany()).rejects.toThrow();
      await expect(t.prisma.franchiseDelivery.deleteMany()).rejects.toThrow();
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'franchise.fulfillment.entitlement_changed' },
        }),
      ).toBe(1);
    });

    it('конкурентные передачи не превышают положенное', async () => {
      await setupPackage();
      const res = await Promise.all(
        Array.from({ length: 8 }, (_, i) => deliver('3', MATS, { requestKey: `k${i}` })),
      );
      const created = res.filter((r) => r.status === 201).length;
      expect(created).toBe(3);
      expect(res.filter((r) => r.status === 409)).toHaveLength(5);
      const sum = await t.prisma.franchiseDelivery.aggregate({ _sum: { quantity: true } });
      expect(sum._sum.quantity?.toString()).toBe('9');
      expect((await row(MATS)).remaining).toBe('10.000');
    });

    it('идемпотентность по ключу запроса', async () => {
      await setupPackage();
      const a = await deliver('2', MATS, { requestKey: 'same' });
      const b = await deliver('2', MATS, { requestKey: 'same' });
      expect([a.status, b.status]).toEqual([201, 201]);
      expect(b.body.id).toBe(a.body.id);
      expect(await t.prisma.franchiseDelivery.count()).toBe(1);
      expect((await deliver('3', MATS, { requestKey: 'same' })).status).toBe(409);
    });

    it('цифровой доступ: получено = подтверждённая активация', async () => {
      await setupPackage();
      const d = await deliver('1', 'Доступ к CRM');
      expect(d.status).toBe(201);
      const no = await as(
        'fr1',
        'post',
        `/franchise/fulfillment/deliveries/${d.body.id}/confirm`,
      ).send({});
      expect(no.status).toBe(400);
      expect(await row('Доступ к CRM')).toMatchObject({
        delivered: '1.000',
        received: '0.000',
        remaining: '1.000',
      });
      const yes = await as(
        'fr1',
        'post',
        `/franchise/fulfillment/deliveries/${d.body.id}/confirm`,
      ).send({ activationConfirmed: true });
      expect(yes.status).toBe(200);
      expect(await row('Доступ к CRM')).toMatchObject({ received: '1.000', remaining: '0.000' });
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'franchise.fulfillment.activation_confirmed' },
        }),
      ).toBe(1);
      // Подтверждённую передачу аннулировать нельзя.
      expect(
        (
          await as('hq', 'post', `/franchise/fulfillment/deliveries/${d.body.id}/void`).send({
            reason: 'ошибка',
          })
        ).status,
      ).toBe(409);
      await expect(
        t.prisma.franchiseDeliveryVoid.create({ data: { deliveryId: d.body.id, reason: 'x' } }),
      ).rejects.toThrow();
    });

    it('аннулирование неподтверждённой передачи освобождает остаток; подтверждение и аннулирование взаимоисключающи', async () => {
      await setupPackage();
      const d = await deliver('10');
      expect((await deliver('1')).status).toBe(409);
      expect(
        (await as('hq', 'post', `/franchise/fulfillment/deliveries/${d.body.id}/void`).send({}))
          .status,
      ).toBe(400);
      const v = await as('hq', 'post', `/franchise/fulfillment/deliveries/${d.body.id}/void`).send({
        reason: 'Ошибочно внесено',
      });
      expect(v.body).toMatchObject({ voided: true, voidReason: 'Ошибочно внесено' });
      expect(
        (
          await as('hq', 'post', `/franchise/fulfillment/deliveries/${d.body.id}/void`).send({
            reason: 'ещё',
          })
        ).status,
      ).toBe(200);
      expect(await t.prisma.franchiseDeliveryVoid.count()).toBe(1);
      expect(
        (await as('fr1', 'post', `/franchise/fulfillment/deliveries/${d.body.id}/confirm`).send({}))
          .status,
      ).toBe(409);
      expect((await row(MATS)).delivered).toBe('0.000');
      expect((await deliver('10')).status).toBe(201);
      // Гонка подтверждения и аннулирования: побеждает ровно одно действие.
      const d2 = await deliver('0.5', 'Брусья');
      const [c, x] = await Promise.all([
        as('fr1', 'post', `/franchise/fulfillment/deliveries/${d2.body.id}/confirm`).send({}),
        as('hq', 'post', `/franchise/fulfillment/deliveries/${d2.body.id}/void`).send({
          reason: 'гонка',
        }),
      ]);
      const confirmations = await t.prisma.franchiseDeliveryConfirmation.count({
        where: { deliveryId: d2.body.id },
      });
      const voids = await t.prisma.franchiseDeliveryVoid.count({
        where: { deliveryId: d2.body.id },
      });
      expect(confirmations + voids).toBe(1);
      expect([c.status, x.status].filter((s) => s === 409 || s === 200)).toHaveLength(2);
    });

    it('ограниченный режим блокирует регистрацию новой передачи', async () => {
      await setupPackage();
      const type = await t.prisma.franchiseReportType.create({
        data: { name: 'Отчёт', periodicity: 'MONTHLY', dueDay: 5, mandatory: true, minFiles: 1 },
      });
      await t.prisma.franchiseReport.create({
        data: {
          organizationId: f.org1!,
          typeId: type.id,
          periodStart: new Date('2026-11-01T00:00:00Z'),
          periodEnd: new Date('2026-11-30T00:00:00Z'),
          mandatory: true,
          minFiles: 1,
          dueAt: new Date(Date.now() - 3_600_000),
          deadlineSetAt: new Date(Date.now() - 864_000_000),
        },
      });
      const r = await deliver('1');
      expect(r.status).toBe(409);
      expect(r.body.code).toBe('FRANCHISE_RESTRICTED');
      expect(await t.prisma.franchiseDelivery.count()).toBe(0);
    });
  });

  describe('Акты передачи', () => {
    it('акт формируется, хранится приватно, выгрузка изолирована, акт неизменяем', async () => {
      await setupPackage(['org1', 'org2']);
      const d1 = await deliver('2');
      const d2 = await deliver('1', 'Брусья');
      const foreign = await deliver('1', MATS, {}, 'hq', 'org2');
      expect(
        (await as('fr1', 'post', `${base()}/acts`).send({ deliveryIds: [d1.body.id] })).status,
      ).toBe(403);
      // Передача другой организации в акт не включается; неизвестная — то же.
      expect(
        (
          await as('hq', 'post', `${base()}/acts`).send({
            deliveryIds: [d1.body.id, foreign.body.id],
          })
        ).status,
      ).toBe(404);
      expect((await as('hq', 'post', `${base()}/acts`).send({ deliveryIds: [] })).status).toBe(400);
      const act = await as('hq', 'post', `${base()}/acts`).send({
        deliveryIds: [d1.body.id, d2.body.id],
      });
      expect(act.status).toBe(201);
      expect(act.body.number).toMatch(/^PA-\d{6}$/);
      expect(act.body.deliveryIds.sort()).toEqual([d1.body.id, d2.body.id].sort());
      const stored = await t.prisma.storedFile.findFirstOrThrow({
        where: { category: 'franchise-transfer-act' },
      });
      expect(stored).toMatchObject({ organizationId: f.org1, contentType: 'application/pdf' });
      expect(storage.objects.has(stored.storageKey)).toBe(true);
      expect(stored.storageKey).not.toContain(act.body.number);
      const dl = await as('fr1', 'get', `/franchise/fulfillment/acts/${act.body.id}/download`)
        .buffer(true)
        .parse((res, cb) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        });
      expect(dl.status).toBe(200);
      expect(dl.headers['content-type']).toContain('application/pdf');
      expect(dl.headers['cache-control']).toContain('no-store');
      expect((dl.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
      expect(
        (await as('fr2', 'get', `/franchise/fulfillment/acts/${act.body.id}/download`)).status,
      ).toBe(404);
      expect((await as('fr2', 'get', `${base()}/acts`)).status).toBe(404);
      expect((await as('fr1', 'get', `${base()}/acts`)).body).toHaveLength(1);
      expect((await as('fr2', 'get', `${base('org2')}/acts`)).body).toHaveLength(0);
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'franchise.fulfillment.act_downloaded' },
        }),
      ).toBe(1);
      expect(
        await t.prisma.auditLog.count({ where: { action: 'franchise.fulfillment.act_generated' } }),
      ).toBe(1);
      await expect(
        t.prisma.franchiseTransferAct.update({
          where: { id: act.body.id },
          data: { number: 'PA-999999' },
        }),
      ).rejects.toThrow();
      // Аннулированные передачи в акт не включаются.
      const d3 = await deliver('1', 'Обучение персонала');
      await as('hq', 'post', `/franchise/fulfillment/deliveries/${d3.body.id}/void`).send({
        reason: 'ошибка',
      });
      expect(
        (await as('hq', 'post', `${base()}/acts`).send({ deliveryIds: [d3.body.id] })).status,
      ).toBe(409);
    });
  });
});
