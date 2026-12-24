import { PERMISSIONS, type PermissionCode } from '@izumrud/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuditService } from '../src/modules/audit/audit.service.js';
import { iinCheckDigit } from '../src/modules/children-parents/shared/iin.js';
import {
  FakeStorage,
  createTestApp,
  createUser,
  login,
  resetDatabase,
  seedCatalog,
  type TestApp,
  createFranchiseOrganization,
} from './support/test-app.js';

/** Синтетический ИИН с корректной контрольной цифрой. */
function syntheticIin(prefix11: string): string {
  const control = iinCheckDigit(prefix11.split('').map(Number));
  if (control === null) throw new Error('bad prefix');
  return `${prefix11}${control}`;
}

const P = PERMISSIONS;
const OPERATOR_PERMISSIONS: PermissionCode[] = [
  P.CHILDREN_READ,
  P.CHILDREN_CREATE,
  P.CHILDREN_UPDATE,
  P.CHILDREN_ARCHIVE,
  P.CHILDREN_HISTORY_READ,
  P.PARENTS_READ,
  P.PARENTS_CREATE,
  P.PARENTS_UPDATE,
  P.PARENTS_CONTACTS_READ,
  P.DOCUMENTS_READ,
  P.DOCUMENTS_UPLOAD,
];
const PDF = Buffer.from('%PDF-1.4\n% synthetic test document\n');

