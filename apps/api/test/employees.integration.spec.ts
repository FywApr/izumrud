import { PERMISSIONS, type EmployeeDetailView, type PermissionCode } from '@izumrud/shared';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AuditService } from '../src/modules/audit/audit.service.js';
import { todayIso } from '../src/modules/children-parents/shared/normalize.js';
import { addDays } from '../src/modules/enrollments-services/domain/enrollment-rules.js';
import { mapCoachesToEmployees } from '../src/modules/employees/coach-mapping.js';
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

/** Модуль «Сотрудники» — кадры, ядро (ТЗ 2.3.1–2.3.3) на реальной PostgreSQL. Данные синтетические. */
const P = PERMISSIONS;
const EMP_ALL: PermissionCode[] = [
  P.EMPLOYEES_READ,
  P.EMPLOYEES_MANAGE,
  P.EMPLOYEES_CONFIGURE,
  P.EMPLOYEES_CONTACTS_READ,
  P.EMPLOYEES_DOCUMENTS_READ,
  P.EMPLOYEES_DOCUMENTS_MANAGE,
  P.EMPLOYEES_DOCUMENTS_MEDICAL_READ,
  P.EMPLOYEES_ABSENCES_READ,
  P.EMPLOYEES_ABSENCES_MANAGE,
  P.EMPLOYEES_ANALYTICS_READ,
  // Роли доступа в карточке и разбивка по ролям видны только с users.read (B2 hardening).
  P.USERS_READ,
];
/** Руководитель филиала: всё, кроме справочников и чувствительных (медицинских) документов. */
const EMP_NO_MEDICAL: PermissionCode[] = EMP_ALL.filter(
  (p) => p !== P.EMPLOYEES_DOCUMENTS_MEDICAL_READ && p !== P.EMPLOYEES_CONFIGURE,
);
const PDF = Buffer.from('%PDF-1.4\n% synthetic test document\n%%EOF\n');

