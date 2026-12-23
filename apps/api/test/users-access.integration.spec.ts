import {
  PERMISSIONS,
  type AccessAssignmentListView,
  type AccessAssignmentRecordView,
  type CreateEmployeeAccountResult,
  type EmployeeDetailView,
  type PermissionCode,
  type UserAccountView,
} from '@izumrud/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { todayIso } from '../src/modules/children-parents/shared/normalize.js';
import { addDays } from '../src/modules/enrollments-services/domain/enrollment-rules.js';
import {
  WEB_ORIGIN,
  createTestApp,
  createUser,
  login,
  resetDatabase,
  seedCatalog,
  type TestApp,
  createFranchiseOrganization,
} from './support/test-app.js';

/** Учётные записи и доступы (фаза B2) на реальной PostgreSQL. Данные синтетические. */
const P = PERMISSIONS;
const MANAGER: PermissionCode[] = [
  P.USERS_READ,
  P.USERS_MANAGE,
  P.ACCESS_MANAGE,
  P.EMPLOYEES_READ,
  P.EMPLOYEES_MANAGE,
  P.EMPLOYEES_ABSENCES_READ,
  P.EMPLOYEES_ABSENCES_MANAGE,
];

describe('Учётные записи и доступы (integration)', () => {
  let t: TestApp;
  const tokens: Record<string, string> = {};
  const ids: Record<string, string> = {};
  const http = () => request(t.app.getHttpServer());
  const as = (who: string) => ({
    get: (url: string) => http().get(`/api/v1${url}`).set('Authorization', `Bearer ${tokens[who]}`),
    post: (url: string) =>
      http().post(`/api/v1${url}`).set('Authorization', `Bearer ${tokens[who]}`),
  });
  const today = todayIso();
  let f: { orgA: string; orgB: string; a1: string; a2: string; b1: string };
  let pos: { a: string; b: string };

  async function ok<T>(promise: PromiseLike<request.Response>, status = 200): Promise<T> {
    const res = await promise;
    if (res.status !== status)
      throw new Error(`expected ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body as T;
  }

  const hire = (branchId: string, org: 'a' | 'b', n = 1) =>
    ok<EmployeeDetailView>(
      as('admin')
        .post('/employees')
        .send({
          lastName: `Тестов${'ыйгдж'.charAt(n % 5)}${'абвгд'.charAt(n % 5)}`,
          firstName: 'Иван',
          hiredOn: addDays(today, -30),
          branchId,
          positionId: pos[org],
        }),
      201,
    );

  const grant = (who: string, body: Record<string, unknown>) =>
    as(who).post('/access-assignments').send(body);

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await resetDatabase(t.prisma);
    await seedCatalog(t.prisma, {
      network_manager: [...MANAGER, P.EMPLOYEES_ANALYTICS_READ],
      branch_manager: MANAGER,
      sales_manager: [P.EMPLOYEES_READ],
      coach: [P.EMPLOYEES_READ, P.EMPLOYEES_ABSENCES_READ],
      administrator: [P.EMPLOYEES_READ, P.EMPLOYEES_MANAGE],
    });
    const orgA = await t.prisma.organization.create({ data: { name: 'Сеть A', type: 'OWN' } });
    const orgB = await createFranchiseOrganization(t.prisma, {
      data: { name: 'Франчайзи B', type: 'FRANCHISE' },
    });
    const a1 = await t.prisma.branch.create({ data: { organizationId: orgA.id, name: 'Центр' } });
    const a2 = await t.prisma.branch.create({ data: { organizationId: orgA.id, name: 'Запад' } });
    const b1 = await t.prisma.branch.create({ data: { organizationId: orgB.id, name: 'Фр-1' } });
    f = { orgA: orgA.id, orgB: orgB.id, a1: a1.id, a2: a2.id, b1: b1.id };
    const users = [
      { key: 'admin', role: 'system_admin' as const },
      { key: 'admin2', role: 'system_admin' as const },
      { key: 'nm', role: 'network_manager' as const },
      { key: 'org', role: 'network_manager' as const, org: orgA.id },
      { key: 'a1', role: 'branch_manager' as const, org: orgA.id, branch: a1.id },
      { key: 'a2', role: 'branch_manager' as const, org: orgA.id, branch: a2.id },
      { key: 'fr', role: 'network_manager' as const, org: orgB.id },
      { key: 'plain', role: 'coach' as const, org: orgA.id, branch: a1.id },
    ];
    for (const u of users) {
      const row = await createUser(t.prisma, {
        email: `${u.key}@example.test`,
        fullName: `Пользователь ${u.key}`,
        role: u.role,
        ...(u.branch
          ? { scopeType: 'BRANCH' as const, organizationId: u.org, branchId: u.branch }
          : u.org
            ? { scopeType: 'ORGANIZATION' as const, organizationId: u.org }
            : {}),
      });
      ids[u.key] = row.id;
      tokens[u.key] = (await login(t.app, `${u.key}@example.test`)).accessToken;
    }
    const posA = await ok<{ id: string }>(
      as('admin').post('/positions').send({ organizationId: orgA.id, name: 'Тренер' }),
      201,
    );
    const posB = await ok<{ id: string }>(
      as('admin').post('/positions').send({ organizationId: orgB.id, name: 'Тренер' }),
      201,
    );
    pos = { a: posA.id, b: posB.id };
  });

  async function createAccountFor(who: string, employeeId: string, email: string) {
    return ok<CreateEmployeeAccountResult>(
      as(who).post(`/employees/${employeeId}/account`).send({ email }),
      201,
    );
  }

  // ------------------------------------------------------------------ account

  it('создаёт учётную запись: временный пароль один раз, вход работает, ролей нет, аудит без секретов', async () => {
    const emp = await hire(f.a1, 'a');
    const res = await as('org')
      .post(`/employees/${emp.id}/account`)
      .send({ email: ' New.Coach@Example.TEST ' })
      .expect(201);
    expect(res.headers['cache-control']).toContain('no-store');
    const body = res.body as CreateEmployeeAccountResult;
    expect(body.temporaryPassword).toMatch(/^[A-Za-z0-9]{16,}$/);
    expect(body.account?.email).toBe('new.coach@example.test');
    expect(body.account?.passwordChangedAt).toBeNull();
    expect(body.account?.employee?.id).toBe(emp.id);
    expect(JSON.stringify(body)).not.toMatch(/passwordHash|argon2/);

    const linked = await t.prisma.employee.findUniqueOrThrow({ where: { id: emp.id } });
    expect(linked.userId).toBe(body.account?.id);
    // Должность доступ не определяет: назначений нет.
    expect(await t.prisma.accessAssignment.count({ where: { userId: body.account!.id } })).toBe(0);
    // Пароль работает (вход), хэш в БД — не сам пароль.
    await login(t.app, 'new.coach@example.test', body.temporaryPassword!);
    const dbUser = await t.prisma.user.findUniqueOrThrow({ where: { id: body.account!.id } });
    expect(dbUser.passwordHash).not.toContain(body.temporaryPassword!);

    const audit = await t.prisma.auditLog.findMany({ where: { action: 'user.account_created' } });
    expect(audit).toHaveLength(1);
    expect(audit[0]?.actorUserId).toBe(ids.org);
    const dump = JSON.stringify(audit[0]);
    expect(dump).not.toContain(body.temporaryPassword!);
    expect(dump).not.toContain(dbUser.passwordHash);
    expect(dump).not.toContain('example.test');

    const view = await ok<{ account: UserAccountView | null }>(
      as('org').get(`/employees/${emp.id}/account`),
    );
    expect(view.account?.id).toBe(body.account?.id);
    // повторное создание и дубликат email
    await as('org')
      .post(`/employees/${emp.id}/account`)
      .send({ email: 'x@example.test' })
      .expect(409);
    const emp2 = await hire(f.a1, 'a', 2);
    await as('org')
      .post(`/employees/${emp2.id}/account`)
      .send({ email: 'NEW.coach@example.test' })
      .expect(409);
  });

  it('валидация и права: email xor existingUserId, чужая область — 404, без users.manage — 403', async () => {
    const empA1 = await hire(f.a1, 'a');
    const empB = await hire(f.b1, 'b');
    await as('org').post(`/employees/${empA1.id}/account`).send({}).expect(400);
    await as('org')
      .post(`/employees/${empA1.id}/account`)
      .send({ email: 'bad', extra: 1 })
      .expect(400);
    await as('org')
      .post(`/employees/${empA1.id}/account`)
      .send({ email: 'a@example.test', existingUserId: ids.plain })
      .expect(400);
    // другой филиал / другая организация — сотрудник не виден
    await as('a2')
      .post(`/employees/${empA1.id}/account`)
      .send({ email: 'q@example.test' })
      .expect(404);
    await as('org')
      .post(`/employees/${empB.id}/account`)
      .send({ email: 'q@example.test' })
      .expect(404);
    await as('fr')
      .post(`/employees/${empA1.id}/account`)
      .send({ email: 'q@example.test' })
      .expect(404);
    await as('org').get(`/employees/${empB.id}/account`).expect(404);
    // нет разрешения
    await as('plain')
      .post(`/employees/${empA1.id}/account`)
      .send({ email: 'q@example.test' })
      .expect(403);
    expect(await t.prisma.user.count({ where: { email: 'q@example.test' } })).toBe(0);
    // уволенному нельзя
    await as('admin')
      .post(`/employees/${empA1.id}/dismiss`)
      .send({ dismissedOn: today })
      .expect(200);
    await as('admin')
      .post(`/employees/${empA1.id}/account`)
      .send({ email: 'z@example.test' })
      .expect(409);
  });

  it('привязка существующей записи: только область «Сеть», только непривязанная', async () => {
    const emp = await hire(f.a1, 'a');
    const loose = await createUser(t.prisma, { email: 'loose@example.test' });
    await as('org')
      .post(`/employees/${emp.id}/account`)
      .send({ existingUserId: loose.id })
      .expect(403);
    const res = await ok<CreateEmployeeAccountResult>(
      as('nm').post(`/employees/${emp.id}/account`).send({ existingUserId: loose.id }),
      201,
    );
    expect(res.temporaryPassword).toBeNull();
    expect(res.account?.id).toBe(loose.id);
    const emp2 = await hire(f.a1, 'a', 2);
    await as('nm')
      .post(`/employees/${emp2.id}/account`)
      .send({ existingUserId: loose.id })
      .expect(409);
    await as('nm')
      .post(`/employees/${emp2.id}/account`)
      .send({ existingUserId: ids.nm })
      .expect(403); // собственную запись привязывать нельзя
  });

  it('параллельное создание учётной записи: одна успешная, вторая 409', async () => {
    const emp = await hire(f.a1, 'a');
    const results = await Promise.all([
      as('org').post(`/employees/${emp.id}/account`).send({ email: 'p1@example.test' }),
      as('org').post(`/employees/${emp.id}/account`).send({ email: 'p2@example.test' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(
      await t.prisma.user.count({
        where: { email: { in: ['p1@example.test', 'p2@example.test'] } },
      }),
    ).toBe(1);
  });

  it('список пользователей ограничен областью', async () => {
    const empA = await hire(f.a1, 'a');
    const empB = await hire(f.b1, 'b');
    await createAccountFor('admin', empA.id, 'la@example.test');
    await createAccountFor('admin', empB.id, 'lb@example.test');
    const asOrg = await ok<{ items: UserAccountView[] }>(as('org').get('/users?pageSize=100'));
    const emails = asOrg.items.map((u) => u.email);
    expect(emails).toContain('la@example.test');
    expect(emails).not.toContain('lb@example.test');
    expect(emails).not.toContain('admin@example.test'); // непривязанные — уровень сети
    expect(JSON.stringify(asOrg)).not.toMatch(/passwordHash/);
    const asAdmin = await ok<{ items: UserAccountView[] }>(
      as('admin').get('/users?pageSize=100&search=lb@'),
    );
    expect(asAdmin.items.map((u) => u.email)).toEqual(['lb@example.test']);
    await as('plain').get('/users').expect(403);
  });

  // ------------------------------------------------------------------ block

  it('блокировка отзывает сессии, закрывает доступ немедленно, пишет аудит; разблокировка возвращает вход', async () => {
    const emp = await hire(f.a1, 'a');
    const acc = await createAccountFor('org', emp.id, 'victim@example.test');
    const session = await login(t.app, 'victim@example.test', acc.temporaryPassword!);
    await http()
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${session.accessToken}`)
      .expect(200);

    const blocked = await ok<UserAccountView>(
      as('org').post(`/users/${acc.account!.id}/block`).send({ reason: 'проверка' }),
    );
    expect(blocked.status).toBe('BLOCKED');
    const sessions = await t.prisma.refreshSession.findMany({ where: { userId: acc.account!.id } });
    expect(sessions.length).toBeGreaterThan(0);
    expect(sessions.every((s) => s.revokedAt && s.revokedReason === 'user_blocked')).toBe(true);
    await http()
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${session.accessToken}`)
      .expect(401);
    await http()
      .post('/api/v1/auth/refresh')
      .set('Origin', WEB_ORIGIN)
      .set('Cookie', session.cookies.map((c) => c.split(';')[0]).join('; '))
      .set('x-csrf-token', session.csrf)
      .expect(401);
    await http()
      .post('/api/v1/auth/login')
      .set('Origin', WEB_ORIGIN)
      .send({ email: 'victim@example.test', password: acc.temporaryPassword })
      .expect(401);

    // идемпотентность: повтор не пишет второй аудит
    await as('org').post(`/users/${acc.account!.id}/block`).send({}).expect(200);
    const audit = await t.prisma.auditLog.findMany({ where: { action: 'user.blocked' } });
    expect(audit).toHaveLength(1);
    expect((audit[0]?.diff as { revokedSessions?: unknown } | null)?.revokedSessions).toBeDefined();
    expect(JSON.stringify(audit[0])).not.toContain(acc.temporaryPassword!);

    const unblocked = await ok<UserAccountView>(
      as('org').post(`/users/${acc.account!.id}/unblock`).send({}),
    );
    expect(unblocked.status).toBe('ACTIVE');
    await login(t.app, 'victim@example.test', acc.temporaryPassword!);
    expect(await t.prisma.auditLog.count({ where: { action: 'user.unblocked' } })).toBe(1);
  });

  it('блокировка: себя нельзя, чужая область и непривязанные записи — 404, без права — 403', async () => {
    const empB = await hire(f.b1, 'b');
    const accB = await createAccountFor('admin', empB.id, 'bb@example.test');
    await as('org').post(`/users/${ids.org}/block`).send({}).expect(403);
    await as('org').post(`/users/${accB.account!.id}/block`).send({}).expect(404);
    await as('org').post(`/users/${ids.admin}/block`).send({}).expect(404); // непривязанная = сеть
    await as('a1').post(`/users/${ids.a2}/block`).send({}).expect(404);
    await as('plain').post(`/users/${accB.account!.id}/block`).send({}).expect(403);
    await as('org').post(`/users/not-a-uuid/block`).send({}).expect(400);
    expect(
      (await t.prisma.user.findUniqueOrThrow({ where: { id: accB.account!.id } })).status,
    ).toBe('ACTIVE');
  });

  it('разблокировка уволенного сотрудника запрещена', async () => {
    const emp = await hire(f.a1, 'a');
    const acc = await createAccountFor('org', emp.id, 'gone@example.test');
    await as('org').post(`/users/${acc.account!.id}/block`).send({}).expect(200);
    await as('admin').post(`/employees/${emp.id}/dismiss`).send({ dismissedOn: today }).expect(200);
    await as('org').post(`/users/${acc.account!.id}/unblock`).send({}).expect(409);
  });

  // ------------------------------------------------------------------ last admin

  it('последнего system_admin нельзя заблокировать или лишить роли', async () => {
    // admin2 блокируем — admin остаётся
    await as('nm').post(`/users/${ids.admin2}/block`).send({}).expect(200);
    await as('nm').post(`/users/${ids.admin}/block`).send({}).expect(409);
    expect((await t.prisma.user.findUniqueOrThrow({ where: { id: ids.admin } })).status).toBe(
      'ACTIVE',
    );
    const list = (
      await ok<AccessAssignmentListView>(as('nm').get(`/users/${ids.admin}/access-assignments`))
    ).items;
    expect(list).toHaveLength(1);
    await as('nm').post(`/access-assignments/${list[0]!.id}/end`).send({}).expect(409);
    // разблокированный admin2 снова позволяет закрыть роль у admin
    await as('nm').post(`/users/${ids.admin2}/unblock`).send({}).expect(200);
    await as('nm').post(`/access-assignments/${list[0]!.id}/end`).send({}).expect(200);
    const list2 = (
      await ok<AccessAssignmentListView>(as('nm').get(`/users/${ids.admin2}/access-assignments`))
    ).items;
    await as('nm').post(`/access-assignments/${list2[0]!.id}/end`).send({}).expect(409);
  });

  it('параллельное лишение двух последних администраторов: хотя бы один остаётся', async () => {
    const results = await Promise.all([
      as('nm').post(`/users/${ids.admin}/block`).send({}),
      as('nm').post(`/users/${ids.admin2}/block`).send({}),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(
      await t.prisma.user.count({
        where: { status: 'ACTIVE', id: { in: [ids.admin!, ids.admin2!] } },
      }),
    ).toBe(1);
  });

  // ------------------------------------------------------------------ assignments

  async function employeeUser(branchId: string, org: 'a' | 'b', email: string, n = 1) {
    const emp = await hire(branchId, org, n);
    const acc = await createAccountFor('admin', emp.id, email);
    return acc.account!.id;
  }

  it('выдаёт роль в области, закрывает назначение (история сохраняется), аудит без секретов', async () => {
    const uid = await employeeUser(f.a1, 'a', 'w1@example.test');
    const created = await ok<AccessAssignmentRecordView>(
      grant('a1', { userId: uid, roleCode: 'coach', scopeType: 'BRANCH', branchId: f.a1 }),
      201,
    );
    expect(created.isActive).toBe(true);
    expect(created.branch?.id).toBe(f.a1);
    expect(created.organization?.id).toBe(f.orgA);
    // область фактически работает
    const w = await login(t.app, 'w1@example.test', await resetPassword(uid));
    const me = await ok<{ permissions: string[] }>(
      http().get('/api/v1/auth/me').set('Authorization', `Bearer ${w.accessToken}`),
    );
    expect(me.permissions).toContain(P.EMPLOYEES_READ);

    // дубликат
    await grant('a1', {
      userId: uid,
      roleCode: 'coach',
      scopeType: 'BRANCH',
      branchId: f.a1,
    }).expect(409);

    const ended = await ok<AccessAssignmentRecordView>(
      as('a1').post(`/access-assignments/${created.id}/end`).send({ reason: 'перевод' }),
    );
    expect(ended.isActive).toBe(false);
    expect(ended.validTo).not.toBeNull();
    await as('a1').post(`/access-assignments/${created.id}/end`).send({}).expect(409);
    // строка осталась (закрытие, а не удаление)
    expect(await t.prisma.accessAssignment.count({ where: { id: created.id } })).toBe(1);
    const active = (
      await ok<AccessAssignmentListView>(as('a1').get(`/users/${uid}/access-assignments`))
    ).items;
    expect(active).toHaveLength(0);
    const history = (
      await ok<AccessAssignmentListView>(
        as('a1').get(`/users/${uid}/access-assignments?includeClosed=true`),
      )
    ).items;
    expect(history).toHaveLength(1);
    // после закрытия можно выдать снова
    await grant('a1', {
      userId: uid,
      roleCode: 'coach',
      scopeType: 'BRANCH',
      branchId: f.a1,
    }).expect(201);

    const audit = await t.prisma.auditLog.findMany({
      where: { entityType: 'AccessAssignment' },
      orderBy: { createdAt: 'asc' },
    });
    expect(audit.map((a) => a.action)).toEqual([
      'access_assignment.granted',
      'access_assignment.ended',
      'access_assignment.granted',
    ]);
    expect(audit.every((a) => a.actorUserId === ids.a1)).toBe(true);
    expect(JSON.stringify(audit)).not.toMatch(/password|hash|token|example\.test/i);
  });

  /** Утилита теста: задаёт известный пароль, чтобы войти как сотрудник. */
  async function resetPassword(userId: string): Promise<string> {
    const { TEST_PASSWORD } = await import('./support/test-app.js');
    const donor = await t.prisma.user.findUniqueOrThrow({ where: { id: ids.admin } });
    await t.prisma.user.update({
      where: { id: userId },
      data: { passwordHash: donor.passwordHash },
    });
    return TEST_PASSWORD;
  }

  it('эскалация: нельзя выдать область или роль шире своей', async () => {
    const uid = await employeeUser(f.a1, 'a', 'w2@example.test');
    const before = await t.prisma.accessAssignment.count();
    const attempts: [string, Record<string, unknown>][] = [
      // руководитель филиала: область организации / сети / чужой филиал / чужая организация
      ['a1', { userId: uid, roleCode: 'coach', scopeType: 'ORGANIZATION', organizationId: f.orgA }],
      ['a1', { userId: uid, roleCode: 'coach', scopeType: 'NETWORK' }],
      ['a1', { userId: uid, roleCode: 'coach', scopeType: 'BRANCH', branchId: f.a2 }],
      ['a1', { userId: uid, roleCode: 'coach', scopeType: 'BRANCH', branchId: f.b1 }],
      // роль с разрешением, которого нет у выдающего (analytics только у network_manager)
      ['a1', { userId: uid, roleCode: 'network_manager', scopeType: 'BRANCH', branchId: f.a1 }],
      ['a1', { userId: uid, roleCode: 'system_admin', scopeType: 'BRANCH', branchId: f.a1 }],
      // руководитель организации A: сеть, чужая организация, system_admin
      ['org', { userId: uid, roleCode: 'coach', scopeType: 'NETWORK' }],
      [
        'org',
        { userId: uid, roleCode: 'coach', scopeType: 'ORGANIZATION', organizationId: f.orgB },
      ],
      ['org', { userId: uid, roleCode: 'coach', scopeType: 'BRANCH', branchId: f.b1 }],
      [
        'org',
        {
          userId: uid,
          roleCode: 'system_admin',
          scopeType: 'ORGANIZATION',
          organizationId: f.orgA,
        },
      ],
      // даже network_manager с сетевой областью не может выдать system_admin (нет всех разрешений)
      ['nm', { userId: uid, roleCode: 'system_admin', scopeType: 'NETWORK' }],
    ];
    for (const [who, body] of attempts) {
      const res = await grant(who, body);
      expect(res.status, `${who} ${JSON.stringify(body)}`).toBe(403);
    }
    expect(await t.prisma.accessAssignment.count()).toBe(before);
    // допустимое в рамках собственной области — проходит
    await grant('org', {
      userId: uid,
      roleCode: 'network_manager',
      scopeType: 'BRANCH',
      branchId: f.a2,
    }).expect(201);
    // system_admin может всё
    await grant('admin', { userId: uid, roleCode: 'system_admin', scopeType: 'NETWORK' }).expect(
      201,
    );
  });

  it('нельзя менять собственные назначения (выдача, закрытие) и выдавать недоступным пользователям', async () => {
    const own = await t.prisma.accessAssignment.findMany({ where: { userId: ids.org } });
    await grant('org', {
      userId: ids.org,
      roleCode: 'coach',
      scopeType: 'ORGANIZATION',
      organizationId: f.orgA,
    }).expect(403);
    await grant('admin', { userId: ids.admin, roleCode: 'coach', scopeType: 'NETWORK' }).expect(
      403,
    );
    await as('org').post(`/access-assignments/${own[0]!.id}/end`).send({}).expect(403);
    await as('admin')
      .post(
        `/access-assignments/${(await t.prisma.accessAssignment.findFirstOrThrow({ where: { userId: ids.admin } })).id}/end`,
      )
      .send({})
      .expect(403);
    expect(
      await t.prisma.accessAssignment.count({ where: { userId: ids.org, validTo: null } }),
    ).toBe(1);
    // чужая организация и непривязанные записи — 404
    const uidB = await employeeUser(f.b1, 'b', 'wb@example.test');
    await grant('org', {
      userId: uidB,
      roleCode: 'coach',
      scopeType: 'ORGANIZATION',
      organizationId: f.orgA,
    }).expect(404);
    await as('org').get(`/users/${uidB}/access-assignments`).expect(404);
    await grant('org', {
      userId: ids.nm,
      roleCode: 'coach',
      scopeType: 'ORGANIZATION',
      organizationId: f.orgA,
    }).expect(404);
    await grant('a1', {
      userId: ids.a2,
      roleCode: 'coach',
      scopeType: 'BRANCH',
      branchId: f.a1,
    }).expect(404);
  });

  it('закрытие: нельзя закрыть назначение шире своей области; чужие назначения вне области — 403/404', async () => {
    const uid = await employeeUser(f.a1, 'a', 'w3@example.test');
    const wide = await ok<AccessAssignmentRecordView>(
      grant('org', {
        userId: uid,
        roleCode: 'coach',
        scopeType: 'ORGANIZATION',
        organizationId: f.orgA,
      }),
      201,
    );
    await as('a1').post(`/access-assignments/${wide.id}/end`).send({}).expect(403);
    await as('fr').post(`/access-assignments/${wide.id}/end`).send({}).expect(404);
    await as('plain').post(`/access-assignments/${wide.id}/end`).send({}).expect(403);
    await as('org').post(`/access-assignments/${wide.id}/end`).send({}).expect(200);
    await as('org')
      .post(`/access-assignments/00000000-0000-4000-8000-000000000000/end`)
      .send({})
      .expect(404);
  });

  it('валидация назначения', async () => {
    const uid = await employeeUser(f.a1, 'a', 'w4@example.test');
    const base = { userId: uid, roleCode: 'coach' };
    await grant('org', { ...base, scopeType: 'BRANCH' }).expect(400);
    await grant('org', { ...base, scopeType: 'ORGANIZATION' }).expect(400);
    await grant('org', {
      ...base,
      scopeType: 'ORGANIZATION',
      organizationId: f.orgA,
      branchId: f.a1,
    }).expect(400);
    await grant('nm', { ...base, scopeType: 'NETWORK', branchId: f.a1 }).expect(400);
    await grant('org', {
      ...base,
      scopeType: 'BRANCH',
      branchId: f.a1,
      organizationId: f.orgB,
    }).expect(403);
    await grant('org', { ...base, roleCode: 'nope', scopeType: 'BRANCH', branchId: f.a1 }).expect(
      400,
    );
    await grant('org', {
      ...base,
      scopeType: 'BRANCH',
      branchId: f.a1,
      validTo: '2000-01-01T00:00:00Z',
    }).expect(400);
    await grant('org', {
      ...base,
      scopeType: 'BRANCH',
      branchId: f.a1,
      validFrom: '2031-01-02T00:00:00Z',
      validTo: '2031-01-01T00:00:00Z',
    }).expect(400);
    await grant('org', { ...base, scopeType: 'BRANCH', branchId: f.a1, hacker: 1 }).expect(400);
    await grant('plain', { ...base, scopeType: 'BRANCH', branchId: f.a1 }).expect(403);
    const timed = await ok<AccessAssignmentRecordView>(
      grant('org', {
        ...base,
        scopeType: 'BRANCH',
        branchId: f.a1,
        validTo: '2999-01-01T00:00:00Z',
      }),
      201,
    );
    expect(timed.validTo).toBe('2999-01-01T00:00:00.000Z');
  });

  it('параллельная одинаковая выдача: одно назначение', async () => {
    const uid = await employeeUser(f.a1, 'a', 'w5@example.test');
    const body = { userId: uid, roleCode: 'coach', scopeType: 'BRANCH', branchId: f.a1 };
    const results = await Promise.all([grant('org', body), grant('org', body), grant('a1', body)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(await t.prisma.accessAssignment.count({ where: { userId: uid } })).toBe(1);
  });

  // ------------------------------------------------------------------ B2 hardening

  it('временный пароль: доступны только me/change-password, после смены ограничение снимается', async () => {
    const emp = await hire(f.a1, 'a');
    const acc = await createAccountFor('org', emp.id, 'temp@example.test');
    expect(acc.account?.passwordChangeRequired).toBe(true);
    const s1 = await login(t.app, 'temp@example.test', acc.temporaryPassword!);
    const s2 = await login(t.app, 'temp@example.test', acc.temporaryPassword!);
    const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
    const blocked = await http().get('/api/v1/employees').set(bearer(s1.accessToken)).expect(403);
    expect((blocked.body as { code: string }).code).toBe('PASSWORD_CHANGE_REQUIRED');
    await http().get('/api/v1/users').set(bearer(s1.accessToken)).expect(403);
    const me = await http().get('/api/v1/auth/me').set(bearer(s1.accessToken)).expect(200);
    expect((me.body as { passwordChangeRequired: boolean }).passwordChangeRequired).toBe(true);

    const change = (token: string, body: Record<string, unknown>) =>
      http().post('/api/v1/auth/change-password').set(bearer(token)).send(body);
    await change(s1.accessToken, {
      currentPassword: 'wrong-password-123',
      newPassword: 'Brand-New-Pass-77',
    }).expect(400);
    await change(s1.accessToken, {
      currentPassword: acc.temporaryPassword,
      newPassword: 'short',
    }).expect(400);
    await change(s1.accessToken, {
      currentPassword: acc.temporaryPassword,
      newPassword: acc.temporaryPassword,
    }).expect(400);
    await http().post('/api/v1/auth/change-password').send({}).expect(401);
    await change(s1.accessToken, {
      currentPassword: acc.temporaryPassword,
      newPassword: 'Brand-New-Pass-77',
    }).expect(204);

    await http().get('/api/v1/auth/me').set(bearer(s1.accessToken)).expect(200);
    // второй сеанс (другое семейство) отозван
    await http().get('/api/v1/auth/me').set(bearer(s2.accessToken)).expect(401);
    const after = await http().get('/api/v1/auth/me').set(bearer(s1.accessToken));
    expect((after.body as { passwordChangeRequired: boolean }).passwordChangeRequired).toBe(false);
    await login(t.app, 'temp@example.test', 'Brand-New-Pass-77');
    await http()
      .post('/api/v1/auth/login')
      .set('Origin', WEB_ORIGIN)
      .send({ email: 'temp@example.test', password: acc.temporaryPassword })
      .expect(401);
    const audit = await t.prisma.auditLog.findMany({ where: { action: 'auth.password_changed' } });
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit)).not.toContain('Brand-New');
    // seed/демо-пользователи (passwordChangedAt = NULL) не блокируются
    await as('org').get('/users').expect(200);
  });

  it('сброс пароля: одноразовый временный пароль, сессии отозваны, область и самосброс', async () => {
    const emp = await hire(f.a1, 'a');
    const acc = await createAccountFor('org', emp.id, 'rp@example.test');
    const s = await login(t.app, 'rp@example.test', acc.temporaryPassword!);
    await http()
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${s.accessToken}`)
      .send({ currentPassword: acc.temporaryPassword, newPassword: 'Another-Pass-12345' })
      .expect(204);
    const res = await as('org')
      .post(`/users/${acc.account!.id}/reset-password`)
      .send({})
      .expect(200);
    expect(res.headers['cache-control']).toContain('no-store');
    const body = res.body as { temporaryPassword: string; account: UserAccountView };
    expect(body.account.passwordChangeRequired).toBe(true);
    await http().get('/api/v1/auth/me').set('Authorization', `Bearer ${s.accessToken}`).expect(401);
    await login(t.app, 'rp@example.test', body.temporaryPassword);
    await http()
      .post('/api/v1/auth/login')
      .set('Origin', WEB_ORIGIN)
      .send({ email: 'rp@example.test', password: 'Another-Pass-12345' })
      .expect(401);
    const audit = await t.prisma.auditLog.findMany({ where: { action: 'user.password_reset' } });
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit)).not.toContain(body.temporaryPassword);
    // самосброс, чужая область, непривязанные, без права
    await as('org').post(`/users/${ids.org}/reset-password`).send({}).expect(403);
    await as('a2').post(`/users/${acc.account!.id}/reset-password`).send({}).expect(404);
    await as('fr').post(`/users/${acc.account!.id}/reset-password`).send({}).expect(404);
    await as('org').post(`/users/${ids.admin}/reset-password`).send({}).expect(404);
    await as('plain').post(`/users/${acc.account!.id}/reset-password`).send({}).expect(403);
  });

  it('действия над учёткой с доступами шире области исполнителя запрещены; список скрывает чужие назначения', async () => {
    const emp = await hire(f.a1, 'a');
    const acc = await createAccountFor('org', emp.id, 'wide@example.test');
    const uid = acc.account!.id;
    await grant('org', {
      userId: uid,
      roleCode: 'coach',
      scopeType: 'BRANCH',
      branchId: f.a1,
    }).expect(201);
    await grant('nm', { userId: uid, roleCode: 'coach', scopeType: 'NETWORK' }).expect(201);
    for (const action of ['block', 'unblock', 'reset-password']) {
      await as('org').post(`/users/${uid}/${action}`).send({}).expect(403);
    }
    expect((await t.prisma.user.findUniqueOrThrow({ where: { id: uid } })).status).toBe('ACTIVE');
    // a1 видит только назначение своего филиала; организационный менеджер — всё в своей области
    const list = await ok<AccessAssignmentListView>(
      as('org').get(`/users/${uid}/access-assignments`),
    );
    expect(list.items).toHaveLength(1);
    expect(list.items[0]?.scopeType).toBe('BRANCH');
    expect(list.hasOutOfScope).toBe(true);
    const full = await ok<AccessAssignmentListView>(
      as('nm').get(`/users/${uid}/access-assignments`),
    );
    expect(full.items).toHaveLength(2);
    expect(full.hasOutOfScope).toBe(false);
    await as('nm').post(`/users/${uid}/block`).send({}).expect(200);
  });

  it('увольнение блокирует учётную запись, отзывает сессии и закрывает доступы одной транзакцией', async () => {
    const emp = await hire(f.a1, 'a');
    const acc = await createAccountFor('org', emp.id, 'fired@example.test');
    const uid = acc.account!.id;
    await grant('org', {
      userId: uid,
      roleCode: 'coach',
      scopeType: 'BRANCH',
      branchId: f.a1,
    }).expect(201);
    const s = await login(t.app, 'fired@example.test', acc.temporaryPassword!);
    await as('admin')
      .post(`/employees/${emp.id}/dismiss`)
      .send({ dismissedOn: today, reason: 'Секретная причина' })
      .expect(200);
    const user = await t.prisma.user.findUniqueOrThrow({ where: { id: uid } });
    expect(user.status).toBe('BLOCKED');
    expect(await t.prisma.refreshSession.count({ where: { userId: uid, revokedAt: null } })).toBe(
      0,
    );
    expect(
      (await t.prisma.refreshSession.findFirstOrThrow({ where: { userId: uid } })).revokedReason,
    ).toBe('employee_dismissed');
    const assignments = await t.prisma.accessAssignment.findMany({ where: { userId: uid } });
    expect(assignments).toHaveLength(1);
    expect(assignments[0]?.validTo).not.toBeNull();
    await http().get('/api/v1/auth/me').set('Authorization', `Bearer ${s.accessToken}`).expect(401);
    const audit = await t.prisma.auditLog.findMany({
      where: { action: { in: ['employee.dismissed', 'user.blocked'] } },
    });
    expect(audit.map((a) => a.action).sort()).toEqual(['employee.dismissed', 'user.blocked']);
    expect(JSON.stringify(audit)).not.toContain('Секретная');
    const dismissed = audit.find((a) => a.action === 'employee.dismissed');
    expect(JSON.stringify(dismissed?.diff)).toContain('reasonProvided');
  });

  it('увольнение последнего system_admin отклоняется и ничего не меняет', async () => {
    const emp = await hire(f.a1, 'a');
    // admin2 блокируется, admin привязывается к сотруднику и остаётся единственным администратором
    await as('nm').post(`/users/${ids.admin2}/block`).send({}).expect(200);
    await as('nm')
      .post(`/employees/${emp.id}/account`)
      .send({ existingUserId: ids.admin })
      .expect(201);
    await as('nm').post(`/employees/${emp.id}/dismiss`).send({ dismissedOn: today }).expect(409);
    expect((await t.prisma.user.findUniqueOrThrow({ where: { id: ids.admin } })).status).toBe(
      'ACTIVE',
    );
    expect((await t.prisma.employee.findUniqueOrThrow({ where: { id: emp.id } })).status).toBe(
      'ACTIVE',
    );
    expect(
      await t.prisma.accessAssignment.count({ where: { userId: ids.admin, validTo: null } }),
    ).toBe(1);
  });

  it('дубликат email: подробность только в области «Сеть»', async () => {
    const e1 = await hire(f.a1, 'a');
    const e2 = await hire(f.a1, 'a', 2);
    await createAccountFor('org', e1.id, 'dup@example.test');
    const scoped = await as('org')
      .post(`/employees/${e2.id}/account`)
      .send({ email: 'dup@example.test' })
      .expect(409);
    expect(JSON.stringify(scoped.body)).not.toContain('уже существует');
    const net = await as('nm')
      .post(`/employees/${e2.id}/account`)
      .send({ email: 'dup@example.test' })
      .expect(409);
    expect(JSON.stringify(net.body)).toContain('уже существует');
  });

  it('служебные поля карточки: роли, причина увольнения, комментарии, больничные', async () => {
    const emp = await hire(f.a1, 'a');
    const acc = await createAccountFor('org', emp.id, 'staff@example.test');
    await grant('org', {
      userId: acc.account!.id,
      roleCode: 'coach',
      scopeType: 'BRANCH',
      branchId: f.a1,
    }).expect(201);
    // роли: видны держателям users.read/access.manage, скрыты от читателя
    const asOrg = await ok<{ roles: unknown[]; rolesHidden: boolean }>(
      as('org').get(`/employees/${emp.id}`),
    );
    expect(asOrg.roles).toHaveLength(1);
    expect(asOrg.rolesHidden).toBe(false);
    const asPlain = await ok<{ roles: unknown[]; rolesHidden: boolean }>(
      as('plain').get(`/employees/${emp.id}`),
    );
    expect(asPlain.roles).toEqual([]);
    expect(asPlain.rolesHidden).toBe(true);
    await as('plain').get('/employees?roleCode=coach').expect(403);
    await as('org').get('/employees?roleCode=coach').expect(200);
    // комментарии: только employees.manage
    await as('org')
      .post(`/employees/${emp.id}/comments`)
      .send({ text: 'Служебная заметка' })
      .expect(201);
    await as('plain').get(`/employees/${emp.id}/comments`).expect(403);
    expect((await ok<unknown[]>(as('org').get(`/employees/${emp.id}/comments`))).length).toBe(1);
    // причина увольнения
    await as('org')
      .post(`/employees/${emp.id}/dismiss`)
      .send({ dismissedOn: today, reason: 'Причина X' })
      .expect(200);
    const mgr = await ok<{ dismissalReason: string | null }>(as('org').get(`/employees/${emp.id}`));
    expect(mgr.dismissalReason).toBe('Причина X');
    const reader = await ok<{ dismissalReason: string | null; dismissalReasonHidden: boolean }>(
      as('plain').get(`/employees/${emp.id}`),
    );
    expect(reader.dismissalReason).toBeNull();
    expect(reader.dismissalReasonHidden).toBe(true);
  });

  it('больничный без права на медицинские документы: обобщённая запись, решения запрещены', async () => {
    const emp = await hire(f.a1, 'a');
    const sick = await ok<{ id: string; kind: string; dateFrom: string | null }>(
      as('admin')
        .post(`/employees/${emp.id}/absences`)
        .send({
          kind: 'SICK_LEAVE',
          dateFrom: addDays(today, 1),
          dateTo: addDays(today, 3),
          comment: 'ОРВИ',
        }),
      201,
    );
    expect(sick.kind).toBe('SICK_LEAVE');
    const seen = await ok<
      {
        kind: string;
        dateFrom: string | null;
        dateTo: string | null;
        hasDocument: boolean;
        decisions: unknown[];
        comment: string | null;
        sensitiveHidden: boolean;
      }[]
    >(as('plain').get(`/employees/${emp.id}/absences`));
    expect(seen[0]).toMatchObject({
      kind: 'OTHER',
      dateFrom: null,
      dateTo: null,
      hasDocument: false,
      decisions: [],
      comment: null,
      sensitiveHidden: true,
    });
    await as('org').post(`/employees/${emp.id}/absences/${sick.id}/cancel`).send({}).expect(403);
    await as('org')
      .post(`/employees/${emp.id}/absences/${sick.id}/decision`)
      .send({ decision: 'APPROVED' })
      .expect(403);
    await as('admin').post(`/employees/${emp.id}/absences/${sick.id}/cancel`).send({}).expect(200);
  });

  it('запросы без токена отклоняются', async () => {
    await http().post('/api/v1/access-assignments').send({}).expect(401);
    await http().post(`/api/v1/users/${ids.org}/block`).send({}).expect(401);
    await http().get('/api/v1/users').expect(401);
  });
});