describe('Модуль «Дети и родители» (integration)', () => {
  const storage = new FakeStorage();
  let t: TestApp;
  let f: { orgA: string; orgB: string; branchA1: string; branchA2: string; branchB1: string };
  const tokens: Record<string, string> = {};
  const http = () => request(t.app.getHttpServer());
  const as = (who: string) => ({
    get: (url: string) => http().get(url).set('Authorization', `Bearer ${tokens[who]}`),
    post: (url: string) => http().post(url).set('Authorization', `Bearer ${tokens[who]}`),
    patch: (url: string) => http().patch(url).set('Authorization', `Bearer ${tokens[who]}`),
    delete: (url: string) => http().delete(url).set('Authorization', `Bearer ${tokens[who]}`),
  });

  // Доработки 17.12.2026, К1: родитель обязателен — по умолчанию создаётся новый (уникальный телефон).
  let parentSeq = 0;
  const childBody = (overrides: Record<string, unknown> = {}) => ({
    lastName: 'Тестов',
    firstName: 'Тимур',
    birthDate: '2017-05-14',
    status: 'TRIAL',
    branchId: f.branchA1,
    ...('existingParent' in overrides
      ? {}
      : {
          newParent: {
            parent: {
              lastName: 'Родителев',
              firstName: 'Автотест',
              phone: `+7 700 111 ${String(1000 + ++parentSeq)}`,
            },
            relationshipType: 'MOTHER',
          },
        }),
    ...overrides,
  });
  const parentFields = (overrides: Record<string, unknown> = {}) => ({
    lastName: 'Тестова',
    firstName: 'Анна',
    phone: '+7 700 000 00 01',
    ...overrides,
  });

  beforeAll(async () => {
    t = await createTestApp({ storage });
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    vi.restoreAllMocks();
    await resetDatabase(t.prisma);
    // Разрешения ролей задаются фикстурой теста (матрица прав — открытый вопрос Q-A1).
    await seedCatalog(t.prisma, {
      branch_manager: OPERATOR_PERMISSIONS,
      network_manager: [
        ...OPERATOR_PERMISSIONS,
        P.CHILDREN_IIN_READ,
        P.CHILDREN_IIN_SEARCH,
        P.DOCUMENTS_MEDICAL_READ,
        P.COMMUNICATIONS_MANAGE,
      ],
      coach: [P.CHILDREN_READ],
      sales_manager: [P.CHILDREN_READ, P.PARENTS_READ],
    });
    const orgA = await t.prisma.organization.create({
      data: { name: 'Тестовая организация A', type: 'OWN' },
    });
    const orgB = await createFranchiseOrganization(t.prisma, {
      data: { name: 'Тестовый франчайзи B', type: 'FRANCHISE' },
    });
    const a1 = await t.prisma.branch.create({
      data: { organizationId: orgA.id, name: 'Филиал A1' },
    });
    const a2 = await t.prisma.branch.create({
      data: { organizationId: orgA.id, name: 'Филиал A2' },
    });
    const b1 = await t.prisma.branch.create({
      data: { organizationId: orgB.id, name: 'Филиал B1' },
    });
    f = { orgA: orgA.id, orgB: orgB.id, branchA1: a1.id, branchA2: a2.id, branchB1: b1.id };

    await createUser(t.prisma, { email: 'admin@example.test', role: 'system_admin' });
    await createUser(t.prisma, {
      email: 'org@example.test',
      role: 'network_manager',
      scopeType: 'ORGANIZATION',
      organizationId: f.orgA,
    });
    await createUser(t.prisma, {
      email: 'a1@example.test',
      role: 'branch_manager',
      scopeType: 'BRANCH',
      organizationId: f.orgA,
      branchId: f.branchA1,
    });
    await createUser(t.prisma, {
      email: 'a2@example.test',
      role: 'branch_manager',
      scopeType: 'BRANCH',
      organizationId: f.orgA,
      branchId: f.branchA2,
    });
    await createUser(t.prisma, {
      email: 'coach@example.test',
      role: 'coach',
      scopeType: 'BRANCH',
      organizationId: f.orgA,
      branchId: f.branchA1,
    });
    await createUser(t.prisma, {
      email: 'sales@example.test',
      role: 'sales_manager',
      scopeType: 'BRANCH',
      organizationId: f.orgA,
      branchId: f.branchA1,
    });
    await createUser(t.prisma, { email: 'nobody@example.test' });
    for (const who of ['admin', 'org', 'a1', 'a2', 'coach', 'sales', 'nobody']) {
      tokens[who] = (await login(t.app, `${who}@example.test`)).accessToken;
    }
  });

  async function createChild(who = 'a1', overrides: Record<string, unknown> = {}) {
    const response = await as(who).post('/api/v1/children').send(childBody(overrides));
    if (response.status !== 201)
      throw new Error(`create child failed: ${response.status} ${JSON.stringify(response.body)}`);
    return response.body as { id: string; code: string };
  }

  async function createParent(who = 'a1', overrides: Record<string, unknown> = {}) {
    const response = await as(who)
      .post('/api/v1/parents')
      .send({ ...parentFields(overrides), branchId: f.branchA1 });
    if (response.status !== 201)
      throw new Error(`create parent failed: ${response.status} ${JSON.stringify(response.body)}`);
    return response.body as { id: string };
  }

  // 1, 22-B. Создание ребёнка вместе с новым родителем
  it('создаёт ребёнка с новым родителем транзакционно и возвращает карточку', async () => {
    const response = await as('a1')
      .post('/api/v1/children')
      .send(
        childBody({
          middleName: 'Тестович',
          comment: 'Пришёл по рекомендации',
          newParent: {
            parent: parentFields(),
            relationshipType: 'MOTHER',
            isPrimaryContact: true,
            isLegalRepresentative: true,
          },
        }),
      )
      .expect(201);
    expect(response.body).toMatchObject({
      fullName: 'Тестов Тимур Тестович',
      status: 'TRIAL',
      branches: [{ id: f.branchA1, name: 'Филиал A1' }],
      parentsCount: 1,
    });
    expect(response.body.code).toMatch(/^C-\d{6}$/);
    expect(response.body.parents[0]).toMatchObject({
      relationshipType: 'MOTHER',
      isPrimaryContact: true,
    });
    expect(response.body.parents[0].contacts.phone).toBe('+77000000001');
    expect(await t.prisma.childStatusHistory.count()).toBe(1);
    expect(await t.prisma.childComment.count()).toBe(1);
    const actions = (await t.prisma.auditLog.findMany({ select: { action: true } })).map(
      (a) => a.action,
    );
    expect(actions).toEqual(
      expect.arrayContaining([
        'child.created',
        'parent.created',
        'child.parent_linked',
        'parent.child_linked',
      ]),
    );
  });

  // 22. Rollback
  it('при ошибке внутри транзакции не остаётся ни ребёнка, ни родителя', async () => {
    const audit = t.app.get(AuditService);
    const original = audit.record.bind(audit);
    vi.spyOn(audit, 'record').mockImplementation(async (entry, tx) => {
      if (entry.action === 'parent.created') throw new Error('simulated failure');
      return original(entry, tx);
    });
    await as('a1')
      .post('/api/v1/children')
      .send(childBody({ newParent: { parent: parentFields(), relationshipType: 'FATHER' } }))
      .expect(500);
    expect(await t.prisma.child.count()).toBe(0);
    expect(await t.prisma.parent.count()).toBe(0);
    expect(await t.prisma.childParentRelation.count()).toBe(0);
  });

  // 2, 3, 4, 5, 6
  it('связи: существующий родитель, несколько детей и несколько родителей, запрет дубля связи', async () => {
    const mother = await createParent('a1');
    const father = await createParent('a1', {
      firstName: 'Борис',
      lastName: 'Тестов',
      phone: '+77000000002',
    });
    const first = await createChild('a1', {
      existingParent: { parentId: mother.id, relationshipType: 'MOTHER', isPrimaryContact: true },
    });
    const second = await createChild('a1', { firstName: 'Тамара', birthDate: '2019-02-01' });

    // Привязка существующего родителя ко второму ребёнку (один родитель — несколько детей)
    await as('a1')
      .post(`/api/v1/children/${second.id}/parents`)
      .send({ parentId: mother.id, relationshipType: 'MOTHER' })
      .expect(201);
    // Второй родитель первого ребёнка (один ребёнок — несколько родителей)
    const linked = await as('a1')
      .post(`/api/v1/children/${first.id}/parents`)
      .send({ parentId: father.id, relationshipType: 'FATHER', isPrimaryContact: true })
      .expect(201);
    expect(linked.body).toHaveLength(2);
    // Основной контакт может быть только один
    expect(
      linked.body.filter((r: { isPrimaryContact: boolean }) => r.isPrimaryContact),
    ).toHaveLength(1);

    const dup = await as('a1')
      .post(`/api/v1/children/${first.id}/parents`)
      .send({ parentId: mother.id, relationshipType: 'MOTHER' })
      .expect(409);
    expect(dup.body.code).toBe('CONFLICT');

    const motherChildren = await as('a1').get(`/api/v1/parents/${mother.id}/children`).expect(200);
    expect(motherChildren.body).toHaveLength(2);

    // Удаление связи не удаляет родителя
    const relationId = linked.body.find(
      (r: { parentId: string }) => r.parentId === father.id,
    ).relationId;
    await as('a1').delete(`/api/v1/children/${first.id}/parents/${relationId}`).expect(204);
    expect(await t.prisma.parent.count({ where: { id: father.id } })).toBe(1);

    // Связь с несуществующим родителем запрещена
    await as('a1')
      .post(`/api/v1/children/${first.id}/parents`)
      .send({ parentId: '00000000-0000-4000-8000-000000000000', relationshipType: 'OTHER' })
      .expect(404);
  });

  // 7, 13
  it('редактирование ребёнка и смена статуса сохраняют историю с автором', async () => {
    const child = await createChild();
    await as('a1')
      .patch(`/api/v1/children/${child.id}`)
      .send({ firstName: 'Тимофей', notes: 'Аллергия не указана' })
      .expect(200);
    await as('a1')
      .patch(`/api/v1/children/${child.id}/status`)
      .send({ status: 'COLD', reason: 'Не определились после пробного' })
      .expect(200);
    const bad = await as('a1')
      .patch(`/api/v1/children/${child.id}/status`)
      .send({ status: 'ACTIVE', reason: 'x' })
      .expect(400);
    expect(bad.body.message).toMatch(/зачисления/);

    const statuses = await as('a1').get(`/api/v1/children/${child.id}/status-history`).expect(200);
    expect(statuses.body.map((s: { newStatus: string }) => s.newStatus)).toEqual(['COLD', 'TRIAL']);
    expect(statuses.body[0].changedBy.fullName).toBe('Тестовый Пользователь');

    const history = await as('a1').get(`/api/v1/children/${child.id}/history`).expect(200);
    const actions = history.body.items.map((i: { action: string }) => i.action);
    expect(actions).toEqual(
      expect.arrayContaining(['child.created', 'child.updated', 'child.status_changed']),
    );
    const updated = history.body.items.find(
      (i: { action: string }) => i.action === 'child.updated',
    );
    expect(updated.changes.firstName).toEqual({ from: 'Тимур', to: 'Тимофей' });
  });

  // 8
  it('редактирование родителя; контакты не попадают в аудит', async () => {
    const parent = await createParent();
    const response = await as('a1')
      .patch(`/api/v1/parents/${parent.id}`)
      .send({ phone: '8 700 000 00 09', email: 'Parent@Example.test' })
      .expect(200);
    expect(response.body.contacts).toMatchObject({
      phone: '+77000000009',
      email: 'parent@example.test',
    });
    const log = await t.prisma.auditLog.findFirstOrThrow({ where: { action: 'parent.updated' } });
    expect(JSON.stringify(log.diff)).not.toContain('77000000009');
    expect(JSON.stringify(log.diff)).not.toContain('parent@example.test');
  });

  // 9, 10, 11, 12
  it('поиск по ФИО и телефону родителя, фильтр по статусу, пагинация', async () => {
    const parent = await createParent();
    await createChild('a1', {
      lastName: 'Ёлкина',
      firstName: 'Алёна',
      existingParent: { parentId: parent.id, relationshipType: 'MOTHER' },
    });
    await createChild('a1', { lastName: 'Сидорова', firstName: 'Вера', status: 'COLD' });
    await createChild('a1', { lastName: 'Петров', firstName: 'Олег', birthDate: '2016-01-01' });

    const byName = await as('a1').get('/api/v1/children?search=елкина алена').expect(200);
    expect(byName.body.items.map((c: { lastName: string }) => c.lastName)).toEqual(['Ёлкина']);

    const byParentName = await as('a1').get('/api/v1/children?search=Тестова').expect(200);
    expect(byParentName.body.meta.total).toBe(1);

    const byPhone = await as('a1').get('/api/v1/children?search=87000000001').expect(200);
    expect(byPhone.body.items).toHaveLength(1);
    // Без права на контакты телефон не используется для поиска
    const salesPhone = await as('sales').get('/api/v1/children?search=87000000001').expect(200);
    expect(salesPhone.body.items).toHaveLength(0);
    const salesList = await as('sales').get('/api/v1/children').expect(200);
    expect(
      salesList.body.items.every(
        (c: { primaryParent: { contacts: unknown } | null }) =>
          !c.primaryParent || c.primaryParent.contacts === null,
      ),
    ).toBe(true);

    const cold = await as('a1').get('/api/v1/children?status=COLD').expect(200);
    expect(cold.body.items.map((c: { lastName: string }) => c.lastName)).toEqual(['Сидорова']);

    const page1 = await as('a1').get('/api/v1/children?pageSize=2&page=1&sortBy=name').expect(200);
    const page2 = await as('a1').get('/api/v1/children?pageSize=2&page=2&sortBy=name').expect(200);
    expect(page1.body.meta).toMatchObject({ total: 3, totalPages: 2 });
    expect(page1.body.items).toHaveLength(2);
    expect(page2.body.items).toHaveLength(1);
    await as('a1').get('/api/v1/children?pageSize=1000').expect(400);

    const age = await as('a1').get('/api/v1/children?ageFrom=10').expect(200);
    expect(age.body.items.map((c: { lastName: string }) => c.lastName)).toEqual(['Петров']);
  });

  // 14
  it('архивация без физического удаления и восстановление', async () => {
    const child = await createChild();
    await as('a1')
      .post(`/api/v1/children/${child.id}/archive`)
      .send({ reason: 'Переезд' })
      .expect(200);
    expect(await t.prisma.child.count({ where: { id: child.id, status: 'ARCHIVED' } })).toBe(1);
    const active = await as('a1').get('/api/v1/children').expect(200);
    expect(active.body.meta.total).toBe(0);
    const archived = await as('a1').get('/api/v1/children?status=ARCHIVED').expect(200);
    expect(archived.body.meta.total).toBe(1);
    await as('a1').patch(`/api/v1/children/${child.id}`).send({ firstName: 'Новое' }).expect(400);
    const restored = await as('a1')
      .post(`/api/v1/children/${child.id}/restore`)
      .send({ reason: 'Вернулись' })
      .expect(200);
    expect(restored.body.status).toBe('COLD');
  });

  // 15, 16
  it('отказ без прав и к чужому филиалу/организации (IDOR)', async () => {
    const child = await createChild('a1');
    await as('nobody').get('/api/v1/children').expect(403);
    await as('coach').post('/api/v1/children').send(childBody()).expect(403);
    await as('coach').patch(`/api/v1/children/${child.id}`).send({ firstName: 'X' }).expect(403);
    // Пользователь филиала A2 не видит ребёнка филиала A1
    await as('a2').get(`/api/v1/children/${child.id}`).expect(404);
    await as('a2').patch(`/api/v1/children/${child.id}`).send({ firstName: 'X' }).expect(404);
    await as('a2').get(`/api/v1/children/${child.id}/history`).expect(404);
    const list = await as('a2').get('/api/v1/children').expect(200);
    expect(list.body.meta.total).toBe(0);
    // Нельзя создать ребёнка в чужом филиале, подставив branchId
    await as('a1')
      .post('/api/v1/children')
      .send(childBody({ branchId: f.branchB1 }))
      .expect(403);
    // Организационный руководитель A видит оба филиала, но не франчайзи B
    await as('org').get(`/api/v1/children/${child.id}`).expect(200);
    const childB = await createChild('admin', {
      branchId: f.branchB1,
      lastName: 'Франчайзинговый',
    });
    await as('org').get(`/api/v1/children/${childB.id}`).expect(404);
    // Родителя чужой организации нельзя привязать
    const parentB = await t.prisma.parent.create({
      data: {
        organizationId: f.orgB,
        homeBranchId: f.branchB1,
        lastName: 'Чужой',
        firstName: 'Родитель',
        phone: '+77000000077',
        searchName: 'чужой родитель',
      },
    });
    await as('a1')
      .post(`/api/v1/children/${child.id}/parents`)
      .send({ parentId: parentB.id, relationshipType: 'OTHER' })
      .expect(404);
  });

  // 17, 18
  it('ИИН шифруется, не возвращается в обычных ответах и доступен только по праву с аудитом', async () => {
    const iin = syntheticIin('17051450000');
    // Без children.iin.read указать ИИН нельзя
    await as('a1').post('/api/v1/children').send(childBody({ iin })).expect(403);
    const created = await as('org').post('/api/v1/children').send(childBody({ iin })).expect(201);
    expect(JSON.stringify(created.body)).not.toContain(iin);
    expect(created.body.hasIin).toBe(true);

    const stored = await t.prisma.child.findUniqueOrThrow({ where: { id: created.body.id } });
    expect(stored.iinEncrypted).not.toContain(iin);
    expect(stored.iinHash).toMatch(/^[0-9a-f]{64}$/);

    const list = await as('a1').get('/api/v1/children').expect(200);
    expect(JSON.stringify(list.body)).not.toContain(iin);
    const detail = await as('a1').get(`/api/v1/children/${created.body.id}`).expect(200);
    expect(JSON.stringify(detail.body)).not.toContain(iin);

    await as('a1').get(`/api/v1/children/${created.body.id}/sensitive/iin`).expect(403);
    const revealed = await as('org')
      .get(`/api/v1/children/${created.body.id}/sensitive/iin`)
      .expect(200);
    expect(revealed.body.iin).toBe(iin);
    expect(revealed.headers['cache-control']).toContain('no-store');

    const found = await as('org').post('/api/v1/children/search/iin').send({ iin }).expect(200);
    expect(found.body.map((c: { id: string }) => c.id)).toEqual([created.body.id]);
    await as('a1').post('/api/v1/children/search/iin').send({ iin }).expect(403);

    const logs = await t.prisma.auditLog.findMany();
    expect(logs.map((l) => l.action)).toEqual(
      expect.arrayContaining(['child.iin_viewed', 'child.iin_searched']),
    );
    expect(JSON.stringify(logs)).not.toContain(iin);

    // Повтор ИИН в организации — конфликт; некорректная контрольная цифра — 400
    const dup = await as('org')
      .post('/api/v1/children')
      .send(childBody({ iin, firstName: 'Другой' }))
      .expect(409);
    expect(dup.body.code).toBe('CONFLICT');
    const badIin = `${iin.slice(0, 11)}${(Number(iin[11]) + 1) % 10}`;
    await as('org')
      .post('/api/v1/children')
      .send(childBody({ iin: badIin, firstName: 'Ещё' }))
      .expect(400);
  });

  // 19, 20
  it('документы: загрузка, скачивание и защита медицинских документов', async () => {
    const child = await createChild();
    const uploaded = await as('a1')
      .post(`/api/v1/children/${child.id}/documents`)
      .field('documentType', 'BIRTH_CERTIFICATE')
      .field('issuedAt', '2017-06-01')
      .attach('file', PDF, { filename: 'svidetelstvo.pdf', contentType: 'application/pdf' })
      .expect(201);
    expect(uploaded.body).toMatchObject({
      documentType: 'BIRTH_CERTIFICATE',
      isMedical: false,
      fileName: 'svidetelstvo.pdf',
    });

    const content = await as('a1')
      .get(`/api/v1/children/${child.id}/documents/${uploaded.body.id}/content`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect((content.body as Buffer).equals(PDF)).toBe(true);

    // Подмена типа: HTML под видом PDF отклоняется
    await as('a1')
      .post(`/api/v1/children/${child.id}/documents`)
      .field('documentType', 'OTHER')
      .attach('file', Buffer.from('<html>x</html>'), {
        filename: 'x.pdf',
        contentType: 'application/pdf',
      })
      .expect(415);

    // Медицинский документ: без права нельзя загрузить
    await as('a1')
      .post(`/api/v1/children/${child.id}/documents`)
      .field('documentType', 'MEDICAL_CERTIFICATE')
      .attach('file', PDF, { filename: 'med.pdf', contentType: 'application/pdf' })
      .expect(403);
    // Руководитель организации с правом загружает справку
    const medical = await as('org')
      .post(`/api/v1/children/${child.id}/documents`)
      .field('documentType', 'MEDICAL_CERTIFICATE')
      .field('expiresAt', '2099-01-01')
      .attach('file', PDF, { filename: 'med.pdf', contentType: 'application/pdf' })
      .expect(201);

    const listA1 = await as('a1').get(`/api/v1/children/${child.id}/documents`).expect(200);
    expect(listA1.body.items.map((d: { documentType: string }) => d.documentType)).toEqual([
      'BIRTH_CERTIFICATE',
    ]);
    expect(listA1.body.hiddenMedicalCount).toBe(1);
    await as('a1')
      .get(`/api/v1/children/${child.id}/documents/${medical.body.id}/content`)
      .expect(403);
    await as('org')
      .get(`/api/v1/children/${child.id}/documents/${medical.body.id}/content`)
      .expect(200);

    // Медицинский статус в реестре вычисляется из справок (без доступа к содержимому)
    // ТЗ 2.1.28: «Допущен»; прежнее значение фильтра VALID из сохранённых ссылок поддерживается.
    const list = await as('a1').get('/api/v1/children?medical=VALID').expect(200);
    expect(list.body.items[0].medical).toEqual({ status: 'CLEARED', validUntil: '2099-01-01' });
    const cleared = await as('a1').get('/api/v1/children?medical=CLEARED').expect(200);
    expect(cleared.body.meta.total).toBe(list.body.meta.total);
    const missing = await as('a1').get('/api/v1/children?medical=MISSING').expect(200);
    expect(missing.body.meta.total).toBe(0);
  });

  // 21
  it('комментарии: создание, редактирование только автором', async () => {
    const child = await createChild();
    const created = await as('a1')
      .post(`/api/v1/children/${child.id}/comments`)
      .send({ text: 'Первое занятие прошло хорошо' })
      .expect(201);
    expect(created.body[0]).toMatchObject({
      text: 'Первое занятие прошло хорошо',
      canEdit: true,
      edited: false,
    });
    const commentId = created.body[0].id;
    await as('org')
      .patch(`/api/v1/children/${child.id}/comments/${commentId}`)
      .send({ text: 'Чужая правка' })
      .expect(403);
    const edited = await as('a1')
      .patch(`/api/v1/children/${child.id}/comments/${commentId}`)
      .send({ text: 'Исправлено' })
      .expect(200);
    expect(edited.body[0]).toMatchObject({ text: 'Исправлено', edited: true });
    await as('a1').post(`/api/v1/children/${child.id}/comments`).send({ text: '   ' }).expect(400);
  });

  // 23
  it('возможные дубли: предупреждение с кандидатами только из своей области', async () => {
    const existing = await createChild('a1');
    const warn = await as('a1')
      .post('/api/v1/children')
      .send(childBody({ lastName: 'ТЕСТОВ', firstName: 'тимур' }))
      .expect(409);
    expect(warn.body.code).toBe('POSSIBLE_DUPLICATE');
    expect(warn.body.conflicts[0].id).toBe(existing.id);
    await as('a1')
      .post('/api/v1/children')
      .send(childBody({ confirmDuplicate: true }))
      .expect(201);
    // Пользователь другого филиала не узнаёт о ребёнке A1 и создаёт свою карточку
    await as('a2')
      .post('/api/v1/children')
      .send(childBody({ branchId: f.branchA2 }))
      .expect(201);
    // Однофамилец с другой датой рождения — не дубль
    await as('a1')
      .post('/api/v1/children')
      .send(childBody({ birthDate: '2018-01-01' }))
      .expect(201);

    await createParent('a1');
    const parentDup = await as('a1')
      .post('/api/v1/parents')
      .send({ ...parentFields({ firstName: 'Другая' }), branchId: f.branchA1 })
      .expect(409);
    expect(parentDup.body.code).toBe('POSSIBLE_DUPLICATE');
    await as('a1')
      .post('/api/v1/parents')
      .send({
        ...parentFields({ firstName: 'Другая' }),
        branchId: f.branchA1,
        confirmDuplicate: true,
      })
      .expect(201);
    // К1: у каждого из четырёх детей свой новый родитель + два родителя, созданных напрямую.
    expect(await t.prisma.parent.count()).toBe(6);
  });

  // 24
  it('в карточках нет вымышленных финансовых данных', async () => {
    const parent = await createParent();
    const child = await createChild('a1', {
      existingParent: { parentId: parent.id, relationshipType: 'MOTHER' },
    });
    const detail = await as('a1').get(`/api/v1/children/${child.id}`).expect(200);
    for (const key of ['services', 'groups', 'coaches', 'finance', 'attendance', 'nextLesson']) {
      expect(detail.body.integrations[key].status).toBe('NOT_CONNECTED');
    }
    expect(detail.body.integrations.finance).not.toHaveProperty('data');
    const parents = await as('a1').get('/api/v1/parents').expect(200);
    expect(parents.body.items[0].familyDebt).toEqual({
      status: 'NOT_CONNECTED',
      module: 'finance',
    });
  });

  it('согласия: история событий и текущее состояние; выборка для рассылки учитывает согласие', async () => {
    const withConsent = await createParent();
    const withoutConsent = await createParent('a1', { phone: '+77000000003', firstName: 'Ольга' });
    await createChild('a1', {
      existingParent: { parentId: withConsent.id, relationshipType: 'MOTHER' },
    });
    await createChild('a1', {
      firstName: 'Лев',
      existingParent: { parentId: withoutConsent.id, relationshipType: 'MOTHER' },
    });

    const empty = await as('a1').get(`/api/v1/parents/${withConsent.id}/consents`).expect(200);
    expect(empty.body.states.every((s: { current: unknown }) => s.current === null)).toBe(true);

    await as('a1')
      .post(`/api/v1/parents/${withConsent.id}/consents`)
      .send({
        consentType: 'COMMUNICATIONS',
        action: 'GRANTED',
        textVersion: 'v1',
        source: 'PAPER',
      })
      .expect(201);
    await as('a1')
      .post(`/api/v1/parents/${withConsent.id}/consents`)
      .send({
        consentType: 'PERSONAL_DATA_PROCESSING',
        action: 'GRANTED',
        textVersion: 'v1',
        source: 'PAPER',
      })
      .expect(201);
    const consents = await as('a1').get(`/api/v1/parents/${withConsent.id}/consents`).expect(200);
    expect(consents.body.history).toHaveLength(2);
    expect(
      consents.body.states.find((s: { consentType: string }) => s.consentType === 'COMMUNICATIONS')
        .current,
    ).toBe('GRANTED');

    await as('a1').post('/api/v1/communications/audience-preview').send({}).expect(403);
    const preview = await as('org')
      .post('/api/v1/communications/audience-preview')
      .send({})
      .expect(200);
    expect(preview.body).toMatchObject({ totalParents: 2, eligible: 1, excludedNoConsent: 1 });
    expect(JSON.stringify(preview.body)).not.toContain('+7700');
  });

  it('список доступных филиалов учитывает область', async () => {
    const own = await as('a1')
      .get('/api/v1/access/branches?permission=children.create')
      .expect(200);
    expect(own.body.map((b: { id: string }) => b.id)).toEqual([f.branchA1]);
    const org = await as('org')
      .get('/api/v1/access/branches?permission=children.create')
      .expect(200);
    expect(org.body).toHaveLength(2);
  });
});
