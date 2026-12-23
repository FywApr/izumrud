import {
  PERMISSION_CATALOG,
  PERMISSIONS,
  type PermissionCatalogView,
  type PermissionCode,
  type RoleView,
} from '@izumrud/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createFranchiseOrganization,
  createTestApp,
  createUser,
  login,
  resetDatabase,
  seedCatalog,
  type TestApp,
} from './support/test-app.js';

/** Редактор ролей (B1): только «Сеть», анти-эскалация, защита системных ролей, аудит. Реальная PostgreSQL *_test. */
const P = PERMISSIONS;
const api = '/api/v1';
const MANAGER_PERMS: PermissionCode[] = [P.ACCESS_READ, P.ACCESS_MANAGE, P.FRANCHISE_READ];

describe('Редактор ролей (integration)', () => {
  let t: TestApp;
  const tokens: Record<string, string> = {};
  const f: Record<string, string> = {};
  const http = () => request(t.app.getHttpServer());
  const as = (who: string, m: 'get' | 'post' | 'patch' | 'put' | 'delete', url: string) =>
    http()[m](`${api}${url}`).set('Authorization', `Bearer ${tokens[who]}`);

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await resetDatabase(t.prisma);
    await seedCatalog(t.prisma, { network_manager: MANAGER_PERMS, administrator: MANAGER_PERMS });
    const org = await createFranchiseOrganization(t.prisma, {
      data: { name: 'Франчайзи роли', type: 'FRANCHISE' },
    });
    f.org = org.id;
    for (const [key, p] of Object.entries({
      hq: { role: 'system_admin' as const },
      mgr: { role: 'network_manager' as const },
      orgadmin: {
        role: 'administrator' as const,
        scopeType: 'ORGANIZATION' as const,
        organizationId: org.id,
      },
    })) {
      const u = await createUser(t.prisma, { email: `${key}@test.local`, ...p });
      f[key] = u.id;
      tokens[key] = (await login(t.app, `${key}@test.local`)).accessToken;
    }
  });

  const roles = async (who = 'hq') => (await as(who, 'get', '/access/roles')).body as RoleView[];
  const byCode = async (code: string) => (await roles()).find((r) => r.code === code);
  async function createRole(code = 'franchise_manager_x', who = 'hq') {
    return as(who, 'post', '/access/roles').send({ code, name: 'Тестовая роль', description: 'д' });
  }

  it('создание: пользовательская роль без разрешений, дубль и системный код — 409, формат кода — 400', async () => {
    const r = await createRole();
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ code: 'franchise_manager_x', isSystem: false, permissions: [] });
    expect((await createRole()).status).toBe(409);
    expect((await createRole('coach')).status).toBe(409);
    expect((await createRole('Bad Code')).status).toBe(400);
    const audit = await t.prisma.auditLog.findMany({ where: { action: 'role.created' } });
    expect(audit).toHaveLength(1);
    expect(audit[0]?.actorUserId).toBe(f.hq);
  });

  it('только область «Сеть»: администратор организации с access.manage получает 403', async () => {
    expect((await createRole('x_role', 'orgadmin')).status).toBe(403);
    const created = (await createRole()).body as RoleView;
    expect(
      (
        await as('orgadmin', 'put', `/access/roles/${created.id}/permissions`).send({
          permissions: [P.FRANCHISE_READ],
        })
      ).status,
    ).toBe(403);
    expect(
      (await as('orgadmin', 'patch', `/access/roles/${created.id}`).send({ name: 'x' })).status,
    ).toBe(403);
    expect((await as('orgadmin', 'delete', `/access/roles/${created.id}`)).status).toBe(403);
  });

  it('замена набора разрешений: до/после в аудите, неизвестный код — 400, роль не найдена — 404', async () => {
    const role = (await createRole()).body as RoleView;
    const set = [P.FRANCHISE_READ, P.ROYALTY_READ];
    const r = await as('hq', 'put', `/access/roles/${role.id}/permissions`).send({
      permissions: set,
    });
    expect(r.status).toBe(200);
    expect((r.body as RoleView).permissions).toEqual([...set].sort());
    expect((await byCode('franchise_manager_x'))?.permissions).toEqual([...set].sort());

    const replaced = await as('hq', 'put', `/access/roles/${role.id}/permissions`).send({
      permissions: [P.ROYALTY_READ, P.FRANCHISE_LAUNCH_READ],
    });
    expect(replaced.status).toBe(200);
    expect((replaced.body as RoleView).permissions).toEqual(
      [P.ROYALTY_READ, P.FRANCHISE_LAUNCH_READ].sort(),
    );
    const audit = await t.prisma.auditLog.findMany({
      where: { action: 'role.permissions_replaced' },
      orderBy: { createdAt: 'asc' },
    });
    expect(audit).toHaveLength(2);
    const diff = audit[1]?.diff as Record<string, { from: unknown; to: unknown }>;
    expect(JSON.stringify(diff)).toContain('franchise.launch.read');
    expect(JSON.stringify(diff)).toContain('franchise.read');

    expect(
      (
        await as('hq', 'put', `/access/roles/${role.id}/permissions`).send({
          permissions: ['nope.x'],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await as(
          'hq',
          'put',
          `/access/roles/00000000-0000-7000-8000-000000000000/permissions`,
        ).send({
          permissions: [],
        })
      ).status,
    ).toBe(404);
  });

  it('анти-эскалация: нельзя добавить разрешение, которого нет у самого редактора; убрать можно', async () => {
    const role = (await createRole()).body as RoleView;
    // mgr имеет только ACCESS_READ/ACCESS_MANAGE/FRANCHISE_READ.
    const bad = await as('mgr', 'put', `/access/roles/${role.id}/permissions`).send({
      permissions: [P.FRANCHISE_READ, P.ROYALTY_ADJUST],
    });
    expect(bad.status).toBe(403);
    expect((await byCode('franchise_manager_x'))?.permissions).toEqual([]);
    const okRes = await as('mgr', 'put', `/access/roles/${role.id}/permissions`).send({
      permissions: [P.FRANCHISE_READ],
    });
    expect(okRes.status).toBe(200);
    // Роль, в которой есть чужие разрешения: редактор может их только убрать.
    await as('hq', 'put', `/access/roles/${role.id}/permissions`).send({
      permissions: [P.FRANCHISE_READ, P.ROYALTY_ADJUST],
    });
    const reduce = await as('mgr', 'put', `/access/roles/${role.id}/permissions`).send({
      permissions: [P.FRANCHISE_READ],
    });
    expect(reduce.status).toBe(200);
    expect((await byCode('franchise_manager_x'))?.permissions).toEqual([P.FRANCHISE_READ]);
  });

  it('system_admin: набор неизменяем, код системной роли неизменяем, системные роли не удаляются', async () => {
    const admin = (await byCode('system_admin')) as RoleView;
    const before = admin.permissions.length;
    expect(
      (await as('hq', 'put', `/access/roles/${admin.id}/permissions`).send({ permissions: [] }))
        .status,
    ).toBe(409);
    expect((await byCode('system_admin'))?.permissions).toHaveLength(before);
    // код в PATCH не принимается (forbidNonWhitelisted); system_admin защищена целиком, как в UI
    expect(
      (await as('hq', 'patch', `/access/roles/${admin.id}`).send({ code: 'owner' })).status,
    ).toBe(400);
    const patched = await as('hq', 'patch', `/access/roles/${admin.id}`).send({ name: 'Админ' });
    expect(patched.status).toBe(409);
    expect((await byCode('system_admin'))?.name).toBe(admin.name);
    const coach = (await byCode('coach')) as RoleView;
    expect((await as('hq', 'delete', `/access/roles/${coach.id}`)).status).toBe(409);
    // набор другой системной роли заказчик может настроить
    expect(
      (
        await as('hq', 'put', `/access/roles/${coach.id}/permissions`).send({
          permissions: [P.FRANCHISE_READ],
        })
      ).status,
    ).toBe(200);
  });

  it('удаление: пользовательская роль без назначений удаляется, с назначением — 409', async () => {
    const role = (await createRole()).body as RoleView;
    const assigned = (await createRole('assigned_role')).body as RoleView;
    await t.prisma.accessAssignment.create({
      data: { userId: f.mgr!, roleId: assigned.id, scopeType: 'NETWORK' },
    });
    expect((await as('hq', 'delete', `/access/roles/${assigned.id}`)).status).toBe(409);
    expect((await as('hq', 'delete', `/access/roles/${role.id}`)).status).toBe(204);
    expect(await byCode('franchise_manager_x')).toBeUndefined();
    expect(await t.prisma.auditLog.count({ where: { action: 'role.deleted' } })).toBe(1);
  });

  it('новая роль работает: пользователь получает выданные разрешения только в своей области', async () => {
    const role = (await createRole()).body as RoleView;
    await as('hq', 'put', `/access/roles/${role.id}/permissions`).send({
      permissions: [P.FRANCHISE_READ],
    });
    const u = await createUser(t.prisma, { email: 'custom@test.local' });
    await t.prisma.accessAssignment.create({
      data: { userId: u.id, roleId: role.id, scopeType: 'ORGANIZATION', organizationId: f.org! },
    });
    tokens.custom = (await login(t.app, 'custom@test.local')).accessToken;
    expect((await as('custom', 'get', '/franchise/organizations')).status).toBe(200);
    expect(
      (await as('custom', 'post', '/franchise/packages').send({ code: 'zz', name: 'x' })).status,
    ).toBe(403);
  });

  it('каталог разрешений: все коды по модулям один раз, с функцией пакета (ядро — null)', async () => {
    const res = await as('mgr', 'get', '/access/permission-catalog');
    expect(res.status).toBe(200);
    const view = res.body as PermissionCatalogView;
    const codes = view.groups.flatMap((g) => g.permissions.map((p) => p.code));
    expect(codes.sort()).toEqual(PERMISSION_CATALOG.map((p) => p.code).sort());
    expect(new Set(codes).size).toBe(codes.length);
    expect(view.groups.find((g) => g.module === 'finance')).toMatchObject({ feature: 'finance' });
    expect(view.groups.find((g) => g.module === 'franchise')).toMatchObject({
      feature: null,
      featureLabel: null,
    });
    expect((await as('orgadmin', 'get', '/access/permission-catalog')).status).toBe(200);
    expect(
      (await request(t.app.getHttpServer()).get(`${api}/access/permission-catalog`)).status,
    ).toBe(401);
  });
});
