import { PERMISSIONS, type PermissionCode } from '@izumrud/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  FakeStorage,
  createFranchiseOrganization,
  createTestApp,
  createUser,
  grantFranchisePackage,
  login,
  resetDatabase,
  seedCatalog,
  type TestApp,
} from './support/test-app.js';

/** Единая библиотека (ТЗ 2.5.6, 2.5.12; ADR-071). Реальная PostgreSQL *_test. */
const P = PERMISSIONS;
const api = '/api/v1';
const READER: PermissionCode[] = [P.LIBRARY_READ];
const FR_MANAGER: PermissionCode[] = [P.LIBRARY_READ, P.LIBRARY_MANAGE];
const pdf = (tag: string) =>
  Buffer.from(`%PDF-1.4\n% ${tag}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF`);
const box = (type: string, size: number) => {
  const b = Buffer.alloc(size);
  b.writeUInt32BE(size, 0);
  b.write(type, 4, 'latin1');
  return b;
};
const mp4 = () => Buffer.concat([box('ftyp', 24), box('mdat', 32)]);

describe('Библиотека материалов (integration, PostgreSQL)', () => {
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
    const email = `${key.toLowerCase()}@test.local`;
    const u = await createUser(t.prisma, { ...p, email });
    f[`user${key}`] = u.id;
    tokens[key] = (await login(t.app, email)).accessToken;
  }

  beforeEach(async () => {
    storage.objects.clear();
    await resetDatabase(t.prisma);
    await seedCatalog(t.prisma, {
      administrator: READER,
      coach: READER,
      branch_manager: FR_MANAGER,
      sales_manager: [P.BRANCHES_READ],
    });
    f.hqOrg = (await t.prisma.organization.create({ data: { name: 'ГО', type: 'OWN' } })).id;
    for (const k of ['1', '2']) {
      const org = await createFranchiseOrganization(t.prisma, {
        data: { name: `Франчайзи ${k}`, type: 'FRANCHISE' },
      });
      f[`org${k}`] = org.id;
      f[`br${k}`] = (
        await t.prisma.branch.create({
          data: { organizationId: org.id, name: `Филиал ${k}`, city: 'Астана' },
        })
      ).id;
      await addUser(`adm${k}`, {
        role: 'administrator',
        scopeType: 'ORGANIZATION',
        organizationId: org.id,
      });
      await addUser(`mgr${k}`, {
        role: 'branch_manager',
        scopeType: 'ORGANIZATION',
        organizationId: org.id,
      });
    }
    await addUser('hq', { role: 'system_admin' });
    await addUser('coachHq', { role: 'coach', scopeType: 'NETWORK' });
    await addUser('noPerm', { role: 'sales_manager', scopeType: 'NETWORK' });
  });

  async function material(who: string, body: Record<string, unknown>) {
    const r = await as(who, 'post', '/library/materials').send({
      kind: 'INSTRUCTION',
      title: 'Инструкция',
      ...body,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.id as string;
  }
  async function publishFile(
    who: string,
    id: string,
    buf: Buffer,
    name = 'doc.pdf',
    note?: string,
  ) {
    let req = as(who, 'post', `/library/materials/${id}/versions`).attach('file', buf, name);
    if (note) req = req.field('changeNote', note);
    return req;
  }

  it('версии append-only: v1 → v2, текущая — последняя, старая версия скачивается, БД не даёт менять историю', async () => {
    const id = await material('hq', { title: 'Регламент открытия', kind: 'REGULATION' });
    expect((await publishFile('hq', id, pdf('v1'))).status).toBe(201);
    const second = await publishFile('hq', id, pdf('v2'), 'doc2.pdf', 'Обновили раздел 3');
    expect(second.status, JSON.stringify(second.body)).toBe(201);
    expect(second.body.versionsCount).toBe(2);
    expect(second.body.currentVersion.version).toBe(2);
    expect(second.body.versions.map((v: { version: number }) => v.version)).toEqual([2, 1]);

    const cur = await as('hq', 'get', `/library/materials/${id}/download`);
    expect(cur.status).toBe(200);
    expect(Buffer.from(cur.body).toString()).toContain('v2');
    const old = await as('hq', 'get', `/library/materials/${id}/versions/1/download`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect((old.body as Buffer).toString()).toContain('v1');
    expect(cur.headers['content-disposition']).toContain('attachment');
    expect(cur.headers['cache-control']).toContain('no-store');

    await expect(
      t.prisma.$executeRawUnsafe(`UPDATE library_material_versions SET change_note = 'x'`),
    ).rejects.toThrow();
    await expect(
      t.prisma.$executeRawUnsafe(`DELETE FROM library_material_versions`),
    ).rejects.toThrow();
    // Файл сетевого материала принадлежит организации ГО (тип OWN), не франчайзи.
    const v = await t.prisma.libraryMaterialVersion.findFirstOrThrow({
      where: { materialId: id, version: 1 },
      include: { file: true },
    });
    expect(v.file?.organizationId).toBe(f.hqOrg);
    expect(v.file?.category).toBe('library');
  });

  it('аудитория: материал для тренеров виден тренеру и управляющему, но не администратору; пустая аудитория — всем', async () => {
    const forCoaches = await material('hq', { title: 'Для тренеров', audiences: ['COACHES'] });
    const forAll = await material('hq', { title: 'Для всех' });
    for (const id of [forCoaches, forAll]) await publishFile('hq', id, pdf(id));

    const coachList = await as('coachHq', 'get', '/library/materials');
    expect(coachList.body.items.map((m: { title: string }) => m.title).sort()).toEqual([
      'Для всех',
      'Для тренеров',
    ]);
    const admList = await as('adm1', 'get', '/library/materials');
    expect(admList.body.items.map((m: { title: string }) => m.title)).toEqual(['Для всех']);
    expect((await as('adm1', 'get', `/library/materials/${forCoaches}`)).status).toBe(404);
    expect((await as('adm1', 'get', `/library/materials/${forCoaches}/download`)).status).toBe(404);
    expect((await as('hq', 'get', `/library/materials/${forCoaches}`)).status).toBe(200);
    // фильтр по разделу-аудитории
    const byAudience = await as('hq', 'get', '/library/materials?audience=COACHES');
    expect(byAudience.body.items).toHaveLength(1);
    // без права library.read — 403
    expect((await as('noPerm', 'get', '/library/materials')).status).toBe(403);
  });

  it('франчайзи видит сетевые материалы (ADR-063), но не материалы чужой организации; ведёт только свои', async () => {
    const net = await material('hq', { title: 'Брендбук', kind: 'BRANDBOOK' });
    await publishFile('hq', net, pdf('brand'));
    const own1 = await material('mgr1', {
      title: 'Свой регламент франчайзи 1',
      organizationId: f.org1,
    });
    await publishFile('mgr1', own1, pdf('own1'));

    const list1 = await as('adm1', 'get', '/library/materials');
    expect(list1.body.items.map((m: { title: string }) => m.title).sort()).toEqual([
      'Брендбук',
      'Свой регламент франчайзи 1',
    ]);
    const list2 = await as('adm2', 'get', '/library/materials');
    expect(list2.body.items.map((m: { title: string }) => m.title)).toEqual(['Брендбук']);
    expect((await as('adm2', 'get', `/library/materials/${own1}`)).status).toBe(404);
    expect((await as('adm2', 'get', `/library/materials/${own1}/download`)).status).toBe(404);
    expect((await as('adm1', 'get', `/library/materials/${net}/download`)).status).toBe(200);

    // франчайзи не ведёт сетевой ресурс и чужую организацию
    expect(
      (await as('mgr1', 'post', '/library/materials').send({ kind: 'PDF', title: 'Сетевой' }))
        .status,
    ).toBe(403);
    expect(
      (
        await as('mgr1', 'post', '/library/materials').send({
          kind: 'PDF',
          title: 'Чужой',
          organizationId: f.org2,
        })
      ).status,
    ).toBe(403);
    expect(
      (await as('mgr1', 'patch', `/library/materials/${net}`).send({ title: 'Взлом' })).status,
    ).toBe(404);
    expect(
      (
        await as('mgr1', 'post', `/library/materials/${net}/versions`).field(
          'externalUrl',
          'https://a.example.com/x',
        )
      ).status,
    ).toBe(404);
    expect(
      (await as('mgr2', 'patch', `/library/materials/${own1}`).send({ title: 'Взлом' })).status,
    ).toBe(404);
    // читатель без manage не пишет
    expect(
      (
        await as('adm1', 'post', '/library/materials').send({
          kind: 'PDF',
          title: 'X',
          organizationId: f.org1,
        })
      ).status,
    ).toBe(403);
    // файл материала организации принадлежит этой организации
    const v = await t.prisma.libraryMaterialVersion.findFirstOrThrow({
      where: { materialId: own1 },
      include: { file: true },
    });
    expect(v.file?.organizationId).toBe(f.org1);
    // триггер БД: файл чужой организации к материалу не привязать
    const foreign = await t.prisma.storedFile.create({
      data: {
        organizationId: f.org2!,
        storageKey: 'x/foreign',
        originalName: 'a.pdf',
        contentType: 'application/pdf',
        sizeBytes: 5,
        checksumSha256: 'a'.repeat(64),
        category: 'library',
      },
    });
    await expect(
      t.prisma.libraryMaterialVersion.create({
        data: { materialId: own1, version: 9, fileId: foreign.id, publishedById: f.userhq! },
      }),
    ).rejects.toThrow();
  });

  it('файлы: тип по содержимому, видео — только MP4 для видео-материала, внешняя ссылка — только безопасный https; архив скрывает материал', async () => {
    const doc = await material('hq', { title: 'Документ', kind: 'PDF' });
    const txt = await publishFile('hq', doc, Buffer.from('просто текст'), 'fake.pdf');
    expect(txt.status).toBe(415);
    const exe = await publishFile('hq', doc, Buffer.from('MZ\x90\x00'), 'x.pdf');
    expect(exe.status).toBe(415);
    expect((await publishFile('hq', doc, mp4(), 'v.mp4')).status).toBe(400); // не видео-материал
    // Только сигнатура ftyp без moov/mdat — не MP4.
    const fakeVideo = await material('hq', { title: 'Фейк', kind: 'VIDEO' });
    expect((await publishFile('hq', fakeVideo, box('ftyp', 24), 'v.mp4')).status).toBe(415);
    expect((await as('hq', 'post', `/library/materials/${doc}/versions`)).status).toBe(400); // ни файла, ни ссылки

    const video = await material('hq', { title: 'Видео', kind: 'VIDEO' });
    expect((await publishFile('hq', video, mp4(), 'v.mp4')).status).toBe(201);
    for (const url of [
      'http://video.example.com/x',
      'https://127.0.0.1/x',
      'https://user:p@video.example.com/x',
      'javascript:alert(1)',
      'https://intranet/x',
    ]) {
      const r = await as('hq', 'post', `/library/materials/${video}/versions`).field(
        'externalUrl',
        url,
      );
      expect(r.status, url).toBe(400);
    }
    const link = await as('hq', 'post', `/library/materials/${video}/versions`).field(
      'externalUrl',
      'https://video.example.com/watch?v=1',
    );
    expect(link.status, JSON.stringify(link.body)).toBe(201);
    expect(link.body.currentVersion.contentType).toBe('LINK');
    expect(link.body.currentVersion.file).toBeNull();
    // у ссылочной версии нет файла для скачивания
    expect((await as('hq', 'get', `/library/materials/${video}/download`)).status).toBe(400);
    // файл и ссылка одновременно — нельзя
    expect(
      (
        await as('hq', 'post', `/library/materials/${video}/versions`)
          .attach('file', pdf('z'), 'z.pdf')
          .field('externalUrl', 'https://a.example.com/x')
      ).status,
    ).toBe(400);
    // CHECK в БД: ровно одно из file/url
    await expect(
      t.prisma.$executeRawUnsafe(
        `INSERT INTO library_material_versions (id, material_id, version, published_by_id) VALUES (gen_random_uuid(), '${video}', 99, '${f.userhq}')`,
      ),
    ).rejects.toThrow();

    // материал без версии не виден читателям; архив скрывает от читателей, но не от управляющего
    const draft = await material('hq', { title: 'Черновик' });
    expect((await as('adm1', 'get', `/library/materials/${draft}`)).status).toBe(404);
    await as('hq', 'post', `/library/materials/${video}/archive`).expect(200);
    expect((await as('adm1', 'get', `/library/materials/${video}`)).status).toBe(404);
    expect((await as('hq', 'get', `/library/materials/${video}`)).status).toBe(200);
    expect(
      (
        await as('hq', 'post', `/library/materials/${video}/versions`).field(
          'externalUrl',
          'https://a.example.com/y',
        )
      ).status,
    ).toBe(409);
  });

  it('разделы и поиск: сетевые разделы читают все, ведёт «Сеть»; поиск по названию/виду/разделу', async () => {
    const cat = await as('hq', 'post', '/library/categories').send({ title: 'Стандарты сервиса' });
    expect(cat.status).toBe(201);
    expect(
      (await as('hq', 'post', '/library/categories').send({ title: 'стандарты сервиса' })).status,
    ).toBe(409);
    expect(
      (await as('mgr1', 'post', '/library/categories').send({ title: 'Сетевой' })).status,
    ).toBe(403);
    const own = await as('mgr1', 'post', '/library/categories').send({
      title: 'Свой',
      organizationId: f.org1,
    });
    expect(own.status).toBe(201);
    const cats1 = await as('adm1', 'get', '/library/categories');
    expect(cats1.body.map((c: { title: string }) => c.title).sort()).toEqual([
      'Свой',
      'Стандарты сервиса',
    ]);
    const cats2 = await as('adm2', 'get', '/library/categories');
    expect(cats2.body.map((c: { title: string }) => c.title)).toEqual(['Стандарты сервиса']);
    // материал сети нельзя положить в раздел организации
    const bad = await as('hq', 'post', '/library/materials').send({
      kind: 'PDF',
      title: 'M',
      categoryId: own.body.id,
    });
    expect(bad.status).toBe(400);

    const m1 = await material('hq', {
      title: 'Скрипт звонка',
      kind: 'SCENARIO',
      categoryId: cat.body.id,
    });
    const m2 = await material('hq', { title: 'Презентация франшизы', kind: 'PRESENTATION' });
    for (const id of [m1, m2]) await publishFile('hq', id, pdf(id));
    expect((await as('adm1', 'get', '/library/materials?q=скрипт')).body.items).toHaveLength(1);
    expect(
      (await as('adm1', 'get', '/library/materials?kind=PRESENTATION')).body.items,
    ).toHaveLength(1);
    expect(
      (await as('adm1', 'get', `/library/materials?categoryId=${cat.body.id}`)).body.items[0].title,
    ).toBe('Скрипт звонка');
    expect((await as('adm1', 'get', '/library/materials?scope=NETWORK')).body.meta.total).toBe(2);
  });

  it('управляющий организации A не видит архивные и скрытые аудиторией материалы организации B (управление проверяется по организации материала)', async () => {
    const own2 = await material('mgr2', { title: 'Материал B архивный', organizationId: f.org2 });
    expect((await publishFile('mgr2', own2, pdf('b'), 'b.pdf')).status).toBe(201);
    await as('mgr2', 'post', `/library/materials/${own2}/archive`).expect(200);
    const hidden2 = await material('mgr2', {
      title: 'Материал B для тренеров',
      audiences: ['COACHES'],
      organizationId: f.org2,
    });
    expect((await publishFile('mgr2', hidden2, pdf('c'), 'c.pdf')).status).toBe(201);
    const own1 = await material('mgr1', { title: 'Материал A архивный', organizationId: f.org1 });
    expect((await publishFile('mgr1', own1, pdf('a'), 'a.pdf')).status).toBe(201);
    await as('mgr1', 'post', `/library/materials/${own1}/archive`).expect(200);

    const listA = await as('mgr1', 'get', '/library/materials?archived=true&pageSize=100');
    const idsA = (listA.body.items as { id: string }[]).map((m) => m.id);
    expect(idsA).toContain(own1); // свой архив управляющий видит
    expect(idsA).not.toContain(own2);
    expect(idsA).not.toContain(hidden2);
    expect((await as('mgr1', 'get', `/library/materials/${own2}`)).status).toBe(404);
    expect((await as('mgr1', 'get', `/library/materials/${hidden2}`)).status).toBe(404);
    // сам владелец и ГО видят
    expect((await as('mgr2', 'get', `/library/materials/${own2}`)).status).toBe(200);
    expect((await as('hq', 'get', `/library/materials/${own2}`)).status).toBe(200);
  });

  it('гейтинг пакета: библиотека, академия и тайм-трекер доступны франчайзи только если включены в пакет', async () => {
    const org = await t.prisma.organization.create({
      data: { name: 'Франчайзи G', type: 'FRANCHISE' },
    });
    await grantFranchisePackage(t.prisma, org.id, ['children']);
    await t.prisma.role.findUniqueOrThrow({ where: { code: 'coach' } });
    await addUser('gated', {
      role: 'branch_manager',
      scopeType: 'ORGANIZATION',
      organizationId: org.id,
    });
    // роль branch_manager в этом тесте имеет только library.*; добавляем academy/timesheet на уровне роли
    const role = await t.prisma.role.findUniqueOrThrow({ where: { code: 'branch_manager' } });
    for (const code of [P.ACADEMY_READ, P.TIMESHEET_READ]) {
      const perm = await t.prisma.permission.findUniqueOrThrow({ where: { code } });
      await t.prisma.rolePermission.create({ data: { roleId: role.id, permissionId: perm.id } });
    }
    const probe = async () => ({
      library: (await as('gated', 'get', '/library/materials')).status,
      academy: (await as('gated', 'get', '/academy/courses')).status,
      timesheet: (await as('gated', 'get', '/timesheet/entries')).status,
    });
    expect(await probe()).toEqual({ library: 403, academy: 403, timesheet: 403 });
    const withAcademy = await t.prisma.franchisePackageVersion.create({
      data: {
        packageId: (
          await t.prisma.franchisePackage.create({ data: { code: 'p-academy', name: 'Академия' } })
        ).id,
        version: 1,
        features: ['academy', 'employees'],
        royaltyModel: 'NONE',
      },
    });
    await t.prisma.franchisePackageAssignment.updateMany({
      where: { organizationId: org.id },
      data: { validTo: new Date(Date.now() - 1000) },
    });
    await t.prisma.franchisePackageAssignment.create({
      data: {
        organizationId: org.id,
        packageVersionId: withAcademy.id,
        validFrom: new Date(Date.now() - 500),
      },
    });
    tokens.gated = (await login(t.app, 'gated@test.local')).accessToken;
    expect(await probe()).toEqual({ library: 403, academy: 200, timesheet: 200 });
  });
});
