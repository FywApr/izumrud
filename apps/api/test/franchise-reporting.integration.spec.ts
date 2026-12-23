import { PERMISSIONS, type PermissionCode } from '@izumrud/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ReportingJobsService } from '../src/modules/franchise/reporting/reporting-jobs.service.js';
import { revisionDueAt } from '../src/modules/franchise/reporting/report-deadlines.js';
import { defaultWorkingDay } from '../src/modules/tasks/business-calendar.js';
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

/** Отчётность франчайзи, сроки, ограниченный режим, SLA ГО (ТЗ 2.5.12, 2.5.18; ADR-066/068). Реальная PostgreSQL *_test. */
const P = PERMISSIONS;
const api = '/api/v1';
const PDF = Buffer.from('%PDF-1.4\n% synthetic report\n1 0 obj<<>>endobj\n%%EOF\n');
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

const FR_USER: PermissionCode[] = [
  P.FRANCHISE_READ,
  P.FRANCHISE_PROFILE_MANAGE,
  P.FRANCHISE_REPORTS_READ,
  P.FRANCHISE_REPORTS_SUBMIT,
  P.BRANCHES_READ,
  P.BRANCHES_CREATE,
  P.CHILDREN_READ,
  P.CHILDREN_CREATE,
  P.PARENTS_READ,
  P.PARENTS_CREATE,
  P.FINANCE_READ,
  P.FINANCE_PAYMENTS_CREATE,
];
const HQ_REVIEWER: PermissionCode[] = [
  P.FRANCHISE_READ,
  P.FRANCHISE_REPORTS_READ,
  P.FRANCHISE_REPORTS_REVIEW,
];

