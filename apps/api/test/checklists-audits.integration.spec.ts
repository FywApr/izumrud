import { PERMISSIONS, type PermissionCode } from '@izumrud/shared';
import sharp from 'sharp';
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
import { grantFranchisePackage } from './support/test-app.js';

/** Конструктор чек-листов, стандарты и аудиты (ТЗ 2.5.8, 2.5.11, 2.5.12; ADR-070). Реальная PostgreSQL *_test. */
const P = PERMISSIONS;
const api = '/api/v1';

const FR_ADMIN: PermissionCode[] = [
  P.CHECKLISTS_TEMPLATES_MANAGE,
  P.CHECKLISTS_READ,
  P.CHECKLISTS_EXECUTE,
  P.STANDARDS_READ,
  P.AUDITS_READ,
  P.TASKS_READ,
];
const BRANCH_STAFF: PermissionCode[] = [P.CHECKLISTS_READ, P.CHECKLISTS_EXECUTE, P.TASKS_READ];
const NO_ACCESS: PermissionCode[] = [P.BRANCHES_READ];

const SECTIONS = [
  {
    title: 'Открытие филиала',
    items: [
      { title: 'Чекбокс', answerType: 'CHECKBOX', required: true },
      { title: 'Фото зала', answerType: 'PHOTO', required: true },
      { title: 'Комментарий', answerType: 'COMMENT', required: false },
      { title: 'Подпись', answerType: 'SIGNATURE', required: true },
      { title: 'Дата проверки', answerType: 'DATE', required: false },
      { title: 'Текст', answerType: 'TEXT', required: true },
      { title: 'Выбор', answerType: 'SELECT', required: true, options: ['да', 'нет'] },
    ],
  },
];

