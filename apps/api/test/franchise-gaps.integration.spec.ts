import {
  PERMISSIONS,
  TRANSFER_ACT_SAMPLE_MARK,
  type FranchiseProfileDocumentsView,
  type FranchiseProfileView,
  type LaunchSettingsView,
  type PackageReassignResultView,
  type PermissionCode,
  type TransferActTemplateView,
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
 * Закрытие пробелов франчайзинга (B2–B5, B11): юридические данные и документы после подтверждения, шаблон акта,
 * сетевые настройки пути запуска, массовый перевод версии пакета. Реальная PostgreSQL *_test, данные синтетические.
 */
const P = PERMISSIONS;
const api = '/api/v1';
const PDF = Buffer.from('%PDF-1.4\n% synthetic\n1 0 obj<<>>endobj\n%%EOF\n');

const OWNER: PermissionCode[] = [
  P.FRANCHISE_READ,
  P.FRANCHISE_PROFILE_MANAGE,
  P.FRANCHISE_LAUNCH_READ,
  P.FRANCHISE_LAUNCH_MANAGE,
  P.FRANCHISE_FULFILLMENT_READ,
  P.FRANCHISE_FULFILLMENT_CONFIRM,
];
const HQ_MANAGER: PermissionCode[] = [
  ...OWNER,
  P.FRANCHISE_FULFILLMENT_MANAGE,
  P.FRANCHISE_PACKAGES_MANAGE,
];

const draft = (packageVersionId: string, bin: string) => ({
  company: {
    legalForm: 'TOO',
    legalName: `ТОО Тест ${bin}`,
    bin,
    city: 'Астана',
    address: 'ул. Тестовая, 1',
    phone: '+77001112233',
  },
  head: { fullName: 'Тестов Тест Тестович', position: 'Директор', phone: '+77001112233' },
  contacts: [{ fullName: 'Контактов Контакт', email: 'c@test.local' }],
  branches: [{ name: 'Филиал Север', city: 'Астана', address: 'ул. Север, 1' }],
  bank: { bankName: 'Тест-банк', bik: 'TESTKZKX', iban: 'KZ00TEST000000000001' },
  licenses: [{ name: 'Лицензия тест', number: 'L-1' }],
  contract: { number: 'ФР-001', date: '2026-12-01' },
  packageVersionId,
});

describe('Франчайзинг: закрытие пробелов (integration)', () => {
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

  async function makePackage(features: string[] = ['children'], code = 'p') {
    const pkg = (
      await as('hq', 'post', '/franchise/packages')
        .send({ code: `${code}-${Math.random().toString(36).slice(2, 7)}`, name: `Пакет ${code}` })
        .expect(201)
    ).body as { id: string };
    const ver = (
      await as('hq', 'post', `/franchise/packages/${pkg.id}/versions`)
        .send({
          features,
          royaltyModel: 'NONE',
          items: [
            {
              kind: 'MATERIAL',
              name: 'Маты',
              unit: 'шт.',
              quantity: '10',
              responsible: 'Снабжение',
            },
          ],
        })
        .expect(201)
    ).body as { id: string };
    return { packageId: pkg.id, versionId: ver.id };
  }

  /** Заявка с документом → подтверждение; возвращает организацию франчайзи. */
  async function approvedFranchise(bin: string, versionId?: string) {
    const vid = versionId ?? (await makePackage()).versionId;
    const app = (
      await as('hq', 'post', '/franchise/applications').send(draft(vid, bin)).expect(201)
    ).body as { id: string };
    await as('hq', 'post', `/franchise/applications/${app.id}/documents`)
      .field('kind', 'CHARTER')
      .attach('file', PDF, { filename: 'ustav.pdf', contentType: 'application/pdf' })
      .expect(201);
    await as('hq', 'post', `/franchise/applications/${app.id}/submit`).expect(200);
    await as('hq', 'post', `/franchise/applications/${app.id}/start-review`).expect(200);
    const res = await as('hq', 'post', `/franchise/applications/${app.id}/approve`)
      .send({ documentsChecked: true })
      .expect(200);
    return (res.body as { organizationId: string }).organizationId;
  }

  beforeEach(async () => {
    storage.objects.clear();
    await resetDatabase(t.prisma);
    await seedCatalog(t.prisma, { administrator: OWNER, branch_manager: HQ_MANAGER });
    await t.prisma.organization.create({ data: { name: 'ГО', type: 'OWN' } });
    await addUser('hq', { role: 'system_admin' });
    await addUser('hqmgr', { role: 'branch_manager' });
    f.org1 = await approvedFranchise('990101000001');
    f.org2 = await approvedFranchise('990101000002');
    for (const k of ['1', '2'])
      await addUser(`owner${k}`, {
        role: 'administrator',
        scopeType: 'ORGANIZATION',
        organizationId: f[`org${k}`]!,
      });
  });

  const card = (who: string, org = 'org1') => as(who, 'get', `/franchise/organizations/${f[org]}`);

  // ----------------------------------------------------------------------------------- B2

  describe('B2: юридические данные после подтверждения', () => {
    it('при подтверждении руководитель, контакты, банк и лицензии копируются в карточку; заявка не меняется', async () => {
      const c = (await card('owner1').expect(200)).body as FranchiseProfileView;
      expect(c.head).toMatchObject({ fullName: 'Тестов Тест Тестович', position: 'Директор' });
      expect(c.contacts).toHaveLength(1);
      expect(c.bank).toMatchObject({ bankName: 'Тест-банк', bik: 'TESTKZKX' });
      expect(c.licenses[0]).toMatchObject({ name: 'Лицензия тест' });
    });

    it('владелец организации правит реквизиты, банк, лицензии, руководителя и контакты; в аудит значения не попадают', async () => {
      const r = await as('owner1', 'patch', `/franchise/organizations/${f.org1}`)
        .send({
          bank: { bankName: 'Другой банк', bik: 'NEWBKZKX', iban: 'KZ99NEWB000000000009' },
          licenses: [{ name: 'Новая лицензия', validUntil: '2027-12-31' }],
          head: { fullName: 'Новый Руководитель' },
          contacts: [],
          city: 'Алматы',
          workingHours: '09:00–21:00',
        })
        .expect(200);
      const c = r.body as FranchiseProfileView;
      expect(c.bank?.bankName).toBe('Другой банк');
      expect(c.licenses).toEqual([{ name: 'Новая лицензия', validUntil: '2027-12-31' }]);
      expect(c.head?.fullName).toBe('Новый Руководитель');
      expect(c.contacts).toEqual([]);
      const log = await t.prisma.auditLog.findFirstOrThrow({
        where: { action: 'franchise.profile.updated', actorUserId: f.userowner1 },
      });
      const text = JSON.stringify(log.diff);
      expect(text).toContain('bank');
      expect(text).not.toContain('KZ99NEWB000000000009');
      expect(text).not.toContain('Новый Руководитель');
      await as('owner1', 'patch', `/franchise/organizations/${f.org1}`)
        .send({ bank: { bankName: 'x', bik: 'bad', iban: 'bad' } })
        .expect(400);
    });

    it('безопасность: договор, территория, эксклюзивность и БИН — только «Сеть»', async () => {
      const url = `/franchise/organizations/${f.org1}`;
      for (const body of [
        { contractNumber: 'ФР-HACK' },
        { contractDate: '2030-01-01' },
        { territory: 'Весь город' },
        { exclusiveZone: true },
        { bin: '123456789012' },
      ])
        expect((await as('owner1', 'patch', url).send(body)).status, JSON.stringify(body)).toBe(
          403,
        );
      // значения формы без изменений допускаются
      const cur = (await card('owner1').expect(200)).body as FranchiseProfileView;
      await as('owner1', 'patch', url)
        .send({
          contractNumber: cur.contractNumber,
          contractDate: cur.contractDate,
          exclusiveZone: cur.exclusiveZone,
          bin: cur.bin,
          city: 'Караганда',
        })
        .expect(200);
      const hq = await as('hq', 'patch', url)
        .send({ contractNumber: 'ФР-002', territory: 'Район Есиль', exclusiveZone: true })
        .expect(200);
      expect(hq.body).toMatchObject({
        contractNumber: 'ФР-002',
        territory: 'Район Есиль',
        exclusiveZone: true,
      });
      const after = (await card('owner1').expect(200)).body as FranchiseProfileView;
      expect(after.contractNumber).toBe('ФР-002');
    });

    it('изоляция: владелец другой организации не видит и не меняет карточку (404)', async () => {
      expect(
        (await as('owner2', 'patch', `/franchise/organizations/${f.org1}`).send({ city: 'X' }))
          .status,
      ).toBe(404);
      expect((await card('owner2', 'org1')).status).toBe(404);
    });
  });

  // ----------------------------------------------------------------------------------- B3

  describe('B3: документы организации', () => {
    const docs = (who: string, org = 'org1') =>
      as(who, 'get', `/franchise/organizations/${f[org]}/documents`);

    it('загрузка, список, скачивание; документы заявки видны только для чтения', async () => {
      const up = await as('owner1', 'post', `/franchise/organizations/${f.org1}/documents`)
        .attach('file', PDF, { filename: 'dogovor.pdf', contentType: 'application/pdf' })
        .expect(201);
      const fileId = (up.body as { id: string }).id;
      const list = (await docs('owner1').expect(200)).body as FranchiseProfileDocumentsView;
      expect(list.documents.map((d) => d.id)).toEqual([fileId]);
      expect(list.applicationDocuments).toHaveLength(1);
      expect(list.applicationDocuments[0]).toMatchObject({ kind: 'CHARTER' });
      const dl = await as(
        'owner1',
        'get',
        `/franchise/organizations/${f.org1}/documents/${fileId}/download`,
      );
      expect(dl.status).toBe(200);
      expect(dl.headers['cache-control']).toContain('no-store');
      const appDl = await as(
        'owner1',
        'get',
        `/franchise/organizations/${f.org1}/application-documents/${list.applicationDocuments[0]!.id}/download`,
      );
      expect(appDl.status).toBe(200);
      // нельзя изменить документ заявки через организацию
      await as(
        'owner1',
        'delete',
        `/franchise/organizations/${f.org1}/documents/${list.applicationDocuments[0]!.id}`,
      ).expect(404);
      await as('owner1', 'delete', `/franchise/organizations/${f.org1}/documents/${fileId}`).expect(
        204,
      );
      expect(
        ((await docs('hq').expect(200)).body as FranchiseProfileDocumentsView).documents,
      ).toEqual([]);
    });

    it('изоляция: другая организация не видит, не скачивает и не загружает чужие документы', async () => {
      const up = await as('owner1', 'post', `/franchise/organizations/${f.org1}/documents`)
        .attach('file', PDF, { filename: 'a.pdf', contentType: 'application/pdf' })
        .expect(201);
      const fileId = (up.body as { id: string }).id;
      const appDocId = ((await docs('owner1').expect(200)).body as FranchiseProfileDocumentsView)
        .applicationDocuments[0]!.id;
      expect((await docs('owner2', 'org1')).status).toBe(404);
      expect(
        (
          await as(
            'owner2',
            'get',
            `/franchise/organizations/${f.org1}/documents/${fileId}/download`,
          )
        ).status,
      ).toBe(404);
      expect(
        (
          await as(
            'owner2',
            'get',
            `/franchise/organizations/${f.org1}/application-documents/${appDocId}/download`,
          )
        ).status,
      ).toBe(404);
      expect(
        (
          await as('owner2', 'post', `/franchise/organizations/${f.org1}/documents`).attach(
            'file',
            PDF,
            {
              filename: 'x.pdf',
              contentType: 'application/pdf',
            },
          )
        ).status,
      ).toBe(404);
      // файл организации 1 нельзя скачать через организацию 2 (подмена org в пути)
      const own2 = await as('owner2', 'post', `/franchise/organizations/${f.org2}/documents`)
        .attach('file', PDF, { filename: 'b.pdf', contentType: 'application/pdf' })
        .expect(201);
      expect(
        (
          await as(
            'owner2',
            'get',
            `/franchise/organizations/${f.org2}/documents/${fileId}/download`,
          )
        ).status,
      ).toBe(404);
      expect((own2.body as { id: string }).id).not.toBe(fileId);
    });

    it('без права profile.manage загрузка запрещена, неподдерживаемый тип отклоняется', async () => {
      await t.prisma.rolePermission.deleteMany({
        where: {
          permission: { code: P.FRANCHISE_PROFILE_MANAGE },
          role: { code: 'administrator' },
        },
      });
      const noManage = (
        await as('owner1', 'post', `/franchise/organizations/${f.org1}/documents`).attach(
          'file',
          PDF,
          {
            filename: 'a.pdf',
            contentType: 'application/pdf',
          },
        )
      ).status;
      expect(noManage).toBe(403);
      const bad = await as('hq', 'post', `/franchise/organizations/${f.org1}/documents`).attach(
        'file',
        Buffer.from('MZ\u0000\u0000exe'),
        { filename: 'virus.pdf', contentType: 'application/pdf' },
      );
      expect(bad.status).toBe(415);
    });
  });

  // ----------------------------------------------------------------------------------- B4

  describe('B4: шаблон акта передачи', () => {
    async function deliver(org = 'org1'): Promise<string> {
      const items = (
        await as('hq', 'get', `/franchise/organizations/${f[org]}/fulfillment`).expect(200)
      ).body.items as Array<{ id: string }>;
      const d = await as(
        'hqmgr',
        'post',
        `/franchise/organizations/${f[org]}/fulfillment/deliveries`,
      )
        .send({
          itemId: items[0]!.id,
          quantity: '3',
          deliveredOn: '2027-01-15',
          senderName: 'Склад ГО',
          recipientName: 'Администратор',
          basis: 'Накладная 1',
        })
        .expect(201);
      return (d.body as { id: string }).id;
    }
    const tpl = () => as('hqmgr', 'get', '/franchise/fulfillment/act-template');
    const makeAct = (deliveryId: string) =>
      as('hqmgr', 'post', `/franchise/organizations/${f.org1}/fulfillment/acts`).send({
        deliveryIds: [deliveryId],
      });

    it('образец создаётся неутверждённым; акт помечен как примерная форма и ссылается на версию шаблона', async () => {
      const v = (await tpl().expect(200)).body as TransferActTemplateView;
      expect(v).toMatchObject({
        isOfficial: false,
        currentVersion: 1,
        sampleMark: TRANSFER_ACT_SAMPLE_MARK,
      });
      expect(v.content).toContain('{{act.number}}');
      expect(v.placeholders.map((p) => p.key)).toContain('org.name');
      const act = (await makeAct(await deliver()).expect(201)).body as TransferActView;
      expect(act).toMatchObject({ templateVersion: 1, isSampleForm: true });
      const row = await t.prisma.franchiseTransferAct.findUniqueOrThrow({ where: { id: act.id } });
      expect(row.templateVersionId).not.toBeNull();
      const dl = await as('owner1', 'get', `/franchise/fulfillment/acts/${act.id}/download`);
      expect(dl.status).toBe(200);
      expect(dl.headers['content-type']).toContain('application/pdf');
    });

    it('редактирование — только «Сеть»: новая версия сбрасывает утверждение; неизвестная подстановка — 400', async () => {
      await tpl().expect(200);
      const content =
        '# Акт № {{act.number}}\nФранчайзи: {{org.name}}\n[[таблица передач]]\n[[подпись]]';
      expect(
        (await as('owner1', 'put', '/franchise/fulfillment/act-template').send({ content })).status,
      ).toBe(403);
      expect(
        (
          await as('hqmgr', 'put', '/franchise/fulfillment/act-template').send({
            content: '{{evil.code}}',
          })
        ).status,
      ).toBe(400);
      const v2 = (
        await as('hqmgr', 'put', '/franchise/fulfillment/act-template')
          .send({ content, comment: 'правка' })
          .expect(200)
      ).body as TransferActTemplateView;
      expect(v2).toMatchObject({ currentVersion: 2, isOfficial: false, content });
      expect(v2.versions.map((x) => x.version)).toEqual([2, 1]);
      expect(
        (
          await as('owner1', 'put', '/franchise/fulfillment/act-template/approval').send({
            isOfficial: true,
          })
        ).status,
      ).toBe(403);
    });

    it('утверждённая форма снимает пометку; прежние акты неизменяемы и остаются с пометкой', async () => {
      const d1 = await deliver();
      const first = (await makeAct(d1).expect(201)).body as TransferActView;
      await as('hqmgr', 'put', '/franchise/fulfillment/act-template/approval')
        .send({ isOfficial: true })
        .expect(200);
      const d2 = await deliver();
      const second = (await makeAct(d2).expect(201)).body as TransferActView;
      expect(second).toMatchObject({ isSampleForm: false, templateVersion: 1 });
      // новая версия текста снова делает форму неутверждённой, акты по ней — с пометкой
      await as('hqmgr', 'put', '/franchise/fulfillment/act-template')
        .send({ content: '# Акт {{act.number}}\n[[таблица позиций]]' })
        .expect(200);
      const d3 = await deliver();
      const third = (await makeAct(d3).expect(201)).body as TransferActView;
      expect(third).toMatchObject({ isSampleForm: true, templateVersion: 2 });
      const list = (
        await as('owner1', 'get', `/franchise/organizations/${f.org1}/fulfillment/acts`).expect(200)
      ).body as TransferActView[];
      expect(list.find((a) => a.id === first.id)).toMatchObject({ templateVersion: 1 });
      await expect(
        t.prisma.$executeRawUnsafe(
          `UPDATE franchise_transfer_acts SET template_version_id = NULL WHERE id = '${first.id}'`,
        ),
      ).rejects.toThrow();
      const actions = (
        await t.prisma.auditLog.findMany({
          where: { action: { startsWith: 'franchise.act_template' } },
        })
      ).map((a) => a.action);
      expect(actions).toContain('franchise.act_template.version_created');
      expect(actions).toContain('franchise.act_template.approval_changed');
    });

    it('шаблон акта не виден и не редактируется через общий справочник шаблонов документов', async () => {
      await tpl().expect(200);
      const tid = (
        await t.prisma.documentTemplate.findFirstOrThrow({
          where: { type: 'FRANCHISE_TRANSFER_ACT' },
        })
      ).id;
      const list = await as('hq', 'get', '/document-templates');
      if (list.status === 200)
        expect((list.body as Array<{ id: string }>).some((x) => x.id === tid)).toBe(false);
      expect(
        (await as('hq', 'post', `/document-templates/${tid}/versions`).send({ content: 'x' }))
          .status,
      ).toBe(404);
    });
  });

  // ----------------------------------------------------------------------------------- B5

  describe('B5: сетевые настройки пути запуска', () => {
    const settings = (who = 'hq') => as(who, 'get', '/franchise/launch/settings');
    const stages = async (org = 'org1') =>
      (
        (await as('hq', 'get', `/franchise/organizations/${f[org]}/launch`).expect(200)).body as {
          stages: Array<{ code: string; mandatory: boolean }>;
        }
      ).stages;

    it('по умолчанию все этапы обязательные; настройка применяется при старте нового пути', async () => {
      const s0 = (await settings().expect(200)).body as LaunchSettingsView;
      expect(s0.stages).toHaveLength(7);
      expect(s0.stages.every((x) => x.mandatory && !x.explicit)).toBe(true);
      await as('hq', 'post', `/franchise/organizations/${f.org1}/launch`).send({}).expect(200);
      expect((await stages()).every((x) => x.mandatory)).toBe(true);

      const put = await as('hq', 'put', '/franchise/launch/settings')
        .send({
          stages: [
            { code: 'PREMISES', mandatory: false },
            { code: 'TRAINING', mandatory: false },
          ],
        })
        .expect(200);
      const s1 = put.body as LaunchSettingsView;
      expect(s1.stages.find((x) => x.code === 'PREMISES')).toMatchObject({
        mandatory: false,
        explicit: true,
      });
      expect(s1.stages.find((x) => x.code === 'LAUNCH')?.mandatory).toBe(true);

      await as('hq', 'post', `/franchise/organizations/${f.org2}/launch`).send({}).expect(200);
      const org2 = await stages('org2');
      expect(
        org2
          .filter((x) => !x.mandatory)
          .map((x) => x.code)
          .sort(),
      ).toEqual(['PREMISES', 'TRAINING']);
      // уже запущенный путь не меняется
      expect((await stages('org1')).every((x) => x.mandatory)).toBe(true);
      const audit = await t.prisma.auditLog.findFirst({
        where: { action: 'franchise.launch.settings_updated' },
      });
      expect(audit).not.toBeNull();
    });

    it('«Запуск» всегда обязательный (400); настройка — только «Сеть»; повтор этапов — 400', async () => {
      expect(
        (
          await as('hq', 'put', '/franchise/launch/settings').send({
            stages: [{ code: 'LAUNCH', mandatory: false }],
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await as('hq', 'put', '/franchise/launch/settings').send({
            stages: [
              { code: 'DOCUMENTS', mandatory: false },
              { code: 'DOCUMENTS', mandatory: true },
            ],
          })
        ).status,
      ).toBe(400);
      expect((await settings('owner1')).status).toBe(403);
      expect(
        (
          await as('owner1', 'put', '/franchise/launch/settings').send({
            stages: [{ code: 'DOCUMENTS', mandatory: false }],
          })
        ).status,
      ).toBe(403);
      await expect(
        t.prisma.$executeRawUnsafe(
          `INSERT INTO franchise_launch_stage_defaults (code, mandatory) VALUES ('LAUNCH', false)`,
        ),
      ).rejects.toThrow();
    });

    it('индивидуальное переопределение обязательности по организации продолжает работать', async () => {
      await as('hq', 'put', '/franchise/launch/settings')
        .send({ stages: [{ code: 'DOCUMENTS', mandatory: false }] })
        .expect(200);
      await as('hq', 'post', `/franchise/organizations/${f.org1}/launch`).send({}).expect(200);
      const st = (
        (await as('hq', 'get', `/franchise/organizations/${f.org1}/launch`).expect(200)).body as {
          stages: Array<{ id: string; code: string; mandatory: boolean }>;
        }
      ).stages.find((x) => x.code === 'DOCUMENTS')!;
      expect(st.mandatory).toBe(false);
      const r = await as('hq', 'patch', `/franchise/launch/stages/${st.id}`).send({
        mandatory: true,
      });
      expect(r.status).toBe(200);
      expect((await stages()).find((x) => x.code === 'DOCUMENTS')?.mandatory).toBe(true);
    });
  });

  // ----------------------------------------------------------------------------------- B11

  describe('B11: массовый перевод версии пакета', () => {
    it('переводит организации на новую версию с аудитом по каждой; повтор не дублирует; только «Сеть»', async () => {
      const { packageId, versionId: v1 } = await makePackage(['children'], 'bulk');
      const v2 = (
        await as('hq', 'post', `/franchise/packages/${packageId}/versions`)
          .send({ features: ['children', 'finance'], royaltyModel: 'NONE' })
          .expect(201)
      ).body as { id: string };
      await as('hq', 'put', `/franchise/organizations/${f.org1}/package`)
        .send({ packageVersionId: v1 })
        .expect(200);
      await as('hq', 'put', `/franchise/organizations/${f.org2}/package`)
        .send({ packageVersionId: v1 })
        .expect(200);
      const before = await t.prisma.auditLog.count({
        where: { action: 'franchise.package.assigned' },
      });

      expect(
        (
          await as('owner1', 'post', `/franchise/packages/${packageId}/reassign-versions`).send({
            fromVersionId: v1,
            toVersionId: v2.id,
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await as('hq', 'post', `/franchise/packages/${packageId}/reassign-versions`).send({
            fromVersionId: v2.id,
            toVersionId: v1,
          })
        ).status,
      ).toBe(400);

      const res = (
        await as('hq', 'post', `/franchise/packages/${packageId}/reassign-versions`)
          .send({ fromVersionId: v1, toVersionId: v2.id, organizationIds: [f.org1!] })
          .expect(200)
      ).body as PackageReassignResultView;
      expect(res.totals).toEqual({ reassigned: 1, skipped: 0, failed: 0 });
      const cur = async (k: string) =>
        (
          await t.prisma.franchisePackageAssignment.findFirstOrThrow({
            where: { organizationId: f[k]!, validTo: null },
          })
        ).packageVersionId;
      expect(await cur('org1')).toBe(v2.id);
      expect(await cur('org2')).toBe(v1);

      const all = (
        await as('hq', 'post', `/franchise/packages/${packageId}/reassign-versions`)
          .send({ fromVersionId: v1, toVersionId: v2.id })
          .expect(200)
      ).body as PackageReassignResultView;
      expect(all.rows.map((r) => r.organizationId)).toEqual([f.org2]);
      expect(await cur('org2')).toBe(v2.id);
      const again = (
        await as('hq', 'post', `/franchise/packages/${packageId}/reassign-versions`)
          .send({ fromVersionId: v1, toVersionId: v2.id })
          .expect(200)
      ).body as PackageReassignResultView;
      expect(again.rows).toEqual([]);
      expect(
        await t.prisma.auditLog.count({ where: { action: 'franchise.package.assigned' } }),
      ).toBe(before + 2);
      // версия другого пакета
      const other = await makePackage(['children'], 'other');
      expect(
        (
          await as('hq', 'post', `/franchise/packages/${packageId}/reassign-versions`).send({
            fromVersionId: v1,
            toVersionId: other.versionId,
          })
        ).status,
      ).toBe(404);
    });
  });
});
