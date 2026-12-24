import { PERMISSIONS, type PermissionCode } from '@izumrud/shared';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MedicalService } from '../src/modules/children-parents/medical/medical.service.js';
import { todayIso } from '../src/modules/children-parents/shared/normalize.js';
import { addDays } from '../src/modules/enrollments-services/domain/enrollment-rules.js';
import { TasksService } from '../src/modules/tasks/tasks.service.js';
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
import { giveIin } from './support/iin.js';

const P = PERMISSIONS;
const BASE: PermissionCode[] = [
  P.CHILDREN_READ,
  P.CHILDREN_CREATE,
  P.CHILDREN_UPDATE,
  P.CHILDREN_HISTORY_READ,
  P.PARENTS_READ,
  P.PARENTS_CREATE,
  P.DOCUMENTS_READ,
  P.DOCUMENTS_UPLOAD,
  P.TASKS_READ,
  P.TASKS_CREATE,
  P.CLIENT_WORK_MANAGE,
  P.CHILDREN_RESPONSIBLE_ASSIGN,
  P.DOCUMENTS_GENERATE,
  P.SERVICES_READ,
  P.SERVICES_ENROLL,
];
const PDF = Buffer.from('%PDF-1.4\n% synthetic signed document\n1 0 obj<<>>endobj\n%%EOF\n');

