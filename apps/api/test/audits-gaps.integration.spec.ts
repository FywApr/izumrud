import {
  PERMISSIONS,
  type AuditAssignmentView,
  type AuditMethodologyView,
  type Paginated,
  type PermissionCode,
} from '@izumrud/shared';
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

/**
 * Аудиты: исполнитель/срок задач на исправление и синхронизация статуса (B7), назначение проверок со сроком и
 * аудитором (B8), настраиваемая методика рейтинга (B9). Реальная PostgreSQL *_test, данные синтетические.
 */
const P = PERMISSIONS;
const api = '/api/v1';
const FR_ADMIN: PermissionCode[] = [P.AUDITS_READ, P.TASKS_READ, P.CHECKLISTS_READ];
const STAFF: PermissionCode[] = [P.TASKS_READ, P.TASKS_PROCESS];
const ORG_MANAGER: PermissionCode[] = [P.AUDITS_READ, P.AUDITS_MANAGE];

const dayIso = (offsetDays: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Almaty' }).format(
    new Date(Date.now() + offsetDays * 86_400_000),
  );

describe('Аудиты: исправления, назначения, методика (integration)', () => {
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
    const u = await createUser(t.prisma, { ...p, email: `${key.toLowerCase()}@test.local` });
    f[`user${key}`] = u.id;
    tokens[key] = (await login(t.app, `${key.toLowerCase()}@test.local`)).accessToken;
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
    await addUser(`mgr${k}`, {
      role: 'network_manager',
      scopeType: 'ORGANIZATION',
      organizationId: org.id,
    });
  }

  beforeEach(async () => {
    storage.objects.clear();
    await resetDatabase(t.prisma);
    await seedCatalog(t.prisma, {
      administrator: FR_ADMIN,
      branch_manager: STAFF,
      network_manager: ORG_MANAGER,
    });
    await t.prisma.organization.create({ data: { name: 'ГО', type: 'OWN' } });
    await addUser('hq', { role: 'system_admin' });
    await addUser('hq2', { role: 'system_admin' });
    await addFranchise('1');
    await addFranchise('2');
  });

  type Run = {
    id: string;
    sections: { items: { id: string; title: string }[] }[];
    findings?: Array<{ id: string; task: { id: string } | null }>;
  };
  const itemId = (run: Run, title: string) =>
    run.sections.flatMap((s) => s.items).find((i) => i.title === title)!.id;

  async function auditTemplate(): Promise<string> {
    const r = await as('hq', 'post', '/checklists/templates').send({
      title: 'Аудит зала',
      purpose: 'AUDIT',
      organizationId: null,
      sections: [
        {
          title: 'Зал',
          items: [
            { title: 'Чистота', answerType: 'CHECKBOX', required: true },
            { title: 'Оборудование', answerType: 'CHECKBOX', required: true, weight: '2' },
          ],
        },
      ],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    await as('hq', 'post', `/checklists/templates/${r.body.id}/publish`).expect(200);
    return r.body.id as string;
  }

  /** Аудит с двумя замечаниями (CRITICAL по «Оборудование», MINOR общее). */
  async function startedAudit(tpl: string, branch = 'br1') {
    const r = await as('hq', 'post', '/audits').send({ templateId: tpl, branchId: f[branch] });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body as Run;
  }
  async function answer(run: Run, title: string, verdict: 'PASS' | 'FAIL' | 'NOT_APPLICABLE') {
    await as('hq', 'put', `/audits/${run.id}/answers/${itemId(run, title)}`)
      .send({ verdict })
      .expect(200);
  }
  async function auditWithFindings() {
    const tpl = await auditTemplate();
    const run = await startedAudit(tpl);
    await answer(run, 'Чистота', 'PASS');
    await answer(run, 'Оборудование', 'FAIL');
    const crit = await as('hq', 'post', `/audits/${run.id}/findings`)
      .send({ itemId: itemId(run, 'Оборудование'), severity: 'CRITICAL', description: 'Опасно' })
      .expect(201);
    const minor = await as('hq', 'post', `/audits/${run.id}/findings`)
      .send({ severity: 'MINOR', description: 'Нет таблички' })
      .expect(201);
    return { tpl, run, crit: crit.body.id as string, minor: minor.body.id as string };
  }

  // ----------------------------------------------------------------------------------- B7

  describe('B7: исполнитель и срок задач на исправление', () => {
    it('исполнитель и срок по замечанию попадают в задачу; без указания — как раньше', async () => {
      const { run, crit, minor } = await auditWithFindings();
      const due = dayIso(5);
      const done = await as('hq', 'post', `/audits/${run.id}/complete`)
        .send({ corrections: [{ findingId: crit, assigneeId: f.userstaff1, dueOn: due }] })
        .expect(200);
      expect(done.body.status).toBe('COMPLETED');
      const tasks = await t.prisma.task.findMany({
        where: { sourceKey: { startsWith: 'checklist-finding:' } },
      });
      const critTask = tasks.find((x) => x.sourceKey === `checklist-finding:${crit}`)!;
      const minorTask = tasks.find((x) => x.sourceKey === `checklist-finding:${minor}`)!;
      expect(critTask.assigneeId).toBe(f.userstaff1);
      expect(critTask.dueAt?.toISOString()).toBe(
        new Date(`${dayIso(6)}T00:00:00+05:00`).toISOString(),
      );
      expect(minorTask.assigneeId).toBeNull();
      expect(minorTask.dueAt).toBeNull();
      const audit = await t.prisma.auditLog.findFirstOrThrow({
        where: { action: 'audits.completed' },
      });
      expect(JSON.stringify(audit.diff)).toContain(crit);
    });

    it('проверки: чужое замечание, исполнитель вне организации, прошедший срок — 400 и аудит не завершается', async () => {
      const { run, crit } = await auditWithFindings();
      const url = `/audits/${run.id}/complete`;
      expect(
        (
          await as('hq', 'post', url).send({
            corrections: [{ findingId: '00000000-0000-7000-8000-000000000000' }],
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await as('hq', 'post', url).send({
            corrections: [{ findingId: crit, assigneeId: f.userstaff2 }],
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await as('hq', 'post', url).send({
            corrections: [{ findingId: crit, dueOn: dayIso(-2) }],
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await as('hq', 'post', url).send({
            corrections: [{ findingId: crit }, { findingId: crit }],
          })
        ).status,
      ).toBe(400);
      expect(
        (await t.prisma.checklistRun.findUniqueOrThrow({ where: { id: run.id } })).status,
      ).toBe('IN_PROGRESS');
      expect(await t.prisma.task.count()).toBe(0);
    });

    it('выполнение задачи переводит замечание в «Исправлено»; возврат задачи в работу — снова «Открыто»', async () => {
      const { run, crit, minor } = await auditWithFindings();
      await as('hq', 'post', `/audits/${run.id}/complete`)
        .send({ corrections: [{ findingId: crit, assigneeId: f.userstaff1 }] })
        .expect(200);
      const taskId = (await t.prisma.checklistFinding.findUniqueOrThrow({ where: { id: crit } }))
        .taskId!;
      await as('staff1', 'post', `/tasks/${taskId}/transition`)
        .send({ action: 'take' })
        .expect(200);
      await as('staff1', 'post', `/tasks/${taskId}/transition`)
        .send({ action: 'complete' })
        .expect(200);
      const fixed = await t.prisma.checklistFinding.findUniqueOrThrow({ where: { id: crit } });
      expect(fixed).toMatchObject({ status: 'FIXED', resolvedById: f.userstaff1 });
      expect(fixed.resolvedAt).not.toBeNull();
      // другое замечание не затронуто
      expect(
        (await t.prisma.checklistFinding.findUniqueOrThrow({ where: { id: minor } })).status,
      ).toBe('OPEN');
      const ev = await t.prisma.checklistRunEvent.findMany({
        where: { runId: run.id, kind: 'FINDING_STATUS' },
      });
      expect(ev.length).toBeGreaterThan(0);
      const audit = await t.prisma.auditLog.findFirst({
        where: { action: 'audits.finding_status', entityId: crit },
      });
      expect(JSON.stringify(audit?.diff)).toContain('task');
    });

    it('замечание «Исправлено» возвращается в «Открыто», когда задача снова в открытом статусе; «Принято» не трогается', async () => {
      const { run, crit, minor } = await auditWithFindings();
      await as('hq', 'post', `/audits/${run.id}/complete`)
        .send({
          corrections: [
            { findingId: crit, assigneeId: f.userstaff1 },
            { findingId: minor, assigneeId: f.userstaff1 },
          ],
        })
        .expect(200);
      const taskOf = async (id: string) =>
        (await t.prisma.checklistFinding.findUniqueOrThrow({ where: { id } })).taskId!;
      const critTask = await taskOf(crit);
      const minorTask = await taskOf(minor);
      await as('staff1', 'post', `/tasks/${critTask}/transition`)
        .send({ action: 'take' })
        .expect(200);
      await as('staff1', 'post', `/tasks/${minorTask}/transition`)
        .send({ action: 'take' })
        .expect(200);
      await as('hq', 'patch', `/audits/findings/${crit}/status`)
        .send({ status: 'FIXED' })
        .expect(200);
      await as('hq', 'patch', `/audits/findings/${minor}/status`)
        .send({ status: 'ACCEPTED' })
        .expect(200);
      await as('staff1', 'post', `/tasks/${critTask}/transition`)
        .send({ action: 'send_to_approval' })
        .expect(200);
      await as('staff1', 'post', `/tasks/${minorTask}/transition`)
        .send({ action: 'send_to_approval' })
        .expect(200);
      expect(
        (await t.prisma.checklistFinding.findUniqueOrThrow({ where: { id: crit } })).status,
      ).toBe('OPEN');
      expect(
        (await t.prisma.checklistFinding.findUniqueOrThrow({ where: { id: minor } })).status,
      ).toBe('ACCEPTED');
    });
  });

  // ----------------------------------------------------------------------------------- B8

  describe('B8: назначение проверок со сроком и аудитором', () => {
    const assign = (who: string, body: Record<string, unknown>) =>
      as(who, 'post', '/audits/assignments').send(body);
    const list = (who: string, q = '') =>
      as(who, 'get', `/audits/assignments${q}`).then((r) => ({
        status: r.status,
        body: r.body as Paginated<AuditAssignmentView> & { overdueTotal: number },
      }));

    it('назначение: срок, аудитор, идемпотентность, проверки шаблона/аудитора/срока, аудит-журнал', async () => {
      const tpl = await auditTemplate();
      const body = {
        templateId: tpl,
        organizationId: f.org1,
        branchId: f.br1,
        dueOn: dayIso(7),
        auditorUserId: f.userhq,
      };
      const r = await assign('hq', body);
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      const a = r.body as AuditAssignmentView;
      expect(a).toMatchObject({
        status: 'PENDING',
        overdue: false,
        dueOn: dayIso(7),
        branchId: f.br1,
      });
      expect(a.auditor?.id).toBe(f.userhq);
      const again = await assign('hq', body);
      expect((again.body as AuditAssignmentView).id).toBe(a.id);
      expect(await t.prisma.checklistAssignment.count()).toBe(1);
      expect(
        await t.prisma.auditLog.count({ where: { action: 'audits.assignment_created' } }),
      ).toBe(1);

      expect((await assign('hq', { ...body, dueOn: dayIso(-1) })).status).toBe(400);
      expect((await assign('hq', { ...body, auditorUserId: f.userstaff1 })).status).toBe(400); // нет audits.conduct
      expect((await assign('hq', { ...body, branchId: f.br2 })).status).toBe(400); // филиал другой организации
      const general = await as('hq', 'post', '/checklists/templates').send({
        title: 'Общий',
        purpose: 'GENERAL',
        organizationId: null,
        sections: [{ title: 'С', items: [{ title: 'п', answerType: 'CHECKBOX', required: true }] }],
      });
      await as('hq', 'post', `/checklists/templates/${general.body.id}/publish`).expect(200);
      expect((await assign('hq', { ...body, templateId: general.body.id })).status).toBe(400);
    });

    it('права и изоляция: франчайзи без audits.manage — 403, чужая организация не видит назначения; сетевой уровень не нужен для «своей» области', async () => {
      const tpl = await auditTemplate();
      const body = { templateId: tpl, organizationId: f.org1, branchId: f.br1, dueOn: dayIso(3) };
      expect((await assign('fr1', body)).status).toBe(403);
      // менеджер организации 2 не может назначить в организации 1
      expect((await assign('mgr2', body)).status).toBe(403);
      const ok = await assign('hq', body);
      expect(ok.status).toBe(201);
      expect((await list('fr1')).body.items).toHaveLength(1);
      expect((await list('fr2')).body.items).toHaveLength(0);
      expect((await list('staff1')).status).toBe(403);
      // менеджер организации 1 может назначать в своей организации
      expect((await assign('mgr1', { ...body, dueOn: dayIso(4) })).status).toBe(201);
      expect(
        (await as('fr1', 'delete', `/audits/assignments/${(ok.body as AuditAssignmentView).id}`))
          .status,
      ).toBe(403);
      expect(
        (await as('hq', 'delete', `/audits/assignments/${(ok.body as AuditAssignmentView).id}`))
          .status,
      ).toBe(204);
    });

    it('просрочка видна в списке признаком и фильтром; завершённый аудит закрывает назначение', async () => {
      const tpl = await auditTemplate();
      const a = (
        await assign('hq', {
          templateId: tpl,
          organizationId: f.org1,
          branchId: f.br1,
          dueOn: dayIso(2),
        })
      ).body as AuditAssignmentView;
      const b = (await assign('hq', { templateId: tpl, organizationId: f.org1, dueOn: dayIso(9) }))
        .body as AuditAssignmentView;
      // срок прошёл (API не допускает прошедший срок — сдвигаем в БД; триггер защищает от правок срока, поэтому отключаем его на время теста)
      await t.prisma.$executeRawUnsafe(
        'ALTER TABLE checklist_assignments DISABLE TRIGGER checklist_assignments_guard',
      );
      await t.prisma.$executeRawUnsafe(
        `UPDATE checklist_assignments SET due_on = DATE '${dayIso(-3)}' WHERE id = '${a.id}'`,
      );
      await t.prisma.$executeRawUnsafe(
        'ALTER TABLE checklist_assignments ENABLE TRIGGER checklist_assignments_guard',
      );
      const all = await list('hq');
      expect(all.body.overdueTotal).toBe(1);
      expect(all.body.items.find((x) => x.id === a.id)).toMatchObject({
        status: 'PENDING',
        overdue: true,
      });
      expect((await list('hq', '?overdue=true')).body.items.map((x) => x.id)).toEqual([a.id]);
      expect((await list('hq', `?branchId=${f.br1}`)).body.items.map((x) => x.id)).toEqual([a.id]);

      const run = await startedAudit(tpl);
      await answer(run, 'Чистота', 'PASS');
      await answer(run, 'Оборудование', 'PASS');
      await as('hq', 'post', `/audits/${run.id}/complete`).send({}).expect(200);
      const after = await list('hq');
      const ra = after.body.items.find((x) => x.id === a.id)!;
      expect(ra).toMatchObject({ status: 'COMPLETED', overdue: false, completedRunId: run.id });
      // назначение на всю организацию тоже закрыто аудитом её филиала
      expect(after.body.items.find((x) => x.id === b.id)?.status).toBe('COMPLETED');
      expect(after.body.overdueTotal).toBe(0);
      await expect(
        t.prisma.$executeRawUnsafe(
          `UPDATE checklist_assignments SET due_on = NULL WHERE id = '${b.id}'`,
        ),
      ).rejects.toThrow();
    });
  });

  // ----------------------------------------------------------------------------------- B9

  describe('B9: методика аудит-рейтинга', () => {
    const params = {
      scale: '100',
      defaultItemWeight: '1',
      decimals: 1,
      criticalCap: { maxValue: '20' },
    };
    const thresholds = [
      { min: '0', label: 'Низкий' },
      { min: '60', label: 'Высокий' },
    ];
    const create = (who: string, extra: Record<string, unknown> = {}) =>
      as(who, 'post', '/audits/rating-methodologies').send({
        name: 'Методика заказчика (тест)',
        formula: 'WEIGHTED_PASS_SHARE',
        params,
        thresholds,
        ...extra,
      });
    const summary = async () =>
      (await as('hq', 'get', '/audits/summary').expect(200)).body as {
        rating: { status: string; value: string | null };
        methodology: { status: string; version: number | null };
        byBranch: Array<{
          branchId: string;
          lastAudit: null | {
            itemsTotal: number;
            itemsPassed: number;
            itemsFailed: number;
            findingsTotal: number;
            rating: {
              status: string;
              value: string | null;
              level?: string;
              capped?: boolean;
              methodologyVersion?: number;
            };
          };
        }>;
      };

    it('без утверждённой методики — METHODOLOGY_PENDING и только факты (пункты и нарушения)', async () => {
      const { run } = await auditWithFindings();
      await as('hq', 'post', `/audits/${run.id}/complete`).send({}).expect(200);
      const s = await summary();
      expect(s.rating).toMatchObject({ status: 'METHODOLOGY_PENDING', value: null });
      expect(s.methodology).toEqual({ status: 'PENDING', version: null });
      const b = s.byBranch.find((x) => x.branchId === f.br1)!;
      expect(b.lastAudit).toMatchObject({
        itemsTotal: 2,
        itemsPassed: 1,
        itemsFailed: 1,
        findingsTotal: 2,
      });
      expect(b.lastAudit?.rating).toMatchObject({ status: 'METHODOLOGY_PENDING', value: null });
      const detail = (await as('hq', 'get', `/audits/${run.id}`).expect(200)).body;
      expect(detail.facts.rating).toMatchObject({ status: 'METHODOLOGY_PENDING', value: null });
      // созданная, но неутверждённая методика рейтинг не включает
      await create('hq').expect(201);
      expect((await summary()).rating.status).toBe('METHODOLOGY_PENDING');
    });

    it('утверждённая методика: взвешенная доля, ограничение критическим нарушением, уровень; версии неизменяемы', async () => {
      const m = (await create('hq').expect(201)).body as AuditMethodologyView;
      expect(m).toMatchObject({ version: 1, isApproved: false });
      const approved = (
        await as('hq2', 'post', `/audits/rating-methodologies/${m.id}/approve`).expect(200)
      ).body as AuditMethodologyView;
      expect(approved).toMatchObject({ isApproved: true, approvedByName: expect.any(String) });
      expect((await as('hq2', 'post', `/audits/rating-methodologies/${m.id}/approve`)).status).toBe(
        409,
      );
      const { run } = await auditWithFindings();
      await as('hq', 'post', `/audits/${run.id}/complete`).send({}).expect(200);

      // Чистота PASS (вес по умолчанию 1), Оборудование FAIL (вес 2): 1/3×100 = 33.3; критическое нарушение → потолок 20.0
      const detail = (await as('hq', 'get', `/audits/${run.id}`).expect(200)).body;
      expect(detail.facts.rating).toMatchObject({
        status: 'CALCULATED',
        value: '20.0',
        capped: true,
        level: 'Низкий',
        methodologyVersion: 1,
      });
      const s = await summary();
      expect(s.methodology).toEqual({ status: 'APPROVED', version: 1 });
      expect(s.byBranch.find((x) => x.branchId === f.br1)?.lastAudit?.rating).toMatchObject({
        status: 'CALCULATED',
        value: '20.0',
      });
      // франчайзи видит рейтинг своего филиала (читает audits.read), чужой — нет
      const own = (await as('fr1', 'get', '/audits/summary').expect(200)).body as typeof s;
      expect(own.byBranch).toHaveLength(1);
      expect(
        ((await as('fr2', 'get', '/audits/summary').expect(200)).body as typeof s).byBranch,
      ).toHaveLength(0);

      // v2 без потолка; действует утверждённая версия с наибольшим номером, но завершённый аудит остаётся по v1
      const v2 = (await create('hq', { params: { ...params, criticalCap: null } }).expect(201))
        .body as AuditMethodologyView;
      expect(v2.version).toBe(2);
      expect((await summary()).methodology.version).toBe(1);
      await as('hq2', 'post', `/audits/rating-methodologies/${v2.id}/approve`).expect(200);
      expect((await summary()).methodology.version).toBe(2);
      const d2 = (await as('hq', 'get', `/audits/${run.id}`).expect(200)).body;
      expect(d2.facts.rating).toMatchObject({
        status: 'CALCULATED',
        value: '20.0',
        capped: true,
        methodologyVersion: 1,
      });
      // новый аудит, завершённый после утверждения v2, считается по v2
      const second = await auditWithFindings();
      await as('hq', 'post', `/audits/${second.run.id}/complete`).send({}).expect(200);
      const d3 = (await as('hq', 'get', `/audits/${second.run.id}`).expect(200)).body;
      expect(d3.facts.rating).toMatchObject({
        status: 'CALCULATED',
        value: '33.3',
        capped: false,
        methodologyVersion: 2,
      });

      await expect(
        t.prisma.$executeRawUnsafe(
          `UPDATE audit_rating_methodologies SET params = '{}' WHERE id = '${m.id}'`,
        ),
      ).rejects.toThrow();
      await expect(
        t.prisma.$executeRawUnsafe(`DELETE FROM audit_rating_methodologies WHERE id = '${m.id}'`),
      ).rejects.toThrow();
      const actions = (
        await t.prisma.auditLog.findMany({
          where: { action: { startsWith: 'audits.methodology' } },
        })
      ).map((a) => a.action);
      expect(actions.filter((a) => a === 'audits.methodology_approved')).toHaveLength(2);
    });

    it('нельзя утвердить собственную версию (409); аудит, завершённый до методики, остаётся PENDING', async () => {
      const { run } = await auditWithFindings();
      await as('hq', 'post', `/audits/${run.id}/complete`).send({}).expect(200);
      const m = (await create('hq').expect(201)).body as AuditMethodologyView;
      const own = await as('hq', 'post', `/audits/rating-methodologies/${m.id}/approve`);
      expect(own.status).toBe(409);
      expect(own.body.message ?? own.body.error?.message).toMatch(/собственную версию/);
      await as('hq2', 'post', `/audits/rating-methodologies/${m.id}/approve`).expect(200);
      // без авто-ретро: аудит завершён до утверждения методики
      const d = (await as('hq', 'get', `/audits/${run.id}`).expect(200)).body;
      expect(d.facts.rating).toMatchObject({ status: 'METHODOLOGY_PENDING', value: null });
      const row = await t.prisma.checklistRun.findUniqueOrThrow({ where: { id: run.id } });
      expect(row.methodologyId).toBeNull();
      expect(
        (await summary()).byBranch.find((x) => x.branchId === f.br1)?.lastAudit?.rating,
      ).toMatchObject({
        status: 'METHODOLOGY_PENDING',
      });
    });

    it('создание и утверждение — только «Сеть»; параметры валидируются; чтение — по audits.read', async () => {
      expect((await create('fr1')).status).toBe(403);
      expect((await create('mgr1')).status).toBe(403); // audits.manage в области организации — недостаточно
      expect((await create('hq', { params: { ...params, scale: '0' } })).status).toBe(400);
      expect((await create('hq', { params: { ...params, decimals: 9 } })).status).toBe(400);
      expect(
        (await create('hq', { params: { ...params, criticalCap: { maxValue: '150' } } })).status,
      ).toBe(400);
      expect(
        (
          await create('hq', {
            thresholds: [
              { min: '5', label: 'a' },
              { min: '5', label: 'b' },
            ],
          })
        ).status,
      ).toBe(400);
      expect((await create('hq', { formula: 'MAGIC' })).status).toBe(400);
      const m = (await create('hq').expect(201)).body as AuditMethodologyView;
      expect(
        (await as('mgr1', 'post', `/audits/rating-methodologies/${m.id}/approve`)).status,
      ).toBe(403);
      expect((await as('fr1', 'get', '/audits/rating-methodologies')).status).toBe(200);
      expect((await as('staff1', 'get', '/audits/rating-methodologies')).status).toBe(403);
    });
  });
});