describe('Чек-листы, стандарты и аудиты (integration, PostgreSQL)', () => {
  let t: TestApp;
  const storage = new FakeStorage();
  const tokens: Record<string, string> = {};
  const f: Record<string, string> = {};
  let png: Buffer;
  const http = () => request(t.app.getHttpServer());
  const as = (who: string, m: 'get' | 'post' | 'patch' | 'put' | 'delete', url: string) =>
    http()[m](`${api}${url}`).set('Authorization', `Bearer ${tokens[who]}`);

  beforeAll(async () => {
    t = await createTestApp({ storage });
    png = await sharp({ create: { width: 24, height: 24, channels: 3, background: '#ffffff' } })
      .png()
      .toBuffer();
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

  async function addFranchise(k: string) {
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
    await addFranchise('1');
    await addFranchise('2');
  });

  // ---------------------------------------------------------------- helpers

  async function createTemplate(
    who: string,
    body: Record<string, unknown>,
    publish = true,
  ): Promise<string> {
    const r = await as(who, 'post', '/checklists/templates').send({ sections: SECTIONS, ...body });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const id = r.body.id as string;
    if (publish) await as(who, 'post', `/checklists/templates/${id}/publish`).expect(200);
    return id;
  }

  async function assignBranch(who: string, templateId: string, org: string, branch: string) {
    const r = await as(who, 'post', `/checklists/templates/${templateId}/assignments`).send({
      targetType: 'BRANCH',
      organizationId: f[org],
      branchId: f[branch],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
  }

  type Run = {
    id: string;
    status: string;
    sections: { items: { id: string; title: string }[] }[];
  };
  const itemId = (run: Run, title: string) =>
    run.sections.flatMap((s) => s.items).find((i) => i.title === title)!.id;

  async function startRun(who: string, templateId: string, branch: string) {
    const r = await as(who, 'post', '/checklists/runs').send({ templateId, branchId: f[branch] });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body as Run;
  }

  async function upload(
    who: string,
    base: string,
    runId: string,
    fields: Record<string, string>,
    buf: Buffer = png,
    name = 'photo.png',
  ) {
    let req = as(who, 'post', `${base}/${runId}/files`).attach('file', buf, name);
    for (const [k, v] of Object.entries(fields)) req = req.field(k, v);
    return req;
  }

  async function fillAll(who: string, run: Run) {
    await as(who, 'put', `/checklists/runs/${run.id}/answers/${itemId(run, 'Чекбокс')}`)
      .send({ valueBool: true })
      .expect(200);
    await as(who, 'put', `/checklists/runs/${run.id}/answers/${itemId(run, 'Текст')}`)
      .send({ valueText: 'Всё в порядке' })
      .expect(200);
    await as(who, 'put', `/checklists/runs/${run.id}/answers/${itemId(run, 'Выбор')}`)
      .send({ valueOption: 'да' })
      .expect(200);
    await as(who, 'put', `/checklists/runs/${run.id}/answers/${itemId(run, 'Подпись')}`)
      .send({ signature: 'ACKNOWLEDGEMENT' })
      .expect(200);
    const up = await upload(who, '/checklists/runs', run.id, {
      kind: 'PHOTO',
      itemId: itemId(run, 'Фото зала'),
    });
    expect(up.status, JSON.stringify(up.body)).toBe(201);
    return up.body.id as string;
  }

  // ---------------------------------------------------------------- шаблоны и версии

  it('версии шаблона: опубликованная неизменяема, правка создаёт новую версию, прохождение держит свою', async () => {
    const id = await createTemplate('hq', {
      title: 'Открытие',
      purpose: 'GENERAL',
      organizationId: null,
    });
    await assignBranch('hq', id, 'org1', 'br1');
    const run = await startRun('staff1', id, 'br1');

    const draft = await as('hq', 'put', `/checklists/templates/${id}/draft`).send({
      title: 'Открытие (v2)',
      sections: [
        {
          title: 'Новый раздел',
          items: [{ title: 'Только текст', answerType: 'TEXT', required: true }],
        },
      ],
    });
    expect(draft.status, JSON.stringify(draft.body)).toBe(200);
    expect(draft.body.draft.version).toBe(2);
    expect(draft.body.published.version).toBe(1);
    // Повторное сохранение — тот же черновик, не третья версия.
    const again = await as('hq', 'put', `/checklists/templates/${id}/draft`).send({
      title: 'Открытие (v2)',
      sections: [
        {
          title: 'Новый раздел',
          items: [{ title: 'Только текст', answerType: 'TEXT', required: true }],
        },
      ],
    });
    expect(again.body.draft.version).toBe(2);
    // Версия 1 осталась прежней.
    const v1 = await as('hq', 'get', `/checklists/templates/${id}/versions/1`).expect(200);
    expect(v1.body.sections[0].items).toHaveLength(7);
    // Франчайзи без права управления черновик не видит.
    const seen = await as('staff1', 'get', `/checklists/templates/${id}`).expect(200);
    expect(seen.body.draft).toBeNull();
    await as('hq', 'post', `/checklists/templates/${id}/publish`).expect(200);
    const after = await as('hq', 'get', `/checklists/templates/${id}`).expect(200);
    expect(after.body.published.version).toBe(2);
    // Старое прохождение работает по версии 1.
    const old = await as('staff1', 'get', `/checklists/runs/${run.id}`).expect(200);
    expect(old.body.template.version).toBe(1);

    // БД не даёт изменить опубликованную версию в обход API.
    await expect(
      t.prisma.$executeRawUnsafe(
        `UPDATE checklist_items SET title = 'взлом' WHERE version_id = (SELECT id FROM checklist_template_versions WHERE template_id = '${id}' AND version = 1)`,
      ),
    ).rejects.toThrow(/immutable/);
    await expect(
      t.prisma.$executeRawUnsafe(
        `UPDATE checklist_template_versions SET title = 'x' WHERE template_id = '${id}' AND version = 1`,
      ),
    ).rejects.toThrow(/immutable/);
    await expect(
      t.prisma.$executeRawUnsafe(
        `DELETE FROM checklist_template_versions WHERE template_id = '${id}' AND version = 1`,
      ),
    ).rejects.toThrow(/immutable/);
  });

  it('валидация структуры: SELECT без вариантов, пустой раздел при публикации, лишние варианты', async () => {
    const bad = await as('hq', 'post', '/checklists/templates').send({
      title: 'x',
      purpose: 'GENERAL',
      sections: [
        {
          title: 'Р',
          items: [{ title: 'A', answerType: 'SELECT', required: true, options: ['один'] }],
        },
      ],
    });
    expect(bad.status).toBe(400);
    const empty = await as('hq', 'post', '/checklists/templates').send({
      title: 'x',
      purpose: 'GENERAL',
      sections: [],
    });
    expect(empty.status).toBe(201); // черновик может быть пустым
    const pub = await as('hq', 'post', `/checklists/templates/${empty.body.id}/publish`);
    expect(pub.status).toBe(400);
    const foreignOptions = await as('hq', 'post', '/checklists/templates').send({
      title: 'x',
      purpose: 'GENERAL',
      sections: [
        {
          title: 'Р',
          items: [{ title: 'A', answerType: 'TEXT', required: true, options: ['a', 'b'] }],
        },
      ],
    });
    expect(foreignOptions.status).toBe(400);
  });

  it('архивный шаблон нельзя назначить и запустить; управление чужим шаблоном запрещено', async () => {
    const id = await createTemplate('fr1', {
      title: 'Свой',
      purpose: 'GENERAL',
      organizationId: f.org1,
    });
    await as('fr1', 'post', `/checklists/templates/${id}/archive`).expect(200);
    const r = await as('fr1', 'post', `/checklists/templates/${id}/assignments`).send({
      targetType: 'ORGANIZATION',
      organizationId: f.org1,
    });
    expect(r.status).toBe(409);
    // Франчайзи 2 шаблон организации 1 не видит.
    await as('fr2', 'get', `/checklists/templates/${id}`).expect(404);
    await as('fr2', 'put', `/checklists/templates/${id}/draft`)
      .send({ title: 'x', sections: [] })
      .expect(404);
  });

  it('кандидаты в исполнители назначения: только своя организация, только право управления шаблонами, минимум полей', async () => {
    const org = f.org1!;
    const mk = async (key: string, orgKey: string, name: string) => {
      const orgId = f[orgKey]!;
      const emp = await t.prisma.employee.create({
        data: {
          organizationId: orgId,
          lastName: name,
          firstName: 'Тест',
          searchName: `${name} тест`.toLowerCase(),
          hiredOn: new Date('2026-01-01'),
          userId: f[`user${key}`] ?? null,
        },
      });
      const pos = await t.prisma.position.create({
        data: { organizationId: orgId, name: `Должность ${name}` },
      });
      await t.prisma.employeeAssignment.create({
        data: {
          organizationId: orgId,
          employeeId: emp.id,
          branchId: f[orgKey === 'org1' ? 'br1' : 'br2']!,
          positionId: pos.id,
          validFrom: new Date('2026-01-01'),
        },
      });
    };
    await mk('staff1', 'org1', 'Первый');
    await mk('staff2', 'org2', 'Второй');
    const ok = await as('fr1', 'get', `/checklists/employee-candidates?organizationId=${org}`);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body).toHaveLength(1);
    expect(Object.keys(ok.body[0]).sort()).toEqual(['name', 'position', 'userId']);
    expect(ok.body[0].userId).toBe(f.userstaff1);
    // чужая организация и отсутствие права — 403
    expect(
      (await as('fr1', 'get', `/checklists/employee-candidates?organizationId=${f.org2}`)).status,
    ).toBe(403);
    expect(
      (await as('staff1', 'get', `/checklists/employee-candidates?organizationId=${org}`)).status,
    ).toBe(403);
  });

  // ---------------------------------------------------------------- прохождение

  it('все типы ответов проверяются; обязательные пункты блокируют завершение; завершённое неизменяемо', async () => {
    const id = await createTemplate('hq', {
      title: 'Открытие',
      purpose: 'GENERAL',
      organizationId: null,
    });
    // Не назначен — нельзя.
    const denied = await as('staff1', 'post', '/checklists/runs').send({
      templateId: id,
      branchId: f.br1,
    });
    expect(denied.status).toBe(403);
    await assignBranch('hq', id, 'org1', 'br1');
    const run = await startRun('staff1', id, 'br1');
    const ans = (title: string, body: object) =>
      as('staff1', 'put', `/checklists/runs/${run.id}/answers/${itemId(run, title)}`).send(body);

    expect((await ans('Выбор', { valueOption: 'возможно' })).status).toBe(400);
    expect((await ans('Дата проверки', { valueDate: '2026-02-30' })).status).toBe(400);
    expect((await ans('Дата проверки', { valueDate: '2026-12-01' })).status).toBe(200);
    expect((await ans('Чекбокс', { valueText: 'не то поле' })).status).toBe(400);
    expect((await ans('Текст', { valueText: 'x', verdict: 'PASS' })).status).toBe(400); // вердикт только в аудите
    expect((await ans('Комментарий', { comment: 'примечание' })).status).toBe(200);
    expect((await ans('Подпись', { signature: 'ACKNOWLEDGEMENT', valueBool: true })).status).toBe(
      400,
    );

    const incomplete = await as('staff1', 'post', `/checklists/runs/${run.id}/complete`);
    expect(incomplete.status).toBe(400);
    const missing = (incomplete.body.details as { field: string }[]).map((d) => d.field);
    for (const title of ['Чекбокс', 'Фото зала', 'Подпись', 'Текст', 'Выбор'])
      expect(missing).toContain(`items.${itemId(run, title)}`);
    expect(missing).not.toContain(`items.${itemId(run, 'Комментарий')}`);

    await fillAll('staff1', run);
    const done = await as('staff1', 'post', `/checklists/runs/${run.id}/complete`).expect(200);
    expect(done.body.status).toBe('COMPLETED');
    expect(done.body.facts.requiredAnswered).toBe(done.body.facts.requiredTotal);
    // После завершения — только чтение.
    expect((await ans('Текст', { valueText: 'правка' })).status).toBe(409);
    await as('staff1', 'post', `/checklists/runs/${run.id}/complete`).expect(409);
    const events = (done.body.events as { kind: string }[]).map((e) => e.kind);
    expect(events).toContain('STARTED');
    expect(events).toContain('COMPLETED');
    // Обход через БД блокируется триггером.
    await expect(
      t.prisma.$executeRawUnsafe(
        `UPDATE checklist_answers SET value_text = 'x' WHERE run_id = '${run.id}'`,
      ),
    ).rejects.toThrow(/immutable/);
    await expect(
      t.prisma.$executeRawUnsafe(`DELETE FROM checklist_run_events WHERE run_id = '${run.id}'`),
    ).rejects.toThrow(/append-only/);
  });

  it('подпись: отметка и изображение с автором и временем, явно не ЭЦП (API и БД)', async () => {
    const id = await createTemplate('hq', {
      title: 'Открытие',
      purpose: 'GENERAL',
      organizationId: null,
    });
    await assignBranch('hq', id, 'org1', 'br1');
    const run = await startRun('staff1', id, 'br1');
    const sigItem = itemId(run, 'Подпись');

    const ack = await as('staff1', 'put', `/checklists/runs/${run.id}/answers/${sigItem}`)
      .send({ signature: 'ACKNOWLEDGEMENT' })
      .expect(200);
    const sig = (
      ack.body as {
        sections: { items: { id: string; answer: { signature: Record<string, unknown> } }[] }[];
      }
    ).sections[0]!.items.find((i) => i.id === sigItem)!.answer.signature;
    expect(sig).toMatchObject({
      kind: 'ACKNOWLEDGEMENT',
      isLegallySignificantESignature: false,
      signedBy: { id: f.userstaff1 },
    });
    expect(String(sig.notice)).toMatch(/Не является электронной цифровой подписью/);
    expect(typeof sig.signedAt).toBe('string');
    expect(ack.body.signatureNotice).toBeTruthy();

    // Изображение росчерка: заменяет отметку, автор — загрузивший.
    const up = await upload('staff1', '/checklists/runs', run.id, {
      kind: 'SIGNATURE',
      itemId: sigItem,
    });
    expect(up.status, JSON.stringify(up.body)).toBe(201);
    const dup = await upload('staff1', '/checklists/runs', run.id, {
      kind: 'SIGNATURE',
      itemId: sigItem,
    });
    expect(dup.status).toBe(409);
    const view = await as('staff1', 'get', `/checklists/runs/${run.id}`).expect(200);
    const sig2 = view.body.sections[0].items.find((i: { id: string }) => i.id === sigItem).answer
      .signature;
    expect(sig2.kind).toBe('DRAWN_IMAGE');
    expect(sig2.isLegallySignificantESignature).toBe(false);
    // Подпись нельзя приложить к пункту другого типа.
    const wrong = await upload('staff1', '/checklists/runs', run.id, {
      kind: 'SIGNATURE',
      itemId: itemId(run, 'Текст'),
    });
    expect(wrong.status).toBe(400);
    // БД не допускает пометку «квалифицированная ЭЦП».
    await expect(
      t.prisma.$executeRawUnsafe(
        `UPDATE checklist_answers SET is_qualified_esignature = true WHERE run_id = '${run.id}'`,
      ),
    ).rejects.toThrow(/not_qualified_esignature/);
    // Удаление изображения снимает подпись.
    await as('staff1', 'delete', `/checklists/runs/${run.id}/files/${up.body.id}`).expect(204);
    const view2 = await as('staff1', 'get', `/checklists/runs/${run.id}`).expect(200);
    expect(
      view2.body.sections[0].items.find((i: { id: string }) => i.id === sigItem).answer.signature,
    ).toBeNull();
  });

  it('файлы: тип по содержимому, приватность и изоляция организаций', async () => {
    const id = await createTemplate('hq', {
      title: 'Открытие',
      purpose: 'GENERAL',
      organizationId: null,
    });
    await assignBranch('hq', id, 'org1', 'br1');
    await assignBranch('hq', id, 'org2', 'br2');
    const run = await startRun('staff1', id, 'br1');
    const photoItem = itemId(run, 'Фото зала');
    const txt = await upload(
      'staff1',
      '/checklists/runs',
      run.id,
      { kind: 'PHOTO', itemId: photoItem },
      Buffer.from('hello'),
      'a.png',
    );
    expect(txt.status).toBe(415);
    const pdf = await upload(
      'staff1',
      '/checklists/runs',
      run.id,
      { kind: 'PHOTO', itemId: photoItem },
      Buffer.from('%PDF-1.4\n%%EOF\n'),
      'a.pdf',
    );
    expect(pdf.status).toBe(415); // фото — только изображения
    const noTarget = await upload('staff1', '/checklists/runs', run.id, { kind: 'PHOTO' });
    expect(noTarget.status).toBe(400);
    const ok = await upload('staff1', '/checklists/runs', run.id, {
      kind: 'PHOTO',
      itemId: photoItem,
    });
    expect(ok.status).toBe(201);
    const stored = await t.prisma.storedFile.findUniqueOrThrow({ where: { id: ok.body.id } });
    expect(stored.organizationId).toBe(f.org1);
    expect(stored.category).toBe('checklist');
    expect(JSON.stringify(ok.body)).not.toContain('storageKey');

    await as('staff1', 'get', `/checklists/runs/${run.id}/files/${ok.body.id}/download`).expect(
      200,
    );
    // Другая организация: ни прохождение, ни файл.
    await as('staff2', 'get', `/checklists/runs/${run.id}`).expect(404);
    await as('staff2', 'get', `/checklists/runs/${run.id}/files/${ok.body.id}/download`).expect(
      404,
    );
    await as('fr2', 'get', `/checklists/runs/${run.id}/files/${ok.body.id}/download`).expect(404);
    // Файл другой организации нельзя привязать на уровне БД.
    const foreign = await t.prisma.storedFile.create({
      data: {
        organizationId: f.org2!,
        storageKey: 'x/foreign',
        originalName: 'f.png',
        contentType: 'image/png',
        sizeBytes: 1,
        checksumSha256: 'a'.repeat(64),
        category: 'checklist',
      },
    });
    const runRow = await t.prisma.checklistRun.findUniqueOrThrow({ where: { id: run.id } });
    await expect(
      t.prisma.checklistFile.create({
        data: {
          runId: runRow.id,
          fileId: foreign.id,
          kind: 'ATTACHMENT',
          addedById: f.userstaff1!,
        },
      }),
    ).rejects.toThrow(/organization/);
    // Сотрудник другого филиала той же организации не исполняет чужое прохождение.
    await as('hq', 'put', `/checklists/runs/${run.id}/answers/${photoItem}`).send({}).expect(403);
  });

  it('чек-лист гейтится пакетом франчайзи: без функции «checklists» — 403, а аудиты (ядро) доступны', async () => {
    const org = await t.prisma.organization.create({
      data: { name: 'Франчайзи без пакета', type: 'FRANCHISE' },
    });
    await grantFranchisePackage(t.prisma, org.id, ['children']);
    const br = await t.prisma.branch.create({
      data: { organizationId: org.id, name: 'Ф3', city: 'Астана' },
    });
    await createUser(t.prisma, {
      email: 'fr3@test.local',
      role: 'administrator',
      scopeType: 'ORGANIZATION',
      organizationId: org.id,
    });
    tokens.fr3 = (await login(t.app, 'fr3@test.local')).accessToken;
    // Функция чек-листов выключена пакетом: управление, прохождение и сводка закрыты...
    const hqTpl = await createTemplate('hq', {
      title: 'Сетевой',
      purpose: 'GENERAL',
      organizationId: null,
    });
    expect(
      (
        await as('fr3', 'post', '/checklists/templates').send({
          title: 'x',
          purpose: 'GENERAL',
          organizationId: org.id,
          sections: SECTIONS,
        })
      ).status,
    ).toBe(403);
    expect(
      (await as('fr3', 'post', '/checklists/runs').send({ templateId: hqTpl, branchId: br.id }))
        .status,
    ).toBe(403);
    expect((await as('fr3', 'get', '/checklists/summary')).status).toBe(403);
    // ...шаблоны общего назначения не видны, а аудиты и стандарты (ядро) доступны.
    const list = await as('fr3', 'get', '/checklists/templates').expect(200);
    expect(list.body.items).toHaveLength(0);
    expect((await as('fr3', 'get', '/audits')).status).toBe(200);
    expect((await as('fr3', 'get', '/standards')).status).toBe(200);
  });

  // ---------------------------------------------------------------- стандарты

  it('стандарты: сетевой ресурс — ведёт только «Сеть», читают франчайзи, версии неизменяемы', async () => {
    const created = await as('hq', 'post', '/standards').send({
      code: 'STD-SERVICE',
      title: 'Стандарт сервиса',
      body: 'Версия 1 текста стандарта',
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = created.body.id as string;
    const v2 = await as('hq', 'post', `/standards/${id}/versions`).send({
      body: 'Версия 2',
      changeNote: 'уточнение',
    });
    expect(v2.status).toBe(201);
    expect(v2.body.currentVersion.version).toBe(2);
    expect(v2.body.versionsCount).toBe(2);

    const list = await as('fr1', 'get', '/standards').expect(200);
    expect(list.body.items.map((s: { code: string }) => s.code)).toEqual(['STD-SERVICE']);
    await as('fr2', 'get', `/standards/${id}`).expect(200);
    // Франчайзи не ведёт реестр (нет права) — 403; дубль кода — 409.
    await as('fr1', 'post', '/standards').send({ code: 'X', title: 'x', body: 'x' }).expect(403);
    await as('hq', 'post', '/standards')
      .send({ code: 'STD-SERVICE', title: 'x', body: 'x' })
      .expect(409);
    await expect(
      t.prisma.$executeRawUnsafe(
        `UPDATE standard_versions SET body = 'взлом' WHERE standard_id = '${id}'`,
      ),
    ).rejects.toThrow(/append-only/);
    await as('hq', 'post', `/standards/${id}/archive`).expect(200);
    await as('fr1', 'get', `/standards/${id}`).expect(404);
    await as('none', 'get', '/standards').expect(403);
  });

  // ---------------------------------------------------------------- аудиты

  async function auditSetup() {
    const std = await as('hq', 'post', '/standards').send({
      code: 'STD-1',
      title: 'Стандарт 1',
      body: 'Текст',
    });
    const tpl = await createTemplate('hq', {
      title: 'Аудит стандарта 1',
      purpose: 'AUDIT',
      organizationId: null,
      standardId: std.body.id,
      sections: [
        {
          title: 'Зал',
          items: [
            { title: 'Чистота', answerType: 'CHECKBOX', required: true },
            { title: 'Оборудование', answerType: 'CHECKBOX', required: true, weight: '2' },
            { title: 'Замечания по залу', answerType: 'COMMENT', required: false },
          ],
        },
      ],
    });
    const r = await as('hq', 'post', '/audits').send({ templateId: tpl, branchId: f.br1 });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return { tpl, audit: r.body as Run & { facts: Record<string, unknown> } };
  }

  it('аудит: нарушения, подтверждающие файлы, задачи на исправление, факты без рейтинга', async () => {
    const { audit } = await auditSetup();
    const clean = itemId(audit, 'Чистота');
    const equip = itemId(audit, 'Оборудование');
    const set = (item: string, body: object) =>
      as('hq', 'put', `/audits/${audit.id}/answers/${item}`).send(body);
    expect((await set(clean, { verdict: 'PASS' })).status).toBe(200);
    expect((await set(equip, { verdict: 'FAIL', comment: 'сломан мат' })).status).toBe(200);

    // FAIL без замечания — завершить нельзя.
    const blocked = await as('hq', 'post', `/audits/${audit.id}/complete`);
    expect(blocked.status).toBe(400);

    const crit = await as('hq', 'post', `/audits/${audit.id}/findings`).send({
      itemId: equip,
      severity: 'CRITICAL',
      description: 'Оборудование небезопасно для детей',
    });
    expect(crit.status, JSON.stringify(crit.body)).toBe(201);
    const minor = await as('hq', 'post', `/audits/${audit.id}/findings`).send({
      severity: 'MINOR',
      description: 'Нет таблички',
    });
    expect(minor.status).toBe(201);
    const evidence = await upload('hq', '/audits', audit.id, {
      kind: 'ATTACHMENT',
      findingId: crit.body.id,
    });
    expect(evidence.status, JSON.stringify(evidence.body)).toBe(201);

    // Факты в процессе: рейтинга нет, веса заданы — методика не утверждена.
    const mid = await as('hq', 'get', `/audits/${audit.id}`).expect(200);
    expect(mid.body.facts.rating).toMatchObject({ value: null, status: 'METHODOLOGY_PENDING' });
    expect(mid.body.facts.findingsBySeverity).toEqual({ MINOR: 1, MAJOR: 0, CRITICAL: 1 });

    const done = await as('hq', 'post', `/audits/${audit.id}/complete`);
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.status).toBe('COMPLETED');
    expect(done.body.facts).toMatchObject({
      passed: 1,
      failed: 1,
      findingsTotal: 2,
      openCriticalFindings: 1,
    });
    expect(done.body.facts.rating.value).toBeNull();
    // Задачи на исправление — в общем механизме «Задачи», уровень филиала.
    expect(
      (done.body.findings as unknown[]).every((x) => (x as { task: unknown }).task !== null),
    ).toBe(true);
    const tasks = await t.prisma.task.findMany({
      where: { sourceKey: { startsWith: 'checklist-finding:' } },
    });
    expect(tasks).toHaveLength(2);
    expect(
      tasks.every(
        (x) => x.kind === 'GENERAL' && x.branchId === f.br1 && x.organizationId === f.org1,
      ),
    ).toBe(true);
    const rows = await t.prisma.checklistFinding.findMany({ where: { runId: audit.id } });
    expect(rows.every((r) => r.taskId !== null)).toBe(true);
    expect(await t.prisma.task.count()).toBe(2);
    // Содержание замечаний после завершения неизменяемо (БД), статус — меняется.
    await expect(
      t.prisma.$executeRawUnsafe(
        `UPDATE checklist_findings SET severity = 'MINOR' WHERE run_id = '${audit.id}'`,
      ),
    ).rejects.toThrow(/immutable/);
    await as('hq', 'post', `/audits/${audit.id}/findings`)
      .send({ severity: 'MINOR', description: 'поздно' })
      .expect(409);
    // Аудит нельзя открыть через маршруты чек-листов.
    await as('hq', 'get', `/checklists/runs/${audit.id}`).expect(404);
  });

  it('нарушения: критические видны ГО и владельцу, чужому франчайзи — нет; статус меняет только audits.manage', async () => {
    const { audit } = await auditSetup();
    const equip = itemId(audit, 'Оборудование');
    await as('hq', 'put', `/audits/${audit.id}/answers/${itemId(audit, 'Чистота')}`)
      .send({ verdict: 'PASS' })
      .expect(200);
    await as('hq', 'put', `/audits/${audit.id}/answers/${equip}`)
      .send({ verdict: 'FAIL' })
      .expect(200);
    const crit = await as('hq', 'post', `/audits/${audit.id}/findings`).send({
      itemId: equip,
      severity: 'CRITICAL',
      description: 'Критическое',
    });
    await as('hq', 'post', `/audits/${audit.id}/complete`).expect(200);

    // ГО (область «Сеть») видит критические по всем франчайзи.
    const hq = await as('hq', 'get', '/audits/findings?severity=CRITICAL&status=OPEN').expect(200);
    expect(hq.body.items).toHaveLength(1);
    expect(hq.body.items[0]).toMatchObject({
      organizationId: f.org1,
      severity: 'CRITICAL',
      status: 'OPEN',
    });
    // Франчайзи 1 видит свой аудит и нарушение; франчайзи 2 — ничего, и аудит для него 404.
    const own = await as('fr1', 'get', '/audits/findings').expect(200);
    expect(own.body.items).toHaveLength(1);
    await as('fr1', 'get', `/audits/${audit.id}`).expect(200);
    const other = await as('fr2', 'get', '/audits/findings').expect(200);
    expect(other.body.items).toHaveLength(0);
    await as('fr2', 'get', `/audits/${audit.id}`).expect(404);
    expect((await as('fr2', 'get', '/audits')).body.items).toHaveLength(0);
    // Сотрудник филиала без audits.read, без права — 403.
    await as('staff1', 'get', '/audits/findings').expect(403);
    await as('none', 'get', '/audits/summary').expect(403);

    // Статус: франчайзи (нет audits.manage) — 403; ГО — можно, с историей.
    await as('fr1', 'patch', `/audits/findings/${crit.body.id}/status`)
      .send({ status: 'FIXED' })
      .expect(403);
    const fixed = await as('hq', 'patch', `/audits/findings/${crit.body.id}/status`).send({
      status: 'FIXED',
      comment: 'исправлено',
    });
    expect(fixed.status, JSON.stringify(fixed.body)).toBe(200);
    const open = await as('hq', 'get', '/audits/findings?severity=CRITICAL&status=OPEN').expect(
      200,
    );
    expect(open.body.items).toHaveLength(0);
    const detail = await as('hq', 'get', `/audits/${audit.id}`).expect(200);
    expect((detail.body.events as { kind: string }[]).map((e) => e.kind)).toContain(
      'FINDING_STATUS',
    );
  });

  it('сводки: аудиты по организациям — факты без рейтинга; чек-листы — счётчики без процентов', async () => {
    const { audit } = await auditSetup();
    await as('hq', 'put', `/audits/${audit.id}/answers/${itemId(audit, 'Чистота')}`)
      .send({ verdict: 'PASS' })
      .expect(200);
    await as('hq', 'put', `/audits/${audit.id}/answers/${itemId(audit, 'Оборудование')}`)
      .send({ verdict: 'PASS' })
      .expect(200);
    await as('hq', 'post', `/audits/${audit.id}/findings`)
      .send({ severity: 'CRITICAL', description: 'Критическое без пункта' })
      .expect(201);
    await as('hq', 'post', `/audits/${audit.id}/complete`).expect(200);

    const s = await as('hq', 'get', '/audits/summary').expect(200);
    expect(s.body.totals).toMatchObject({ auditsCompleted: 1, openCriticalFindings: 1 });
    expect(s.body.rating.value).toBeNull();
    const org1 = s.body.byOrganization.find(
      (o: { organizationId: string }) => o.organizationId === f.org1,
    );
    expect(org1).toMatchObject({ auditsCompleted: 1, openCriticalFindings: 1, branchesAudited: 1 });
    // Франчайзи 2 в сводке — пусто; франчайзи 1 — только своя организация.
    expect(
      (await as('fr2', 'get', '/audits/summary').expect(200)).body.totals.auditsCompleted,
    ).toBe(0);
    const own = await as('fr1', 'get', '/audits/summary').expect(200);
    expect(
      own.body.byOrganization.map((o: { organizationId: string }) => o.organizationId),
    ).toEqual([f.org1]);

    const id = await createTemplate('hq', {
      title: 'Открытие',
      purpose: 'GENERAL',
      organizationId: null,
    });
    await assignBranch('hq', id, 'org1', 'br1');
    await startRun('staff1', id, 'br1');
    const cs = await as('hq', 'get', '/checklists/summary').expect(200);
    expect(cs.body.totals).toEqual({ started: 1, completed: 0, inProgress: 1, cancelled: 0 });
    expect(JSON.stringify(cs.body)).not.toMatch(/percent|rate/i);
    expect((await as('fr2', 'get', '/checklists/summary').expect(200)).body.totals.started).toBe(0);
  });

  // ---------------------------------------------------------------- изоляция

  it('изоляция организаций: чужой филиал, чужой шаблон, сетевые права и назначения', async () => {
    const own = await createTemplate('fr1', {
      title: 'Свой',
      purpose: 'GENERAL',
      organizationId: f.org1,
    });
    await assignBranch('fr1', own, 'org1', 'br1');
    // Франчайзи 1 не создаёт сетевых шаблонов и не назначает в чужой организации.
    const net = await as('fr1', 'post', '/checklists/templates').send({
      title: 'Сетевой',
      purpose: 'GENERAL',
      organizationId: null,
      sections: SECTIONS,
    });
    expect(net.status).toBe(403);
    const foreignTpl = await as('fr1', 'post', '/checklists/templates').send({
      title: 'x',
      purpose: 'GENERAL',
      organizationId: f.org2,
      sections: SECTIONS,
    });
    expect(foreignTpl.status).toBe(403);
    const netTpl = await createTemplate('hq', {
      title: 'Сетевой',
      purpose: 'GENERAL',
      organizationId: null,
    });
    const cross = await as('fr1', 'post', `/checklists/templates/${netTpl}/assignments`).send({
      targetType: 'ORGANIZATION',
      organizationId: f.org2,
    });
    expect(cross.status).toBe(403);
    // Сетевой шаблон виден франчайзи (ADR-063), свой шаблон org1 — не виден org2.
    const l2 = await as('fr2', 'get', '/checklists/templates').expect(200);
    expect(l2.body.items.map((x: { id: string }) => x.id)).toEqual([netTpl]);
    // Запуск в чужом филиале: 404 (не раскрываем наличие).
    await assignBranch('hq', netTpl, 'org1', 'br1');
    const r = await as('staff1', 'post', '/checklists/runs').send({
      templateId: netTpl,
      branchId: f.br2,
    });
    expect(r.status).toBe(404);
    // Шаблон организации 1 в филиале организации 2 — тоже нет.
    const r2 = await as('hq', 'post', '/checklists/runs').send({
      templateId: own,
      branchId: f.br2,
    });
    expect(r2.status).toBe(404);
    // БД: прохождение шаблона другой организации невозможно.
    const ver = await t.prisma.checklistTemplateVersion.findFirstOrThrow({
      where: { templateId: own, status: 'PUBLISHED' },
    });
    await expect(
      t.prisma.checklistRun.create({
        data: {
          templateId: own,
          versionId: ver.id,
          purpose: 'GENERAL',
          organizationId: f.org2!,
          branchId: f.br2!,
          executorId: f.userhq!,
          performedOn: new Date(),
          createdById: f.userhq!,
        },
      }),
    ).rejects.toThrow(/organization/);
  });

  it('аудит: исполнять может только аудитор; чужой не может менять; отмена фиксируется', async () => {
    const { audit } = await auditSetup();
    await as('fr1', 'put', `/audits/${audit.id}/answers/${itemId(audit, 'Чистота')}`)
      .send({ verdict: 'PASS' })
      .expect(403);
    const c = await as('hq', 'post', `/audits/${audit.id}/cancel`).send({
      reason: 'Ошибочно начат',
    });
    expect(c.status).toBe(200);
    expect(c.body.status).toBe('CANCELLED');
    await as('hq', 'put', `/audits/${audit.id}/answers/${itemId(audit, 'Чистота')}`)
      .send({ verdict: 'PASS' })
      .expect(409);
    const audits = await t.prisma.auditLog.count({ where: { action: { startsWith: 'audits.' } } });
    expect(audits).toBeGreaterThanOrEqual(2);
  });
});
