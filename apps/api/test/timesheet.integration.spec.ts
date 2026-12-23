import { PERMISSIONS, type PermissionCode } from '@izumrud/shared';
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

/** Тайм-трекер (ТЗ 2.5.6; ADR-073) и кандидаты ответственного/исполнителя. Реальная PostgreSQL *_test. */
const P = PERMISSIONS;
const api = '/api/v1';
const STAFF: PermissionCode[] = [P.TIMESHEET_SELF];
const MANAGER: PermissionCode[] = [P.TIMESHEET_READ, P.TIMESHEET_MANAGE, P.TIMESHEET_SELF];
const READER: PermissionCode[] = [P.TIMESHEET_READ];

describe('Тайм-трекер (integration, PostgreSQL)', () => {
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

  async function addUser(key: string, p: Omit<Parameters<typeof createUser>[1], 'email'>) {
    const email = `${key.toLowerCase()}@test.local`;
    const u = await createUser(t.prisma, { ...p, email });
    f[`user${key}`] = u.id;
    tokens[key] = (await login(t.app, email)).accessToken;
    return u;
  }
  async function addEmployee(key: string, org: string, branches: string[], userId: string | null) {
    const e = await t.prisma.employee.create({
      data: {
        organizationId: f[org]!,
        lastName: `Сотрудник${key}`,
        firstName: 'Тест',
        searchName: `сотрудник${key} тест`.toLowerCase(),
        hiredOn: new Date('2026-01-01T00:00:00Z'),
        userId,
      },
    });
    const position = await t.prisma.position.upsert({
      where: { organizationId_name: { organizationId: f[org]!, name: 'Должность' } },
      update: {},
      create: { organizationId: f[org]!, name: 'Должность' },
    });
    for (const [i, b] of branches.entries())
      await t.prisma.employeeAssignment.create({
        data: {
          organizationId: f[org]!,
          employeeId: e.id,
          branchId: f[b]!,
          positionId: position.id,
          validFrom: new Date('2026-01-01T00:00:00Z'),
          isPrimary: i === 0,
        },
      });
    f[`emp${key}`] = e.id;
    return e;
  }

  beforeEach(async () => {
    await resetDatabase(t.prisma);
    await seedCatalog(t.prisma, {
      coach: STAFF,
      branch_manager: MANAGER,
      administrator: READER,
      sales_manager: [P.FRANCHISE_LAUNCH_MANAGE],
      renewal_manager: [P.FRANCHISE_REPORTS_SUBMIT],
      network_manager: [P.BRANCHES_READ],
    });
    await t.prisma.organization.create({ data: { name: 'ГО', type: 'OWN' } });
    for (const k of ['1', '2']) {
      const org = await createFranchiseOrganization(t.prisma, {
        data: { name: `Франчайзи ${k}`, type: 'FRANCHISE' },
      });
      f[`org${k}`] = org.id;
      for (const b of ['a', 'b'])
        f[`br${k}${b}`] = (
          await t.prisma.branch.create({
            data: { organizationId: org.id, name: `Филиал ${k}${b}`, city: 'Астана' },
          })
        ).id;
      await t.prisma.franchiseProfile.create({
        data: {
          organizationId: org.id,
          legalForm: 'TOO',
          legalName: `ТОО ${k}`,
          bin: `10000000000${k}`,
        },
      });
    }
    // org1: сотрудник с учётной записью в филиале A, сотрудник в двух филиалах, сотрудник без учётной записи
    const coach = await addUser('coach1', {
      role: 'coach',
      scopeType: 'BRANCH',
      organizationId: f.org1!,
      branchId: f.br1a!,
    });
    await addEmployee('Coach1', 'org1', ['br1a'], coach.id);
    const multi = await addUser('multi1', {
      role: 'coach',
      scopeType: 'BRANCH',
      organizationId: f.org1!,
      branchId: f.br1a!,
    });
    await addEmployee('Multi1', 'org1', ['br1a', 'br1b'], multi.id);
    await addEmployee('NoAcc1', 'org1', ['br1a'], null);
    const coach2 = await addUser('coach2', {
      role: 'coach',
      scopeType: 'BRANCH',
      organizationId: f.org2!,
      branchId: f.br2a!,
    });
    await addEmployee('Coach2', 'org2', ['br2a'], coach2.id);
    await addUser('mgr1', {
      role: 'branch_manager',
      scopeType: 'ORGANIZATION',
      organizationId: f.org1!,
    });
    await addUser('mgr2', {
      role: 'branch_manager',
      scopeType: 'ORGANIZATION',
      organizationId: f.org2!,
    });
    await addUser('mgr1b', {
      role: 'branch_manager',
      scopeType: 'BRANCH',
      organizationId: f.org1!,
      branchId: f.br1b!,
    });
    await addUser('reader1', {
      role: 'administrator',
      scopeType: 'ORGANIZATION',
      organizationId: f.org1!,
    });
    await addUser('hq', { role: 'system_admin' });
    await addUser('noAccount', { role: 'coach', scopeType: 'NETWORK' }); // есть timesheet.self, но не сотрудник
  });

  const at = (iso: string) => new Date(iso).toISOString();

  it('самоотметка: приход/уход только для своего сотрудника; повторный приход и уход без прихода — 409; без связи с сотрудником — 403', async () => {
    expect((await as('noAccount', 'post', '/timesheet/check-in').send({})).status).toBe(403);
    const inn = await as('coach1', 'post', '/timesheet/check-in').send({});
    expect(inn.status, JSON.stringify(inn.body)).toBe(201);
    expect(inn.body).toMatchObject({
      status: 'OPEN',
      source: 'SELF',
      branchId: f.br1a,
      endedAt: null,
      durationMinutes: null,
    });
    expect((await as('coach1', 'post', '/timesheet/check-in').send({})).status).toBe(409);
    const my = await as('coach1', 'get', '/timesheet/my');
    expect(my.body.open.id).toBe(inn.body.id);
    // Филиалы действующих назначений — для выбора филиала отметки в UI.
    expect((my.body.branches as { id: string }[]).map((b) => b.id)).toEqual([f.br1a]);
    const multiMy = await as('multi1', 'get', '/timesheet/my');
    expect((multiMy.body.branches as { id: string }[]).map((b) => b.id).sort()).toEqual(
      [f.br1a, f.br1b].sort(),
    );
    const out = await as('coach1', 'post', '/timesheet/check-out');
    expect(out.status, JSON.stringify(out.body)).toBe(200);
    expect(out.body.status).toBe('CLOSED');
    expect(out.body.durationMinutes).toBeGreaterThanOrEqual(0);
    expect((await as('coach1', 'post', '/timesheet/check-out')).status).toBe(409);
    // чужую запись самоотметкой не закрыть: у другого сотрудника своя
    expect((await as('coach2', 'post', '/timesheet/check-out')).status).toBe(409);
    // сотрудник в двух филиалах обязан указать филиал; чужой филиал — отказ
    expect((await as('multi1', 'post', '/timesheet/check-in').send({})).status).toBe(400);
    expect(
      (await as('multi1', 'post', '/timesheet/check-in').send({ branchId: f.br2a })).status,
    ).toBe(400);
    expect(
      (await as('multi1', 'post', '/timesheet/check-in').send({ branchId: f.br1b })).status,
    ).toBe(201);
    // БД: вторая открытая запись невозможна
    await expect(
      t.prisma.$executeRawUnsafe(
        `INSERT INTO time_entries (id, organization_id, branch_id, employee_id, work_date, started_at, status, source, created_by_id, updated_at)
         VALUES (gen_random_uuid(), '${f.org1}', '${f.br1a}', '${f.empMulti1}', current_date, now() - interval '1 day', 'OPEN', 'SELF', '${f.usermulti1}', now())`,
      ),
    ).rejects.toThrow();
    expect(
      await t.prisma.auditLog.count({
        where: { action: { in: ['timesheet.checked_in', 'timesheet.checked_out'] } },
      }),
    ).toBe(3);
  });

  it('ручной ввод и исправление: причина обязательна, пересечения запрещены, история исправлений append-only, статус CORRECTED', async () => {
    const body = {
      employeeId: f.empCoach1,
      branchId: f.br1a,
      startedAt: at('2026-12-14T04:00:00Z'),
      endedAt: at('2026-12-14T13:00:00Z'),
      reason: 'Забыл отметиться',
    };
    expect(
      (await as('mgr1', 'post', '/timesheet/entries').send({ ...body, reason: '' })).status,
    ).toBe(400);
    expect(
      (await as('mgr1', 'post', '/timesheet/entries').send({ ...body, endedAt: body.startedAt }))
        .status,
    ).toBe(400);
    expect(
      (
        await as('mgr1', 'post', '/timesheet/entries').send({
          ...body,
          startedAt: at('2999-01-01T00:00:00Z'),
          endedAt: at('2999-01-01T08:00:00Z'),
        })
      ).status,
    ).toBe(400);
    const created = await as('mgr1', 'post', '/timesheet/entries').send(body);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body).toMatchObject({
      status: 'CLOSED',
      source: 'MANAGER',
      durationMinutes: 540,
      workDate: '2026-12-14',
      createdReason: 'Забыл отметиться',
    });
    // пересечение с существующей записью
    expect(
      (
        await as('mgr1', 'post', '/timesheet/entries').send({
          ...body,
          startedAt: at('2026-12-14T12:00:00Z'),
          endedAt: at('2026-12-14T15:00:00Z'),
        })
      ).status,
    ).toBe(409);

    // исправление
    const noReason = await as(
      'mgr1',
      'post',
      `/timesheet/entries/${created.body.id}/corrections`,
    ).send({ endedAt: at('2026-12-14T12:30:00Z') });
    expect(noReason.status).toBe(400);
    const c1 = await as('mgr1', 'post', `/timesheet/entries/${created.body.id}/corrections`).send({
      endedAt: at('2026-12-14T12:30:00Z'),
      reason: 'Ушёл раньше',
    });
    expect(c1.status, JSON.stringify(c1.body)).toBe(201);
    expect(c1.body).toMatchObject({
      status: 'CORRECTED',
      durationMinutes: 510,
      correctionsCount: 1,
    });
    await as('mgr1', 'post', `/timesheet/entries/${created.body.id}/corrections`)
      .send({ startedAt: at('2026-12-14T04:30:00Z'), reason: 'Поздний приход' })
      .expect(201);
    const detail = await as('mgr1', 'get', `/timesheet/entries/${created.body.id}`);
    expect(detail.body.corrections.map((c: { seq: number }) => c.seq)).toEqual([1, 2]);
    expect(detail.body.corrections[0]).toMatchObject({
      prevEndedAt: at('2026-12-14T13:00:00Z'),
      newEndedAt: at('2026-12-14T12:30:00Z'),
      reason: 'Ушёл раньше',
    });
    expect(detail.body.corrections[0].author.id).toBe(f.usermgr1);
    expect(detail.body.durationMinutes).toBe(480);
    // «ничего не изменилось» — отказ
    expect(
      (
        await as('mgr1', 'post', `/timesheet/entries/${created.body.id}/corrections`).send({
          startedAt: detail.body.startedAt,
          reason: 'x',
        })
      ).status,
    ).toBe(400);

    // БД: время меняется только через журнал; журнал неизменяем; удалять записи нельзя
    await expect(
      t.prisma.$executeRawUnsafe(`UPDATE time_entries SET ended_at = ended_at + interval '1 hour'`),
    ).rejects.toThrow();
    await expect(
      t.prisma.$executeRawUnsafe(`UPDATE time_entry_corrections SET reason = 'x'`),
    ).rejects.toThrow();
    await expect(
      t.prisma.$executeRawUnsafe(`DELETE FROM time_entry_corrections`),
    ).rejects.toThrow();
    await expect(t.prisma.$executeRawUnsafe(`DELETE FROM time_entries`)).rejects.toThrow();
    // исправление, нарушающее непересечение
    const second = await as('mgr1', 'post', '/timesheet/entries').send({
      ...body,
      startedAt: at('2026-12-15T04:00:00Z'),
      endedAt: at('2026-12-15T10:00:00Z'),
      reason: 'Ввод',
    });
    const clash = await as('mgr1', 'post', `/timesheet/entries/${second.body.id}/corrections`).send(
      { startedAt: at('2026-12-14T10:00:00Z'), reason: 'Ошибка' },
    );
    expect(clash.status).toBe(409);
    const hist = await t.prisma.timeEntryCorrection.count({ where: { entryId: second.body.id } });
    expect(hist).toBe(0);
    expect(await t.prisma.auditLog.count({ where: { action: 'timesheet.entry_corrected' } })).toBe(
      2,
    );
  });

  it('область: чужая организация и чужой филиал недоступны; читатель не пишет; просмотр своей записи сотрудником', async () => {
    const mk = await as('mgr1', 'post', '/timesheet/entries').send({
      employeeId: f.empCoach1,
      branchId: f.br1a,
      startedAt: at('2026-12-14T04:00:00Z'),
      endedAt: at('2026-12-14T08:00:00Z'),
      reason: 'Ввод',
    });
    expect(mk.status).toBe(201);
    const id = mk.body.id as string;
    // другая организация
    expect((await as('mgr2', 'get', `/timesheet/entries/${id}`)).status).toBe(404);
    expect(
      (
        await as('mgr2', 'post', `/timesheet/entries/${id}/corrections`).send({
          endedAt: at('2026-12-14T09:00:00Z'),
          reason: 'x',
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await as('mgr2', 'post', '/timesheet/entries').send({
          employeeId: f.empCoach1,
          branchId: f.br1a,
          startedAt: at('2026-12-13T04:00:00Z'),
          endedAt: at('2026-12-13T08:00:00Z'),
          reason: 'x',
        })
      ).status,
    ).toBe(404);
    expect((await as('mgr2', 'get', '/timesheet/entries')).body.meta.total).toBe(0);
    // руководитель другого филиала той же организации
    expect((await as('mgr1b', 'get', `/timesheet/entries/${id}`)).status).toBe(404);
    expect((await as('mgr1b', 'get', '/timesheet/entries')).body.meta.total).toBe(0);
    expect(
      (
        await as('mgr1b', 'post', '/timesheet/entries').send({
          employeeId: f.empCoach1,
          branchId: f.br1a,
          startedAt: at('2026-12-13T04:00:00Z'),
          endedAt: at('2026-12-13T08:00:00Z'),
          reason: 'x',
        })
      ).status,
    ).toBe(404);
    // филиал другой организации для сотрудника
    expect(
      (
        await as('hq', 'post', '/timesheet/entries').send({
          employeeId: f.empCoach1,
          branchId: f.br2a,
          startedAt: at('2026-12-13T04:00:00Z'),
          endedAt: at('2026-12-13T08:00:00Z'),
          reason: 'x',
        })
      ).status,
    ).toBe(404);
    // читатель видит, но не пишет
    expect((await as('reader1', 'get', '/timesheet/entries')).body.meta.total).toBe(1);
    expect(
      (
        await as('reader1', 'post', '/timesheet/entries').send({
          employeeId: f.empCoach1,
          branchId: f.br1a,
          startedAt: at('2026-12-13T04:00:00Z'),
          endedAt: at('2026-12-13T08:00:00Z'),
          reason: 'x',
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await as('reader1', 'post', `/timesheet/entries/${id}/corrections`).send({
          endedAt: at('2026-12-14T09:00:00Z'),
          reason: 'x',
        })
      ).status,
    ).toBe(403);
    // сотрудник видит свою запись, чужой — нет; обычному тренеру список недоступен
    expect((await as('coach1', 'get', `/timesheet/entries/${id}`)).status).toBe(200);
    expect((await as('coach2', 'get', `/timesheet/entries/${id}`)).status).toBe(404);
    expect((await as('coach1', 'get', '/timesheet/entries')).status).toBe(403);
    expect(
      (
        await as('coach1', 'post', '/timesheet/entries').send({
          employeeId: f.empCoach1,
          branchId: f.br1a,
          startedAt: at('2026-12-13T04:00:00Z'),
          endedAt: at('2026-12-13T08:00:00Z'),
          reason: 'сам себе',
        })
      ).status,
    ).toBe(403);
    expect((await as('hq', 'get', '/timesheet/entries')).body.meta.total).toBe(1);
  });

  it('план/факт: график этапа 6 — только если задан; иначе план null; чужая организация недоступна', async () => {
    // 2026-12-14 — понедельник
    await as('mgr1', 'post', '/timesheet/entries')
      .send({
        employeeId: f.empCoach1,
        branchId: f.br1a,
        startedAt: at('2026-12-14T04:00:00Z'),
        endedAt: at('2026-12-14T13:00:00Z'),
        reason: 'Ввод',
      })
      .expect(201);
    const noSchedule = await as(
      'mgr1',
      'get',
      `/timesheet/report?employeeId=${f.empCoach1}&from=2026-12-14&to=2026-12-16`,
    );
    expect(noSchedule.status, JSON.stringify(noSchedule.body)).toBe(200);
    expect(noSchedule.body).toMatchObject({
      hasSchedule: false,
      plannedMinutes: null,
      actualMinutes: 540,
    });
    expect(noSchedule.body.days[0]).toMatchObject({
      date: '2026-12-14',
      plannedMinutes: null,
      actualMinutes: 540,
    });

    await t.prisma.employeeWorkSchedule.create({
      data: {
        organizationId: f.org1!,
        employeeId: f.empCoach1!,
        validFrom: new Date('2026-01-01T00:00:00Z'),
        weeklyPattern: [
          {
            dayOfWeek: 1,
            intervals: [
              { from: '09:00', to: '13:00' },
              { from: '14:00', to: '18:00' },
            ],
          },
        ],
      },
    });
    const withSchedule = await as(
      'mgr1',
      'get',
      `/timesheet/report?employeeId=${f.empCoach1}&from=2026-12-14&to=2026-12-16`,
    );
    expect(withSchedule.body).toMatchObject({
      hasSchedule: true,
      plannedMinutes: 480,
      actualMinutes: 540,
    });
    expect(withSchedule.body.days.map((d: { plannedMinutes: number }) => d.plannedMinutes)).toEqual(
      [480, 0, 0],
    );
    // сотрудник — свой отчёт; чужой сотрудник/организация — 404
    expect(
      (await as('coach1', 'get', '/timesheet/report?from=2026-12-14&to=2026-12-14')).body
        .actualMinutes,
    ).toBe(540);
    expect(
      (
        await as(
          'coach2',
          'get',
          `/timesheet/report?employeeId=${f.empCoach1}&from=2026-12-14&to=2026-12-14`,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await as(
          'mgr2',
          'get',
          `/timesheet/report?employeeId=${f.empCoach1}&from=2026-12-14&to=2026-12-14`,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await as(
          'mgr1',
          'get',
          `/timesheet/report?employeeId=${f.empCoach1}&from=2026-01-01&to=2026-12-31`,
        )
      ).status,
    ).toBe(400);
  });

  it('кандидаты ответственного/исполнителя: достаточно любого из прав в этой организации; изоляция; только id и имя', async () => {
    // профиль франчайзи необходим эндпоинту
    for (const k of ['1', '2']) {
      const has = await t.prisma.franchiseProfile.findUnique({
        where: { organizationId: f[`org${k}`]! },
      });
      if (!has) throw new Error('профиль франчайзи не создан фикстурой');
    }
    await addUser('launch1', {
      role: 'sales_manager',
      scopeType: 'ORGANIZATION',
      organizationId: f.org1!,
    });
    await addUser('submit1', {
      role: 'renewal_manager',
      scopeType: 'ORGANIZATION',
      organizationId: f.org1!,
    });
    await addUser('other', {
      role: 'network_manager',
      scopeType: 'ORGANIZATION',
      organizationId: f.org1!,
    }); // нет нужных прав
    const url = (org: string) => `/franchise/organizations/${f[org]}/responsible-candidates`;
    for (const who of ['launch1', 'submit1']) {
      const r = await as(who, 'get', url('org1'));
      expect(r.status, `${who}: ${JSON.stringify(r.body)}`).toBe(200);
      expect(r.body.length).toBeGreaterThan(0);
      for (const c of r.body) expect(Object.keys(c).sort()).toEqual(['fullName', 'userId']);
      // только пользователи этой организации
      const ids = r.body.map((c: { userId: string }) => c.userId);
      expect(ids).not.toContain(f.usercoach2);
      expect(ids).toContain(f.usercoach1);
      // чужая организация — 404
      expect((await as(who, 'get', url('org2'))).status).toBe(404);
    }
    expect((await as('other', 'get', url('org1'))).status).toBe(404);
    expect((await as('coach1', 'get', url('org1'))).status).toBe(404);
    expect((await as('hq', 'get', url('org1'))).status).toBe(200);
  });
});
