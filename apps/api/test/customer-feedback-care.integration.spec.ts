import { PERMISSIONS, type PermissionCode } from '@izumrud/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { todayIso } from '../src/modules/children-parents/shared/normalize.js';
import { addDays } from '../src/modules/enrollments-services/domain/enrollment-rules.js';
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
const PDF = Buffer.from('%PDF-1.4\n% synthetic document\n1 0 obj<<>>endobj\n%%EOF\n');
const SUFFIX = Math.random().toString(36).slice(2, 8);

const MANAGER: PermissionCode[] = [
  P.CHILDREN_READ,
  P.CHILDREN_CREATE,
  P.PARENTS_READ,
  P.PARENTS_CREATE,
  P.DOCUMENTS_READ,
  P.DOCUMENTS_UPLOAD,
  P.DOCUMENTS_MEDICAL_READ,
  P.TASKS_READ,
  P.TASKS_CREATE,
  P.TASKS_PROCESS,
  P.CLIENT_WORK_MANAGE,
  P.SERVICES_READ,
];
const ADMINISTRATOR: PermissionCode[] = [
  P.CHILDREN_READ,
  P.CHILDREN_CREATE,
  P.PARENTS_READ,
  P.PARENTS_CREATE,
  P.DOCUMENTS_READ,
  P.DOCUMENTS_UPLOAD,
  P.TASKS_READ,
  P.TASKS_CREATE,
  P.CLIENT_WORK_MANAGE,
];
const ACCOUNTANT: PermissionCode[] = [
  P.CHILDREN_READ,
  P.TASKS_READ,
  P.TASKS_PROCESS,
  P.TASKS_CONFIGURE,
];

