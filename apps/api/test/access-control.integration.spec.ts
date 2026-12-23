import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createTestApp,
  createUser,
  login,
  resetDatabase,
  seedCatalog,
  type TestApp,
  createFranchiseOrganization,
} from './support/test-app.js';

interface Fixture {
  orgA: string;
  orgB: string;
  branchA1: string;
  branchA2: string;
  branchB1: string;
}

describe('Access control: разрешения и область организации/филиала (integration)', () => {
  let t: TestApp;
  let f: Fixture;
  const http = () => request(t.app.getHttpServer());

  async function auditActions(
    email: string,
    query = '',
  ): Promise<{ status: number; actions: string[] }> {
    const { accessToken } = await login(t.app, email);
    const response = await http()
      .get(`/api/v1/audit-logs?pageSize=100${query}`)
      .set('Authorization', `Bearer ${accessToken}`);
    const items = (response.body.items ?? []) as { action: string }[];
    return {
      status: response.status,
      actions: items
        .map((i) => i.action)
        .filter((a) => a.startsWith('fixture.'))
        .sort(),
    };
  }

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await resetDatabase(t.prisma);
    // Только для теста: разрешения ролей задаются фикстурой, а не seed.
    await seedCatalog(t.prisma, {
      network_manager: ['audit.read'],
      branch_manager: ['audit.read'],
      administrator: ['audit.read'],
    });

    const orgA = await t.prisma.organization.create({
      data: { name: 'Тестовая организация A', type: 'OWN' },
    });
    const orgB = await createFranchiseOrganization(t.prisma, {
      data: { name: 'Тестовый франчайзи B', type: 'FRANCHISE' },
    });
    const [branchA1, branchA2, branchB1] = await Promise.all([
      t.prisma.branch.create({ data: { organizationId: orgA.id, name: 'Филиал A1' } }),
      t.prisma.branch.create({ data: { organizationId: orgA.id, name: 'Филиал A2' } }),
      t.prisma.branch.create({ data: { organizationId: orgB.id, name: 'Филиал B1' } }),
    ]);
    f = {
      orgA: orgA.id,
      orgB: orgB.id,
      branchA1: branchA1.id,
      branchA2: branchA2.id,
      branchB1: branchB1.id,
    };

    await t.prisma.auditLog.createMany({
      data: [
        { action: 'fixture.network', entityType: 'Test' },
        { action: 'fixture.org_a', entityType: 'Test', organizationId: f.orgA },
        {
          action: 'fixture.branch_a1',
          entityType: 'Test',
          organizationId: f.orgA,
          branchId: f.branchA1,
        },
        {
          action: 'fixture.branch_a2',
          entityType: 'Test',
          organizationId: f.orgA,
          branchId: f.branchA2,
        },
        {
          action: 'fixture.branch_b1',
          entityType: 'Test',
          organizationId: f.orgB,
          branchId: f.branchB1,
        },
      ],
    });

    await createUser(t.prisma, { email: 'admin@example.test', role: 'system_admin' });
    await createUser(t.prisma, {
      email: 'org-a@example.test',
      role: 'network_manager',
      scopeType: 'ORGANIZATION',
      organizationId: f.orgA,
    });
    await createUser(t.prisma, {
      email: 'branch-a1@example.test',
      role: 'branch_manager',
      scopeType: 'BRANCH',
      organizationId: f.orgA,
      branchId: f.branchA1,
    });
    await createUser(t.prisma, {
      email: 'coach@example.test',
      role: 'coach',
      scopeType: 'BRANCH',
      organizationId: f.orgA,
      branchId: f.branchA1,
    });
    await createUser(t.prisma, {
      email: 'expired@example.test',
      role: 'administrator',
      scopeType: 'BRANCH',
      organizationId: f.orgA,
      branchId: f.branchA1,
      validFrom: new Date(Date.now() - 2 * 86_400_000),
      validTo: new Date(Date.now() - 86_400_000),
    });
  });

  it('область «Сеть» видит все записи, включая уровень сети', async () => {
    const result = await auditActions('admin@example.test');
    expect(result.status).toBe(200);
    expect(result.actions).toEqual([
      'fixture.branch_a1',
      'fixture.branch_a2',
      'fixture.branch_b1',
      'fixture.network',
      'fixture.org_a',
    ]);
  });

  it('область «Организация» видит свою организацию и все её филиалы, но не другую организацию', async () => {
    const result = await auditActions('org-a@example.test');
    expect(result.actions).toEqual(['fixture.branch_a1', 'fixture.branch_a2', 'fixture.org_a']);
  });

  it('область «Филиал» видит только свой филиал', async () => {
    const result = await auditActions('branch-a1@example.test');
    expect(result.actions).toEqual(['fixture.branch_a1']);
  });

  it('фильтр по чужому филиалу не раскрывает данные', async () => {
    const result = await auditActions('branch-a1@example.test', `&branchId=${f.branchB1}`);
    expect(result.status).toBe(200);
    expect(result.actions).toEqual([]);
  });

  it('роль без разрешения получает 403 независимо от области', async () => {
    const { accessToken } = await login(t.app, 'coach@example.test');
    const audit = await http()
      .get('/api/v1/audit-logs')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(403);
    expect(audit.body.code).toBe('FORBIDDEN');
    await http()
      .get('/api/v1/access/roles')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(403);
  });

  it('истёкшее назначение доступа не даёт прав', async () => {
    const { accessToken } = await login(t.app, 'expired@example.test');
    await http()
      .get('/api/v1/audit-logs')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(403);
    const me = await http()
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(me.body.permissions).toEqual([]);
    expect(me.body.assignments).toEqual([]);
  });

  it('отзыв назначения действует немедленно для уже выданного токена', async () => {
    const { accessToken } = await login(t.app, 'branch-a1@example.test');
    await http()
      .get('/api/v1/audit-logs')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    const user = await t.prisma.user.findUniqueOrThrow({
      where: { email: 'branch-a1@example.test' },
    });
    await t.prisma.accessAssignment.updateMany({
      where: { userId: user.id },
      data: { validTo: new Date() },
    });
    await http()
      .get('/api/v1/audit-logs')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(403);
  });

  it('БД не допускает назначение филиала чужой организации и несогласованную область', async () => {
    const user = await t.prisma.user.findUniqueOrThrow({ where: { email: 'coach@example.test' } });
    const role = await t.prisma.role.findUniqueOrThrow({ where: { code: 'coach' } });
    await expect(
      t.prisma.accessAssignment.create({
        data: {
          userId: user.id,
          roleId: role.id,
          scopeType: 'BRANCH',
          organizationId: f.orgB,
          branchId: f.branchA1,
        },
      }),
    ).rejects.toThrow();
    await expect(
      t.prisma.accessAssignment.create({
        data: { userId: user.id, roleId: role.id, scopeType: 'NETWORK', organizationId: f.orgA },
      }),
    ).rejects.toThrow();
  });

  it('справочник ролей доступен администратору', async () => {
    const { accessToken } = await login(t.app, 'admin@example.test');
    const response = await http()
      .get('/api/v1/access/roles')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(response.body.map((r: { code: string }) => r.code)).toContain('renewal_manager');
  });
});