describe('Модуль «Сотрудники» — кадры (integration)', () => {
  const storage = new FakeStorage();
  let t: TestApp;
  const tokens: Record<string, string> = {};
  const ids: Record<string, string> = {};
  const http = () => request(t.app.getHttpServer());
  const as = (who: string) => ({
    get: (url: string) => http().get(url).set('Authorization', `Bearer ${tokens[who]}`),
    post: (url: string) => http().post(url).set('Authorization', `Bearer ${tokens[who]}`),
    put: (url: string) => http().put(url).set('Authorization', `Bearer ${tokens[who]}`),
    patch: (url: string) => http().patch(url).set('Authorization', `Bearer ${tokens[who]}`),
  });
  const today = todayIso();
  let f: {
    orgA: string;
    orgB: string;
    a1: string;
    a2: string;
    b1: string;
    posCoachA: string;
    posDirectorA: string;
    posB: string;
    depA: string;
  };

  async function ok<T>(promise: PromiseLike<request.Response>, status = 200): Promise<T> {
    const res = await promise;
    if (res.status !== status)
      throw new Error(`expected ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body as T;
  }

  beforeAll(async () => {
    t = await createTestApp({ storage });
  });
  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    storage.objects.clear();
    await resetDatabase(t.prisma);
    await seedCatalog(t.prisma, {
      network_manager: EMP_ALL,
      branch_manager: EMP_NO_MEDICAL,
      sales_manager: EMP_NO_MEDICAL,
      administrator: EMP_ALL,
      coach: [P.EMPLOYEES_READ],
    });
    const orgA = await t.prisma.organization.create({ data: { name: 'Сеть A', type: 'OWN' } });
    const orgB = await createFranchiseOrganization(t.prisma, {
      data: { name: 'Франчайзи B', type: 'FRANCHISE' },
    });
    const a1 = await t.prisma.branch.create({
      data: { organizationId: orgA.id, name: 'Центральный' },
    });
    const a2 = await t.prisma.branch.create({
      data: { organizationId: orgA.id, name: 'Западный' },
    });
    const b1 = await t.prisma.branch.create({
      data: { organizationId: orgB.id, name: 'Франчайзи-1' },
    });
    const users = [
      { key: 'admin', role: 'system_admin' as const },
      { key: 'org', role: 'network_manager' as const, org: orgA.id },
      { key: 'a1', role: 'branch_manager' as const, org: orgA.id, branch: a1.id },
      { key: 'a2', role: 'sales_manager' as const, org: orgA.id, branch: a2.id },
      { key: 'fr', role: 'administrator' as const, org: orgB.id },
      { key: 'viewer', role: 'coach' as const, org: orgA.id, branch: a1.id },
    ];
    for (const u of users) {
      const row = await createUser(t.prisma, {
        email: `${u.key}@example.test`,
        fullName: `Сотрудник ${u.key}`,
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
    const posCoachA = await ok<{ id: string }>(
      as('admin').post('/api/v1/positions').send({ organizationId: orgA.id, name: 'Тренер' }),
      201,
    );
    const posDirectorA = await ok<{ id: string }>(
      as('admin').post('/api/v1/positions').send({ organizationId: orgA.id, name: 'Директор' }),
      201,
    );
    const posB = await ok<{ id: string }>(
      as('admin').post('/api/v1/positions').send({ organizationId: orgB.id, name: 'Тренер' }),
      201,
    );
    const depA = await ok<{ id: string }>(
      as('admin')
        .post('/api/v1/departments')
        .send({ organizationId: orgA.id, name: 'Спортивный отдел' }),
      201,
    );
    f = {
      orgA: orgA.id,
      orgB: orgB.id,
      a1: a1.id,
      a2: a2.id,
      b1: b1.id,
      posCoachA: posCoachA.id,
      posDirectorA: posDirectorA.id,
      posB: posB.id,
      depA: depA.id,
    };
  });

  /** Тренер справочника расписания с филиалами (организация/филиалы — отдельными записями). */
  async function createCoach(data: {
    organizationId: string;
    fullName: string;
    employeeId?: string;
    userId?: string;
    phone?: string;
    status?: 'ACTIVE' | 'ARCHIVED';
    branchIds?: string[];
  }) {
    const { branchIds = [], ...rest } = data;
    const coach = await t.prisma.coach.create({ data: rest });
    for (const [index, branchId] of branchIds.entries()) {
      await t.prisma.coachBranch.create({
        data: {
          coachId: coach.id,
          branchId,
          organizationId: data.organizationId,
          // порядок филиалов тренера (первый — основной) задаётся временем привязки
          createdAt: new Date(Date.now() - 10_000 + index * 1_000),
        },
      });
    }
    return coach;
  }

  const body = (overrides: Record<string, unknown> = {}) => ({
    lastName: 'Тестов',
    firstName: 'Иван',
    middleName: 'Петрович',
    phone: '+7 700 000 0001',
    email: 'Ivan.Testov@Example.test',
    birthDate: '1990-05-17',
    workFormat: 'ON_SITE',
    hiredOn: addDays(today, -60),
    branchId: f.a1,
    positionId: f.posCoachA,
    departmentId: f.depA,
    ...overrides,
  });
  const hire = (who: string, overrides: Record<string, unknown> = {}) =>
    ok<EmployeeDetailView>(as(who).post('/api/v1/employees').send(body(overrides)), 201);
  const upload = (
    who: string,
    employeeId: string,
    fields: Record<string, string>,
    file: Buffer = PDF,
  ) => {
    let req = as(who).post(`/api/v1/employees/${employeeId}/documents`);
    for (const [key, value] of Object.entries(fields)) req = req.field(key, value);
    return req.attach('file', file, { filename: 'scan.pdf', contentType: 'application/pdf' });
  };

  // ------------------------------------------------------------------ CRUD

  it('создаёт сотрудника с первым назначением, табельным номером и аудитом без контактов', async () => {
    const created = await hire('org');
    expect(created.personnelNumber).toMatch(/^E-\d{6}$/);
    expect(created.status).toBe('ACTIVE');
    expect(created.branch?.id).toBe(f.a1);
    expect(created.position?.name).toBe('Тренер');
    expect(created.department?.name).toBe('Спортивный отдел');
    expect(created.assignments).toHaveLength(1);
    expect(created.assignments[0]).toMatchObject({ isPrimary: true, validTo: null });
    expect(created.email).toBe('ivan.testov@example.test');
    expect(created.phone).toBe('+77000000001');
    expect(created.abilities.manage).toBe(true);

    const audit = await t.prisma.auditLog.findFirstOrThrow({
      where: { action: 'employee.created', entityId: created.id },
    });
    const text = JSON.stringify(audit.diff);
    expect(text).not.toContain('7000000001');
    expect(text).not.toContain('example.test');
    expect(text).not.toContain('1990-05-17');
    expect(audit.organizationId).toBe(f.orgA);
    expect(audit.branchId).toBe(f.a1);
  });

  it('валидация и конфликты: табельный номер, чужие справочники, дата рождения', async () => {
    await hire('org', { personnelNumber: 'T-100' });
    await as('org')
      .post('/api/v1/employees')
      .send(body({ personnelNumber: 'T-100' }))
      .expect(409);
    // должность другой организации
    const bad = await as('org')
      .post('/api/v1/employees')
      .send(body({ positionId: f.posB }))
      .expect(400);
    expect(JSON.stringify(bad.body.details)).toContain('positionId');
    await as('org')
      .post('/api/v1/employees')
      .send(body({ birthDate: addDays(today, 5) }))
      .expect(400);
    await as('org')
      .post('/api/v1/employees')
      .send(body({ lastName: '' }))
      .expect(400);
    await as('org')
      .post('/api/v1/employees')
      .send(body({ unknownField: 1 }))
      .expect(400);
  });

  it('редактирование: контакты не попадают в аудит, фиксируются названия изменённых полей', async () => {
    const created = await hire('org');
    const updated = await ok<EmployeeDetailView>(
      as('org').patch(`/api/v1/employees/${created.id}`).send({
        firstName: 'Пётр',
        phone: '+7 701 111 2233',
        status: 'ON_LEAVE',
        workFormat: 'HYBRID',
      }),
    );
    expect(updated.firstName).toBe('Пётр');
    expect(updated.status).toBe('ON_LEAVE');
    expect(updated.phone).toBe('+77011112233');
    const audit = await t.prisma.auditLog.findFirstOrThrow({
      where: { action: 'employee.updated', entityId: created.id },
    });
    const text = JSON.stringify(audit.diff);
    expect(text).not.toContain('7011112233');
    expect(text).toContain('phone');
    expect(text).toContain('ON_LEAVE');
    // уволенный — через отдельную операцию
    await as('org')
      .patch(`/api/v1/employees/${created.id}`)
      .send({ status: 'DISMISSED' })
      .expect(400);
  });

  it('контакты маскируются без employees.contacts.read', async () => {
    const created = await hire('org');
    const noContacts = await t.prisma.role.findUniqueOrThrow({ where: { code: 'coach' } });
    expect(noContacts).toBeTruthy();
    const asViewer = await ok<EmployeeDetailView>(
      as('viewer').get(`/api/v1/employees/${created.id}`),
    );
    expect(asViewer.phone).toBeNull();
    expect(asViewer.email).toBeNull();
    expect(asViewer.contactsHidden).toBe(true);
    expect(asViewer.birthDate).toBeNull();
    const list = await ok<{ items: { phone: string | null; contactsHidden: boolean }[] }>(
      as('viewer').get('/api/v1/employees'),
    );
    expect(list.items[0]).toMatchObject({ phone: null, contactsHidden: true });
    const asManager = await ok<EmployeeDetailView>(as('a1').get(`/api/v1/employees/${created.id}`));
    expect(asManager.phone).toBe('+77000000001');
    // read-only роль не может изменять
    await as('viewer')
      .patch(`/api/v1/employees/${created.id}`)
      .send({ firstName: 'Х' })
      .expect(403);
    await as('viewer').post('/api/v1/employees').send(body()).expect(403);
  });

  it('список: поиск, фильтры, пагинация и область филиала', async () => {
    const e1 = await hire('org', { lastName: 'Алиев', firstName: 'Тимур', middleName: undefined });
    await hire('org', {
      lastName: 'Борисова',
      firstName: 'Нина',
      branchId: f.a2,
      positionId: f.posDirectorA,
      departmentId: undefined,
    });
    await hire('fr', {
      lastName: 'Чужой',
      firstName: 'Франчайзи',
      branchId: f.b1,
      positionId: f.posB,
      departmentId: undefined,
    });

    const all = await ok<{ items: { id: string }[]; meta: { total: number } }>(
      as('org').get('/api/v1/employees'),
    );
    expect(all.meta.total).toBe(2); // организация A, без франчайзи
    const search = await ok<{ items: { id: string }[] }>(
      as('org').get('/api/v1/employees?search=алиев'),
    );
    expect(search.items.map((i) => i.id)).toEqual([e1.id]);
    const byBranch = await ok<{ meta: { total: number } }>(
      as('org').get(`/api/v1/employees?branchId=${f.a2}`),
    );
    expect(byBranch.meta.total).toBe(1);
    const byPosition = await ok<{ meta: { total: number } }>(
      as('org').get(`/api/v1/employees?positionId=${f.posDirectorA}`),
    );
    expect(byPosition.meta.total).toBe(1);
    const byDepartment = await ok<{ meta: { total: number } }>(
      as('org').get(`/api/v1/employees?departmentId=${f.depA}`),
    );
    expect(byDepartment.meta.total).toBe(1);
    const byFormat = await ok<{ meta: { total: number } }>(
      as('org').get('/api/v1/employees?workFormat=ON_SITE'),
    );
    expect(byFormat.meta.total).toBe(2);
    const paged = await ok<{ items: unknown[]; meta: { totalPages: number } }>(
      as('org').get('/api/v1/employees?pageSize=1&page=2'),
    );
    expect(paged.items).toHaveLength(1);
    expect(paged.meta.totalPages).toBe(2);
    // руководитель филиала a1 видит только свой филиал
    const scoped = await ok<{ items: { id: string }[] }>(as('a1').get('/api/v1/employees'));
    expect(scoped.items.map((i) => i.id)).toEqual([e1.id]);
    // фильтр по чужому филиалу не расширяет область
    const leak = await ok<{ meta: { total: number } }>(
      as('a1').get(`/api/v1/employees?branchId=${f.a2}`),
    );
    expect(leak.meta.total).toBe(0);
    await as('org').get('/api/v1/employees?documentStatus=EXPIRED&page=0').expect(400);
  });

  // ------------------------------------------------------------ assignments

  it('перевод в другой филиал создаёт новую строку истории; прежняя закрывается и не перезаписывается', async () => {
    const created = await hire('org', { hiredOn: addDays(today, -30) });
    const originalId = created.assignments[0]?.id as string;
    const moved = await ok<{ id: string; branch: { id: string }; validTo: string | null }>(
      as('org')
        .post(`/api/v1/employees/${created.id}/assignments`)
        .send({
          branchId: f.a2,
          positionId: f.posCoachA,
          validFrom: addDays(today, -1),
          reason: 'Перевод в другой филиал',
        }),
      201,
    );
    expect(moved.branch.id).toBe(f.a2);
    const history = await ok<
      {
        id: string;
        validFrom: string;
        validTo: string | null;
        branch: { id: string };
        isPrimary: boolean;
      }[]
    >(as('org').get(`/api/v1/employees/${created.id}/assignments`));
    expect(history).toHaveLength(2);
    const old = history.find((h) => h.id === originalId);
    expect(old).toMatchObject({ validTo: addDays(today, -1), isPrimary: true });
    expect(old?.branch.id).toBe(f.a1);
    expect(history.filter((h) => h.validTo === null)).toHaveLength(1);

    // строки назначений не перезаписываются: триггер БД запрещает менять филиал/должность
    await expect(
      t.prisma.$executeRawUnsafe(
        `UPDATE employee_assignments SET branch_id = '${f.a2}' WHERE id = '${originalId}'`,
      ),
    ).rejects.toThrow();
    await expect(
      t.prisma.$executeRawUnsafe(`DELETE FROM employee_assignments WHERE id = '${originalId}'`),
    ).rejects.toThrow();

    // область: бывший филиал больше не видит сотрудника, новый — видит
    await as('a1').get(`/api/v1/employees/${created.id}`).expect(404);
    await as('a2').get(`/api/v1/employees/${created.id}`).expect(200);
    const card = await ok<EmployeeDetailView>(as('org').get(`/api/v1/employees/${created.id}`));
    expect(card.branch?.id).toBe(f.a2);
    expect(card.assignments).toHaveLength(2);

    // повтор того же назначения — конфликт; дата раньше истории — ошибка
    await as('org')
      .post(`/api/v1/employees/${created.id}/assignments`)
      .send({ branchId: f.a2, positionId: f.posCoachA, validFrom: today })
      .expect(409);
    await as('org')
      .post(`/api/v1/employees/${created.id}/assignments`)
      .send({ branchId: f.a1, positionId: f.posCoachA, validFrom: addDays(today, -20) })
      .expect(400);
    const audit = await t.prisma.auditLog.findMany({
      where: { action: 'employee.assignment_created', entityId: created.id },
    });
    expect(audit).toHaveLength(1);
  });

  it('руководитель: смена создаёт новую строку; сам себе и циклы запрещены; руководитель из другой организации — 400', async () => {
    const boss = await hire('org', { lastName: 'Начальников', positionId: f.posDirectorA });
    const worker = await hire('org', { lastName: 'Подчинённый', managerEmployeeId: boss.id });
    expect(worker.manager?.id).toBe(boss.id);

    // смена руководителя -> новая строка, прежняя закрыта
    const other = await hire('org', { lastName: 'Другой', positionId: f.posDirectorA });
    await ok(
      as('org').post(`/api/v1/employees/${worker.id}/assignments`).send({
        branchId: f.a1,
        positionId: f.posCoachA,
        departmentId: f.depA,
        managerEmployeeId: other.id,
        validFrom: today,
        reason: 'Новый руководитель',
      }),
      201,
    );
    const history = await ok<{ manager: { id: string } | null; validTo: string | null }[]>(
      as('org').get(`/api/v1/employees/${worker.id}/assignments`),
    );
    expect(history).toHaveLength(2);
    expect(history.map((h) => h.manager?.id).sort()).toEqual([boss.id, other.id].sort());

    const filter = await ok<{ items: { id: string }[] }>(
      as('org').get(`/api/v1/employees?managerId=${other.id}`),
    );
    expect(filter.items.map((i) => i.id)).toEqual([worker.id]);

    await as('org')
      .post(`/api/v1/employees/${worker.id}/assignments`)
      .send({
        branchId: f.a1,
        positionId: f.posCoachA,
        managerEmployeeId: worker.id,
        validFrom: today,
      })
      .expect(400);
    // цикл: other -> worker, а worker -> other
    await as('org')
      .post(`/api/v1/employees/${other.id}/assignments`)
      .send({
        branchId: f.a1,
        positionId: f.posDirectorA,
        managerEmployeeId: worker.id,
        validFrom: today,
      })
      .expect(400);
    const foreign = await hire('fr', {
      branchId: f.b1,
      positionId: f.posB,
      departmentId: undefined,
    });
    const res = await as('org')
      .post(`/api/v1/employees/${worker.id}/assignments`)
      .send({
        branchId: f.a1,
        positionId: f.posCoachA,
        managerEmployeeId: foreign.id,
        validFrom: today,
      })
      .expect(400);
    expect(JSON.stringify(res.body.details)).toContain('managerEmployeeId');
  });

  it('параллельные операции сериализуются: одна открытая основная запись, пересечение отсутствий невозможно', async () => {
    const e = await hire('org', { hiredOn: addDays(today, -30) });
    const move = (branchId: string) =>
      as('org')
        .post(`/api/v1/employees/${e.id}/assignments`)
        .send({ branchId, positionId: f.posCoachA, validFrom: addDays(today, -5) });
    const results = await Promise.all([move(f.a2), move(f.a1), move(f.a2), move(f.a1)]);
    expect(results.every((r) => [201, 409].includes(r.status))).toBe(true);
    expect(results.some((r) => r.status === 201)).toBe(true);
    const open = await t.prisma.employeeAssignment.count({
      where: { employeeId: e.id, validTo: null, isPrimary: true },
    });
    expect(open).toBe(1);
    const rows = await t.prisma.employeeAssignment.findMany({
      where: { employeeId: e.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(rows).toHaveLength(1 + results.filter((r) => r.status === 201).length);

    const absence = () =>
      as('org')
        .post(`/api/v1/employees/${e.id}/absences`)
        .send({ kind: 'VACATION', dateFrom: addDays(today, 10), dateTo: addDays(today, 12) });
    const absences = await Promise.all([absence(), absence(), absence()]);
    expect(absences.filter((r) => r.status === 201)).toHaveLength(1);
    expect(absences.filter((r) => r.status === 409)).toHaveLength(2);
  });

  it('основное назначение закрывается только переводом; дополнительное — датой', async () => {
    const e = await hire('org');
    const extra = await ok<{ id: string }>(
      as('org')
        .post(`/api/v1/employees/${e.id}/assignments`)
        .send({ branchId: f.a2, positionId: f.posCoachA, isPrimary: false, validFrom: today }),
      201,
    );
    const main = e.assignments[0]?.id as string;
    await as('org')
      .post(`/api/v1/employees/${e.id}/assignments/${main}/end`)
      .send({ validTo: today })
      .expect(409);
    const ended = await ok<{ validTo: string }>(
      as('org')
        .post(`/api/v1/employees/${e.id}/assignments/${extra.id}/end`)
        .send({ validTo: today }),
    );
    expect(ended.validTo).toBe(today);
    await as('org')
      .post(`/api/v1/employees/${e.id}/assignments/${extra.id}/end`)
      .send({ validTo: today })
      .expect(409);
    // чужой assignment id — 404
    const other = await hire('org', { lastName: 'Иной' });
    await as('org')
      .post(`/api/v1/employees/${other.id}/assignments/${extra.id}/end`)
      .send({ validTo: today })
      .expect(404);
  });

  it('должность и роль независимы: должность «Директор» не даёт прав, роль берётся из назначений доступа', async () => {
    const e = await hire('org', { positionId: f.posDirectorA });
    // сотрудник связан с учётной записью роли «coach» (read-only)
    await t.prisma.employee.update({ where: { id: e.id }, data: { userId: ids.viewer as string } });
    const card = await ok<EmployeeDetailView>(as('org').get(`/api/v1/employees/${e.id}`));
    expect(card.position?.name).toBe('Директор');
    expect(card.roles.map((r) => r.code)).toEqual(['coach']);
    expect(card.hasSystemAccess).toBe(true);
    const byRole = await ok<{ items: { id: string }[] }>(
      as('org').get('/api/v1/employees?roleCode=coach'),
    );
    expect(byRole.items.map((i) => i.id)).toEqual([e.id]);
    const none = await ok<{ items: unknown[] }>(
      as('org').get('/api/v1/employees?roleCode=branch_manager'),
    );
    expect(none.items).toHaveLength(0);
    const withAccess = await ok<{ meta: { total: number } }>(
      as('org').get('/api/v1/employees?hasAccess=true'),
    );
    expect(withAccess.meta.total).toBe(1);
    // должность «Директор» не добавляет прав пользователю: управлять сотрудниками он не может
    await as('viewer').post('/api/v1/employees').send(body()).expect(403);
    // смена должности не меняет роль
    await ok(
      as('org')
        .post(`/api/v1/employees/${e.id}/assignments`)
        .send({ branchId: f.a1, positionId: f.posCoachA, validFrom: today }),
      201,
    );
    const after = await ok<EmployeeDetailView>(as('org').get(`/api/v1/employees/${e.id}`));
    expect(after.roles.map((r) => r.code)).toEqual(['coach']);
    expect(await t.prisma.accessAssignment.count({ where: { userId: ids.viewer as string } })).toBe(
      1,
    );
  });

  it('увольнение закрывает назначения и график, сотрудник остаётся виден своему филиалу', async () => {
    const e = await hire('org', { hiredOn: addDays(today, -30) });
    await ok(
      as('org')
        .post(`/api/v1/employees/${e.id}/work-schedules`)
        .send({
          validFrom: addDays(today, -30),
          weeklyPattern: [{ dayOfWeek: 1, intervals: [{ from: '09:00', to: '18:00' }] }],
        }),
      201,
    );
    await as('org')
      .post(`/api/v1/employees/${e.id}/dismiss`)
      .send({ dismissedOn: addDays(today, -40) })
      .expect(400);
    const dismissed = await ok<EmployeeDetailView>(
      as('org')
        .post(`/api/v1/employees/${e.id}/dismiss`)
        .send({ dismissedOn: today, reason: 'По собственному желанию' }),
    );
    expect(dismissed.status).toBe('DISMISSED');
    expect(dismissed.dismissedOn).toBe(today);
    expect(dismissed.assignments.every((a) => a.validTo === today)).toBe(true);
    expect(
      await t.prisma.employeeWorkSchedule.count({ where: { employeeId: e.id, validTo: null } }),
    ).toBe(0);
    await as('org')
      .post(`/api/v1/employees/${e.id}/dismiss`)
      .send({ dismissedOn: today })
      .expect(409);
    await as('a1').get(`/api/v1/employees/${e.id}`).expect(200);
    await as('a2').get(`/api/v1/employees/${e.id}`).expect(404);
    await as('org')
      .post(`/api/v1/employees/${e.id}/assignments`)
      .send({ branchId: f.a1, positionId: f.posCoachA, validFrom: today })
      .expect(409);
    const list = await ok<{ items: { id: string }[] }>(
      as('a1').get('/api/v1/employees?status=DISMISSED'),
    );
    expect(list.items.map((i) => i.id)).toEqual([e.id]);
    // аудит увольнения без лишних данных
    const audit = await t.prisma.auditLog.findFirstOrThrow({
      where: { action: 'employee.dismissed', entityId: e.id },
    });
    expect(audit.diff).toBeTruthy();
  });

  // ------------------------------------------------------------- documents

  it('статусы документов: действует / истекает / истёк / отсутствует; порог настраивается в организации', async () => {
    const coachEmployee = await hire('org');
    await createCoach({
      organizationId: f.orgA,
      fullName: 'Тестов Иван Петрович',
      employeeId: coachEmployee.id,
      branchIds: [f.a1],
    });
    const empty = await ok<{
      coachCertificates: { type: string; status: string }[] | null;
      items: unknown[];
    }>(as('org').get(`/api/v1/employees/${coachEmployee.id}/documents`));
    expect(empty.items).toHaveLength(0);
    expect(empty.coachCertificates?.map((c) => c.status)).toEqual([
      'MISSING',
      'MISSING',
      'MISSING',
      'MISSING',
    ]);

    const mk = (type: string, validUntil: string | undefined) =>
      upload('org', coachEmployee.id, {
        type,
        issuedOn: addDays(today, -300),
        ...(validUntil ? { validUntil } : {}),
      });
    const valid = await ok<{ status: string; isSensitive: boolean }>(
      mk('PSYCHONEURO_CERT', addDays(today, 200)),
      201,
    );
    expect(valid).toMatchObject({ status: 'VALID', isSensitive: true });
    const expiring = await ok<{ status: string; id: string }>(
      mk('TB_CERT', addDays(today, 10)),
      201,
    );
    expect(expiring.status).toBe('EXPIRING');
    const expired = await ok<{ status: string }>(mk('NARCO_CERT', addDays(today, -1)), 201);
    expect(expired.status).toBe('EXPIRED');
    const noExpiry = await ok<{ status: string }>(mk('NO_CRIMINAL_RECORD', undefined), 201);
    expect(noExpiry.status).toBe('VALID');

    const card = await ok<EmployeeDetailView>(
      as('org').get(`/api/v1/employees/${coachEmployee.id}`),
    );
    expect(card.documentStatus).toBe('EXPIRED');
    const filtered = await ok<{ items: { id: string }[]; meta: { total: number } }>(
      as('org').get('/api/v1/employees?documentStatus=EXPIRED'),
    );
    expect(filtered.items.map((i) => i.id)).toEqual([coachEmployee.id]);
    expect(
      (
        await ok<{ meta: { total: number } }>(
          as('org').get('/api/v1/employees?documentStatus=MISSING'),
        )
      ).meta.total,
    ).toBe(0);

    // порог: по умолчанию 30 (Q-HR-02), настраивается; 5 дней -> справка на 10 дней уже «действует»
    const settings = await ok<{ documentExpiringDays: number; isDefault: boolean }>(
      as('org').get(`/api/v1/employees/settings?organizationId=${f.orgA}`),
    );
    expect(settings).toMatchObject({ documentExpiringDays: 30, isDefault: true });
    await ok(
      as('org')
        .put('/api/v1/employees/settings')
        .send({ organizationId: f.orgA, documentExpiringDays: 5 }),
    );
    const again = await ok<{ items: { type: string; status: string }[] }>(
      as('org').get(`/api/v1/employees/${coachEmployee.id}/documents`),
    );
    expect(again.items.find((i) => i.type === 'TB_CERT')?.status).toBe('VALID');
    await as('org')
      .put('/api/v1/employees/settings')
      .send({ organizationId: f.orgA, documentExpiringDays: 0 })
      .expect(400);
    // менять настройки может только employees.configure на уровне организации
    await as('a1')
      .put('/api/v1/employees/settings')
      .send({ organizationId: f.orgA, documentExpiringDays: 10 })
      .expect(403);
    await as('fr')
      .put('/api/v1/employees/settings')
      .send({ organizationId: f.orgA, documentExpiringDays: 10 })
      .expect(403);
  });

  it('новая справка того же типа архивирует прежнюю; удаление запрещено триггером', async () => {
    const e = await hire('org');
    const first = await ok<{ id: string }>(
      upload('org', e.id, { type: 'TB_CERT', validUntil: addDays(today, 100) }),
      201,
    );
    const second = await ok<{ id: string }>(
      upload('org', e.id, { type: 'TB_CERT', validUntil: addDays(today, 200) }),
      201,
    );
    const active = await ok<{ items: { id: string }[] }>(
      as('org').get(`/api/v1/employees/${e.id}/documents`),
    );
    expect(active.items.map((i) => i.id)).toEqual([second.id]);
    const withArchive = await ok<{ items: { id: string; archivedAt: string | null }[] }>(
      as('org').get(`/api/v1/employees/${e.id}/documents?includeArchived=true`),
    );
    expect(withArchive.items.find((i) => i.id === first.id)?.archivedAt).toBeTruthy();
    await expect(
      t.prisma.$executeRawUnsafe(`DELETE FROM employee_documents WHERE id = '${first.id}'`),
    ).rejects.toThrow();
    // загрузка недопустимого типа файла
    await upload('org', e.id, { type: 'CONTRACT' }, Buffer.from('<html>x</html>')).expect(415);
    await as('org')
      .post(`/api/v1/employees/${e.id}/documents`)
      .field('type', 'CONTRACT')
      .expect(400);
    await upload('org', e.id, { type: 'CONTRACT', issuedOn: addDays(today, 3) }).expect(400);
    await upload('org', e.id, {
      type: 'CONTRACT',
      issuedOn: today,
      validUntil: addDays(today, -3),
    }).expect(400);
  });

  it('чувствительные документы: 403 без employees.documents.medical.read, не попадают в списки; просмотр и скачивание журналируются', async () => {
    const e = await hire('org');
    const cert = await ok<{ id: string }>(
      upload('org', e.id, {
        type: 'PSYCHONEURO_CERT',
        title: 'Секретное название',
        validUntil: addDays(today, 200),
      }),
      201,
    );
    const contract = await ok<{ id: string }>(upload('org', e.id, { type: 'CONTRACT' }), 201);

    // руководитель филиала без medical.read
    const list = await ok<{ items: { id: string; type: string }[]; coachCertificates: unknown }>(
      as('a1').get(`/api/v1/employees/${e.id}/documents`),
    );
    expect(list.items.map((i) => i.id)).toEqual([contract.id]);
    expect(list.coachCertificates).toBeNull();
    expect(JSON.stringify(list)).not.toContain('PSYCHONEURO');
    await as('a1').get(`/api/v1/employees/${e.id}/documents/${cert.id}`).expect(403);
    await as('a1').get(`/api/v1/employees/${e.id}/documents/${cert.id}/content`).expect(403);
    await as('a1')
      .patch(`/api/v1/employees/${e.id}/documents/${cert.id}`)
      .send({ validUntil: addDays(today, 400) })
      .expect(403);
    await as('a1').post(`/api/v1/employees/${e.id}/documents/${cert.id}/archive`).expect(403);
    await upload('a1', e.id, { type: 'TB_CERT' }).expect(403);
    await as('a1').get(`/api/v1/employees/${e.id}/documents/${contract.id}/content`).expect(200);
    // статус по справкам не раскрывается в карточке
    const card = await ok<EmployeeDetailView>(as('a1').get(`/api/v1/employees/${e.id}`));
    expect(card.documentStatus).toBe('VALID');
    expect(card.abilities.readMedicalDocuments).toBe(false);
    // роль только с employees.read: документы недоступны вовсе
    await as('viewer').get(`/api/v1/employees/${e.id}/documents`).expect(403);
    await as('viewer')
      .get(`/api/v1/employees/${e.id}/documents/${contract.id}/content`)
      .expect(403);

    // с правом: видит, скачивает; события пишутся в аудит без названия и содержимого
    const view = await ok<{ type: string }>(
      as('org').get(`/api/v1/employees/${e.id}/documents/${cert.id}`),
    );
    expect(view.type).toBe('PSYCHONEURO_CERT');
    const file = await as('org')
      .get(`/api/v1/employees/${e.id}/documents/${cert.id}/content`)
      .expect(200);
    expect(file.headers['content-type']).toContain('application/pdf');
    expect(file.headers['cache-control']).toContain('no-store');
    const events = await t.prisma.auditLog.findMany({
      where: {
        entityId: e.id,
        actorUserId: ids.org as string,
        action: { in: ['employee.document_viewed', 'employee.document_downloaded'] },
      },
    });
    expect(events.map((x) => x.action).sort()).toEqual([
      'employee.document_downloaded',
      'employee.document_viewed',
    ]);
    const all = JSON.stringify(await t.prisma.auditLog.findMany({ where: { entityId: e.id } }));
    expect(all).not.toContain('Секретное название');
    expect(all).not.toContain('scan.pdf');
    expect(all).not.toContain('synthetic test document');
    // 403 для отказов не создаёт события скачивания
    expect(
      await t.prisma.auditLog.count({
        where: { action: 'employee.document_downloaded', actorUserId: ids.a1 as string },
      }),
    ).toBe(1);
  });

  it('документы: проверка, правка сроков сбрасывает проверку, архив', async () => {
    const e = await hire('org');
    const doc = await ok<{ id: string; verificationStatus: string }>(
      upload('org', e.id, { type: 'MED_BOOK', validUntil: addDays(today, 90) }),
      201,
    );
    expect(doc.verificationStatus).toBe('PENDING');
    const verified = await ok<{ verificationStatus: string; verifiedBy: { id: string } | null }>(
      as('org')
        .post(`/api/v1/employees/${e.id}/documents/${doc.id}/verify`)
        .send({ status: 'VERIFIED' }),
    );
    expect(verified.verificationStatus).toBe('VERIFIED');
    expect(verified.verifiedBy?.id).toBe(ids.org);
    const edited = await ok<{ verificationStatus: string; validUntil: string }>(
      as('org')
        .patch(`/api/v1/employees/${e.id}/documents/${doc.id}`)
        .send({ validUntil: addDays(today, 365) }),
    );
    expect(edited).toMatchObject({
      verificationStatus: 'PENDING',
      validUntil: addDays(today, 365),
    });
    const archived = await ok<{ archivedAt: string | null }>(
      as('org').post(`/api/v1/employees/${e.id}/documents/${doc.id}/archive`),
    );
    expect(archived.archivedAt).toBeTruthy();
    await as('org').post(`/api/v1/employees/${e.id}/documents/${doc.id}/archive`).expect(409);
    await as('org')
      .patch(`/api/v1/employees/${e.id}/documents/${doc.id}`)
      .send({ title: 'x' })
      .expect(409);
  });

  // ----------------------------------------------------------- isolation

  it('изоляция организаций и филиалов: подмена идентификаторов даёт 404/403', async () => {
    const a1Employee = await hire('org', { branchId: f.a1 });
    const a2Employee = await hire('org', { branchId: f.a2, lastName: 'Западный' });
    const bEmployee = await hire('fr', {
      branchId: f.b1,
      positionId: f.posB,
      departmentId: undefined,
      lastName: 'Франчайзин',
    });
    const doc = await ok<{ id: string }>(upload('org', a1Employee.id, { type: 'CONTRACT' }), 201);

    // чужая организация
    for (const [who, target] of [
      ['org', bEmployee.id],
      ['fr', a1Employee.id],
      ['a1', a2Employee.id],
      ['a2', a1Employee.id],
    ] as const) {
      await as(who).get(`/api/v1/employees/${target}`).expect(404);
      await as(who).patch(`/api/v1/employees/${target}`).send({ firstName: 'Х' }).expect(404);
      await as(who)
        .post(`/api/v1/employees/${target}/dismiss`)
        .send({ dismissedOn: today })
        .expect(404);
      await as(who).get(`/api/v1/employees/${target}/assignments`).expect(404);
      await as(who).get(`/api/v1/employees/${target}/documents`).expect(404);
      await as(who).get(`/api/v1/employees/${target}/absences`).expect(404);
      await as(who).get(`/api/v1/employees/${target}/comments`).expect(404);
      await as(who).get(`/api/v1/employees/${target}/work-schedules`).expect(404);
      await as(who).post(`/api/v1/employees/${target}/comments`).send({ text: 'x' }).expect(404);
    }
    await as('a2')
      .get(`/api/v1/employees/${a1Employee.id}/documents/${doc.id}/content`)
      .expect(404);
    // документ чужого сотрудника не открывается по своему employeeId
    await as('a2').get(`/api/v1/employees/${a2Employee.id}/documents/${doc.id}`).expect(404);
    await as('org').get(`/api/v1/employees/${a2Employee.id}/documents/${doc.id}`).expect(404);

    // создание в чужом филиале / организации
    await as('a1')
      .post('/api/v1/employees')
      .send(body({ branchId: f.a2 }))
      .expect(403);
    await as('org')
      .post('/api/v1/employees')
      .send(body({ branchId: f.b1, positionId: f.posB }))
      .expect(403);
    await as('org')
      .post('/api/v1/employees')
      .send(body({ branchId: '018f0000-0000-7000-8000-000000000000' }))
      .expect(403);
    // перевод в чужой филиал/организацию
    await as('a1')
      .post(`/api/v1/employees/${a1Employee.id}/assignments`)
      .send({ branchId: f.a2, positionId: f.posCoachA, validFrom: today })
      .expect(403);
    await as('org')
      .post(`/api/v1/employees/${a1Employee.id}/assignments`)
      .send({ branchId: f.b1, positionId: f.posCoachA, validFrom: today })
      .expect(403);
    // справочники чужой организации
    await as('org').get(`/api/v1/positions?organizationId=${f.orgB}`).expect(403);
    await as('org')
      .post('/api/v1/positions')
      .send({ organizationId: f.orgB, name: 'Чужая' })
      .expect(403);
    const posList = await ok<{ id: string }[]>(as('a1').get('/api/v1/positions'));
    expect(posList.map((p) => p.id).sort()).toEqual([f.posCoachA, f.posDirectorA].sort());
    // список не раскрывает чужих
    expect(
      (await ok<{ meta: { total: number } }>(as('fr').get('/api/v1/employees'))).meta.total,
    ).toBe(1);
    expect(
      (await ok<{ meta: { total: number } }>(as('a2').get('/api/v1/employees'))).meta.total,
    ).toBe(1);
    // фото чужого сотрудника
    await as('a2').get(`/api/v1/employees/${a1Employee.id}/photo`).expect(404);
  });

  // -------------------------------------------------------------- absences

  it('отсутствия: статусы, история решений, пересечения, отклонение с причиной, отмена', async () => {
    const e = await hire('org');
    const create = (overrides: Record<string, unknown> = {}) =>
      as('org')
        .post(`/api/v1/employees/${e.id}/absences`)
        .send({
          kind: 'VACATION',
          dateFrom: addDays(today, 10),
          dateTo: addDays(today, 24),
          basis: 'Заявление',
          ...overrides,
        });
    const a = await ok<{ id: string; status: string; decisions: { toStatus: string }[] }>(
      create(),
      201,
    );
    expect(a.status).toBe('PENDING');
    expect(a.decisions.map((d) => d.toStatus)).toEqual(['PENDING']);
    await create({ dateFrom: addDays(today, 20), dateTo: addDays(today, 30) }).expect(409);
    await create({ dateFrom: addDays(today, 30), dateTo: addDays(today, 29) }).expect(400);

    await as('org')
      .post(`/api/v1/employees/${e.id}/absences/${a.id}/decision`)
      .send({ decision: 'REJECTED' })
      .expect(400);
    const approved = await ok<{
      status: string;
      decisions: {
        fromStatus: string | null;
        toStatus: string;
        decidedBy: { id: string } | null;
      }[];
    }>(
      as('org')
        .post(`/api/v1/employees/${e.id}/absences/${a.id}/decision`)
        .send({ decision: 'APPROVED', comment: 'Согласовано' }),
    );
    expect(approved.status).toBe('APPROVED');
    expect(approved.decisions.map((d) => `${d.fromStatus}>${d.toStatus}`)).toEqual([
      'null>PENDING',
      'PENDING>APPROVED',
    ]);
    expect(approved.decisions[1]?.decidedBy?.id).toBe(ids.org);
    await as('org')
      .post(`/api/v1/employees/${e.id}/absences/${a.id}/decision`)
      .send({ decision: 'REJECTED', comment: 'x' })
      .expect(409);

    const cancelled = await ok<{ status: string; decisions: unknown[] }>(
      as('org')
        .post(`/api/v1/employees/${e.id}/absences/${a.id}/cancel`)
        .send({ comment: 'Перенос' }),
    );
    expect(cancelled.status).toBe('CANCELLED');
    expect(cancelled.decisions).toHaveLength(3);
    await as('org').post(`/api/v1/employees/${e.id}/absences/${a.id}/cancel`).send({}).expect(409);
    // освободившийся период можно занять; отклонение требует причины и тоже освобождает период
    const b = await ok<{ id: string }>(create(), 201);
    const rejected = await ok<{ status: string }>(
      as('org')
        .post(`/api/v1/employees/${e.id}/absences/${b.id}/decision`)
        .send({ decision: 'REJECTED', comment: 'Нет замены' }),
    );
    expect(rejected.status).toBe('REJECTED');

    // решения и история неизменяемы на уровне БД; окончательный статус не меняется
    await expect(
      t.prisma.$executeRawUnsafe(
        `UPDATE employee_absence_decisions SET comment = 'x' WHERE absence_id = '${b.id}'`,
      ),
    ).rejects.toThrow();
    await expect(
      t.prisma.$executeRawUnsafe(
        `UPDATE employee_absences SET status = 'APPROVED' WHERE id = '${b.id}'`,
      ),
    ).rejects.toThrow();
    // ограничение EXCLUDE на пересечение активных периодов
    await ok(create({ dateFrom: addDays(today, 40), dateTo: addDays(today, 45) }), 201);
    await expect(
      t.prisma.employeeAbsence.create({
        data: {
          organizationId: f.orgA,
          employeeId: e.id,
          kind: 'OTHER',
          dateFrom: new Date(`${addDays(today, 42)}T00:00:00Z`),
          dateTo: new Date(`${addDays(today, 43)}T00:00:00Z`),
        },
      }),
    ).rejects.toThrow();
    // сотрудник не согласует собственное отсутствие
    await t.prisma.employee.update({ where: { id: e.id }, data: { userId: ids.org as string } });
    const own = await ok<{ id: string }>(
      create({ dateFrom: addDays(today, 60), dateTo: addDays(today, 61) }),
      201,
    );
    await as('org')
      .post(`/api/v1/employees/${e.id}/absences/${own.id}/decision`)
      .send({ decision: 'APPROVED' })
      .expect(403);
  });

  it('больничные: основание, комментарий и документ скрыты без employees.documents.medical.read; аудит без дат и текста', async () => {
    const e = await hire('org');
    // руководитель филиала не может записать медицинские детали
    await as('a1')
      .post(`/api/v1/employees/${e.id}/absences`)
      .send({
        kind: 'SICK_LEAVE',
        dateFrom: addDays(today, 1),
        dateTo: addDays(today, 5),
        comment: 'Диагноз',
      })
      .expect(403);
    const sick = await ok<{ id: string }>(
      as('org')
        .post(`/api/v1/employees/${e.id}/absences`)
        .send({
          kind: 'SICK_LEAVE',
          dateFrom: addDays(today, 1),
          dateTo: addDays(today, 5),
          basis: 'Листок нетрудоспособности',
          comment: 'ОРВИ',
        }),
      201,
    );
    await ok(
      as('org')
        .post(`/api/v1/employees/${e.id}/absences/${sick.id}/document`)
        .attach('file', PDF, { filename: 'sick.pdf', contentType: 'application/pdf' }),
      201,
    );
    const hidden = await ok<
      {
        basis: string | null;
        comment: string | null;
        sensitiveHidden: boolean;
        hasDocument: boolean;
        documentFileName: string | null;
      }[]
    >(as('a1').get(`/api/v1/employees/${e.id}/absences`));
    // Без права на медицинские документы больничный — обобщённая запись без дат, документа и решений.
    expect(hidden[0]).toMatchObject({
      kind: 'OTHER',
      dateFrom: null,
      dateTo: null,
      basis: null,
      comment: null,
      sensitiveHidden: true,
      hasDocument: false,
      documentFileName: null,
      decisions: [],
    });
    await as('a1').get(`/api/v1/employees/${e.id}/absences/${sick.id}/document`).expect(403);
    await as('a1')
      .post(`/api/v1/employees/${e.id}/absences/${sick.id}/document`)
      .attach('file', PDF, { filename: 'x.pdf', contentType: 'application/pdf' })
      .expect(403);
    await as('viewer').get(`/api/v1/employees/${e.id}/absences`).expect(403);
    const visible = await ok<{ basis: string | null; comment: string | null }[]>(
      as('org').get(`/api/v1/employees/${e.id}/absences`),
    );
    expect(visible[0]).toMatchObject({ basis: 'Листок нетрудоспособности', comment: 'ОРВИ' });
    await as('org').get(`/api/v1/employees/${e.id}/absences/${sick.id}/document`).expect(200);
    const logs = JSON.stringify(await t.prisma.auditLog.findMany({ where: { entityId: e.id } }));
    expect(logs).not.toContain('ОРВИ');
    expect(logs).not.toContain('Листок');
    expect(logs).not.toContain('sick.pdf');
    expect(logs).toContain('employee.absence_document_downloaded');
    const created = await t.prisma.auditLog.findFirstOrThrow({
      where: { action: 'employee.absence_created', entityId: e.id },
    });
    expect(JSON.stringify(created.diff)).not.toContain(addDays(today, 1));
  });

  // ------------------------------------------- schedules/comments/achievements

  it('график работы: версии, закрытие прежней, проверка интервалов', async () => {
    const e = await hire('org', { hiredOn: addDays(today, -60) });
    const pattern = (from: string, to: string) => [
      { dayOfWeek: 1, intervals: [{ from, to }] },
      { dayOfWeek: 2, intervals: [{ from, to }] },
    ];
    const first = await ok<{ id: string; validTo: string | null }[]>(
      as('org')
        .post(`/api/v1/employees/${e.id}/work-schedules`)
        .send({
          validFrom: addDays(today, -30),
          weeklyPattern: pattern('09:00', '18:00'),
          plannedHoursPerMonth: '168',
        }),
      201,
    );
    expect(first).toHaveLength(1);
    const second = await ok<
      { validFrom: string; validTo: string | null; plannedHoursPerMonth: string | null }[]
    >(
      as('org')
        .post(`/api/v1/employees/${e.id}/work-schedules`)
        .send({ validFrom: addDays(today, -1), weeklyPattern: pattern('10:00', '19:00') }),
      201,
    );
    expect(second).toHaveLength(2);
    expect(second.find((s) => s.validTo !== null)?.validTo).toBe(addDays(today, -1));
    expect(second.find((s) => s.validTo === null)?.plannedHoursPerMonth).toBeNull();
    expect(first[0]?.id && second.find((s) => s.validTo !== null)?.plannedHoursPerMonth).toBe(
      '168.00',
    );
    const withSchedule = await ok<{ meta: { total: number } }>(
      as('org').get('/api/v1/employees?hasSchedule=true'),
    );
    expect(withSchedule.meta.total).toBe(1);
    await as('org')
      .post(`/api/v1/employees/${e.id}/work-schedules`)
      .send({ validFrom: addDays(today, -10), weeklyPattern: pattern('10:00', '19:00') })
      .expect(400);
    await as('org')
      .post(`/api/v1/employees/${e.id}/work-schedules`)
      .send({
        validFrom: today,
        weeklyPattern: [{ dayOfWeek: 1, intervals: [{ from: '12:00', to: '10:00' }] }],
      })
      .expect(400);
    await as('org')
      .post(`/api/v1/employees/${e.id}/work-schedules`)
      .send({
        validFrom: today,
        weeklyPattern: [
          {
            dayOfWeek: 1,
            intervals: [
              { from: '09:00', to: '13:00' },
              { from: '12:00', to: '14:00' },
            ],
          },
        ],
      })
      .expect(400);
    await as('org')
      .post(`/api/v1/employees/${e.id}/work-schedules`)
      .send({
        validFrom: today,
        weeklyPattern: [
          { dayOfWeek: 1, intervals: [] },
          { dayOfWeek: 1, intervals: [] },
        ],
      })
      .expect(400);
    await expect(
      t.prisma.$executeRawUnsafe(
        `UPDATE employee_work_schedules SET planned_hours_per_month = 1 WHERE employee_id = '${e.id}' AND valid_to IS NOT NULL`,
      ),
    ).rejects.toThrow();
    const noSchedule = await ok<{ meta: { total: number } }>(
      as('org').get('/api/v1/employees?hasSchedule=false'),
    );
    expect(noSchedule.meta.total).toBe(0);
  });

  it('комментарии неизменяемы; регалии добавляются и архивируются', async () => {
    const e = await hire('org');
    const c = await ok<{ id: string; text: string; author: { id: string } }>(
      as('org').post(`/api/v1/employees/${e.id}/comments`).send({ text: '  Прошёл аттестацию  ' }),
      201,
    );
    expect(c.text).toBe('Прошёл аттестацию');
    expect(c.author.id).toBe(ids.org);
    const list = await ok<{ id: string }[]>(
      as('viewer')
        .get(`/api/v1/employees/${e.id}/comments`)
        .set('Authorization', `Bearer ${tokens.a1}`),
    );
    expect(list).toHaveLength(1);
    await expect(
      t.prisma.$executeRawUnsafe(`UPDATE employee_comments SET text = 'x' WHERE id = '${c.id}'`),
    ).rejects.toThrow();
    await as('org').post(`/api/v1/employees/${e.id}/comments`).send({ text: '' }).expect(400);
    await as('viewer').post(`/api/v1/employees/${e.id}/comments`).send({ text: 'x' }).expect(403);
    const audit = JSON.stringify(
      await t.prisma.auditLog.findMany({ where: { action: 'employee.comment_added' } }),
    );
    expect(audit).not.toContain('аттестацию');

    const ach = await ok<{ id: string; kind: string }>(
      as('org')
        .post(`/api/v1/employees/${e.id}/achievements`)
        .send({ kind: 'QUALIFICATION', title: 'Мастер спорта', year: 2020 }),
      201,
    );
    await ok(
      as('org')
        .post(`/api/v1/employees/${e.id}/achievements`)
        .send({ kind: 'ACHIEVEMENT', title: 'Призёр турнира', year: 2023 }),
      201,
    );
    const achievements = await ok<{ title: string }[]>(
      as('org').get(`/api/v1/employees/${e.id}/achievements`),
    );
    expect(achievements.map((a) => a.title)).toEqual(['Призёр турнира', 'Мастер спорта']);
    await as('org').post(`/api/v1/employees/${e.id}/achievements/${ach.id}/archive`).expect(204);
    await as('org').post(`/api/v1/employees/${e.id}/achievements/${ach.id}/archive`).expect(404);
    expect(
      await ok<unknown[]>(as('org').get(`/api/v1/employees/${e.id}/achievements`)),
    ).toHaveLength(1);
    expect(
      await ok<unknown[]>(
        as('org').get(`/api/v1/employees/${e.id}/achievements?includeArchived=true`),
      ),
    ).toHaveLength(2);
    await as('org')
      .post(`/api/v1/employees/${e.id}/achievements`)
      .send({ kind: 'ACHIEVEMENT', title: 'X', year: 1800 })
      .expect(400);
  });

  it('фото: загрузка изображения, замена, доступ только в области', async () => {
    const e = await hire('org');
    const png = await sharp({
      create: { width: 64, height: 64, channels: 3, background: '#336699' },
    })
      .png()
      .toBuffer();
    const updated = await ok<EmployeeDetailView>(
      as('org')
        .put(`/api/v1/employees/${e.id}/photo`)
        .attach('file', png, { filename: 'p.png', contentType: 'image/png' }),
    );
    expect(updated.hasPhoto).toBe(true);
    const photo = await as('a1').get(`/api/v1/employees/${e.id}/photo`).expect(200);
    expect(photo.headers['content-type']).toContain('image/');
    await as('org')
      .put(`/api/v1/employees/${e.id}/photo`)
      .attach('file', PDF, { filename: 'p.pdf', contentType: 'application/pdf' })
      .expect(415);
    const before = storage.objects.size;
    await ok(
      as('org')
        .put(`/api/v1/employees/${e.id}/photo`)
        .attach('file', png, { filename: 'p2.png', contentType: 'image/png' }),
    );
    expect(storage.objects.size).toBe(before); // прежний объект удалён
    await as('a2').get(`/api/v1/employees/${e.id}/photo`).expect(404);
  });

  // ------------------------------------------------- directories / analytics

  it('справочники: дубликаты, архив, цикл подразделений, область configure', async () => {
    await as('org')
      .post('/api/v1/positions')
      .send({ organizationId: f.orgA, name: 'Тренер' })
      .expect(409);
    await as('org').post('/api/v1/positions').send({ name: 'Методист' }).expect(201); // единственная организация области
    await as('a1').post('/api/v1/positions').send({ name: 'Новая' }).expect(403); // нет employees.configure
    await as('a1').post('/api/v1/departments').send({ name: 'Новый' }).expect(403);
    const child = await ok<{ id: string }>(
      as('org').post('/api/v1/departments').send({ name: 'Дочерний', parentId: f.depA }),
      201,
    );
    await as('org').patch(`/api/v1/departments/${f.depA}`).send({ parentId: child.id }).expect(400);
    await as('org').patch(`/api/v1/departments/${f.depA}`).send({ parentId: f.depA }).expect(400);
    await as('org').post('/api/v1/departments').send({ name: 'Спортивный отдел' }).expect(409);
    const archived = await ok<{ status: string }>(
      as('org').patch(`/api/v1/departments/${child.id}`).send({ status: 'ARCHIVED' }),
    );
    expect(archived.status).toBe('ARCHIVED');
    const active = await ok<{ id: string }[]>(as('a1').get('/api/v1/departments?status=ACTIVE'));
    expect(active.map((d) => d.id)).toEqual([f.depA]);
    // архивные подразделения/должности нельзя назначить
    await as('org')
      .patch(`/api/v1/positions/${f.posDirectorA}`)
      .send({ status: 'ARCHIVED' })
      .expect(200);
    await as('org')
      .post('/api/v1/employees')
      .send(body({ positionId: f.posDirectorA }))
      .expect(400);
    await as('fr').patch(`/api/v1/positions/${f.posCoachA}`).send({ name: 'Взлом' }).expect(404);
    // сотрудник вне области не может быть руководителем подразделения
    const foreign = await hire('fr', {
      branchId: f.b1,
      positionId: f.posB,
      departmentId: undefined,
    });
    await as('org')
      .patch(`/api/v1/departments/${f.depA}`)
      .send({ headEmployeeId: foreign.id })
      .expect(400);
    const own = await hire('org');
    const withHead = await ok<{ headEmployee: { id: string } | null }>(
      as('org').patch(`/api/v1/departments/${f.depA}`).send({ headEmployeeId: own.id }),
    );
    expect(withHead.headEmployee?.id).toBe(own.id);
  });

  it('кадровая сводка: численность, роли, филиалы, новые/уволенные, документы к обновлению; медицинские — по праву', async () => {
    const e1 = await hire('org', { hiredOn: addDays(today, -400) });
    await hire('org', { lastName: 'Новичок', hiredOn: addDays(today, -3), branchId: f.a2 });
    const e3 = await hire('org', { lastName: 'Уходящий', hiredOn: addDays(today, -200) });
    await ok(
      as('org')
        .post(`/api/v1/employees/${e3.id}/dismiss`)
        .send({ dismissedOn: addDays(today, -2) }),
    );
    await t.prisma.employee.update({
      where: { id: e1.id },
      data: { userId: ids.viewer as string },
    });
    await ok(upload('org', e1.id, { type: 'TB_CERT', validUntil: addDays(today, 3) }), 201);
    await ok(upload('org', e1.id, { type: 'CONTRACT', validUntil: addDays(today, -5) }), 201);
    await createCoach({ organizationId: f.orgA, fullName: 'Тренер Тест', employeeId: e1.id });

    const sum = await ok<{
      headcount: number;
      hired: number;
      dismissed: number;
      turnoverPercent: null;
      byStatus: Record<string, number>;
      byRole: { code: string | null; count: number }[];
      byBranch: { branchId: string; count: number }[];
      documentsToUpdate: { general: number; medical: number | null };
    }>(as('org').get('/api/v1/employees/analytics'));
    expect(sum.headcount).toBe(2);
    expect(sum.byStatus).toMatchObject({ ACTIVE: 2, DISMISSED: 1 });
    expect(sum.hired).toBe(1);
    expect(sum.dismissed).toBe(1);
    expect(sum.turnoverPercent).toBeNull();
    expect(sum.byRole.find((r) => r.code === 'coach')?.count).toBe(1);
    expect(sum.byRole.find((r) => r.code === null)?.count).toBe(1);
    expect(sum.byBranch).toHaveLength(2);
    // общий документ просрочен (1) ; медицинские: TB истекает (1) + 3 отсутствующих справки тренера
    expect(sum.documentsToUpdate).toEqual({ general: 1, medical: 4 });

    const noMedical = await ok<{
      headcount: number;
      documentsToUpdate: { general: number; medical: number | null };
    }>(as('a1').get('/api/v1/employees/analytics'));
    expect(noMedical.headcount).toBe(1);
    expect(noMedical.documentsToUpdate.medical).toBeNull();
    await as('viewer').get('/api/v1/employees/analytics').expect(403);
    await as('org').get('/api/v1/employees/analytics?from=2026-12-10&to=2026-01-01').expect(400);
    const byBranch = await ok<{ headcount: number }>(
      as('org').get(`/api/v1/employees/analytics?branchId=${f.a2}`),
    );
    expect(byBranch.headcount).toBe(1);
    // сводка не содержит персональных данных и финансов
    expect(JSON.stringify(sum)).not.toMatch(/phone|email|iin|payment|charge/i);
  });

  // ------------------------------------------------- coaches ↔ employees

  it('сопоставление coaches ↔ employees: dry-run без записи, apply идемпотентен, неоднозначные пропускаются', async () => {
    const audit = new AuditService(t.prisma);
    const user = await createUser(t.prisma, {
      email: 'coachuser@example.test',
      fullName: 'Связанный Пользователь',
    });
    // существующий сотрудник того же ФИО, с тем же user_id
    const linkedEmployee = await hire('org', {
      lastName: 'Пользователев',
      firstName: 'Юрий',
      middleName: undefined,
    });
    await t.prisma.employee.update({ where: { id: linkedEmployee.id }, data: { userId: user.id } });
    // сотрудник с уникальным ФИО (сопоставление по ФИО)
    const named = await hire('org', {
      lastName: 'Именной',
      firstName: 'Олег',
      middleName: 'Ильич',
    });
    // два сотрудника с одним ФИО -> неоднозначно
    await hire('org', { lastName: 'Двойной', firstName: 'Андрей', middleName: undefined });
    await hire('org', { lastName: 'Двойной', firstName: 'Андрей', middleName: undefined });

    const mk = (
      fullName: string,
      extra: { userId?: string; phone?: string; status?: 'ACTIVE' | 'ARCHIVED' } = {},
      branches: string[] = [f.a1],
    ) => createCoach({ organizationId: f.orgA, fullName, ...extra, branchIds: branches });
    const cUser = await mk('Совсем Другое Имя', { userId: user.id });
    const cNamed = await mk('Именной Олег Ильич');
    const cAmbiguous = await mk('Двойной Андрей');
    const cNew = await mk('Новый Тренер Иванович', { phone: '8 700 000 0002' }, [f.a2, f.a1]);
    const cNoBranch = await mk('Без Филиала', {}, []);
    const cOneWord = await mk('Одноимённый');
    const cArchived = await mk('Архивный Тренер', { status: 'ARCHIVED' });
    const cForeign = await createCoach({
      organizationId: f.orgB,
      fullName: 'Именной Олег Ильич',
      branchIds: [f.b1],
    });

    const employeesBefore = await t.prisma.employee.count();
    const dry = await mapCoachesToEmployees(t.prisma, audit, { apply: false });
    expect(dry.mode).toBe('DRY_RUN');
    expect(dry.summary).toMatchObject({
      LINK_EXISTING: 2,
      CREATE_EMPLOYEE: 2, // новый тренер + тренер организации B (чужой «Именной» не сопоставляется)
      SKIP_ARCHIVED: 1,
      SKIP_AMBIGUOUS: 1,
      SKIP_NO_BRANCH: 1,
      SKIP_INCOMPLETE_NAME: 1,
    });
    const byCoach = new Map(dry.items.map((i) => [i.coachId, i]));
    expect(byCoach.get(cUser.id)).toMatchObject({
      action: 'LINK_EXISTING',
      matchedBy: 'USER',
      employeeId: linkedEmployee.id,
    });
    expect(byCoach.get(cNamed.id)).toMatchObject({
      action: 'LINK_EXISTING',
      matchedBy: 'NAME',
      employeeId: named.id,
    });
    expect(byCoach.get(cAmbiguous.id)?.action).toBe('SKIP_AMBIGUOUS');
    expect(byCoach.get(cNew.id)?.action).toBe('CREATE_EMPLOYEE');
    expect(byCoach.get(cNoBranch.id)?.action).toBe('SKIP_NO_BRANCH');
    expect(byCoach.get(cOneWord.id)?.action).toBe('SKIP_INCOMPLETE_NAME');
    expect(byCoach.get(cArchived.id)?.action).toBe('SKIP_ARCHIVED');
    expect(byCoach.get(cForeign.id)?.action).toBe('CREATE_EMPLOYEE');
    // dry-run ничего не пишет
    expect(await t.prisma.employee.count()).toBe(employeesBefore);
    expect(await t.prisma.coach.count({ where: { employeeId: { not: null } } })).toBe(0);

    const applied = await mapCoachesToEmployees(t.prisma, audit, { apply: true });
    expect(applied.applied).toEqual({ linked: 2, created: 2 });
    expect(await t.prisma.employee.count()).toBe(employeesBefore + 2);
    const linked = await t.prisma.coach.findMany({
      where: { employeeId: { not: null } },
      select: { id: true, employeeId: true },
    });
    expect(linked).toHaveLength(4);
    const created = await t.prisma.employee.findFirstOrThrow({
      where: { coach: { id: cNew.id } },
      include: { assignments: { orderBy: { isPrimary: 'desc' } } },
    });
    expect(created).toMatchObject({
      lastName: 'Новый',
      firstName: 'Тренер',
      middleName: 'Иванович',
      phone: '+77000000002',
    });
    expect(created.assignments).toHaveLength(2);
    expect(created.assignments.filter((a) => a.isPrimary)).toHaveLength(1);
    expect(created.assignments[0]?.branchId).toBe(f.a2); // первый филиал тренера — основной
    expect(
      await t.prisma.position.count({ where: { organizationId: f.orgA, name: 'Тренер' } }),
    ).toBe(1);
    // созданный сотрудник виден в API как тренер, сотрудник другой организации не затронут
    const card = await ok<EmployeeDetailView>(as('org').get(`/api/v1/employees/${created.id}`));
    expect(card.isCoach).toBe(true);
    expect(card.coach?.id).toBe(cNew.id);
    expect(card.position?.name).toBe('Тренер');
    expect(
      (await t.prisma.coach.findUniqueOrThrow({ where: { id: cForeign.id } })).employeeId,
    ).not.toBe(named.id);

    // идемпотентность: повторный запуск ничего не меняет, пропуски остаются в отчёте
    const again = await mapCoachesToEmployees(t.prisma, audit, { apply: true });
    expect(again.applied).toEqual({ linked: 0, created: 0 });
    expect(again.summary).toMatchObject({
      LINK_EXISTING: 0,
      CREATE_EMPLOYEE: 0,
      SKIP_AMBIGUOUS: 1,
    });
    expect(await t.prisma.employee.count()).toBe(employeesBefore + 2);
    // аудит без ФИО
    const events = await t.prisma.auditLog.findMany({
      where: { action: { in: ['coach.linked_to_employee', 'employee.created_from_coach'] } },
    });
    expect(events).toHaveLength(6);
    expect(JSON.stringify(events.map((e) => e.diff))).not.toContain('Новый');
    // один сотрудник — один тренер
    await expect(
      t.prisma.coach.update({ where: { id: cAmbiguous.id }, data: { employeeId: named.id } }),
    ).rejects.toThrow();
  });
});