describe('Замечания заказчика 30.11.2026, п. 1.7–1.9 (зона риска, рабочие статусы, запросы в учёт)', () => {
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
    b1: string;
    hall: string;
    coach1: string;
    coach2: string;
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
      branch_manager: MANAGER,
      administrator: ADMINISTRATOR,
      network_manager: ACCOUNTANT,
      renewal_manager: ACCOUNTANT,
      sales_manager: ACCOUNTANT,
      coach: [P.CHILDREN_READ],
    });
    const orgA = await t.prisma.organization.create({
      data: { name: 'Организация A', type: 'OWN' },
    });
    const orgB = await createFranchiseOrganization(t.prisma, {
      data: { name: 'Франчайзи B', type: 'FRANCHISE' },
    });
    const a1 = await t.prisma.branch.create({
      data: { organizationId: orgA.id, name: 'Филиал A1' },
    });
    const b1 = await t.prisma.branch.create({
      data: { organizationId: orgB.id, name: 'Филиал B1' },
    });
    const hall = await t.prisma.hall.create({
      data: { organizationId: orgA.id, branchId: a1.id, name: 'Зал 1' },
    });
    const coach1 = await t.prisma.coach.create({
      data: { organizationId: orgA.id, fullName: 'Тренер Один' },
    });
    const coach2 = await t.prisma.coach.create({
      data: { organizationId: orgA.id, fullName: 'Тренер Два' },
    });
    f = {
      orgA: orgA.id,
      orgB: orgB.id,
      a1: a1.id,
      b1: b1.id,
      hall: hall.id,
      coach1: coach1.id,
      coach2: coach2.id,
    };
    const branchScope = (branchId: string, organizationId: string) => ({
      scopeType: 'BRANCH' as const,
      organizationId,
      branchId,
    });
    const orgScope = { scopeType: 'ORGANIZATION' as const, organizationId: orgA.id };
    const users = [
      { key: 'admin', role: 'system_admin' as const },
      { key: 'mgr', role: 'branch_manager' as const, ...branchScope(a1.id, orgA.id) },
      { key: 'adm', role: 'administrator' as const, ...branchScope(a1.id, orgA.id) },
      { key: 'acc', role: 'network_manager' as const, ...orgScope },
      { key: 'acc2', role: 'renewal_manager' as const, ...orgScope },
      { key: 'vacc', role: 'sales_manager' as const, ...orgScope },
      { key: 'coach', role: 'coach' as const, ...branchScope(a1.id, orgA.id) },
      { key: 'b1', role: 'branch_manager' as const, ...branchScope(b1.id, orgB.id) },
    ];
    for (const u of users) {
      const { key, ...rest } = u;
      const row = await createUser(t.prisma, {
        email: `${key}@example.test`,
        fullName: `Сотрудник ${key}`,
        ...rest,
      });
      ids[key] = row.id;
      tokens[key] = (await login(t.app, `${key}@example.test`)).accessToken;
    }
  });

  async function createChild(who = 'adm', branchId = f.a1, lastName = 'Тестова') {
    const created = await ok<{ id: string }>(
      as(who)
        .post('/api/v1/children')
        .send({
          lastName,
          firstName: 'Алина',
          birthDate: '2018-04-10',
          status: 'TRIAL',
          branchId,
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

  async function addService(
    childId: string,
    opts: { coachId?: string; paymentType?: 'REGULAR' | 'VOUCHER'; startDaysAgo?: number } = {},
  ) {
    const tariff = await t.prisma.tariff.create({
      data: { name: `Тариф ${Math.random()}`, category: 'GROUP' },
    });
    return t.prisma.childService.create({
      data: {
        organizationId: f.orgA,
        childId,
        branchId: f.a1,
        coachId: opts.coachId ?? f.coach1,
        tariffId: tariff.id,
        category: 'GROUP',
        paymentType: opts.paymentType ?? 'REGULAR',
        startDate: new Date(`${addDays(today, -(opts.startDaysAgo ?? 60))}T00:00:00Z`),
      },
    });
  }

  /** Отметка посещаемости на занятии `daysAgo` дней назад (индивидуальное занятие ребёнка). */
  async function mark(
    childId: string,
    daysAgo: number,
    status: 'PRESENT' | 'ABSENT' | 'SICK' | 'VACATION',
  ) {
    const date = addDays(today, -daysAgo);
    const startsAt = new Date(`${date}T05:00:00Z`);
    const lesson = await t.prisma.lesson.create({
      data: {
        organizationId: f.orgA,
        branchId: f.a1,
        hallId: f.hall,
        coachId: f.coach1,
        childId,
        kind: 'INDIVIDUAL',
        date: new Date(`${date}T00:00:00Z`),
        startMinute: 600,
        endMinute: 660,
        startsAt,
        endsAt: new Date(startsAt.getTime() + 3600_000),
      },
    });
    await t.prisma.attendanceMark.create({
      data: {
        organizationId: f.orgA,
        branchId: f.a1,
        lessonId: lesson.id,
        childId,
        status,
        markedById: ids.adm!,
      },
    });
  }

  const riskOf = (childId: string, who = 'adm') =>
    ok<{
      risk: {
        reasons: { reason: string; detail: string | null }[];
        disabled: { reason: string }[];
        settings: {
          consecutiveAbsences: number | null;
          notApplied: string[];
          notAppliedMessage: string;
        };
      };
    }>(as(who).get(`/api/v1/children/${childId}/client-work`)).then((v) => v.risk);

  const SETTINGS = {
    attendanceThresholdPercent: 70,
    attendanceWindowDays: 30,
    unpaidCheckDayOfMonth: 16,
    clearanceExpiringDays: 14,
  };
  const putSettings = (body: Record<string, unknown>) =>
    as('admin')
      .put(`/api/v1/organizations/${f.orgA}/risk-settings`)
      .send({ ...SETTINGS, ...body });

  // ---------------------------------------------------------------------------
  // 1.7 Зона риска
  // ---------------------------------------------------------------------------
  it('отсутствие меддопуска не создаёт причину риска', async () => {
    const child = await createChild();
    const risk = await riskOf(child.id);
    expect(risk.reasons.map((r) => r.reason)).not.toContain('NO_MEDICAL_CLEARANCE');
    expect(risk.reasons).toEqual([]);
    // Медицинский статус остаётся отдельным предупреждением в карточке.
    const detail = await ok<{ medical: { status: string } }>(
      as('adm').get(`/api/v1/children/${child.id}`),
    );
    expect(detail.medical.status).toBe('NONE');
  });

  it('N пропусков подряд: порог из настроек, болезнь прерывает серию', async () => {
    const child = await createChild();
    await ok(putSettings({ consecutiveAbsences: 3 }));
    await mark(child.id, 4, 'ABSENT');
    await mark(child.id, 3, 'ABSENT');
    expect((await riskOf(child.id)).reasons).toEqual([]); // всего 2 из 3
    await mark(child.id, 2, 'ABSENT');
    const risk = await riskOf(child.id);
    expect(risk.reasons).toEqual([{ reason: 'CONSECUTIVE_ABSENCES', detail: '3 подряд' }]);
    expect(risk.settings.consecutiveAbsences).toBe(3);
    // Болезнь — не пропуск: серия прервана.
    await mark(child.id, 1, 'SICK');
    expect((await riskOf(child.id)).reasons).toEqual([]);
  });

  it('порог не задан (NULL) — правило выключено и явно показано, а не «нет риска»', async () => {
    const child = await createChild();
    for (const d of [5, 4, 3, 2, 1]) await mark(child.id, d, 'ABSENT');
    const risk = await riskOf(child.id);
    expect(risk.reasons).toEqual([]);
    expect(risk.disabled.map((d) => d.reason).sort()).toEqual([
      'CONSECUTIVE_ABSENCES',
      'NO_ATTENDANCE_DAYS',
    ]);
    // Поля дат долга хранятся, но помечены как не применяемые (Q-CF-10).
    const saved = await ok<{
      paymentDueDay: number;
      notApplied: string[];
      notAppliedMessage: string;
    }>(putSettings({ paymentDueDay: 5, debtOverdueDay: 14, criticalDebtDay: 20 }));
    expect(saved).toMatchObject({ paymentDueDay: 5 });
    expect(saved.notApplied.sort()).toEqual(['criticalDebtDay', 'debtOverdueDay', 'paymentDueDay']);
    expect(saved.notAppliedMessage).toContain('Q-CF-10');
    // null выключает правило обратно.
    await ok(putSettings({ consecutiveAbsences: 2 }));
    expect((await riskOf(child.id)).reasons.map((r) => r.reason)).toEqual(['CONSECUTIVE_ABSENCES']);
    await ok(putSettings({ consecutiveAbsences: null }));
    expect((await riskOf(child.id)).disabled.map((d) => d.reason)).toContain(
      'CONSECUTIVE_ABSENCES',
    );
    // Чужая организация и права.
    expect((await as('b1').get(`/api/v1/organizations/${f.orgA}/risk-settings`)).status).toBe(404);
    expect(
      (await as('mgr').put(`/api/v1/organizations/${f.orgA}/risk-settings`).send(SETTINGS)).status,
    ).toBe(403);
  });

  it('нет посещений N дней: только при действующей услуге, начатой не менее N дней назад', async () => {
    const child = await createChild();
    await ok(putSettings({ noAttendanceDays: 10 }));
    expect((await riskOf(child.id)).reasons).toEqual([]); // услуги нет
    await addService(child.id, { startDaysAgo: 5 });
    expect((await riskOf(child.id)).reasons).toEqual([]); // услуга началась недавно
    const old = await addService(child.id, { startDaysAgo: 40 });
    expect((await riskOf(child.id)).reasons.map((r) => r.reason)).toEqual(['NO_ATTENDANCE_DAYS']);
    await mark(child.id, 20, 'PRESENT');
    expect((await riskOf(child.id)).reasons.map((r) => r.reason)).toEqual(['NO_ATTENDANCE_DAYS']);
    await mark(child.id, 2, 'PRESENT');
    expect((await riskOf(child.id)).reasons).toEqual([]);
    expect(old.id).toBeTruthy();
  });

  // ---------------------------------------------------------------------------
  // 1.8 Рабочие статусы
  // ---------------------------------------------------------------------------
  const def = (name: string) => t.prisma.workStatusDefinition.findFirstOrThrow({ where: { name } });
  const setStatus = (childId: string, body: Record<string, unknown>, who = 'adm') =>
    as(who).post(`/api/v1/children/${childId}/work-status`).send(body);

  it('справочник: свой статус с риском создаётся, используется и даёт причину риска', async () => {
    const child = await createChild();
    const created = await ok<{ id: string; name: string; countsAsRisk: boolean }>(
      as('admin')
        .post('/api/v1/work-statuses')
        .send({ name: `Переезд ${SUFFIX}`, color: '#112233', countsAsRisk: true }),
      201,
    );
    expect(created.countsAsRisk).toBe(true);
    const view = await ok<{
      workStatus: { definition: { name: string; color: string } };
      risk: { reasons: { reason: string; detail: string }[] };
    }>(setStatus(child.id, { statusId: created.id }));
    expect(view.workStatus.definition).toMatchObject({
      name: `Переезд ${SUFFIX}`,
      color: '#112233',
    });
    expect(view.risk.reasons).toEqual([
      { reason: 'WORK_STATUS_RISK', detail: `Переезд ${SUFFIX}` },
    ]);
    const walks = await def('Ходит');
    const after = await ok<{ risk: { reasons: unknown[] } }>(
      setStatus(child.id, { statusId: walks.id }),
    );
    expect(after.risk.reasons).toEqual([]);
    // Дубликат названия и права.
    expect(
      (
        await as('admin')
          .post('/api/v1/work-statuses')
          .send({ name: created.name, color: '#112233' })
      ).status,
    ).toBe(409);
    expect(
      (await as('mgr').post('/api/v1/work-statuses').send({ name: 'Другой', color: '#112233' }))
        .status,
    ).toBe(403);
    expect(
      (await as('admin').post('/api/v1/work-statuses').send({ name: 'Плохой цвет', color: 'red' }))
        .status,
    ).toBe(400);
  });

  it('причина и комментарий обязательны по справочнику; архивный статус назначить нельзя', async () => {
    const child = await createChild();
    const notWalking = await def('Не ходит');
    const application = await def('Заявление');
    const noReason = await setStatus(child.id, { statusId: notWalking.id });
    expect(noReason.status).toBe(400);
    expect(JSON.stringify(noReason.body)).toContain('причину');
    await ok(setStatus(child.id, { statusId: notWalking.id, reason: 'Переехали' }));
    const noComment = await setStatus(child.id, { statusId: application.id });
    expect(noComment.status).toBe(400);
    await ok(setStatus(child.id, { statusId: application.id, comment: 'Заявление на возврат' }));
    // Архивация: неактивный статус не назначается и скрыт от не управляющих справочником.
    const custom = await ok<{ id: string }>(
      as('admin')
        .post('/api/v1/work-statuses')
        .send({ name: `Архивный ${SUFFIX}`, color: '#abcdef' }),
      201,
    );
    await ok(as('admin').patch(`/api/v1/work-statuses/${custom.id}`).send({ active: false }));
    expect((await setStatus(child.id, { statusId: custom.id })).status).toBe(400);
    const visible = await ok<{ id: string }[]>(
      as('coach').get('/api/v1/work-statuses?includeInactive=true'),
    );
    expect(visible.map((s) => s.id)).not.toContain(custom.id);
    const all = await ok<{ id: string; active: boolean }[]>(
      as('admin').get('/api/v1/work-statuses?includeInactive=true'),
    );
    expect(all.find((s) => s.id === custom.id)?.active).toBe(false);
    // Нет права управления — 403; ребёнок вне области — 404.
    expect(
      (await setStatus(child.id, { statusId: walkId(await def('Ходит')) }, 'coach')).status,
    ).toBe(403);
    expect((await setStatus(child.id, { statusId: notWalking.id, reason: 'x' }, 'b1')).status).toBe(
      404,
    );
  });
  const walkId = (d: { id: string }) => d.id;

  it('история append-only; прежние записи (enum) читаются через сопоставленный статус', async () => {
    const child = await createChild();
    const legacy = await def('В работе');
    expect(legacy.legacyCode).toBe('IN_PROGRESS');
    const row = await t.prisma.childWorkStatus.create({
      data: { childId: child.id, status: 'IN_PROGRESS', statusId: legacy.id, setById: ids.adm! },
    });
    const walks = await def('Ходит');
    await ok(setStatus(child.id, { statusId: walks.id }));
    const view = await ok<{
      workStatus: { definition: { name: string } };
      workStatusHistory: { status: string | null; definition: { name: string } }[];
    }>(as('adm').get(`/api/v1/children/${child.id}/client-work`));
    expect(view.workStatus.definition.name).toBe('Ходит');
    expect(view.workStatusHistory.map((h) => h.definition.name).sort()).toEqual([
      'В работе',
      'Ходит',
    ]);
    expect(view.workStatusHistory.find((h) => h.status === 'IN_PROGRESS')).toBeTruthy();
    await expect(
      t.prisma.$executeRawUnsafe(
        `UPDATE child_work_statuses SET comment = 'x' WHERE id = '${row.id}'`,
      ),
    ).rejects.toThrow();
    await expect(
      t.prisma.$executeRawUnsafe(`DELETE FROM child_work_statuses WHERE id = '${row.id}'`),
    ).rejects.toThrow();
  });

  it('список детей: фильтр по текущему рабочему статусу и значок в строке', async () => {
    const c1 = await createChild('adm', f.a1, 'Первова');
    const c2 = await createChild('adm', f.a1, 'Второва');
    await createChild('adm', f.a1, 'Третьева');
    const walks = await def('Ходит');
    const sick = await def('Болеет');
    await ok(setStatus(c1.id, { statusId: sick.id }));
    await ok(setStatus(c1.id, { statusId: walks.id })); // текущий — последний
    await ok(setStatus(c2.id, { statusId: sick.id }));
    const walking = await ok<{ items: { id: string; workStatus: { name: string } | null }[] }>(
      as('adm').get(`/api/v1/children?workStatusId=${walks.id}`),
    );
    expect(walking.items.map((i) => i.id)).toEqual([c1.id]);
    expect(walking.items[0]!.workStatus?.name).toBe('Ходит');
    const sickList = await ok<{ items: { id: string }[] }>(
      as('adm').get(`/api/v1/children?workStatusId=${sick.id}`),
    );
    expect(sickList.items.map((i) => i.id)).toEqual([c2.id]);
    const all = await ok<{ items: { workStatus: unknown }[] }>(as('adm').get('/api/v1/children'));
    expect(all.items.filter((i) => i.workStatus === null)).toHaveLength(1);
  });

  it('аналитика: по статусам, филиалам, администраторам, динамика, дни в «Не ходит»; права и область', async () => {
    const c1 = await createChild('adm', f.a1, 'Первова');
    const c2 = await createChild('adm', f.a1, 'Второва');
    const other = await createChild('b1', f.b1, 'Чужова');
    await ok(
      as('mgr')
        .post(`/api/v1/children/${c1.id}/responsible`)
        .send({ branchId: f.a1, userId: ids.adm }),
      403,
    ).catch(() => undefined);
    await t.prisma.childResponsibleAdmin.create({
      data: { childId: c1.id, branchId: f.a1, organizationId: f.orgA, userId: ids.adm! },
    });
    const walks = await def('Ходит');
    const notWalking = await def('Не ходит');
    // c1: «Не ходит» 5 дней назад → «Ходит» сегодня (закрытый случай 5 дней); c2: «Не ходит» 3 дня (открыт).
    const at = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000);
    await t.prisma.childWorkStatus.create({
      data: {
        childId: c1.id,
        statusId: notWalking.id,
        reason: 'x',
        createdAt: at(5),
        setById: ids.adm!,
      },
    });
    await t.prisma.childWorkStatus.create({
      data: { childId: c1.id, statusId: walks.id, createdAt: at(0), setById: ids.adm! },
    });
    await t.prisma.childWorkStatus.create({
      data: {
        childId: c2.id,
        statusId: notWalking.id,
        reason: 'y',
        createdAt: at(3),
        setById: ids.adm!,
      },
    });
    await t.prisma.childWorkStatus.create({
      data: { childId: other.id, statusId: walks.id, setById: ids.b1! },
    });
    type A = {
      byStatus: { id: string; name: string; count: number }[];
      byBranch: { branchId: string; statuses: { statusId: string; count: number }[] }[];
      byAdministrator: {
        administrator: { id: string } | null;
        statuses: { statusId: string; count: number }[];
      }[];
      monthly: { month: string; statuses: { statusId: string; count: number }[] }[];
      notAttending: {
        closedCases: number;
        avgDays: number;
        maxDays: number;
        openCases: number;
        openMaxDays: number;
      };
    };
    const a = await ok<A>(as('mgr').get('/api/v1/work-statuses/analytics'));
    const count = (name: string) => a.byStatus.find((s) => s.name === name)?.count ?? 0;
    expect(count('Ходит')).toBe(1); // чужой филиал в область не входит
    expect(count('Не ходит')).toBe(1);
    expect(a.byBranch.map((b) => b.branchId)).toEqual([f.a1]);
    expect(a.byAdministrator.find((x) => x.administrator?.id === ids.adm)?.statuses).toEqual([
      { statusId: walks.id, count: 1 },
    ]);
    expect(a.byAdministrator.find((x) => x.administrator === null)).toBeTruthy(); // c2 без ответственного
    expect(a.monthly).toHaveLength(12);
    expect(a.monthly.at(-1)!.statuses.reduce((s, x) => s + x.count, 0)).toBe(2);
    expect(a.notAttending).toMatchObject({
      closedCases: 1,
      maxDays: 5,
      openCases: 1,
      openMaxDays: 3,
    });
    // Сеть видит оба филиала.
    const net = await ok<A>(as('admin').get('/api/v1/work-statuses/analytics'));
    expect(net.byBranch).toHaveLength(2);
    // Права и область.
    expect((await as('coach').get('/api/v1/work-statuses/analytics')).status).toBe(403);
    expect((await as('mgr').get(`/api/v1/work-statuses/analytics?branchId=${f.b1}`)).status).toBe(
      404,
    );
  });

  it('аналитика и смена статуса не раскрывают чужие филиалы многофилиального ребёнка', async () => {
    const a2 = await t.prisma.branch.create({
      data: { organizationId: f.orgA, name: 'Филиал A2' },
    });
    const child = await createChild('adm', f.a1, 'Двухфилиальна');
    await t.prisma.childBranch.create({
      data: { childId: child.id, branchId: a2.id, organizationId: f.orgA },
    });
    await t.prisma.childResponsibleAdmin.create({
      data: { childId: child.id, branchId: a2.id, organizationId: f.orgA, userId: ids.acc! },
    });
    const walks = await def('Ходит');
    await ok(setStatus(child.id, { statusId: walks.id }));
    const a = await ok<{
      byBranch: { branchId: string }[];
      byAdministrator: { administrator: { id: string } | null }[];
    }>(as('mgr').get('/api/v1/work-statuses/analytics'));
    expect(a.byBranch.map((b) => b.branchId)).toEqual([f.a1]);
    expect(JSON.stringify(a)).not.toContain(a2.id);
    expect(a.byAdministrator.some((x) => x.administrator?.id === ids.acc)).toBe(false);
    // Филиал ребёнка вне области вызывающего — 403.
    expect((await setStatus(child.id, { statusId: walks.id, branchId: a2.id }, 'mgr')).status).toBe(
      403,
    );
    await ok(setStatus(child.id, { statusId: walks.id, branchId: f.a1 }, 'mgr'));
  });

  // ---------------------------------------------------------------------------
  // 1.9 Запросы в отдел учёта
  // ---------------------------------------------------------------------------
  const requireSupporting = () =>
    t.prisma.accountingRequestTypeConfig.upsert({
      where: { requestType: 'SICK_RECALC' },
      create: { requestType: 'SICK_RECALC', requiredFields: ['supportingDocument'] },
      update: { requiredFields: ['supportingDocument'] },
    });

  const sickFields = (childId: string, extra: Record<string, string> = {}) => ({
    kind: 'ACCOUNTING_REQUEST',
    requestType: 'SICK_RECALC',
    childId,
    branchId: f.a1,
    basis: 'Болел две недели',
    periodFrom: addDays(today, -10),
    periodTo: addDays(today, -2),
    ...extra,
  });
  function multipart(
    who: string,
    fields: Record<string, string>,
    files: Record<string, string> = {},
  ) {
    let req = as(who).post('/api/v1/tasks');
    for (const [k, v] of Object.entries(fields)) req = req.field(k, v);
    for (const [field, name] of Object.entries(files))
      req = req.attach(field, PDF, { filename: name, contentType: 'application/pdf' });
    return req;
  }

  it('создание запроса с файлом одним multipart-запросом и сразу отправка; без обязательного документа — отказ без черновика', async () => {
    await requireSupporting();
    const child = await createChild('mgr');
    const created = await ok<{
      status: string;
      attachments: { kind: string; source: string }[];
      events: { label: string }[];
    }>(
      multipart(
        'mgr',
        { ...sickFields(child.id), assigneeId: ids.acc!, submit: 'true' },
        { supportingDocument: 'spravka.pdf' },
      ),
      201,
    );
    expect(created.status).toBe('SUBMITTED');
    expect(created.attachments).toMatchObject([{ kind: 'SUPPORTING_DOCUMENT', source: 'FILE' }]);
    // История без дублей: одна подпись события.
    expect(created.events.map((e) => e.label)).toEqual([
      'Создано',
      'Добавлено вложение',
      'Отправлено',
    ]);
    const before = await t.prisma.task.count();
    const missing = await multipart('mgr', {
      ...sickFields(child.id),
      assigneeId: ids.acc!,
      submit: 'true',
    });
    expect(missing.status).toBe(400);
    expect(JSON.stringify(missing.body)).toContain('Подтверждающий документ');
    expect(await t.prisma.task.count()).toBe(before); // откат: ни задачи, ни черновика
    // Черновик без submit создаётся и без файла.
    const draft = await ok<{ status: string }>(
      multipart('mgr', { ...sickFields(child.id), assigneeId: ids.acc! }),
      201,
    );
    expect(draft.status).toBe('DRAFT');
    // Недопустимый тип файла отклоняется и откатывает создание.
    const bad = await as('mgr')
      .post('/api/v1/tasks')
      .field('kind', 'ACCOUNTING_REQUEST')
      .field('requestType', 'SICK_RECALC')
      .field('childId', child.id)
      .field('branchId', f.a1)
      .field('basis', 'x')
      .field('assigneeId', ids.acc!)
      .attach('supportingDocument', Buffer.from('MZ not a document'), {
        filename: 'a.exe',
        contentType: 'application/octet-stream',
      });
    expect(bad.status).toBe(415);
    expect(await t.prisma.task.count()).toBe(before + 1); // только черновик выше
  });

  it('справка при перерасчёте по болезни: существующая из меддокументов и новая с сохранением в меддокументы', async () => {
    await requireSupporting();
    const child = await createChild('mgr');
    const upload = (who: string) =>
      as(who)
        .post(`/api/v1/children/${child.id}/documents`)
        .field('documentType', 'SICK_NOTE')
        .field('exemptionFrom', addDays(today, -10))
        .field('exemptionTo', addDays(today, -2))
        .attach('file', PDF, { filename: 'note.pdf', contentType: 'application/pdf' });
    const existing = await ok<{ id: string }>(upload('mgr'), 201);
    const linked = await ok<{
      status: string;
      attachments: { source: string; childDocumentId: string }[];
    }>(
      as('mgr')
        .post('/api/v1/tasks')
        .send({
          ...sickFields(child.id),
          assigneeId: ids.acc,
          supportingChildDocumentId: existing.id,
          submit: true,
        }),
      201,
    );
    expect(linked.status).toBe('SUBMITTED');
    expect(linked.attachments[0]).toMatchObject({
      source: 'CHILD_DOCUMENT',
      childDocumentId: existing.id,
    });
    // Документ не из медицинских — отказ.
    const contract = await ok<{ id: string }>(
      as('mgr')
        .post(`/api/v1/children/${child.id}/documents`)
        .field('documentType', 'CONTRACT')
        .attach('file', PDF, { filename: 'c.pdf', contentType: 'application/pdf' }),
      201,
    );
    expect(
      (
        await as('mgr')
          .post('/api/v1/tasks')
          .send({
            ...sickFields(child.id),
            assigneeId: ids.acc,
            supportingChildDocumentId: contract.id,
          })
      ).status,
    ).toBe(400);
    // «Загрузить новую»: файл становится и вложением запроса, и меддокументом ребёнка.
    const docsBefore = await t.prisma.childDocument.count({ where: { childId: child.id } });
    const fresh = await ok<{ attachments: { source: string; childDocumentId: string }[] }>(
      multipart(
        'mgr',
        {
          ...sickFields(child.id),
          assigneeId: ids.acc!,
          saveToMedicalDocuments: 'true',
          exemptionFrom: addDays(today, -10),
          exemptionTo: addDays(today, -2),
          submit: 'true',
        },
        { supportingDocument: 'new.pdf' },
      ),
      201,
    );
    expect(fresh.attachments[0]).toMatchObject({ source: 'CHILD_DOCUMENT' });
    expect(await t.prisma.childDocument.count({ where: { childId: child.id } })).toBe(
      docsBefore + 1,
    );
    const medical = await ok<{ items: { id: string; documentType: string }[] }>(
      as('mgr').get(`/api/v1/children/${child.id}/documents`),
    );
    expect(medical.items.map((d) => d.id)).toContain(fresh.attachments[0]!.childDocumentId);
    // Журнал без содержимого документа и имён файлов.
    const audit = await t.prisma.auditLog.findMany({
      where: { action: 'child.document_uploaded' },
    });
    expect(JSON.stringify(audit)).not.toContain('new.pdf');
    // Администратор без права на медицинские документы не может сохранить справку в меддокументы
    // и не может прикрепить чужую медицинскую справку: сервер откатывает создание целиком.
    const tasksBefore = await t.prisma.task.count();
    const denied = await multipart(
      'adm',
      { ...sickFields(child.id), assigneeId: ids.acc!, saveToMedicalDocuments: 'true' },
      { supportingDocument: 'x.pdf' },
    );
    expect(denied.status).toBe(403);
    expect(
      (
        await as('adm')
          .post('/api/v1/tasks')
          .send({
            ...sickFields(child.id),
            assigneeId: ids.acc,
            supportingChildDocumentId: existing.id,
          })
      ).status,
    ).toBe(403);
    expect(await t.prisma.task.count()).toBe(tasksBefore);
  });

  const suggest = (childId: string, who = 'mgr') =>
    ok<{ user: { id: string } | null; source: string | null; reason: string | null }>(
      as(who).get(
        `/api/v1/tasks/suggested-assignee?childId=${childId}&branchId=${f.a1}&requestType=SICK_RECALC`,
      ),
    );
  const assign = (coachId: string, userId: string, who = 'acc') =>
    as(who).put(`/api/v1/organizations/${f.orgA}/accounting-assignments`).send({ coachId, userId });

  it('автоответственный: закрепление тренера, ваучер, неоднозначность, ручной выбор, смена закрепления', async () => {
    const child = await createChild('mgr');
    await addService(child.id, { coachId: f.coach1 });
    // Закрепления нет → null с причиной, создание без ответственного — «выберите ответственного».
    expect(await suggest(child.id)).toMatchObject({ user: null, reason: 'NO_ASSIGNMENT' });
    const noAssignee = await as('mgr').post('/api/v1/tasks').send(sickFields(child.id));
    expect(noAssignee.status).toBe(400);
    expect(JSON.stringify(noAssignee.body)).toContain('Выберите ответственного');
    // Закрепление: тренер 1 → acc.
    await ok(assign(f.coach1, ids.acc!));
    expect(await suggest(child.id)).toMatchObject({
      user: { id: ids.acc },
      source: 'COACH_ASSIGNMENT',
    });
    const auto = await ok<{ assignee: { id: string } }>(
      as('mgr').post('/api/v1/tasks').send(sickFields(child.id)),
      201,
    );
    expect(auto.assignee.id).toBe(ids.acc);
    // Ручной выбор имеет приоритет.
    const manual = await ok<{ assignee: { id: string } }>(
      as('mgr')
        .post('/api/v1/tasks')
        .send({ ...sickFields(child.id), assigneeId: ids.acc2 }),
      201,
    );
    expect(manual.assignee.id).toBe(ids.acc2);
    // Смена: старая строка закрыта, новая действует; история сохранена; тот же сотрудник — 409.
    expect((await assign(f.coach1, ids.acc!)).status).toBe(409);
    await ok(assign(f.coach1, ids.acc2!));
    const rows = await t.prisma.accountingCoachAssignment.findMany({
      where: { coachId: f.coach1 },
    });
    expect(rows).toHaveLength(2);
    expect(rows.filter((r) => r.validTo === null).map((r) => r.userId)).toEqual([ids.acc2]);
    expect(await suggest(child.id)).toMatchObject({ user: { id: ids.acc2 } });
    // Два тренера с разными сотрудниками → неоднозначно (Q-CF-13).
    await addService(child.id, { coachId: f.coach2 });
    await ok(assign(f.coach2, ids.acc!));
    expect(await suggest(child.id)).toMatchObject({ user: null, reason: 'AMBIGUOUS' });
    // Тот же сотрудник у обоих тренеров → подставляется.
    await ok(assign(f.coach2, ids.acc2!));
    expect(await suggest(child.id)).toMatchObject({ user: { id: ids.acc2 } });
    // Ваучерный ребёнок → ответственный по ваучерам (если не задан — null с причиной).
    const voucherChild = await createChild('mgr', f.a1, 'Ваучерова');
    await addService(voucherChild.id, { coachId: f.coach1, paymentType: 'VOUCHER' });
    expect(await suggest(voucherChild.id)).toMatchObject({
      user: null,
      reason: 'NO_VOUCHER_ACCOUNTANT',
    });
    const settings = await t.prisma.organizationTaskSettings.findUnique({
      where: { organizationId: f.orgA },
    });
    expect(settings).toBeNull();
    const saved = await ok<{ voucherAccountantUserId: string }>(
      as('acc').put(`/api/v1/organizations/${f.orgA}/task-settings`).send({
        dueBusinessDays: 2,
        needsInfoReminderBusinessDays: 2,
        headEscalationBusinessDays: 1,
        voucherAccountantUserId: ids.vacc,
      }),
    );
    expect(saved.voucherAccountantUserId).toBe(ids.vacc);
    expect(await suggest(voucherChild.id)).toMatchObject({
      user: { id: ids.vacc },
      source: 'VOUCHER_ACCOUNTANT',
    });
    const voucherTask = await ok<{ assignee: { id: string } }>(
      as('mgr').post('/api/v1/tasks').send(sickFields(voucherChild.id)),
      201,
    );
    expect(voucherTask.assignee.id).toBe(ids.vacc);
    // Сотрудник без права обработки запросов не может быть ответственным по ваучерам.
    expect(
      (
        await as('acc').put(`/api/v1/organizations/${f.orgA}/task-settings`).send({
          dueBusinessDays: 2,
          needsInfoReminderBusinessDays: 2,
          headEscalationBusinessDays: 1,
          voucherAccountantUserId: ids.coach,
        })
      ).status,
    ).toBe(400);
    // Аудит смен закрепления.
    expect(
      await t.prisma.auditLog.count({ where: { action: 'accounting_assignment.set' } }),
    ).toBeGreaterThan(2);
  });

  it('закрепления: права и изоляция организаций', async () => {
    const list = `/api/v1/organizations/${f.orgA}/accounting-assignments`;
    await ok(assign(f.coach1, ids.acc!));
    expect((await as('mgr').get(list)).status).toBe(403); // нет tasks.configure
    expect((await assign(f.coach1, ids.acc2!, 'mgr')).status).toBe(403);
    expect((await as('b1').get(list)).status).toBe(403);
    // Руководитель с правом, но другой организации: объект неотличим от несуществующего.
    const accB = await createUser(t.prisma, {
      email: 'accb@example.test',
      role: 'network_manager',
      scopeType: 'ORGANIZATION',
      organizationId: f.orgB,
    });
    tokens.accb = (await login(t.app, 'accb@example.test')).accessToken;
    expect((await as('accb').get(list)).status).toBe(404);
    expect((await assign(f.coach1, accB.id, 'accb')).status).toBe(404);
    const rows = await ok<{ id: string; coach: { id: string } }[]>(as('acc').get(list));
    expect(rows).toHaveLength(1);
    await ok(as('acc').post(`${list}/${rows[0]!.id}/close`));
    expect(await ok<unknown[]>(as('acc').get(list))).toHaveLength(0);
    expect(await ok<unknown[]>(as('acc').get(`${list}?history=true`))).toHaveLength(1);
    // Подсказка ответственного: ребёнок вне области — 404, без права создания — 403.
    const foreign = await createChild('b1', f.b1, 'Чужова');
    expect(
      (
        await as('mgr').get(
          `/api/v1/tasks/suggested-assignee?childId=${foreign.id}&branchId=${f.a1}`,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await as('coach').get(
          `/api/v1/tasks/suggested-assignee?childId=${foreign.id}&branchId=${f.a1}`,
        )
      ).status,
    ).toBe(403);
  });

  it('отклонение запроса только с причиной; подсказка операции и единая подпись истории', async () => {
    const child = await createChild('mgr');
    const task = await ok<{ id: string }>(
      as('mgr').post('/api/v1/tasks').send({
        kind: 'ACCOUNTING_REQUEST',
        requestType: 'REFUND',
        childId: child.id,
        branchId: f.a1,
        basis: 'Заявление родителя',
        assigneeId: ids.acc,
        amount: '5000.00',
        submit: true,
      }),
      201,
    );
    const res = await as('acc')
      .post(`/api/v1/tasks/${task.id}/transition`)
      .send({ action: 'reject' });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe('Укажите причину отклонения');
    const blank = await as('acc')
      .post(`/api/v1/tasks/${task.id}/transition`)
      .send({ action: 'reject', comment: '   ' });
    expect(blank.status).toBe(400);
    const detail = await ok<{
      operationHint: {
        operation: string;
        childId: string;
        amount: string;
        taskId: string;
        available: boolean;
      };
    }>(as('acc').get(`/api/v1/tasks/${task.id}`));
    expect(detail.operationHint).toMatchObject({
      operation: 'REFUND',
      childId: child.id,
      amount: '5000.00',
      taskId: task.id,
    });
    const rejected = await ok<{ status: string; events: { action: string; label: string }[] }>(
      as('acc')
        .post(`/api/v1/tasks/${task.id}/transition`)
        .send({ action: 'reject', comment: 'Нет оснований' }),
    );
    expect(rejected.status).toBe('REJECTED');
    expect(rejected.events.map((e) => e.label)).toEqual(['Создано', 'Отправлено', 'Отклонено']);
  });
});
