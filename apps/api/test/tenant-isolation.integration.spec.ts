import { PERMISSIONS } from '@izumrud/shared';
import request from 'supertest';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  FakeStorage,
  createTestApp,
  createUser,
  grantFranchisePackage,
  login,
  resetDatabase,
  seedCatalog,
  type TestApp,
} from './support/test-app.js';

/**
 * Изоляция организаций (этап 7, пакет B; findings C1–C8): пользователь организации X не видит и не
 * меняет данные организации Y; пользователь области «Сеть» (ГО) работает как раньше.
 * Реальная PostgreSQL (*_test), синтетические данные.
 */
const P = PERMISSIONS;
const api = '/api/v1';

describe('Изоляция организаций (integration)', () => {
  let t: TestApp;
  const storage = new FakeStorage();
  const tokens: Record<string, string> = {};
  const f: Record<string, string> = {};
  const http = () => request(t.app.getHttpServer());
  const get = (who: string, url: string) =>
    http().get(`${api}${url}`).set('Authorization', `Bearer ${tokens[who]}`);

  beforeAll(async () => {
    t = await createTestApp({ storage });
  });
  afterAll(async () => {
    await t.close();
  });

  async function addOrganization(name: string, type: 'OWN' | 'FRANCHISE', key: string) {
    const org = await t.prisma.organization.create({ data: { name, type } });
    if (type === 'FRANCHISE') await grantFranchisePackage(t.prisma, org.id);
    const branch = await t.prisma.branch.create({
      data: {
        organizationId: org.id,
        name: `Филиал ${key}`,
        city: 'Алматы',
        timeZone: 'Asia/Almaty',
      },
    });
    f[`org${key}`] = org.id;
    f[`br${key}`] = branch.id;
    return { org, branch };
  }

  async function addUser(key: string, params: Omit<Parameters<typeof createUser>[1], 'email'>) {
    await createUser(t.prisma, { ...params, email: `${key.toLowerCase()}@test.local` });
    tokens[key] = (await login(t.app, `${key.toLowerCase()}@test.local`)).accessToken;
  }

  /** Франчайзи (организация B) + её администратор. */
  async function addFranchise() {
    // Франчайзи создаётся ПЕРВОЙ по порядку вставки в unordered-выборках не гарантируется — проверяем явно.
    await addOrganization('Франчайзи B', 'FRANCHISE', 'B');
    await addUser('admB', {
      role: 'administrator',
      scopeType: 'ORGANIZATION',
      organizationId: f.orgB!,
    });
  }

  beforeEach(async () => {
    storage.objects.clear();
    await resetDatabase(t.prisma);
    const all = [
      P.FINANCE_READ,
      P.CHILDREN_READ,
      P.FINANCE_REPORTS_READ,
      P.DOCUMENTS_GENERATE,
      P.TASKS_READ,
      P.TARIFFS_READ,
      P.EMPLOYEES_READ,
      P.PAYROLL_ATTRIBUTION_READ,
      P.CLIENT_WORK_ANALYTICS_READ,
    ];
    await seedCatalog(t.prisma, { administrator: all, branch_manager: all });
    await addOrganization('Сеть A', 'OWN', 'A');
    await t.prisma.branch
      .create({
        data: {
          organizationId: f.orgA!,
          name: 'Второй A',
          city: 'Алматы',
          timeZone: 'Asia/Almaty',
        },
      })
      .then((b) => (f.brA2 = b.id));
    await addUser('hq', { role: 'system_admin' });
    await addUser('admA', {
      role: 'administrator',
      scopeType: 'ORGANIZATION',
      organizationId: f.orgA!,
    });
    await addUser('mgrA1', {
      role: 'branch_manager',
      scopeType: 'BRANCH',
      organizationId: f.orgA!,
      branchId: f.brA!,
    });
  });

  const mkMethod = (organizationId: string, name: string) =>
    t.prisma.paymentMethod.create({
      data: { organizationId, name, channel: `Получатель ${name}` },
    });
  const mkTemplate = (organizationId: string | null, name: string) =>
    t.prisma.documentTemplate.create({
      data: {
        organizationId,
        type: 'MEMO',
        name,
        versions: { create: { version: 1, content: 'Текст' } },
      },
    });

  describe('C1 — отчёт «По способам оплаты»', () => {
    it('пользователь организации видит только способы своей организации; ГО — все', async () => {
      await addFranchise();
      await mkMethod(f.orgA!, 'Касса A');
      await mkMethod(f.orgB!, 'Касса B');
      const names = async (who: string, extra = '') => {
        const res = await get(who, `/finance/reports/payment-methods?${extra}`).expect(200);
        return (res.body as { rows: { method: string }[] }).rows.map((r) => r.method);
      };
      expect(await names('admB')).toEqual(['Касса B']);
      expect(await names('admA')).toEqual(['Касса A']);
      expect(await names('mgrA1')).toEqual(['Касса A']);
      expect((await names('hq')).sort()).toEqual(['Касса A', 'Касса B']);
      // явный чужой organizationId не раскрывает справочник
      expect(await names('admB', `organizationId=${f.orgA}`)).toEqual([]);
    });
  });

  describe('C2 — шаблоны документов', () => {
    it('шаблоны чужой организации не возвращаются списком и по id; сетевые видны', async () => {
      await addFranchise();
      const tA = await mkTemplate(f.orgA!, 'Шаблон A');
      const tB = await mkTemplate(f.orgB!, 'Шаблон B');
      const tN = await mkTemplate(null, 'Сетевой');
      const list = async (who: string) =>
        ((await get(who, '/document-templates').expect(200)).body as { name: string }[])
          .map((x) => x.name)
          .sort();
      expect(await list('admB')).toEqual(['Сетевой', 'Шаблон B']);
      expect(await list('admA')).toEqual(['Сетевой', 'Шаблон A']);
      expect(await list('hq')).toEqual(['Сетевой', 'Шаблон A', 'Шаблон B']);
      await get('admB', `/document-templates/${tA.id}`).expect(404);
      await get('admB', `/document-templates/${tB.id}`).expect(200);
      await get('admB', `/document-templates/${tN.id}`).expect(200);
      await get('hq', `/document-templates/${tA.id}`).expect(200);
    });

    it('предпросмотр с шаблоном другой организации отклоняется', async () => {
      await addFranchise();
      const tA = await mkTemplate(f.orgA!, 'Шаблон A');
      const child = await t.prisma.child.create({
        data: {
          organizationId: f.orgB!,
          lastName: 'Тестов',
          firstName: 'Тест',
          searchName: 'тестов тест',
          birthDate: new Date('2018-05-05T00:00:00Z'),
          status: 'ACTIVE',
        },
      });
      await t.prisma.childBranch.create({
        data: { childId: child.id, branchId: f.brB!, organizationId: f.orgB! },
      });
      const res = await http()
        .post(`${api}/documents/preview`)
        .set('Authorization', `Bearer ${tokens.admB}`)
        .send({ templateId: tA.id, childId: child.id });
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
    });
  });

  describe('C3 — печать сетевого шаблона', () => {
    it('файл сохраняется в организацию ГО (OWN), а не в «первую» организацию', async () => {
      // Франчайзи создан раньше OWN-организации по порядку, но ГО — это OWN.
      await resetDatabase(t.prisma);
      await seedCatalog(t.prisma, {});
      await addOrganization('Франчайзи B', 'FRANCHISE', 'B');
      await addOrganization('Сеть A', 'OWN', 'A');
      await addUser('hq', { role: 'system_admin' });
      const tN = await mkTemplate(null, 'Сетевой');
      const png = await sharp({
        create: { width: 64, height: 64, channels: 3, background: '#2a8a5a' },
      })
        .png()
        .toBuffer();
      await http()
        .post(`${api}/document-templates/${tN.id}/stamp`)
        .set('Authorization', `Bearer ${tokens.hq}`)
        .attach('file', png, { filename: 'stamp.png', contentType: 'image/png' })
        .expect((r) => {
          if (r.status >= 300) throw new Error(`${r.status} ${JSON.stringify(r.body)}`);
        });
      const file = await t.prisma.storedFile.findFirstOrThrow({
        where: { category: 'template-stamp' },
      });
      expect(file.organizationId).toBe(f.orgA);
      expect(file.storageKey).toContain(`org/${f.orgA}/`);
    });
  });

  describe('C4 — рабочий календарь организации', () => {
    it('читается только в своей области; чужая организация — 404, без права — 403', async () => {
      await addFranchise();
      await t.prisma.workCalendarDay.create({
        data: {
          organizationId: f.orgA!,
          date: new Date('2026-03-08T00:00:00Z'),
          isWorkingDay: false,
        },
      });
      await get('admB', `/organizations/${f.orgA}/work-calendar`).expect(404);
      await get('admB', `/organizations/${f.orgB}/work-calendar`).expect(200);
      const own = await get('admA', `/organizations/${f.orgA}/work-calendar`).expect(200);
      expect(own.body).toHaveLength(1);
      await get('mgrA1', `/organizations/${f.orgA}/work-calendar`).expect(200);
      await get('hq', `/organizations/${f.orgA}/work-calendar`).expect(200);
      await get('hq', `/organizations/${f.orgB}/work-calendar`).expect(200);
      // без права tasks.read
      await addUser('noperm', {
        role: 'coach',
        scopeType: 'ORGANIZATION',
        organizationId: f.orgA!,
      });
      await get('noperm', `/organizations/${f.orgA}/work-calendar`).expect(403);
    });

    it('календарь франчайзи меняет только область «Сеть» (сроки отчётности ТЗ 2.5.18)', async () => {
      // Даём роли administrator право tasks.configure: и собственная организация, и франчайзи его получают.
      const role = await t.prisma.role.findUniqueOrThrow({ where: { code: 'administrator' } });
      const perm = await t.prisma.permission.findUniqueOrThrow({
        where: { code: P.TASKS_CONFIGURE },
      });
      await t.prisma.rolePermission.create({ data: { roleId: role.id, permissionId: perm.id } });
      await addFranchise();
      tokens.admA = (await login(t.app, 'adma@test.local')).accessToken;
      const put = (who: string, orgId: string) =>
        http()
          .put(`${api}/organizations/${orgId}/work-calendar`)
          .set('Authorization', `Bearer ${tokens[who]}`)
          .send({ date: '2027-01-05', isWorkingDay: false });

      await put('admB', f.orgB!).expect(403);
      expect(await t.prisma.workCalendarDay.count({ where: { organizationId: f.orgB! } })).toBe(0);
      await put('admA', f.orgA!).expect(200);
      await put('hq', f.orgB!).expect(200);
      expect(await t.prisma.workCalendarDay.count({ where: { organizationId: f.orgB! } })).toBe(1);
    });
  });

  describe('C6 — история массового перерасчёта', () => {
    async function mkTariffWithHistory() {
      const tariff = await t.prisma.tariff.create({ data: { name: 'Сетевой', category: 'GROUP' } });
      const pv = await t.prisma.tariffPriceVersion.create({
        data: {
          tariffId: tariff.id,
          amount: '10000.00',
          effectiveFrom: new Date('2026-03-01T00:00:00Z'),
          scope: 'NETWORK',
        },
      });
      await t.prisma.tariffMassRecalculation.create({
        data: {
          tariffId: tariff.id,
          priceVersionId: pv.id,
          effectiveFrom: new Date('2026-03-01T00:00:00Z'),
          reason: 'Тест',
          services: 5,
          children: 4,
          details: [],
          requestKey: 'iso-test-1',
        },
      });
      return tariff;
    }

    it('пока организация одна — поведение прежнее (организация видит историю)', async () => {
      const tariff = await mkTariffWithHistory();
      const res = await get('admA', `/tariffs/${tariff.id}/mass-recalc`).expect(200);
      expect(res.body).toHaveLength(1);
    });

    it('при наличии чужой организации история доступна только области «Сеть»', async () => {
      const tariff = await mkTariffWithHistory();
      await addFranchise();
      await get('admA', `/tariffs/${tariff.id}/mass-recalc`).expect(403);
      await get('admB', `/tariffs/${tariff.id}/mass-recalc`).expect(403);
      const hq = await get('hq', `/tariffs/${tariff.id}/mass-recalc`).expect(200);
      expect(hq.body).toHaveLength(1);
    });
  });

  describe('C7 — счётчики сводки финансов', () => {
    it('пользователь филиала видит возвраты только своего филиала; организация и ГО — все своей области', async () => {
      await addFranchise();
      const mk = async (organizationId: string, branchId: string) => {
        const child = await t.prisma.child.create({
          data: {
            organizationId,
            lastName: 'Тестов',
            firstName: 'Тест',
            searchName: 'тестов тест',
            birthDate: new Date('2018-05-05T00:00:00Z'),
            status: 'ACTIVE',
          },
        });
        await t.prisma.childBranch.create({
          data: { childId: child.id, branchId, organizationId },
        });
        const method = await mkMethod(organizationId, `Касса ${branchId.slice(-6)}`);
        const payment = await t.prisma.payment.create({
          data: {
            organizationId,
            branchId,
            childId: child.id,
            methodId: method.id,
            amount: '1000.00',
            paidOn: new Date('2026-03-05T00:00:00Z'),
          },
        });
        return t.prisma.refund.create({
          data: {
            organizationId,
            branchId,
            childId: child.id,
            sourcePaymentId: payment.id,
            amount: '1000.00',
            basis: 'OTHER',
            reason: 'Тест',
          },
        });
      };
      await mk(f.orgA!, f.brA!);
      await mk(f.orgA!, f.brA2!);
      await mk(f.orgB!, f.brB!);
      const pending = async (who: string) =>
        ((await get(who, '/finance/summary').expect(200)).body as { pendingRefunds: number })
          .pendingRefunds;
      expect(await pending('mgrA1')).toBe(1);
      expect(await pending('admA')).toBe(2);
      expect(await pending('admB')).toBe(1);
      expect(await pending('hq')).toBe(3);
    });
  });

  describe('C8 — выбор организации по умолчанию', () => {
    const endpoints = (org?: string) => [
      `/analytics/client-work?from=2026-03-01&to=2026-03-31${org ? `&organizationId=${org}` : ''}`,
      `/payroll/attribution?month=2026-03${org ? `&organizationId=${org}` : ''}`,
      `/employees/settings${org ? `?organizationId=${org}` : ''}`,
    ];

    it('одна организация: ГО работает без organizationId (как раньше)', async () => {
      for (const url of endpoints()) await get('hq', url).expect(200);
    });

    it('несколько организаций: ГО без organizationId — 400, с явным — 200', async () => {
      await addFranchise();
      for (const url of endpoints()) {
        const res = await get('hq', url).expect(400);
        expect(JSON.stringify(res.body)).toContain('Укажите организацию');
      }
      for (const url of endpoints(f.orgA)) await get('hq', url).expect(200);
      for (const url of endpoints(f.orgB)) await get('hq', url).expect(200);
    });

    it('пользователь одной организации не нуждается в параметре и не выходит за область', async () => {
      await addFranchise();
      for (const url of endpoints()) {
        await get('admB', url).expect(200);
        await get('admA', url).expect(200);
      }
      for (const url of endpoints(f.orgA)) {
        const res = await get('admB', url);
        expect([403, 404]).toContain(res.status);
      }
      for (const url of endpoints(f.orgB)) {
        const res = await get('admA', url);
        expect([403, 404]).toContain(res.status);
      }
    });
  });

  describe('F — франчайзи не видит данные других организаций (этап 7, пакет F)', () => {
    it('дети, оплаты, чек и файл чужой организации недоступны пользователю франчайзи; ГО видит обе', async () => {
      await addFranchise();
      const mkChild = (organizationId: string, branchId: string, last: string) =>
        t.prisma.child.create({
          data: {
            organizationId,
            lastName: last,
            firstName: 'Тест',
            birthDate: new Date('2018-01-01'),
            status: 'ACTIVE',
            searchName: `${last} тест`.toLowerCase(),
            branches: { create: { branchId } },
          },
        });
      const childA = await mkChild(f.orgA!, f.brA!, 'Альфа');
      const childB = await mkChild(f.orgB!, f.brB!, 'Бета');
      const method = await mkMethod(f.orgA!, 'Касса A');
      const key = 'org/test/receipt-a';
      storage.objects.set(key, Buffer.from('%PDF-1.4 receipt'));
      const file = await t.prisma.storedFile.create({
        data: {
          organizationId: f.orgA!,
          storageKey: key,
          originalName: 'receipt.pdf',
          contentType: 'application/pdf',
          sizeBytes: 16,
          checksumSha256: 'a'.repeat(64),
          category: 'payment-receipt',
        },
      });
      const payment = await t.prisma.payment.create({
        data: {
          organizationId: f.orgA!,
          branchId: f.brA!,
          childId: childA.id,
          methodId: method.id,
          amount: '1000.00',
          paidOn: new Date('2026-12-01'),
          receiptFileId: file.id,
        },
      });
      const names = async (who: string) =>
        ((await get(who, '/children').expect(200)).body as { items: { lastName: string }[] }).items
          .map((c) => c.lastName)
          .sort();
      expect(await names('admB')).toEqual(['Бета']);
      expect(await names('admA')).toEqual(['Альфа']);
      expect(await names('hq')).toEqual(['Альфа', 'Бета']);
      expect([403, 404]).toContain((await get('admB', `/children/${childA.id}`)).status);
      await get('admB', `/children/${childB.id}`).expect(200);
      const pays = async (who: string) =>
        (
          (await get(who, '/finance/payments').expect(200)).body as { items: { id: string }[] }
        ).items.map((p) => p.id);
      expect(await pays('admB')).toEqual([]);
      expect(await pays('admA')).toEqual([payment.id]);
      expect([403, 404]).toContain((await get('admB', `/finance/payments/${payment.id}`)).status);
      expect([403, 404]).toContain(
        (await get('admB', `/finance/payments/${payment.id}/receipt`)).status,
      );
      await get('admA', `/finance/payments/${payment.id}/receipt`).expect(200);
    });
  });
});
