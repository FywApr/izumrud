import {
  PERMISSIONS,
  type ApiClientIssued,
  type ApiClientView,
  type ExternalChange,
  type ExternalChild,
  type ExternalContact,
  type ExternalPage,
  type ExternalPayment,
  type ExternalTrial,
  type PermissionCode,
} from '@izumrud/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  generateApiToken,
  hashApiToken,
} from '../src/modules/integrations/api-clients/api-token.js';
import { instantOf, todayIn } from '../src/modules/schedule/schedule-time.js';
import {
  createFranchiseOrganization,
  createTestApp,
  createUser,
  grantFranchisePackage,
  login,
  resetDatabase,
  seedCatalog,
  type TestApp,
} from './support/test-app.js';

/**
 * Внешний API для CRM франчайзи (ТЗ 2.5.10; ADR-078) на реальной PostgreSQL (*_test): изоляция организаций,
 * права ключа, отзыв/ротация/срок, отсутствие чувствительных полей. Данные синтетические.
 */
const P = PERMISSIONS;
const api = '/api/v1';
const SENSITIVE = {
  iin: 'ENCRYPTED-IIN-SENTINEL-0001',
  childNote: 'MEDICAL-NOTE-SENTINEL-0002',
  parentNote: 'PARENT-NOTE-SENTINEL-0003',
  payComment: 'PAYMENT-COMMENT-SENTINEL-0004',
  trialComment: 'TRIAL-COMMENT-SENTINEL-0005',
};
const OWNER: PermissionCode[] = [P.API_CLIENTS_MANAGE];
const ALL_SCOPES = [
  'children.read',
  'contacts.read',
  'trials.read',
  'payments.read',
  'changes.read',
];

