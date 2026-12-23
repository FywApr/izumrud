import { PERMISSIONS, type PermissionCode } from '@izumrud/shared';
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

/** Путь запуска и исполнение пакета (ТЗ 2.5.17; ADR-069). Реальная PostgreSQL *_test. */
const P = PERMISSIONS;
const api = '/api/v1';
const PDF = Buffer.from('%PDF-1.4\n% synthetic launch file\n1 0 obj<<>>endobj\n%%EOF\n');

const FR_ADMIN: PermissionCode[] = [
  P.FRANCHISE_READ,
  P.FRANCHISE_LAUNCH_READ,
  P.FRANCHISE_LAUNCH_MANAGE,
  P.FRANCHISE_FULFILLMENT_READ,
  P.FRANCHISE_FULFILLMENT_CONFIRM,
  P.TASKS_READ,
  P.TASKS_PROCESS,
];
const BRANCH_STAFF: PermissionCode[] = [P.TASKS_READ];
const NO_ACCESS: PermissionCode[] = [P.BRANCHES_READ];

describe('Путь запуска и исполнение пакета (integration, PostgreSQL)', () => {
  let t: TestApp;
  const storage = new FakeStorage();
  const tokens: Record<string, string> = {};
  const f: Record<string, string> = {};
  const http = () => request(t.app.getHttpServer());
  const as = (who: string, m: 'get' | 'post' | 'patch' | 'put', url: string) =>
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

  async function addFranchise(k: string, bin: string) {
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
    await t.prisma.franchiseProfile.create({
      data: {
        organizationId: org.id,
        legalForm: 'TOO',
        legalName: `ТОО ${k}`,
        bin,
        responsibleAdminUserId: f[`userfr${k}`]!,
        createdAt: new Date('2026-10-10T00:00:00Z'),
      },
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
    await addFranchise('1', '990101000001');
    await addFranchise('2', '990101000002');
  });

  // ---------------------------------------------------------------- путь запуска

  async function startPath(who = 'fr1', org = 'org1') {
    return as(who, 'post', `/franchise/organizations/${f[org]}/launch`).send({});
  }
  async function stageId(code: string, org = 'org1'): Promise<string> {
    const r = await as('hq', 'get', `/franchise/organizations/${f[org]}/launch`);
    return (r.body.stages as Array<{ code: string; id: string }>).find((s) => s.code === code)!.id;
  }
  async function act(who: string, id: string, action: string, comment?: string) {
    return as(who, 'post', `/franchise/launch/stages/${id}/transition`).send({ action, comment });
  }
  async function complete(code: string, org = 'org1', who = 'fr1') {
    const id = await stageId(code, org);
    await act(who, id, 'start').then((r) => expect(r.status).toBe(200));
    await act(who, id, 'submit_review').then((r) => expect(r.status).toBe(200));
    await act('hq', id, 'agree').then((r) => expect(r.status).toBe(200));
    await act('hq', id, 'complete').then((r) => expect(r.status).toBe(200));
  }

  describe('Старт и изоляция', () => {
    it('создаёт семь обязательных этапов, повторный старт идемпотентен', async () => {
      const r = await startPath();
      expect(r.status).toBe(200);
      expect(r.body.started).toBe(true);
      expect(r.body.stages.map((s: { code: string }) => s.code)).toEqual([
        'CONTRACT_PACKAGE',
        'DOCUMENTS',
        'PREMISES',
        'TRAINING',
        'PACKAGE_SUPPLY',
        'READINESS_CHECK',
        'LAUNCH',
      ]);
      expect(
        r.body.stages.every(
          (s: { mandatory: boolean; status: string }) => s.mandatory && s.status === 'NOT_STARTED',
        ),
      ).toBe(true);
      await startPath();
      expect(
        await t.prisma.franchiseLaunchStage.count({ where: { organizationId: f.org1! } }),
      ).toBe(7);
    });

    it('чужая организация, чужой этап и пользователь без прав недоступны', async () => {
      await startPath();
      const id = await stageId('DOCUMENTS');
      expect((await as('fr2', 'get', `/franchise/organizations/${f.org1}/launch`)).status).toBe(
        404,
      );
      expect(
        (await as('fr2', 'post', `/franchise/organizations/${f.org1}/launch`).send({})).status,
      ).toBe(404);
      expect((await as('fr2', 'get', `/franchise/launch/stages/${id}`)).status).toBe(404);
      expect((await act('fr2', id, 'start')).status).toBe(404);
      expect((await as('none', 'get', `/franchise/organizations/${f.org1}/launch`)).status).toBe(
        403,
      );
      // Сводка показывает только свою организацию.
      const own = await as('fr2', 'get', '/franchise/launch');
      expect(own.body.items.map((i: { organizationId: string }) => i.organizationId)).toEqual([
        f.org2,
      ]);
      // Организация не франчайзи — 404.
      const hqOrg = await t.prisma.organization.findFirstOrThrow({ where: { type: 'OWN' } });
      expect((await as('hq', 'get', `/franchise/organizations/${hqOrg.id}/launch`)).status).toBe(
        404,
      );
    });
  });

  describe('Статусы и подтверждение ГО', () => {
    it('франчайзи передаёт на проверку, завершает только ГО; история неизменяема', async () => {
      await startPath();
      const id = await stageId('CONTRACT_PACKAGE');
      expect((await act('fr1', id, 'submit_review')).status).toBe(409);
      expect((await act('fr1', id, 'start')).status).toBe(200);
      expect((await act('fr1', id, 'submit_review')).status).toBe(200);
      // Франчайзи не может согласовать, завершить и вернуть.
      for (const a of ['agree', 'complete', 'return']) {
        expect((await act('fr1', id, a, 'x')).status).toBe(403);
      }
      // Из «На проверке» нельзя сразу завершить; возврат требует причину.
      expect((await act('hq', id, 'complete')).status).toBe(409);
      expect((await act('hq', id, 'return')).status).toBe(400);
      expect((await act('hq', id, 'return', 'Нет договора')).body.status).toBe('IN_PROGRESS');
      await act('fr1', id, 'submit_review');
      expect((await act('hq', id, 'agree')).body.status).toBe('AGREED');
      const done = await act('hq', id, 'complete');
      expect(done.body.status).toBe('COMPLETED');
      expect(done.body.actions).toEqual([]);
      expect(done.body.events.map((e: { kind: string }) => e.kind)).toEqual([
        'CREATED',
        'STARTED',
        'REVIEW_REQUESTED',
        'RETURNED',
        'REVIEW_REQUESTED',
        'AGREED',
        'COMPLETED',
      ]);
      // Завершённый этап не меняется ни через API, ни напрямую в БД; история — только добавление.
      expect(
        (
          await as('hq', 'patch', `/franchise/launch/stages/${id}`).send({
            plannedDate: '2027-01-01',
          })
        ).status,
      ).toBe(409);
      await expect(
        t.prisma.franchiseLaunchStage.update({
          where: { id },
          data: { plannedDate: new Date('2027-01-01') },
        }),
      ).rejects.toThrow();
      await expect(
        t.prisma.franchiseLaunchStageEvent.deleteMany({ where: { stageId: id } }),
      ).rejects.toThrow();
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'franchise.launch.completed', entityId: id },
        }),
      ).toBe(1);
    });

    it('ответственный и плановая дата: доступ в организации; обязательность — только ГО', async () => {
      await startPath();
      const id = await stageId('PREMISES');
      const ok = await as('fr1', 'patch', `/franchise/launch/stages/${id}`).send({
        responsibleUserId: f.userfr1,
        plannedDate: '2027-02-01',
      });
      expect(ok.status).toBe(200);
      expect(ok.body).toMatchObject({ responsibleUserId: f.userfr1, plannedDate: '2027-02-01' });
      // Пользователь чужой организации не может быть ответственным.
      expect(
        (
          await as('fr1', 'patch', `/franchise/launch/stages/${id}`).send({
            responsibleUserId: f.userfr2,
          })
        ).status,
      ).toBe(400);
      expect(
        (await as('fr1', 'patch', `/franchise/launch/stages/${id}`).send({ mandatory: false }))
          .status,
      ).toBe(403);
      expect(
        (await as('hq', 'patch', `/franchise/launch/stages/${id}`).send({ mandatory: false })).body
          .mandatory,
      ).toBe(false);
      const launchId = await stageId('LAUNCH');
      expect(
        (await as('hq', 'patch', `/franchise/launch/stages/${launchId}`).send({ mandatory: false }))
          .status,
      ).toBe(409);
    });
  });

  describe('Запуск только после обязательных этапов', () => {
    it('блокируется до завершения обязательных этапов (API и БД)', async () => {
      await startPath();
      for (const c of ['CONTRACT_PACKAGE', 'DOCUMENTS', 'PREMISES', 'TRAINING', 'PACKAGE_SUPPLY'])
        await complete(c);
      const launch = await stageId('LAUNCH');
      const view = await as('fr1', 'get', `/franchise/launch/stages/${launch}`);
      expect(view.body.blockedBy).toEqual(['READINESS_CHECK']);
      expect(view.body.actions).toEqual([]);
      const blocked = await act('fr1', launch, 'start');
      expect(blocked.status).toBe(409);
      expect(blocked.body.message).toContain('Проверка готовности');
      // Защита на уровне БД.
      await expect(
        t.prisma.franchiseLaunchStage.update({
          where: { id: launch },
          data: { status: 'IN_PROGRESS' },
        }),
      ).rejects.toThrow();
      // Необязательный этап не блокирует.
      const ready = await stageId('READINESS_CHECK');
      expect(
        (await as('hq', 'patch', `/franchise/launch/stages/${ready}`).send({ mandatory: false }))
          .status,
      ).toBe(200);
      expect((await act('fr1', launch, 'start')).status).toBe(200);
      await act('fr1', launch, 'submit_review');
      await act('hq', launch, 'agree');
      expect((await act('hq', launch, 'complete')).body.status).toBe('COMPLETED');
      const path = await as('fr1', 'get', `/franchise/organizations/${f.org1}/launch`);
      expect(path.body.launched).toBe(true);
      // Запуск ничего не меняет в организации сверх завершения этапа (правило ТЗ не определено).
      expect(
        (await t.prisma.organization.findUniqueOrThrow({ where: { id: f.org1! } })).status,
      ).toBe('ACTIVE');
    });

    it('гонка: смена обязательности и запуск не нарушают инвариант', async () => {
      await startPath();
      for (const c of ['CONTRACT_PACKAGE', 'DOCUMENTS', 'PREMISES', 'TRAINING', 'PACKAGE_SUPPLY'])
        await complete(c);
      const launch = await stageId('LAUNCH');
      const ready = await stageId('READINESS_CHECK');
      const res = await Promise.all([
        act('fr1', launch, 'start'),
        as('hq', 'patch', `/franchise/launch/stages/${ready}`).send({ mandatory: false }),
      ]);
      // Либо запуск отклонён до смены флага, либо принят после — в БД не может быть запуска при незавершённом обязательном.
      const rows = await t.prisma.franchiseLaunchStage.findMany({
        where: { organizationId: f.org1! },
      });
      const l = rows.find((r) => r.code === 'LAUNCH')!;
      const blocking = rows.filter(
        (r) => r.code !== 'LAUNCH' && r.mandatory && r.status !== 'COMPLETED',
      );
      if (l.status !== 'NOT_STARTED') expect(blocking).toHaveLength(0);
      expect(res[1].status).toBe(200);
    });
  });

  describe('Ограниченный режим', () => {
    async function overdueReport(k: string) {
      const type = await t.prisma.franchiseReportType.create({
        data: { name: 'Отчёт', periodicity: 'MONTHLY', dueDay: 5, mandatory: true, minFiles: 1 },
      });
      await t.prisma.franchiseReport.create({
        data: {
          organizationId: f[`org${k}`]!,
          typeId: type.id,
          periodStart: new Date('2026-11-01T00:00:00Z'),
          periodEnd: new Date('2026-11-30T00:00:00Z'),
          mandatory: true,
          minFiles: 1,
          dueAt: new Date(Date.now() - 3_600_000),
          deadlineSetAt: new Date(Date.now() - 86_400_000 * 10),
        },
      });
    }

    it('блокирует старт пути и начало этапа; продолжение работы допустимо', async () => {
      await startPath();
      const id = await stageId('CONTRACT_PACKAGE');
      await act('fr1', id, 'start');
      await overdueReport('1');
      const next = await stageId('DOCUMENTS');
      const blocked = await act('fr1', next, 'start');
      expect(blocked.status).toBe(409);
      expect(blocked.body.code).toBe('FRANCHISE_RESTRICTED');
      // Уже начатый этап можно передать на проверку и приложить файл.
      expect((await act('fr1', id, 'submit_review')).status).toBe(200);
      expect(
        (
          await as('fr1', 'post', `/franchise/launch/stages/${id}/files`).attach(
            'file',
            PDF,
            'a.pdf',
          )
        ).status,
      ).toBe(201);
      // Другая организация не затронута; старт пути у ограниченной — 409.
      expect((await startPath('fr2', 'org2')).status).toBe(200);
      await t.prisma.franchiseLaunchStage
        .deleteMany({ where: { organizationId: f.org2! } })
        .catch(() => undefined);
    });

    it('старт нового пути у ограниченной организации — 409', async () => {
      await overdueReport('1');
      const r = await startPath();
      expect(r.status).toBe(409);
      expect(r.body.code).toBe('FRANCHISE_RESTRICTED');
      expect(
        await t.prisma.franchiseLaunchStage.count({ where: { organizationId: f.org1! } }),
      ).toBe(0);
    });
  });

  describe('Файлы этапа', () => {
    it('приватное хранилище, владелец — организация франчайзи, скачивание изолировано', async () => {
      await startPath();
      const id = await stageId('DOCUMENTS');
      const up = await as('fr1', 'post', `/franchise/launch/stages/${id}/files`).attach(
        'file',
        PDF,
        'dogovor.pdf',
      );
      expect(up.status).toBe(201);
      const file = await t.prisma.storedFile.findUniqueOrThrow({ where: { id: up.body.id } });
      expect(file).toMatchObject({ organizationId: f.org1, category: 'franchise-launch' });
      expect(file.storageKey).not.toContain('dogovor');
      const dl = await as(
        'fr1',
        'get',
        `/franchise/launch/stages/${id}/files/${up.body.id}/download`,
      );
      expect(dl.status).toBe(200);
      expect(dl.headers['cache-control']).toContain('no-store');
      expect(
        (await as('hq', 'get', `/franchise/launch/stages/${id}/files/${up.body.id}/download`))
          .status,
      ).toBe(200);
      expect(
        (await as('fr2', 'get', `/franchise/launch/stages/${id}/files/${up.body.id}/download`))
          .status,
      ).toBe(404);
      expect(
        (
          await as('fr2', 'post', `/franchise/launch/stages/${id}/files`).attach(
            'file',
            PDF,
            'x.pdf',
          )
        ).status,
      ).toBe(404);
      // Файл другой организации нельзя привязать к этапу на уровне БД.
      const foreign = await t.prisma.storedFile.create({
        data: {
          organizationId: f.org2!,
          storageKey: 'k/foreign',
          originalName: 'f.pdf',
          contentType: 'application/pdf',
          sizeBytes: 1,
          checksumSha256: 'a'.repeat(64),
          category: 'x',
        },
      });
      await expect(
        t.prisma.franchiseLaunchStageFile.create({ data: { stageId: id, fileId: foreign.id } }),
      ).rejects.toThrow();
      // Завершённый этап не принимает файлы.
      await complete('CONTRACT_PACKAGE');
      const done = await stageId('CONTRACT_PACKAGE');
      expect(
        (
          await as('fr1', 'post', `/franchise/launch/stages/${done}/files`).attach(
            'file',
            PDF,
            'b.pdf',
          )
        ).status,
      ).toBe(409);
    });
  });

  describe('Задачи этапа (общий механизм «Задачи»)', () => {
    it('организационная задача видна только в своей области; жизненный цикл работает без филиала', async () => {
      await startPath();
      const id = await stageId('PREMISES');
      const created = await as('fr1', 'post', `/franchise/launch/stages/${id}/tasks`).send({
        title: 'Подписать аренду',
        assigneeId: f.userfr1,
        dueDate: '2027-01-20',
      });
      expect(created.status).toBe(201);
      const taskId = created.body.id as string;
      const row = await t.prisma.task.findUniqueOrThrow({ where: { id: taskId } });
      expect(row).toMatchObject({
        kind: 'FRANCHISE',
        branchId: null,
        organizationId: f.org1,
        launchStageId: id,
      });
      const detail = await as('fr1', 'get', `/franchise/launch/stages/${id}`);
      expect(detail.body.tasks).toHaveLength(1);
      expect(detail.body.tasksCount).toBe(1);
      // Видимость в общем реестре: исполнитель и ГО — да; сотрудник филиала той же организации и чужая организация — нет.
      const listFor = async (who: string) =>
        (await as(who, 'get', '/tasks').query({ kind: 'FRANCHISE' })).body.items.map(
          (i: { id: string }) => i.id,
        ) as string[];
      expect(await listFor('fr1')).toEqual([taskId]);
      expect(await listFor('hq')).toEqual([taskId]);
      expect(await listFor('staff1')).toEqual([]);
      expect(await listFor('fr2')).toEqual([]);
      expect((await as('staff1', 'get', `/tasks/${taskId}`)).status).toBe(404);
      expect((await as('fr2', 'get', `/tasks/${taskId}`)).status).toBe(404);
      const one = await as('fr1', 'get', `/tasks/${taskId}`);
      expect(one.status).toBe(200);
      expect(one.body.branch).toBeNull();
      // Задачи этапа в карточке этапа чужой организации недоступны.
      expect((await as('fr2', 'get', `/franchise/launch/stages/${id}`)).status).toBe(404);
      // Исполнитель берёт в работу и выполняет — общий механизм без филиала.
      expect(
        (await as('fr1', 'post', `/tasks/${taskId}/transition`).send({ action: 'take' })).status,
      ).toBe(200);
      const done = await as('fr1', 'post', `/tasks/${taskId}/transition`).send({
        action: 'complete',
      });
      expect(done.status).toBe(200);
      expect(done.body.status).toBe('DONE');
    });

    it('исполнитель из чужой организации отклоняется; без филиала допустим только этап запуска (CHECK)', async () => {
      await startPath();
      const id = await stageId('PREMISES');
      expect(
        (
          await as('fr1', 'post', `/franchise/launch/stages/${id}/tasks`).send({
            title: 'x',
            assigneeId: f.userfr2,
            dueDate: '2027-01-20',
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await as('fr2', 'post', `/franchise/launch/stages/${id}/tasks`).send({
            title: 'x',
            assigneeId: f.userfr2,
            dueDate: '2027-01-20',
          })
        ).status,
      ).toBe(404);
      await expect(
        t.prisma.task.create({
          data: {
            organizationId: f.org1!,
            kind: 'GENERAL',
            title: 't',
            basis: 'b',
            status: 'SUBMITTED',
          },
        }),
      ).rejects.toThrow();
      await expect(
        t.prisma.task.create({
          data: {
            organizationId: f.org1!,
            branchId: f.br1!,
            kind: 'GENERAL',
            title: 't',
            basis: 'b',
            launchStageId: id,
          },
        }),
      ).rejects.toThrow();
      // Этап другой организации к задаче не привязать.
      await startPath('fr2', 'org2');
      const other = await stageId('PREMISES', 'org2');
      await expect(
        t.prisma.task.create({
          data: {
            organizationId: f.org1!,
            kind: 'FRANCHISE',
            title: 't',
            basis: 'b',
            launchStageId: other,
          },
        }),
      ).rejects.toThrow();
    });

    it('обычные задачи филиала по-прежнему видны по филиалу и организации', async () => {
      const own = await t.prisma.task.create({
        data: {
          organizationId: f.org1!,
          branchId: f.br1!,
          kind: 'GENERAL',
          title: 'Обычная',
          basis: 'b',
          status: 'SUBMITTED',
          assigneeId: f.userstaff1!,
        },
      });
      expect((await as('staff1', 'get', `/tasks/${own.id}`)).body.branch).toMatchObject({
        id: f.br1,
      });
      expect((await as('fr1', 'get', `/tasks/${own.id}`)).status).toBe(200);
      expect((await as('fr2', 'get', `/tasks/${own.id}`)).status).toBe(404);
      expect((await as('staff2', 'get', `/tasks/${own.id}`)).status).toBe(404);
    });
  });
});