describe('Отчётность франчайзи (integration, PostgreSQL)', () => {
  let t: TestApp;
  const storage = new FakeStorage();
  const tokens: Record<string, string> = {};
  const f: Record<string, string> = {};
  const http = () => request(t.app.getHttpServer());
  const as = (who: string, m: 'get' | 'post' | 'patch' | 'put' | 'delete', url: string) =>
    http()[m](`${api}${url}`).set('Authorization', `Bearer ${tokens[who]}`);
  let jobs: ReportingJobsService;
  const HOUR = 3_600_000;

  beforeAll(async () => {
    t = await createTestApp({ storage });
    jobs = t.app.get(ReportingJobsService);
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
    await seedCatalog(t.prisma, { administrator: FR_USER, network_manager: HQ_REVIEWER });
    f.orgHq = (await t.prisma.organization.create({ data: { name: 'ГО', type: 'OWN' } })).id;
    await addUser('hq', { role: 'system_admin' });
    await addUser('rev', { role: 'network_manager' });
    await addFranchise('1', '990101000001');
    await addFranchise('2', '990101000002');
    f.type = (
      await t.prisma.franchiseReportType.create({
        data: {
          name: 'Ежемесячный отчёт',
          periodicity: 'MONTHLY',
          dueDay: 5,
          mandatory: true,
          minFiles: 1,
          createdAt: new Date('2026-10-10T00:00:00Z'),
        },
      })
    ).id;
  });

  /** Отчёт организации со сроком относительно текущего момента (часы). */
  async function makeReport(k: string, dueInHours: number, over: Record<string, unknown> = {}) {
    const now = Date.now();
    const r = await t.prisma.franchiseReport.create({
      data: {
        organizationId: f[`org${k}`]!,
        typeId: f.type!,
        periodStart: new Date(
          `2026-${String(11 + Math.floor(Math.random() * 1)).padStart(2, '0')}-01T00:00:00Z`,
        ),
        periodEnd: new Date('2026-11-30T00:00:00Z'),
        responsibleUserId: f[`userfr${k}`]!,
        mandatory: true,
        minFiles: 1,
        dueAt: new Date(now + dueInHours * HOUR),
        deadlineSetAt: new Date(now - 10 * 24 * HOUR),
        ...over,
      },
    });
    return r.id;
  }
  const upload = (who: string, id: string) =>
    http()
      .post(`${api}/franchise/reports/${id}/files`)
      .set('Authorization', `Bearer ${tokens[who]}`)
      .attach('file', PDF, { filename: 'report.pdf', contentType: 'application/pdf' });
  const branchBody = (k: string) => ({
    name: `Новый ${Math.random().toString(16).slice(2, 6)}`,
    organizationId: f[`org${k}`],
    type: 'FRANCHISE',
    city: 'Астана',
  });

  describe('сроки и генерация', () => {
    it('5-е число; выходной → следующий рабочий; календарь организации; повтор идемпотентен', async () => {
      const now = new Date('2027-01-02T05:00:00Z');
      expect(await jobs.generateInstances(now)).toBe(4); // 2 франчайзи × (ноябрь, декабрь)
      expect(await jobs.generateInstances(now)).toBe(0);
      const rows = await t.prisma.franchiseReport.findMany({
        where: { organizationId: f.org1! },
        orderBy: { periodStart: 'asc' },
      });
      expect(rows.map((r) => r.dueAt.toISOString())).toEqual([
        '2026-12-07T19:00:00.000Z', // 5.12.2026 — суббота
        '2027-01-05T19:00:00.000Z',
      ]);
      expect(rows[0]!.responsibleUserId).toBe(f.userfr1);
    });

    it('использует существующий календарь организации (праздник переносит срок)', async () => {
      await t.prisma.workCalendarDay.create({
        data: {
          organizationId: f.org2!,
          date: new Date('2027-01-05T00:00:00Z'),
          isWorkingDay: false,
        },
      });
      await jobs.generateInstances(new Date('2027-01-02T05:00:00Z'));
      const dec = await t.prisma.franchiseReport.findFirstOrThrow({
        where: { organizationId: f.org2!, periodStart: new Date('2026-12-01T00:00:00Z') },
      });
      expect(dec.dueAt.toISOString()).toBe('2027-01-06T19:00:00.000Z');
    });
  });

  describe('напоминания', () => {
    it('за 3 и за 1 день — ровно по одному, в том числе при параллельном запуске', async () => {
      await jobs.generateInstances(new Date('2027-01-02T05:00:00Z'));
      const count = () =>
        t.prisma.notification.count({
          where: { kind: 'franchise_report_reminder', recipientUserId: f.userfr1! },
        });
      const d3 = new Date('2027-01-02T20:00:00Z');
      await Promise.all([jobs.sendReminders(d3), jobs.sendReminders(d3)]);
      await jobs.sendReminders(d3);
      expect(await count()).toBe(1);
      const d1 = new Date('2027-01-04T20:00:00Z');
      await Promise.all([jobs.sendReminders(d1), jobs.sendReminders(d1)]);
      await jobs.sendReminders(d1);
      expect(await count()).toBe(2);
      const events = await t.prisma.franchiseReportEvent.findMany({
        where: { kind: 'REMINDER', report: { organizationId: f.org1! } },
      });
      expect(events).toHaveLength(2 * 1);
      // после срока напоминаний нет
      await jobs.sendReminders(new Date('2027-01-05T20:00:00Z'));
      expect(await count()).toBe(2);
    });
  });

  describe('ограниченный режим', () => {
    it('просрочка → режим; филиал блокируется (409), учёт и оплаты работают; чужой франчайзи не затронут', async () => {
      const id = await makeReport('1', -2);
      const view = (
        await as('fr1', 'get', `/franchise/organizations/${f.org1}/restriction`).expect(200)
      ).body;
      expect(view.restricted).toBe(true);
      expect(view.overdueReports[0].id).toBe(id);
      const rep = (await as('fr1', 'get', `/franchise/reports/${id}`).expect(200)).body;
      expect(rep).toMatchObject({ status: 'DRAFT', overdue: true });

      await jobs.syncRestrictions(new Date());
      await jobs.syncRestrictions(new Date());
      const journal = await t.prisma.franchiseRestrictionEvent.findMany({
        where: { organizationId: f.org1!, kind: 'ENABLED' },
      });
      expect(journal).toHaveLength(1);

      const blocked = await as('fr1', 'post', '/branches').send(branchBody('1'));
      expect(blocked.status).toBe(409);
      expect(blocked.body.code).toBe('FRANCHISE_RESTRICTED');
      expect((await as('hq', 'post', '/branches').send(branchBody('1'))).status).toBe(409);

      // повседневная работа разрешена
      const child = await as('fr1', 'post', '/children').send({
        lastName: 'Тестов',
        firstName: 'Тест',
        birthDate: '2018-04-10',
        status: 'TRIAL',
        branchId: f.br1,
        newParent: {
          parent: { lastName: 'Тестова', firstName: 'Мама', phone: '+7 700 200 1234' },
          relationshipType: 'MOTHER',
        },
      });
      expect(child.status).toBe(201);
      const method = await t.prisma.paymentMethod.create({
        data: { organizationId: f.org1!, name: 'Наличные' },
      });
      let pay = as('fr1', 'post', '/finance/payments');
      for (const [k, v] of Object.entries({
        childId: child.body.id,
        amount: '1000.00',
        methodId: method.id,
        paidOn: new Date().toISOString().slice(0, 10),
        requestKey: `pay-${Date.now()}`,
      }))
        pay = pay.field(k, v);
      expect((await pay).status).toBe(201);
      expect(
        (await as('fr1', 'post', `/franchise/reports/${id}/comments`).send({ comment: 'Готовим' }))
          .status,
      ).toBe(200);

      // другой франчайзи
      const other = await as('fr2', 'post', '/branches').send(branchBody('2'));
      expect([other.status, other.body.code]).toEqual([201, undefined]);
    });

    it('необязательный просроченный отчёт режим не включает', async () => {
      await makeReport('1', -2, { mandatory: false });
      expect(
        (await as('fr1', 'get', `/franchise/organizations/${f.org1}/restriction`).expect(200)).body
          .restricted,
      ).toBe(false);
    });

    it('сдача комплектного отчёта снимает режим автоматически; без файлов — 400', async () => {
      const id = await makeReport('1', -2);
      await jobs.syncRestrictions(new Date());
      expect((await as('fr1', 'post', `/franchise/reports/${id}/submit`)).status).toBe(400);
      expect((await upload('fr1', id)).status).toBe(201);
      const sub = await as('fr1', 'post', `/franchise/reports/${id}/submit`).expect(200);
      expect(sub.body).toMatchObject({ status: 'SUBMITTED', overdue: false });
      expect(sub.body.reviewDueAt).toBeTruthy();
      expect(
        (await as('fr1', 'get', `/franchise/organizations/${f.org1}/restriction`)).body.restricted,
      ).toBe(false);
      expect(
        await t.prisma.franchiseRestrictionEvent.count({
          where: { organizationId: f.org1!, kind: 'DISABLED' },
        }),
      ).toBe(1);
      expect((await as('fr1', 'post', '/branches').send(branchBody('1'))).status).toBe(201);
      // повторная отправка — 409; файлы после отправки менять нельзя
      expect((await as('fr1', 'post', `/franchise/reports/${id}/submit`)).status).toBe(409);
      expect((await upload('fr1', id)).status).toBe(409);
    });

    it('доработка: срок = 2 рабочих дня; повторная просрочка снова включает режим', async () => {
      const id = await makeReport('1', 48);
      await upload('fr1', id).expect(201);
      await as('fr1', 'post', `/franchise/reports/${id}/submit`).expect(200);
      await as('rev', 'post', `/franchise/reports/${id}/start-review`).expect(200);
      expect((await as('rev', 'post', `/franchise/reports/${id}/return`).send({})).status).toBe(
        400,
      );
      const ret = await as('rev', 'post', `/franchise/reports/${id}/return`)
        .send({ comment: 'Нет приложения 2' })
        .expect(200);
      expect(ret.body.status).toBe('NEEDS_REVISION');
      const row = await t.prisma.franchiseReport.findUniqueOrThrow({ where: { id } });
      expect(row.dueAt.toISOString()).toBe(
        revisionDueAt(row.returnedAt!, 2, defaultWorkingDay(new Map())).toISOString(),
      );
      expect(ret.body.overdue).toBe(false);
      // срок доработки истёк
      await t.prisma.franchiseReport.update({
        where: { id },
        data: { dueAt: new Date(Date.now() - HOUR) },
      });
      expect(
        (await as('fr1', 'get', `/franchise/organizations/${f.org1}/restriction`)).body.restricted,
      ).toBe(true);
      expect((await as('fr1', 'post', '/branches').send(branchBody('1'))).status).toBe(409);
      // повторная отправка снимает
      await as('fr1', 'post', `/franchise/reports/${id}/submit`).expect(200);
      expect(
        (await as('fr1', 'get', `/franchise/organizations/${f.org1}/restriction`)).body.restricted,
      ).toBe(false);
      const kinds = (await as('fr1', 'get', `/franchise/reports/${id}`)).body.history.map(
        (e: { kind: string }) => e.kind,
      );
      expect(kinds).toEqual(
        expect.arrayContaining(['SUBMITTED', 'REVIEW_STARTED', 'RETURNED', 'RESUBMITTED']),
      );
      await expect(
        t.prisma.$executeRawUnsafe(`UPDATE franchise_report_events SET comment = 'x'`),
      ).rejects.toThrow();
    });

    it('ручное снятие: причина и срок, права, истечение, отзыв, аудит', async () => {
      await makeReport('1', -2);
      const url = `/franchise/organizations/${f.org1}/restriction/overrides`;
      const until = new Date(Date.now() + 3_600_000).toISOString();
      expect((await as('fr1', 'post', url).send({ reason: 'x', validUntil: until })).status).toBe(
        403,
      );
      expect((await as('rev', 'post', url).send({ reason: 'x', validUntil: until })).status).toBe(
        403,
      );
      expect((await as('hq', 'post', url).send({ validUntil: until })).status).toBe(400);
      expect((await as('hq', 'post', url).send({ reason: 'x' })).status).toBe(400);
      expect(
        (
          await as('hq', 'post', url).send({
            reason: 'x',
            validUntil: new Date(Date.now() - 1000).toISOString(),
          })
        ).status,
      ).toBe(400);
      const ok = await as('hq', 'post', url)
        .send({ reason: 'Сбой интернета', validUntil: until })
        .expect(201);
      expect(ok.body.active).toBe(true);
      expect((await as('hq', 'post', url).send({ reason: 'ещё', validUntil: until })).status).toBe(
        409,
      );
      expect(
        (await as('fr1', 'get', `/franchise/organizations/${f.org1}/restriction`)).body.restricted,
      ).toBe(false);
      expect((await as('fr1', 'post', '/branches').send(branchBody('1'))).status).toBe(201);
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'franchise.restriction.override_granted' },
        }),
      ).toBe(1);
      await as('hq', 'post', `${url}/${ok.body.id}/revoke`)
        .send({ reason: 'Передумали' })
        .expect(200);
      expect(
        (await as('fr1', 'get', `/franchise/organizations/${f.org1}/restriction`)).body.restricted,
      ).toBe(true);
      // короткое снятие истекает само
      const short = await as('hq', 'post', url)
        .send({ reason: 'Короткое', validUntil: new Date(Date.now() + 1500).toISOString() })
        .expect(201);
      expect(short.body.active).toBe(true);
      await new Promise((r) => setTimeout(r, 1800));
      expect(
        (await as('fr1', 'get', `/franchise/organizations/${f.org1}/restriction`)).body.restricted,
      ).toBe(true);
    });

    it('снятие без действующего ограничения — 409', async () => {
      const url = `/franchise/organizations/${f.org1}/restriction/overrides`;
      expect(
        (
          await as('hq', 'post', url).send({
            reason: 'x',
            validUntil: new Date(Date.now() + HOUR).toISOString(),
          })
        ).status,
      ).toBe(409);
    });
  });

  describe('проверка отчёта и SLA головного офиса', () => {
    async function submitted(k = '1') {
      const id = await makeReport(k, 48);
      await upload(`fr${k}`, id).expect(201);
      await as(`fr${k}`, 'post', `/franchise/reports/${id}/submit`).expect(200);
      return id;
    }

    it('франчайзи не принимает свой отчёт; принять без проверки нельзя; молчание ≠ одобрение', async () => {
      const id = await submitted();
      for (const act of ['start-review', 'accept']) {
        expect((await as('fr1', 'post', `/franchise/reports/${id}/${act}`).send({})).status).toBe(
          403,
        );
      }
      expect(
        (await as('fr1', 'post', `/franchise/reports/${id}/return`).send({ comment: 'x' })).status,
      ).toBe(403);
      expect((await as('rev', 'post', `/franchise/reports/${id}/accept`).send({})).status).toBe(
        409,
      );
      await as('rev', 'post', `/franchise/reports/${id}/start-review`).expect(200);
      expect((await as('rev', 'post', `/franchise/reports/${id}/accept`).send({})).status).toBe(
        200,
      );
      expect((await as('fr1', 'get', `/franchise/reports/${id}`)).body.status).toBe('ACCEPTED');
      expect((await upload('fr1', id)).status).toBe(409);
    });

    it('просрочка ответа ГО → уведомление; +1 р.д. → эскалация; статус не меняется, франчайзи не ограничен', async () => {
      const id = await submitted();
      await t.prisma.franchiseReport.update({
        where: { id },
        data: {
          reviewDueAt: new Date(Date.now() - 3 * HOUR),
          hqEscalationDueAt: new Date(Date.now() + 24 * HOUR),
        },
      });
      const now = new Date();
      await Promise.all([jobs.runHqSla(now), jobs.runHqSla(now)]);
      await jobs.runHqSla(now);
      const sla = await t.prisma.notification.findMany({
        where: { kind: 'franchise_report_hq_overdue' },
      });
      expect(sla.map((n) => n.recipientUserId).sort()).toEqual([f.userhq, f.userrev].sort());
      expect(
        await t.prisma.franchiseReportEvent.count({
          where: { reportId: id, kind: 'HQ_SLA_OVERDUE' },
        }),
      ).toBe(1);
      expect(
        await t.prisma.notification.count({ where: { kind: 'franchise_report_hq_escalated' } }),
      ).toBe(0);
      const v = (await as('fr1', 'get', `/franchise/reports/${id}`)).body;
      expect(v).toMatchObject({ status: 'SUBMITTED', hqOverdue: true, overdue: false });
      expect(
        (await as('fr1', 'get', `/franchise/organizations/${f.org1}/restriction`)).body.restricted,
      ).toBe(false);

      // эскалация: получатель не настроен → фиксируется один раз, уведомление не имитируется
      await t.prisma.franchiseReport.update({
        where: { id },
        data: { hqEscalationDueAt: new Date(Date.now() - HOUR) },
      });
      await jobs.runHqSla(new Date());
      await jobs.runHqSla(new Date());
      expect(
        await t.prisma.franchiseReportEvent.count({
          where: { reportId: id, kind: 'HQ_ESCALATION_NO_TARGET' },
        }),
      ).toBe(1);
      expect(
        await t.prisma.notification.count({ where: { kind: 'franchise_report_hq_escalated' } }),
      ).toBe(0);

      // настроили получателя эскалации (только администратор системы)
      expect(
        (
          await as('rev', 'put', '/franchise/report-settings').send({
            hqEscalationUserId: f.userrev,
          })
        ).status,
      ).toBe(403);
      await as('hq', 'put', '/franchise/report-settings')
        .send({ hqEscalationUserId: f.userrev })
        .expect(200);
      await Promise.all([jobs.runHqSla(new Date()), jobs.runHqSla(new Date())]);
      expect(
        await t.prisma.notification.count({
          where: { kind: 'franchise_report_hq_escalated', recipientUserId: f.userrev! },
        }),
      ).toBe(1);
      expect((await t.prisma.franchiseReport.findUniqueOrThrow({ where: { id } })).status).toBe(
        'SUBMITTED',
      );
    });
  });

  describe('типы, настройки, изоляция', () => {
    it('типы и ручное создание: права и валидация', async () => {
      const body = { name: 'Разовый аудит', periodicity: 'ONE_TIME' };
      expect((await as('fr1', 'post', '/franchise/report-types').send(body)).status).toBe(403);
      expect((await as('rev', 'post', '/franchise/report-types').send(body)).status).toBe(403);
      expect(
        (await as('hq', 'post', '/franchise/report-types').send({ ...body, dueDay: 5 })).status,
      ).toBe(400);
      const type = (await as('hq', 'post', '/franchise/report-types').send(body).expect(201)).body;
      expect((await as('hq', 'post', '/franchise/report-types').send(body)).status).toBe(409);
      const mk = (b: object) =>
        as('hq', 'post', '/franchise/reports').send({
          organizationId: f.org1,
          typeId: type.id,
          periodStart: '2027-03-01',
          ...b,
        });
      expect((await mk({})).status).toBe(400);
      const created = await mk({ dueDate: '2027-12-30' });
      expect(created.status).toBe(201);
      expect((await mk({ dueDate: '2027-12-30' })).status).toBe(409);
      expect(
        (
          await as('fr1', 'post', '/franchise/reports').send({
            organizationId: f.org1,
            typeId: type.id,
            periodStart: '2027-04-01',
            dueDate: '2027-12-30',
          })
        ).status,
      ).toBe(403);
      const m = await as('hq', 'post', '/franchise/reports').send({
        organizationId: f.org1,
        typeId: f.type,
        periodStart: '2027-03-15',
      });
      expect(m.status).toBe(400);
    });

    it('настройки: значения по умолчанию из ТЗ и валидация', async () => {
      const s = (await as('hq', 'get', '/franchise/report-settings').expect(200)).body;
      expect(s).toMatchObject({
        defaultMonthlyDueDay: 5,
        revisionWorkingDays: 2,
        hqAnswerWorkingDays: 2,
        hqEscalationWorkingDays: 1,
        reminderDaysBefore: [3, 1],
      });
      expect(
        (await as('hq', 'put', '/franchise/report-settings').send({ defaultMonthlyDueDay: 40 }))
          .status,
      ).toBe(400);
      expect(
        (await as('hq', 'put', '/franchise/report-settings').send({ reminderDaysBefore: [] }))
          .status,
      ).toBe(400);
    });

    it('изоляция организаций: списки, карточка, файлы, режим', async () => {
      const id1 = await makeReport('1', 48);
      await makeReport('2', 48, { periodStart: new Date('2026-10-01T00:00:00Z') });
      const mine = (await as('fr1', 'get', '/franchise/reports').expect(200)).body;
      expect(mine.items.every((r: { organizationId: string }) => r.organizationId === f.org1)).toBe(
        true,
      );
      expect((await as('hq', 'get', '/franchise/reports').expect(200)).body.meta.total).toBe(2);
      const file = (await upload('fr1', id1).expect(201)).body;
      for (const url of [
        `/franchise/reports/${id1}`,
        `/franchise/reports/${id1}/files/${file.id}/download`,
        `/franchise/organizations/${f.org1}/restriction`,
      ])
        expect((await as('fr2', 'get', url)).status).toBe(404);
      expect((await upload('fr2', id1)).status).toBe(404);
      expect((await as('fr2', 'post', `/franchise/reports/${id1}/submit`)).status).toBe(404);
      expect(
        (await as('fr2', 'post', `/franchise/reports/${id1}/comments`).send({ comment: 'x' }))
          .status,
      ).toBe(404);
      expect((await as('fr2', 'delete', `/franchise/reports/${id1}/files/${file.id}`)).status).toBe(
        404,
      );
      const dl = await as(
        'fr1',
        'get',
        `/franchise/reports/${id1}/files/${file.id}/download`,
      ).expect(200);
      expect(dl.headers['cache-control']).toContain('no-store');
      // файл принадлежит организации франчайзи
      expect(
        (await t.prisma.storedFile.findUniqueOrThrow({ where: { id: file.id } })).organizationId,
      ).toBe(f.org1);
      // на уровне БД файл чужой организации к отчёту не привязать
      const foreign = await t.prisma.storedFile.create({
        data: {
          organizationId: f.org2!,
          storageKey: 'k/x',
          originalName: 'a.pdf',
          contentType: 'application/pdf',
          sizeBytes: 1,
          checksumSha256: 'a'.repeat(64),
          category: 'x',
        },
      });
      await expect(
        t.prisma.franchiseReportFile.create({ data: { reportId: id1, fileId: foreign.id } }),
      ).rejects.toThrow();
    });
  });

  describe('профиль франчайзи: пробелы контракта', () => {
    it('логотип (приватно), часы работы, кандидаты и смена ответственного, changedByName, networkPermissions', async () => {
      await as('fr1', 'post', `/franchise/organizations/${f.org1}/logo`)
        .attach('file', PNG, { filename: 'l.png', contentType: 'image/png' })
        .expect(200);
      const prof = (await as('fr1', 'get', `/franchise/organizations/${f.org1}`).expect(200)).body;
      expect(prof.hasLogo).toBe(true);
      const logo = await as('fr1', 'get', `/franchise/organizations/${f.org1}/logo`).expect(200);
      expect(logo.headers['content-type']).toContain('image/');
      expect((await as('fr2', 'get', `/franchise/organizations/${f.org1}/logo`)).status).toBe(404);
      expect(
        (
          await as('fr2', 'post', `/franchise/organizations/${f.org1}/logo`).attach('file', PNG, {
            filename: 'l.png',
            contentType: 'image/png',
          })
        ).status,
      ).toBe(404);
      expect(
        (
          await as('fr1', 'post', `/franchise/organizations/${f.org1}/logo`).attach('file', PDF, {
            filename: 'l.pdf',
            contentType: 'application/pdf',
          })
        ).status,
      ).toBe(415);
      // замена удаляет прежний объект
      const before = storage.objects.size;
      await as('fr1', 'post', `/franchise/organizations/${f.org1}/logo`)
        .attach('file', PNG, { filename: 'l2.png', contentType: 'image/png' })
        .expect(200);
      expect(storage.objects.size).toBe(before);

      const upd = await as('fr1', 'patch', `/franchise/organizations/${f.org1}`)
        .send({ workingHours: 'Пн–Пт 09:00–18:00' })
        .expect(200);
      expect(upd.body.workingHours).toBe('Пн–Пт 09:00–18:00');

      await addUser('fr1b', {
        role: 'administrator',
        scopeType: 'ORGANIZATION',
        organizationId: f.org1!,
      });
      const cands = (
        await as('fr1', 'get', `/franchise/organizations/${f.org1}/responsible-candidates`).expect(
          200,
        )
      ).body;
      expect(cands.map((c: { userId: string }) => c.userId)).toContain(f.userfr1b);
      expect(cands.map((c: { userId: string }) => c.userId)).not.toContain(f.userfr2);
      await as('fr1', 'patch', `/franchise/organizations/${f.org1}`)
        .send({ responsibleAdminUserId: f.userfr1b })
        .expect(200);
      expect(
        (
          await as('fr1', 'patch', `/franchise/organizations/${f.org1}`).send({
            responsibleAdminUserId: f.userfr2,
          })
        ).status,
      ).toBe(400);
      expect(
        (await as('fr2', 'get', `/franchise/organizations/${f.org1}/responsible-candidates`))
          .status,
      ).toBe(404);

      await as('hq', 'post', `/franchise/organizations/${f.org1}/status`)
        .send({ status: 'SUSPENDED', reason: 'Проверка' })
        .expect(200);
      const hist = (
        await as('hq', 'get', `/franchise/organizations/${f.org1}/status-history`).expect(200)
      ).body;
      expect(hist[0].changedByName).toBe('Тестовый Пользователь');

      const meHq = (await as('hq', 'get', '/auth/me').expect(200)).body;
      const meFr = (await as('fr1', 'get', '/auth/me').expect(200)).body;
      expect(meHq.networkPermissions).toContain(P.FRANCHISE_REPORTS_REVIEW);
      expect(meFr.networkPermissions).toEqual([]);
    });
  });

  describe('базовый отчёт «Отчётность франчайзи»', () => {
    it('в реестре, запускается, соблюдает область', async () => {
      await makeReport('1', 48);
      const list = (await as('hq', 'get', '/reports/base').expect(200)).body as {
        key: string;
        source: string;
      }[];
      expect(list.find((r) => r.key === 'franchise-reporting')?.source).toBe('service');
      const run = await as('hq', 'post', '/reports/base/franchise-reporting/run')
        .send({ organizationId: f.org1, from: '2026-01-01', to: '2026-12-31' })
        .expect(200);
      expect(run.body.rows).toHaveLength(1);
      expect(
        (
          await as('fr2', 'post', '/reports/base/franchise-reporting/run').send({
            organizationId: f.org1,
          })
        ).status,
      ).not.toBe(200);
    });
  });
});