describe('Внешний API для CRM франчайзи (integration)', () => {
  let t: TestApp;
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
  const ext = (token: string | undefined, url: string) => {
    const r = http().get(`${api}/external${url}`);
    return token ? r.set('Authorization', `Bearer ${token}`) : r;
  };
  async function ok<T>(p: PromiseLike<request.Response>, status = 200): Promise<T> {
    const res = await p;
    if (res.status !== status)
      throw new Error(`expected ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body as T;
  }
  const status = async (p: PromiseLike<request.Response>) => (await p).status;

  async function seed(key: string) {
    const org = await createFranchiseOrganization(t.prisma, {
      data: { name: `Франчайзи ${key}`, type: 'FRANCHISE' },
    });
    const branch = await t.prisma.branch.create({
      data: { organizationId: org.id, name: `Ф ${key}` },
    });
    const mk = async (n: number) => {
      const c = await t.prisma.child.create({
        data: {
          organizationId: org.id,
          lastName: `Фамилия${key}${n}`,
          firstName: 'Тест',
          searchName: `фамилия${key}${n} тест`,
          birthDate: new Date('2018-05-05T00:00:00Z'),
          status: 'ACTIVE',
          iinEncrypted: SENSITIVE.iin,
          iinHash: `${key}${n}`.padEnd(64, 'a'),
          iinKeyVersion: 1,
          notes: SENSITIVE.childNote,
        },
      });
      await t.prisma.childBranch.create({
        data: { childId: c.id, branchId: branch.id, organizationId: org.id },
      });
      return c;
    };
    const children = [await mk(1), await mk(2), await mk(3)];
    const parent = await t.prisma.parent.create({
      data: {
        organizationId: org.id,
        lastName: `Родитель${key}`,
        firstName: 'Тест',
        searchName: `родитель${key} тест`,
        phone: `+7701000${key === 'A' ? '1001' : '2002'}`,
        email: `p-${key.toLowerCase()}@example.test`,
        notes: SENSITIVE.parentNote,
      },
    });
    await t.prisma.childParentRelation.create({
      data: {
        childId: children[0]!.id,
        parentId: parent.id,
        organizationId: org.id,
        relationshipType: 'MOTHER',
        isPrimaryContact: true,
      },
    });
    const method = await t.prisma.paymentMethod.create({
      data: { organizationId: org.id, name: 'Наличные' },
    });
    await t.prisma.payment.create({
      data: {
        organizationId: org.id,
        branchId: branch.id,
        childId: children[0]!.id,
        methodId: method.id,
        amount: '12345.60',
        paidOn: new Date('2026-12-01T00:00:00Z'),
        comment: SENSITIVE.payComment,
        purpose: 'Назначение',
      },
    });
    const hall = await t.prisma.hall.create({
      data: { organizationId: org.id, branchId: branch.id, name: 'Зал' },
    });
    const coach = await t.prisma.coach.create({
      data: { organizationId: org.id, fullName: 'Тренер Тестовый' },
    });
    const today = todayIn('Asia/Almaty');
    const lesson = await t.prisma.lesson.create({
      data: {
        organizationId: org.id,
        branchId: branch.id,
        hallId: hall.id,
        coachId: coach.id,
        kind: 'TRIAL',
        date: new Date(`${today}T00:00:00Z`),
        startMinute: 0,
        endMinute: 60,
        startsAt: instantOf(today, 0, 'Asia/Almaty'),
        endsAt: instantOf(today, 60, 'Asia/Almaty'),
      },
    });
    const trial = await t.prisma.trialBooking.create({
      data: {
        organizationId: org.id,
        branchId: branch.id,
        childId: children[1]!.id,
        lessonId: lesson.id,
        coachId: coach.id,
        comment: SENSITIVE.trialComment,
      },
    });
    Object.assign(f, {
      [`org${key}`]: org.id,
      [`child${key}`]: children[0]!.id,
      [`parent${key}`]: parent.id,
      [`trial${key}`]: trial.id,
    });
    return org.id;
  }

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    await seedCatalog(t.prisma, { administrator: OWNER });
    await seed('A');
    await seed('B');
    f.own = (await t.prisma.organization.create({ data: { name: 'Своя', type: 'OWN' } })).id;
    // Пакет без функции «Интеграции».
    f.noInt = (
      await t.prisma.organization.create({ data: { name: 'Без интеграций', type: 'FRANCHISE' } })
    ).id;
    await grantFranchisePackage(t.prisma, f.noInt, ['children']);
    await createUser(t.prisma, { email: 'sys@api.test', role: 'system_admin' });
    await createUser(t.prisma, {
      email: 'a@api.test',
      role: 'administrator',
      scopeType: 'ORGANIZATION',
      organizationId: f.orgA!,
    });
    await createUser(t.prisma, {
      email: 'b@api.test',
      role: 'administrator',
      scopeType: 'ORGANIZATION',
      organizationId: f.orgB!,
    });
    await createUser(t.prisma, {
      email: 'ni@api.test',
      role: 'administrator',
      scopeType: 'ORGANIZATION',
      organizationId: f.noInt!,
    });
    for (const [k, e] of [
      ['sys', 'sys@api.test'],
      ['a', 'a@api.test'],
      ['b', 'b@api.test'],
      ['ni', 'ni@api.test'],
    ] as const)
      tokens[k] = (await login(t.app, e)).accessToken;
  });
  afterAll(async () => {
    await t?.close();
  });

  it('выпуск: ГО и владелец своей организации; токен показывается один раз, в БД только хэш; чужая организация — 404', async () => {
    const issued = await ok<ApiClientIssued>(
      as('a')
        .post('/integrations/api-clients')
        .send({ organizationId: f.orgA, name: 'CRM A', scopes: ALL_SCOPES }),
      201,
    );
    f.tokenA = issued.token;
    expect(issued.token).toMatch(/^izk_[0-9a-f]{8}_[A-Za-z0-9_-]{43}$/);
    const row = await t.prisma.apiClient.findUniqueOrThrow({ where: { id: issued.id } });
    expect(row.secretHash).toBe(hashApiToken(issued.token));
    expect(JSON.stringify(row)).not.toContain(issued.token);
    // Список и аудит токен не содержат.
    const list = await ok<ApiClientView[]>(
      as('a').get(`/integrations/api-clients?organizationId=${f.orgA}`),
    );
    expect(JSON.stringify(list)).not.toContain(issued.token);
    expect(JSON.stringify(await t.prisma.auditLog.findMany())).not.toContain(issued.token);
    expect(await t.prisma.auditLog.count({ where: { action: 'api_clients.issued' } })).toBe(1);
    // Изоляция управления.
    expect(await status(as('b').get(`/integrations/api-clients?organizationId=${f.orgA}`))).toBe(
      404,
    );
    expect(await status(as('b').post(`/integrations/api-clients/${issued.id}/rotate`))).toBe(404);
    expect(await status(as('b').del(`/integrations/api-clients/${issued.id}`))).toBe(404);
    expect(
      await status(
        as('b')
          .post('/integrations/api-clients')
          .send({ organizationId: f.orgA, name: 'x', scopes: ['children.read'] }),
      ),
    ).toBe(404);
    // ГО выпускает для любого франчайзи; для собственной организации — нельзя.
    f.tokenB = (
      await ok<ApiClientIssued>(
        as('sys')
          .post('/integrations/api-clients')
          .send({ organizationId: f.orgB, name: 'CRM B', scopes: ALL_SCOPES }),
        201,
      )
    ).token;
    expect(
      await status(
        as('sys')
          .post('/integrations/api-clients')
          .send({ organizationId: f.own, name: 'x', scopes: ['children.read'] }),
      ),
    ).toBe(409);
    // Валидация прав и срока.
    expect(
      await status(
        as('a')
          .post('/integrations/api-clients')
          .send({ organizationId: f.orgA, name: 'x', scopes: ['admin.write'] }),
      ),
    ).toBe(400);
    expect(
      await status(
        as('a')
          .post('/integrations/api-clients')
          .send({ organizationId: f.orgA, name: 'x', scopes: [] }),
      ),
    ).toBe(400);
    expect(
      await status(
        as('a')
          .post('/integrations/api-clients')
          .send({
            organizationId: f.orgA,
            name: 'x',
            scopes: ['children.read'],
            expiresAt: '2020-01-01T00:00:00Z',
          }),
      ),
    ).toBe(400);
    // Пакет без «Интеграций»: владелец не выпускает, ключ ГО не работает (403).
    expect(
      await status(
        as('ni')
          .post('/integrations/api-clients')
          .send({ organizationId: f.noInt, name: 'x', scopes: ['children.read'] }),
      ),
    ).toBe(403);
    const forNoInt = await ok<ApiClientIssued>(
      as('sys')
        .post('/integrations/api-clients')
        .send({ organizationId: f.noInt, name: 'N', scopes: ['children.read'] }),
      201,
    );
    expect(await status(ext(forNoInt.token, '/children'))).toBe(403);
  });

  it('данные только своей организации; чувствительных полей нет; суммы — строками', async () => {
    const children = await ok<ExternalPage<ExternalChild>>(ext(f.tokenA, '/children'));
    expect(children.items).toHaveLength(3);
    expect(children.items.every((c) => c.lastName.startsWith('ФамилияA'))).toBe(true);
    expect(children.items[0]).toMatchObject({ status: 'ACTIVE', birthDate: '2018-05-05' });
    const contacts = await ok<ExternalPage<ExternalContact>>(ext(f.tokenA, '/contacts'));
    expect(contacts.items).toHaveLength(1);
    expect(contacts.items[0]).toMatchObject({
      phone: '+77010001001',
      children: [{ childId: f.childA, relationshipType: 'MOTHER', isPrimaryContact: true }],
    });
    const pays = await ok<ExternalPage<ExternalPayment>>(ext(f.tokenA, '/payments'));
    expect(pays.items).toHaveLength(1);
    expect(pays.items[0]).toMatchObject({
      amount: '12345.60',
      currency: 'KZT',
      methodName: 'Наличные',
      paidOn: '2026-12-01',
    });
    const trials = await ok<ExternalPage<ExternalTrial>>(ext(f.tokenA, '/trials'));
    expect(trials.items).toHaveLength(1);
    expect(trials.items[0]!.id).toBe(f.trialA);

    const raw = JSON.stringify([children, contacts, pays, trials]);
    for (const v of Object.values(SENSITIVE)) expect(raw).not.toContain(v);
    for (const key of ['iin', 'notes', 'comment', 'purpose', 'photo', 'medical', 'password'])
      expect(raw.toLowerCase()).not.toContain(`"${key}`);
    // Ничего из организации B.
    expect(raw).not.toContain('ФамилияB');
    expect(raw).not.toContain(f.childB!);
    expect(raw).not.toContain(f.parentB!);
    // Ключ B видит только своё.
    const b = await ok<ExternalPage<ExternalChild>>(ext(f.tokenB, '/children'));
    expect(b.items.every((c) => c.lastName.startsWith('ФамилияB'))).toBe(true);
    expect(JSON.stringify(await ok(ext(f.tokenB, '/payments')))).not.toContain(f.childA!);
  });

  it('курсорная пагинация без пропусков и дублей; лимит валидируется', async () => {
    const p1 = await ok<ExternalPage<ExternalChild>>(ext(f.tokenA, '/children?limit=2'));
    expect(p1.items).toHaveLength(2);
    expect(p1.nextCursor).toBeTruthy();
    const p2 = await ok<ExternalPage<ExternalChild>>(
      ext(f.tokenA, `/children?limit=2&cursor=${p1.nextCursor}`),
    );
    expect(p2.items).toHaveLength(1);
    expect(p2.nextCursor).toBeNull();
    const ids = [...p1.items, ...p2.items].map((c) => c.id);
    expect(new Set(ids).size).toBe(3);
    expect(await status(ext(f.tokenA, '/children?limit=500'))).toBe(400);
    expect(await status(ext(f.tokenA, '/children?cursor=not-a-uuid'))).toBe(400);
    const since = await ok<ExternalPage<ExternalChild>>(
      ext(f.tokenA, `/children?updatedSince=${encodeURIComponent('2999-01-01T00:00:00Z')}`),
    );
    expect(since.items).toHaveLength(0);
  });

  it('лента изменений: курсор «после», только тип/id/время; новые изменения приходят следующей страницей', async () => {
    const first = await ok<ExternalPage<ExternalChange>>(ext(f.tokenA, '/changes?limit=200'));
    // 3 ребёнка + 1 родитель + 1 пробное + 1 оплата.
    expect(first.items).toHaveLength(6);
    expect(new Set(first.items.map((i) => i.entityType))).toEqual(
      new Set(['child', 'contact', 'trial', 'payment']),
    );
    expect(Object.keys(first.items[0]!).sort()).toEqual(['changedAt', 'entityId', 'entityType']);
    expect(first.items.map((i) => i.changedAt)).toEqual(
      [...first.items.map((i) => i.changedAt)].sort(),
    );
    const empty = await ok<ExternalPage<ExternalChange>>(
      ext(f.tokenA, `/changes?after=${first.nextCursor}`),
    );
    expect(empty.items).toHaveLength(0);
    expect(empty.nextCursor).toBe(first.nextCursor);
    await t.prisma.child.update({ where: { id: f.childA! }, data: { firstName: 'Изменённый' } });
    const next = await ok<ExternalPage<ExternalChange>>(
      ext(f.tokenA, `/changes?after=${first.nextCursor}`),
    );
    expect(next.items).toEqual([
      expect.objectContaining({ entityType: 'child', entityId: f.childA }),
    ]);
    // Пагинация ленты и валидация.
    const page = await ok<ExternalPage<ExternalChange>>(ext(f.tokenA, '/changes?limit=2'));
    expect(page.items).toHaveLength(2);
    expect(await status(ext(f.tokenA, '/changes?after=garbage'))).toBe(400);
    // Лента B не содержит событий A.
    const b = await ok<ExternalPage<ExternalChange>>(ext(f.tokenB, '/changes?limit=200'));
    expect(b.items.map((i) => i.entityId)).not.toContain(f.childA);
  });

  it('аутентификация и права ключа: нет токена, мусор, чужая подпись, недостаточный scope, JWT — отказ; записи отсутствуют', async () => {
    expect(await status(ext(undefined, '/children'))).toBe(401);
    expect(await status(ext('garbage', '/children'))).toBe(401);
    expect(await status(ext(generateApiToken().token, '/children'))).toBe(401);
    // Верный префикс, неверный секрет.
    const forged = `${f.tokenA!.slice(0, 13)}${'A'.repeat(43)}`;
    expect(await status(ext(forged, '/children'))).toBe(401);
    // JWT пользователя не заменяет ключ.
    expect(await status(ext(tokens.sys, '/children'))).toBe(401);
    // Ключ API не открывает обычный API.
    expect(
      await status(http().get(`${api}/children`).set('Authorization', `Bearer ${f.tokenA}`)),
    ).toBe(401);
    // Недостаточный scope.
    const limited = await ok<ApiClientIssued>(
      as('a')
        .post('/integrations/api-clients')
        .send({ organizationId: f.orgA, name: 'только дети', scopes: ['children.read'] }),
      201,
    );
    expect(await status(ext(limited.token, '/children'))).toBe(200);
    for (const p of ['/contacts', '/payments', '/trials', '/changes'])
      expect(await status(ext(limited.token, p))).toBe(403);
    // Только чтение.
    for (const m of ['post', 'put', 'patch', 'delete'] as const)
      expect(
        (await http()[m](`${api}/external/children`).set('Authorization', `Bearer ${f.tokenA}`))
          .status,
      ).toBe(404);
    // Последнее использование фиксируется.
    const used = await t.prisma.apiClient.findUniqueOrThrow({ where: { id: limited.id } });
    expect(used.lastUsedAt).not.toBeNull();
  });

  it('ротация, отзыв и срок: старый токен недействителен сразу', async () => {
    const c = await ok<ApiClientIssued>(
      as('a')
        .post('/integrations/api-clients')
        .send({ organizationId: f.orgA, name: 'ротация', scopes: ['children.read'] }),
      201,
    );
    expect(await status(ext(c.token, '/children'))).toBe(200);
    const rotated = await ok<ApiClientIssued>(
      as('a').post(`/integrations/api-clients/${c.id}/rotate`),
      200,
    );
    expect(rotated.token).not.toBe(c.token);
    expect(rotated.keyPrefix).not.toBe(c.keyPrefix);
    expect(await status(ext(c.token, '/children'))).toBe(401);
    expect(await status(ext(rotated.token, '/children'))).toBe(200);
    // Отзыв.
    const revoked = await ok<ApiClientView>(as('a').del(`/integrations/api-clients/${c.id}`));
    expect(revoked.status).toBe('REVOKED');
    expect(await status(ext(rotated.token, '/children'))).toBe(401);
    expect(await status(as('a').post(`/integrations/api-clients/${c.id}/rotate`))).toBe(409);
    // Срок действия.
    const e = await ok<ApiClientIssued>(
      as('a')
        .post('/integrations/api-clients')
        .send({
          organizationId: f.orgA,
          name: 'срок',
          scopes: ['children.read'],
          expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        }),
      201,
    );
    expect(await status(ext(e.token, '/children'))).toBe(200);
    await t.prisma.apiClient.update({
      where: { id: e.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect(await status(ext(e.token, '/children'))).toBe(401);
    const list = await ok<ApiClientView[]>(
      as('a').get(`/integrations/api-clients?organizationId=${f.orgA}`),
    );
    expect(list.find((x) => x.id === e.id)?.status).toBe('EXPIRED');
    expect(list.find((x) => x.id === c.id)?.status).toBe('REVOKED');
    // Реестр показывает FRANCHISE_API как вычисляемую запись (есть используемые ключи).
    const reg = await ok<{ provider: string; status: string }[]>(
      as('sys').get(`/integrations/registry?organizationId=${f.orgA}`),
    );
    expect(reg.find((x) => x.provider === 'FRANCHISE_API')?.status).toBe('ACTIVE');
    const regB = await ok<{ provider: string; status: string }[]>(
      as('sys').get(`/integrations/registry?organizationId=${f.noInt}`),
    );
    expect(regB.find((x) => x.provider === 'FRANCHISE_API')?.status).toBe('CONFIGURED');
  });
});