describe('Доработка «Дети и родители» (ТЗ 2.1.28–2.1.30, 2.4.2, раздел 3) — integration', () => {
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
  let f: { orgA: string; branchA1: string; branchA2: string; branchB1: string };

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
      branch_manager: BASE,
      administrator: [...BASE, P.DOCUMENTS_MEDICAL_READ, P.MEDICAL_MANAGE],
      network_manager: [P.CHILDREN_READ, P.TASKS_READ, P.TASKS_PROCESS, P.TASKS_APPROVE],
      coach: [P.CHILDREN_READ],
    });
    const orgA = await t.prisma.organization.create({
      data: { name: 'Организация A', type: 'OWN' },
    });
    const orgB = await createFranchiseOrganization(t.prisma, {
      data: { name: 'Франчайзи B', type: 'FRANCHISE' },
    });
    const a1 = await t.prisma.branch.create({
      data: { organizationId: orgA.id, name: 'Филиал A1', address: 'г. Алматы, ул. Тестовая, 1' },
    });
    const a2 = await t.prisma.branch.create({
      data: { organizationId: orgA.id, name: 'Филиал A2' },
    });
    const b1 = await t.prisma.branch.create({
      data: { organizationId: orgB.id, name: 'Филиал B1' },
    });
    f = { orgA: orgA.id, branchA1: a1.id, branchA2: a2.id, branchB1: b1.id };
    const users = [
      { key: 'admin', role: 'system_admin' as const },
      { key: 'a1', role: 'branch_manager' as const, branchId: a1.id },
      { key: 'adm', role: 'administrator' as const, branchId: a1.id },
      { key: 'acc', role: 'network_manager' as const, org: true },
      { key: 'coach', role: 'coach' as const, branchId: a1.id },
      { key: 'b1', role: 'branch_manager' as const, branchId: b1.id, orgB: true },
    ];
    for (const u of users) {
      const row = await createUser(t.prisma, {
        email: `${u.key}@example.test`,
        fullName: `Сотрудник ${u.key}`,
        role: u.role,
        ...(u.branchId
          ? {
              scopeType: 'BRANCH' as const,
              organizationId: u.orgB ? orgB.id : orgA.id,
              branchId: u.branchId,
            }
          : u.org
            ? { scopeType: 'ORGANIZATION' as const, organizationId: orgA.id }
            : {}),
      });
      ids[u.key] = row.id;
      tokens[u.key] = (await login(t.app, `${u.key}@example.test`)).accessToken;
    }
  });

  async function createChild(lastName = 'Тестова') {
    const created = await ok<{ id: string; parents: { parentId: string }[] }>(
      as('adm')
        .post('/api/v1/children')
        .send({
          lastName,
          firstName: 'Алина',
          birthDate: '2018-04-10',
          status: 'TRIAL',
          branchId: f.branchA1,
          newParent: {
            parent: {
              lastName,
              firstName: 'Мама',
              phone: `+7 700 000 ${String(Math.floor(Math.random() * 9000) + 1000)}`,
            },
            relationshipType: 'MOTHER',
          },
        }),
      201,
    );
    await giveIin(t, created.id);
    return created;
  }

  async function uploadDoc(
    childId: string,
    fields: Record<string, string>,
    who = 'adm',
    file = PDF,
  ) {
    let req = as(who).post(`/api/v1/children/${childId}/documents`);
    for (const [k, v] of Object.entries(fields)) req = req.field(k, v);
    return req.attach('file', file, { filename: 'doc.pdf', contentType: 'application/pdf' });
  }

  // 1, 2, 3, 7, 8
  it('медицинская справка: загрузка, проверка, статусы «Истекает»/«Нет допуска», права', async () => {
    const child = await createChild();
    const doc = await ok<{ id: string; verificationStatus: string }>(
      uploadDoc(child.id, {
        documentType: 'MEDICAL_CERTIFICATE',
        issuedAt: today,
        validFrom: today,
        expiresAt: addDays(today, 10),
        comment: 'Педиатр',
      }),
      201,
    );
    expect(doc.verificationStatus).toBe('PENDING');
    // Без права medical.manage проверку не выполнить.
    expect(
      (
        await as('a1')
          .post(`/api/v1/children/${child.id}/documents/${doc.id}/verification`)
          .send({ status: 'VERIFIED' })
      ).status,
    ).toBe(403);
    const verified = await ok<{ verificationStatus: string; verifiedBy: { id: string } }>(
      as('adm')
        .post(`/api/v1/children/${child.id}/documents/${doc.id}/verification`)
        .send({ status: 'VERIFIED' }),
    );
    expect(verified).toMatchObject({ verificationStatus: 'VERIFIED', verifiedBy: { id: ids.adm } });
    const history = await ok<{ action: string }[]>(
      as('adm').get(`/api/v1/children/${child.id}/documents/${doc.id}/history`),
    );
    expect(history.map((h) => h.action)).toEqual([
      'child.document_verified',
      'child.document_uploaded',
    ]);

    // «Истекает» — окончание через 10 дней; фильтр реестра и summary.
    const expiring = await ok<{ items: { id: string; medical: { status: string } }[] }>(
      as('a1').get('/api/v1/children?medical=EXPIRING'),
    );
    expect(expiring.items.map((c) => c.id)).toContain(child.id);
    // Тренер видит статус и срок, но не документы, причины и события.
    const coachView = await ok<{
      summary: { status: string; validUntil: string };
      parentNotifications: unknown[];
      abilities: { readDetails: boolean };
    }>(as('coach').get(`/api/v1/children/${child.id}/medical`));
    expect(coachView.summary).toEqual({ status: 'EXPIRING', validUntil: addDays(today, 10) });
    expect(coachView.abilities.readDetails).toBe(false);
    expect((await as('coach').get(`/api/v1/children/${child.id}/documents`)).status).toBe(403);
    // Без documents.medical.read файл медицинского документа недоступен.
    expect(
      (await as('a1').get(`/api/v1/children/${child.id}/documents/${doc.id}/content`)).status,
    ).toBe(403);
    const list = await ok<{ items: unknown[]; hiddenMedicalCount: number }>(
      as('a1').get(`/api/v1/children/${child.id}/documents`),
    );
    expect(list).toMatchObject({ items: [], hiddenMedicalCount: 1 });

    // Истёкший документ → «Нет действующего допуска» без ручных действий.
    await t.prisma.childDocument.update({
      where: { id: doc.id },
      data: {
        issuedAt: new Date(`${addDays(today, -30)}T00:00:00Z`),
        validFrom: new Date(`${addDays(today, -30)}T00:00:00Z`),
        expiresAt: new Date(`${addDays(today, -1)}T00:00:00Z`),
      },
    });
    const after = await ok<{ summary: { status: string } }>(
      as('adm').get(`/api/v1/children/${child.id}/medical`),
    );
    expect(after.summary.status).toBe('NONE');

    // Отстранение — «Временно отстранён»; причина видна только при праве на медсведения.
    await uploadDoc(child.id, {
      documentType: 'MEDICAL_CERTIFICATE',
      expiresAt: addDays(today, 200),
    });
    const suspended = await ok<{
      summary: { status: string };
      suspensions: { id: string; reason: string | null }[];
    }>(
      as('adm')
        .post(`/api/v1/children/${child.id}/medical/suspensions`)
        .send({ startsOn: today, reason: 'Травма' }),
      201,
    );
    expect(suspended.summary.status).toBe('SUSPENDED');
    const coachSuspension = await ok<{ suspensions: { reason: string | null }[] }>(
      as('coach').get(`/api/v1/children/${child.id}/medical`),
    );
    expect(coachSuspension.suspensions[0]?.reason).toBeNull();
    const lifted = await ok<{ summary: { status: string } }>(
      as('adm')
        .post(
          `/api/v1/children/${child.id}/medical/suspensions/${suspended.suspensions[0]!.id}/lift`,
        )
        .send({ reason: 'Допуск врача' }),
    );
    expect(lifted.summary.status).toBe('CLEARED');
  });

  // 4, 5, 6
  it('уведомления за 14 и 3 дня: администратору и родителю, без дублей', async () => {
    const child14 = await createChild('Четырнадцатова');
    const child3 = await createChild('Тридневова');
    await uploadDoc(child14.id, {
      documentType: 'MEDICAL_CERTIFICATE',
      expiresAt: addDays(today, 14),
    });
    await uploadDoc(child3.id, {
      documentType: 'MEDICAL_CERTIFICATE',
      expiresAt: addDays(today, 3),
    });
    // Ребёнок с новым документом, продлевающим допуск, напоминание не получает.
    const extended = await createChild('Продлённова');
    await uploadDoc(extended.id, {
      documentType: 'MEDICAL_CERTIFICATE',
      expiresAt: addDays(today, 5),
    });
    await uploadDoc(extended.id, {
      documentType: 'MEDICAL_CERTIFICATE',
      expiresAt: addDays(today, 365),
    });
    // Ответственный администратор за ребёнком (14 дней).
    await ok(
      as('adm')
        .post(`/api/v1/children/${child14.id}/responsible`)
        .send({ branchId: f.branchA1, userId: ids.adm }),
      201,
    );

    const medical = t.app.get(MedicalService);
    const first = await medical.runReminders(today);
    const notifications = await t.prisma.notification.findMany({ orderBy: { createdAt: 'asc' } });
    const kinds = notifications.map(
      (n) =>
        `${n.kind}:${n.channel}:${n.childId === child14.id ? '14' : n.childId === child3.id ? '3' : 'x'}`,
    );
    expect(kinds).toContain('medical.expiring.14:IN_APP:14');
    expect(kinds).toContain('medical.expiring.14:PARENT_EXTERNAL:14');
    expect(kinds).toContain('medical.expiring.3:PARENT_EXTERNAL:3');
    expect(notifications.filter((n) => n.childId === extended.id)).toHaveLength(0);
    // Родителю — событие без имитации отправки (канал не подключён).
    expect(
      notifications
        .filter((n) => n.channel === 'PARENT_EXTERNAL')
        .every((n) => n.delivery === 'PENDING_CHANNEL'),
    ).toBe(true);
    // Администратор (ответственный) получает внутреннее уведомление.
    const mine = await ok<{ kind: string }[]>(as('adm').get('/api/v1/notifications'));
    expect(mine.map((n) => n.kind)).toContain('medical.expiring.14');

    const second = await medical.runReminders(today);
    expect(first.created).toBeGreaterThan(0);
    expect(second.created).toBe(0);
    expect(await t.prisma.notification.count()).toBe(notifications.length);
  });

  // 9, 11 (в пределах реализованных модулей)
  it('истёкший допуск не блокирует услуги и не исключает ребёнка из группы', async () => {
    const child = await createChild();
    await uploadDoc(child.id, {
      documentType: 'MEDICAL_CERTIFICATE',
      issuedAt: addDays(today, -400),
      expiresAt: addDays(today, -30),
    });
    const dir = await ok<{ id: string }>(
      as('admin').post('/api/v1/directions').send({ name: 'Гимнастика' }),
      201,
    );
    const coach = await ok<{ id: string }>(
      as('admin')
        .post('/api/v1/coaches')
        .send({ fullName: 'Тренерова', branchIds: [f.branchA1] }),
      201,
    );
    const hall = await ok<{ id: string }>(
      as('admin').post('/api/v1/halls').send({ branchId: f.branchA1, name: 'Зал' }),
      201,
    );
    const group = await ok<{ id: string; slots: { id: string }[] }>(
      as('admin')
        .post('/api/v1/groups')
        .send({
          branchId: f.branchA1,
          name: 'Группа',
          directionId: dir.id,
          level: 'BEGINNER',
          coachId: coach.id,
          hallId: hall.id,
          slots: [{ dayOfWeek: 1, startTime: '17:00', endTime: '18:00' }],
        }),
      201,
    );
    const tariff = await ok<{ id: string }>(
      as('admin')
        .post('/api/v1/tariffs')
        .send({
          name: 'Раз в неделю',
          category: 'GROUP',
          directionId: dir.id,
          lessonsPerWeek: 1,
          lessonDurationMinutes: 60,
          price: { amount: '10000', effectiveFrom: '2026-01-01', scope: 'NETWORK' },
        }),
      201,
    );
    const status = await ok<{ summary: { status: string }; blocking: boolean }>(
      as('a1').get(`/api/v1/children/${child.id}/medical`),
    );
    expect(status).toMatchObject({ summary: { status: 'NONE' }, blocking: false });
    const service = await ok<{ status: string }>(
      as('a1')
        .post('/api/v1/enrollments')
        .send({
          childId: child.id,
          branchId: f.branchA1,
          groupId: group.id,
          coachId: coach.id,
          tariffId: tariff.id,
          slotIds: [group.slots[0]!.id],
          startDate: today,
          durationMonths: 1,
          discount: { type: 'NONE' },
        }),
      201,
    );
    expect(service.status).toBe('ACTIVE');
    const groups = await ok<{ id: string; activeServices: number }[]>(
      as('admin').get(`/api/v1/groups?branchId=${f.branchA1}`),
    );
    expect(groups.find((g) => g.id === group.id)?.activeServices).toBe(1);
  });

  // 12–18
  it('запрос в отдел учёта: обязательные поля, переходы, история, срок, пауза, эскалация', async () => {
    const child = await createChild();
    const sick = await ok<{ id: string }>(
      uploadDoc(child.id, {
        documentType: 'SICK_NOTE',
        exemptionFrom: addDays(today, -10),
        exemptionTo: addDays(today, -2),
      }),
      201,
    );
    // Обязательность полей настраивает администратор (уровень сети).
    expect(
      (
        await as('a1')
          .put('/api/v1/tasks/request-types/SICK_RECALC')
          .send({ requiredFields: ['period'] })
      ).status,
    ).toBe(403);
    await ok(
      as('admin')
        .put('/api/v1/tasks/request-types/SICK_RECALC')
        .send({ requiredFields: ['period', 'supportingDocument'] }),
    );
    // Поле, не предусмотренное типом, отклоняется.
    expect(
      (
        await as('adm').post('/api/v1/tasks').send({
          kind: 'ACCOUNTING_REQUEST',
          requestType: 'SICK_RECALC',
          childId: child.id,
          branchId: f.branchA1,
          basis: 'Болезнь',
          assigneeId: ids.acc,
          amount: '100',
        })
      ).status,
    ).toBe(400);

    const draft = await ok<{ id: string; status: string }>(
      as('adm').post('/api/v1/tasks').send({
        kind: 'ACCOUNTING_REQUEST',
        requestType: 'SICK_RECALC',
        childId: child.id,
        branchId: f.branchA1,
        basis: 'Справка о болезни',
        assigneeId: ids.acc,
      }),
      201,
    );
    expect(draft.status).toBe('DRAFT');
    const missing = await as('adm')
      .post(`/api/v1/tasks/${draft.id}/transition`)
      .send({ action: 'submit' });
    expect(missing.status).toBe(400);
    expect(JSON.stringify(missing.body)).toContain('Период');
    await ok(
      as('adm')
        .patch(`/api/v1/tasks/${draft.id}`)
        .send({ periodFrom: addDays(today, -10), periodTo: addDays(today, -2) }),
    );
    // Справка прикладывается без повторной загрузки — ссылкой на документ ребёнка.
    const attached = await ok<{ attachments: { source: string; childDocumentId: string }[] }>(
      as('adm')
        .post(`/api/v1/tasks/${draft.id}/attachments`)
        .send({ kind: 'SUPPORTING_DOCUMENT', childDocumentId: sick.id }),
      201,
    );
    expect(attached.attachments[0]).toMatchObject({
      source: 'CHILD_DOCUMENT',
      childDocumentId: sick.id,
    });
    const submitted = await ok<{ status: string; dueAt: string }>(
      as('adm').post(`/api/v1/tasks/${draft.id}/transition`).send({ action: 'submit' }),
    );
    expect(submitted.status).toBe('SUBMITTED');
    // Срок — 2 рабочих дня (проверка календаря — unit-тесты business-calendar).
    expect(new Date(submitted.dueAt).getTime()).toBeGreaterThanOrEqual(
      Date.now() + 2 * 86_400_000 - 60_000,
    );

    // Автор не может взять задачу в работу; обработчик — может.
    expect(
      (await as('adm').post(`/api/v1/tasks/${draft.id}/transition`).send({ action: 'take' }))
        .status,
    ).toBe(403);
    await ok(as('acc').post(`/api/v1/tasks/${draft.id}/transition`).send({ action: 'take' }));
    expect(
      (
        await as('acc')
          .post(`/api/v1/tasks/${draft.id}/transition`)
          .send({ action: 'request_info' })
      ).status,
    ).toBe(400);
    await ok(
      as('acc')
        .post(`/api/v1/tasks/${draft.id}/transition`)
        .send({ action: 'request_info', comment: 'Нужна справка с печатью' }),
    );

    // Пауза: срок продлевается на рабочее время ожидания.
    const before = await t.prisma.task.findUniqueOrThrow({ where: { id: draft.id } });
    await t.prisma.task.update({
      where: { id: draft.id },
      data: { pausedAt: new Date(Date.now() - 7 * 86_400_000) },
    });
    // Напоминание автору после 2 рабочих дней ожидания (идемпотентно).
    const tasks = t.app.get(TasksService);
    await tasks.runDeadlines();
    await tasks.runDeadlines();
    expect(
      await t.prisma.notification.count({
        where: { kind: 'task.needs_info_reminder', recipientUserId: ids.adm },
      }),
    ).toBe(1);
    await ok(
      as('adm')
        .post(`/api/v1/tasks/${draft.id}/transition`)
        .send({ action: 'answer', comment: 'Приложила' }),
    );
    const resumed = await t.prisma.task.findUniqueOrThrow({ where: { id: draft.id } });
    // 7 календарных дней паузы = 5 рабочих (с учётом выходных) — срок сдвинут вперёд.
    expect(resumed.dueAt!.getTime() - before.dueAt!.getTime()).toBeGreaterThanOrEqual(
      4 * 86_400_000,
    );
    expect(resumed.pausedAt).toBeNull();

    await ok(
      as('acc').post(`/api/v1/tasks/${draft.id}/transition`).send({ action: 'send_to_approval' }),
    );
    // Финансовый запрос нельзя выполнить без проведённой операции модуля «Финансы» (подключён):
    // несуществующая операция отклоняется.
    const approve = await as('acc')
      .post(`/api/v1/tasks/${draft.id}/transition`)
      .send({ action: 'approve', financialOperationId: 'fake-op-1' });
    expect(approve.status).toBe(400);
    const detail = await ok<{
      actions: string[];
      financeDependency: { required: boolean; connected: boolean };
    }>(as('acc').get(`/api/v1/tasks/${draft.id}`));
    expect(detail.financeDependency).toMatchObject({ required: true, connected: true });
    expect((await t.prisma.task.findUniqueOrThrow({ where: { id: draft.id } })).status).toBe(
      'ON_APPROVAL',
    );
    // На уровне БД: финансовый запрос не может стать «Выполнен» без операции.
    await expect(
      t.prisma.task.update({ where: { id: draft.id }, data: { status: 'DONE' } }),
    ).rejects.toThrow();

    // Эскалация просрочки: ответственный + руководитель; через 1 рабочий день — руководитель учёта.
    await ok(
      as('admin').put(`/api/v1/organizations/${f.orgA}/task-settings`).send({
        dueBusinessDays: 2,
        needsInfoReminderBusinessDays: 2,
        headEscalationBusinessDays: 1,
        supervisorUserId: ids.admin,
        accountingHeadUserId: ids.a1,
      }),
    );
    await t.prisma.task.update({
      where: { id: draft.id },
      data: { dueAt: new Date(Date.now() - 6 * 86_400_000) },
    });
    await tasks.runDeadlines();
    await tasks.runDeadlines();
    const overdue = await t.prisma.notification.findMany({
      where: { kind: { startsWith: 'task.overdue' } },
    });
    expect(
      overdue
        .filter((n) => n.kind === 'task.overdue')
        .map((n) => n.recipientUserId)
        .sort(),
    ).toEqual([ids.acc, ids.admin].sort());
    expect(
      overdue.filter((n) => n.kind === 'task.overdue_escalation').map((n) => n.recipientUserId),
    ).toEqual([ids.a1]);

    const stats = await ok<{ total: number; active: number; overdue: number; onApproval: number }>(
      as('acc').get('/api/v1/tasks/stats'),
    );
    expect(stats).toMatchObject({ total: 1, active: 1, overdue: 1, onApproval: 1 });

    await ok(
      as('acc')
        .post(`/api/v1/tasks/${draft.id}/transition`)
        .send({ action: 'reject', comment: 'Справка не подтверждает период' }),
    );
    const final = await ok<{
      status: string;
      events: { action: string; fromStatus: string | null; toStatus: string | null }[];
    }>(as('adm').get(`/api/v1/tasks/${draft.id}`));
    expect(final.status).toBe('REJECTED');
    expect(
      final.events.filter((e) => e.toStatus).map((e) => `${e.fromStatus}>${e.toStatus}`),
    ).toEqual([
      'null>DRAFT',
      'DRAFT>SUBMITTED',
      'SUBMITTED>IN_PROGRESS',
      'IN_PROGRESS>NEEDS_INFO',
      'NEEDS_INFO>IN_PROGRESS',
      'IN_PROGRESS>ON_APPROVAL',
      'ON_APPROVAL>REJECTED',
    ]);
    // События задачи — в общем журнале карточки ребёнка.
    const history = await ok<{ items: { action: string }[] }>(
      as('adm').get(`/api/v1/children/${child.id}/history?page=1&pageSize=100`),
    );
    expect(history.items.map((h) => h.action)).toEqual(
      expect.arrayContaining(['task.created', 'task.submit', 'task.reject']),
    );
  });

  // 19
  it('чужой ребёнок и чужие задачи недоступны', async () => {
    const child = await createChild();
    const task = await ok<{ id: string }>(
      as('adm').post('/api/v1/tasks').send({
        kind: 'GENERAL',
        childId: child.id,
        branchId: f.branchA1,
        basis: 'Позвонить',
        assigneeId: ids.a1,
        submit: true,
      }),
      201,
    );
    expect((await as('b1').get(`/api/v1/tasks/${task.id}`)).status).toBe(404);
    expect((await as('b1').get(`/api/v1/tasks?childId=${child.id}`)).status).toBe(404);
    expect(
      (
        await as('b1').post('/api/v1/tasks').send({
          kind: 'GENERAL',
          childId: child.id,
          branchId: f.branchB1,
          basis: 'x',
          assigneeId: ids.b1,
        })
      ).status,
    ).toBe(404);
    expect((await as('b1').get(`/api/v1/children/${child.id}/medical`)).status).toBe(404);
    expect((await as('b1').get(`/api/v1/children/${child.id}/client-work`)).status).toBe(404);
    const list = await ok<{ meta: { total: number } }>(as('b1').get('/api/v1/tasks'));
    expect(list.meta.total).toBe(0);
  });

  // 20, 21, 22 + докладная
  it('документы по шаблонам: PDF, версии, неизменность ранее сформированных, докладная', async () => {
    const child = await createChild();
    expect(
      (
        await as('a1')
          .post('/api/v1/document-templates')
          .send({ type: 'APPLICATION', name: 'x', content: 'x' })
      ).status,
    ).toBe(403);
    expect(
      (
        await as('admin')
          .post('/api/v1/document-templates')
          .send({ type: 'APPLICATION', name: 'Заявление', content: '{{child.secret}}' })
      ).status,
    ).toBe(400);
    const template = await ok<{ id: string; currentVersion: number }>(
      as('admin').post('/api/v1/document-templates').send({
        type: 'APPLICATION',
        name: 'Заявление (тест)',
        content:
          '# Заявление\nРебёнок: {{child.fullName}} ({{child.code}})\nФилиал: {{branch.name}}, {{branch.address}}\nОснование: {{basis}}\n[[подпись]]',
      }),
      201,
    );
    const preview = await ok<{ content: string; missing: string[] }>(
      as('a1')
        .post('/api/v1/documents/preview')
        .send({ templateId: template.id, childId: child.id, basis: 'Заявление родителя' }),
    );
    expect(preview.content).toContain('Тестова Алина');
    expect(preview.content).toContain('г. Алматы, ул. Тестовая, 1');
    const v1doc = await ok<{ id: string; templateVersion: number }>(
      as('a1')
        .post('/api/v1/documents/generate')
        .send({ templateId: template.id, childId: child.id, basis: 'Заявление родителя' }),
      201,
    );
    expect(v1doc.templateVersion).toBe(1);
    const pdf = await as('a1')
      .get(`/api/v1/children/${child.id}/generated-documents/${v1doc.id}/content`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(pdf.status).toBe(200);
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');

    const v2 = await ok<{ currentVersion: number; versions: unknown[] }>(
      as('admin')
        .post(`/api/v1/document-templates/${template.id}/versions`)
        .send({ content: '# Заявление (ред. 2)\n{{child.fullName}}', comment: 'Новая форма' }),
      201,
    );
    expect(v2).toMatchObject({ currentVersion: 2 });
    expect(v2.versions).toHaveLength(2);
    const v2doc = await ok<{ templateVersion: number }>(
      as('a1')
        .post('/api/v1/documents/generate')
        .send({ templateId: template.id, childId: child.id }),
      201,
    );
    expect(v2doc.templateVersion).toBe(2);
    const old = await t.prisma.generatedDocument.findUniqueOrThrow({ where: { id: v1doc.id } });
    expect(old.renderedContent).toContain('Основание: Заявление родителя');
    expect(old.templateVersion).toBe(1);
    await expect(
      t.prisma.generatedDocument.update({
        where: { id: v1doc.id },
        data: { renderedContent: 'подмена' },
      }),
    ).rejects.toThrow();
    await expect(
      t.prisma.documentTemplateVersion.updateMany({
        where: { templateId: template.id },
        data: { content: 'x' },
      }),
    ).rejects.toThrow();

    // Докладная: документ в карточке + задача адресату.
    const memoTemplate = await ok<{ id: string }>(
      as('admin').post('/api/v1/document-templates').send({
        type: 'MEMO',
        name: 'Докладная (тест)',
        content:
          '# Докладная\nАдресат: {{memo.addressee}}\nСобытие: {{memo.event}}\nПредложения: {{memo.proposals}}',
      }),
      201,
    );
    const memo = await ok<{ relatedTaskId: string }>(
      as('a1')
        .post('/api/v1/documents/generate')
        .send({
          templateId: memoTemplate.id,
          childId: child.id,
          memo: {
            addresseeId: ids.adm,
            event: 'Ребёнок получил травму на тренировке',
            proposals: 'Проверить покрытие',
          },
        }),
      201,
    );
    const memoTask = await ok<{
      kind: string;
      status: string;
      assignee: { id: string };
      attachments: { source: string }[];
    }>(as('adm').get(`/api/v1/tasks/${memo.relatedTaskId}`));
    expect(memoTask).toMatchObject({
      kind: 'MEMO',
      status: 'SUBMITTED',
      assignee: { id: ids.adm },
    });
    expect(memoTask.attachments[0]?.source).toBe('GENERATED_DOCUMENT');
    const journal = await ok<unknown[]>(
      as('a1').get(`/api/v1/children/${child.id}/generated-documents`),
    );
    expect(journal).toHaveLength(3);
  });

  // 23, 24, 26 — обработка файлов в реальном потоке загрузки
  it('фото с EXIF поворачивается и уменьшается, PDF сохраняется без перекодирования', async () => {
    const child = await createChild();
    const raw = Buffer.alloc(3000 * 2000 * 3);
    for (let i = 0; i < raw.length; i++) raw[i] = (i * 31) % 256;
    const photo = await sharp(raw, { raw: { width: 3000, height: 2000, channels: 3 } })
      .jpeg({ quality: 95 })
      .withMetadata({ orientation: 6 })
      .toBuffer();
    await ok(
      as('adm')
        .post(`/api/v1/children/${child.id}/photo`)
        .attach('file', photo, { filename: 'p.jpg', contentType: 'image/jpeg' }),
      204,
    );
    const stored = [...storage.objects.values()].at(-1) as Buffer;
    const meta = await sharp(stored).metadata();
    expect([meta.width, meta.height]).toEqual([1333, 2000]);
    expect(meta.orientation ?? 1).toBe(1);
    expect(stored.length).toBeLessThanOrEqual(2 * 1024 * 1024);

    await ok(uploadDoc(child.id, { documentType: 'CONTRACT' }), 201);
    expect([...storage.objects.values()].at(-1)?.equals(PDF)).toBe(true);
  });

  // 27, 28, 29
  it('ответственный в допустимой области, рабочий статус не меняет статус ребёнка, несколько причин риска', async () => {
    const child = await createChild();
    // Филиал, к которому ребёнок не прикреплён.
    expect(
      (
        await as('adm')
          .post(`/api/v1/children/${child.id}/responsible`)
          .send({ branchId: f.branchA2, userId: ids.adm })
      ).status,
    ).toBe(403);
    // Сотрудник другой организации не может быть ответственным.
    expect(
      (
        await as('admin')
          .post(`/api/v1/children/${child.id}/responsible`)
          .send({ branchId: f.branchA1, userId: ids.b1 })
      ).status,
    ).toBe(400);
    await ok(
      as('adm')
        .post(`/api/v1/children/${child.id}/responsible`)
        .send({ branchId: f.branchA1, userId: ids.a1 }),
      201,
    );
    const reassigned = await ok<{
      responsible: { user: { id: string } }[];
      responsibleHistory: { validTo: string | null }[];
    }>(
      as('adm')
        .post(`/api/v1/children/${child.id}/responsible`)
        .send({ branchId: f.branchA1, userId: ids.adm, reason: 'Перераспределение базы' }),
      201,
    );
    expect(reassigned.responsible.map((r) => r.user.id)).toEqual([ids.adm]);
    expect(reassigned.responsibleHistory).toHaveLength(2);
    expect(reassigned.responsibleHistory.filter((r) => r.validTo !== null)).toHaveLength(1);

    const statusBefore = (await t.prisma.child.findUniqueOrThrow({ where: { id: child.id } }))
      .status;
    expect(
      (
        await as('adm')
          .post(`/api/v1/children/${child.id}/work-status`)
          .send({ statusId: '00000000-0000-4000-8000-000000000000' })
      ).status,
    ).toBe(400);
    const walks = await t.prisma.workStatusDefinition.findFirstOrThrow({
      where: { name: 'Ходит' },
    });
    const task = await ok<{ id: string }>(
      as('adm').post('/api/v1/tasks').send({
        kind: 'GENERAL',
        childId: child.id,
        branchId: f.branchA1,
        basis: 'Связаться с семьёй',
        assigneeId: ids.a1,
        submit: true,
      }),
      201,
    );
    await ok(
      as('adm')
        .post(`/api/v1/children/${child.id}/work-status`)
        .send({ statusId: walks.id, taskId: task.id }),
    );
    await ok(
      as('adm')
        .post(`/api/v1/children/${child.id}/contacts`)
        .send({
          type: 'CALL',
          contactedAt: new Date().toISOString(),
          result: 'Обещали принести справку',
          nextAction: 'Перезвонить',
          nextActionAt: addDays(today, 2),
        }),
      201,
    );
    expect((await t.prisma.child.findUniqueOrThrow({ where: { id: child.id } })).status).toBe(
      statusBefore,
    );

    // Причины риска: просроченная задача (отсутствие допуска в зону риска не входит —
    // Замечания 30.11, 1.7; это отдельное предупреждение медицинского статуса).
    await t.prisma.task.update({
      where: { id: task.id },
      data: { dueAt: new Date(Date.now() - 3600_000) },
    });
    const view = await ok<{
      risk: {
        reasons: { reason: string }[];
        notConnected: { reason: string }[];
        disabled: { reason: string }[];
      };
      workStatus: { definition: { name: string }; task: { id: string } };
      contacts: unknown[];
    }>(as('adm').get(`/api/v1/children/${child.id}/client-work`));
    expect(view.risk.reasons.map((r) => r.reason)).toEqual(['OVERDUE_TASK']);
    // Источники «Финансов» подключены; пороги посещаемости не заданы — правила выключены.
    expect(view.risk.notConnected).toEqual([]);
    expect(view.risk.disabled.map((r) => r.reason).sort()).toEqual([
      'CONSECUTIVE_ABSENCES',
      'NO_ATTENDANCE_DAYS',
    ]);
    expect(view.workStatus).toMatchObject({ definition: { name: 'Ходит' }, task: { id: task.id } });
    expect(view.contacts).toHaveLength(1);
    // Загрузка допуска на риск не влияет.
    await uploadDoc(child.id, {
      documentType: 'MEDICAL_CERTIFICATE',
      expiresAt: addDays(today, 365),
    });
    const after = await ok<{ risk: { reasons: { reason: string }[] } }>(
      as('adm').get(`/api/v1/children/${child.id}/client-work`),
    );
    expect(after.risk.reasons.map((r) => r.reason)).toEqual(['OVERDUE_TASK']);
    // Риск снимается автоматически после устранения причины.
    await t.prisma.task.update({ where: { id: task.id }, data: { status: 'CANCELLED' } });
    const cleared = await ok<{ risk: { reasons: unknown[] } }>(
      as('adm').get(`/api/v1/children/${child.id}/client-work`),
    );
    expect(cleared.risk.reasons).toEqual([]);
  });
});
