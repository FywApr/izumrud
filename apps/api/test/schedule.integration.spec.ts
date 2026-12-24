import ExcelJS from 'exceljs';
import {
  PERMISSIONS,
  type BranchCapacityView,
  type ConflictCheckResult,
  type GroupChildRow,
  type GroupDetail,
  type GroupListResponse,
  type GroupTariffOverrideView,
  type GroupTariffRow,
  type LessonDetail,
  type LessonRoster,
  type PermissionCode,
  type ScheduleResponse,
  type TimesheetResponse,
  type TransferRequestView,
  type TrialAnalyticsResponse,
  type TrialBookingView,
  type TrialFeedbackView,
} from '@izumrud/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { todayIso } from '../src/modules/children-parents/shared/normalize.js';
import { AttendanceService } from '../src/modules/schedule/attendance.service.js';
import { LessonGeneratorService } from '../src/modules/schedule/lesson-generator.service.js';
import { addDays, instantOf, isoDayOfWeek } from '../src/modules/schedule/schedule-time.js';
import { TrialsService } from '../src/modules/schedule/trials.service.js';
import {
  createTestApp,
  createUser,
  login,
  resetDatabase,
  seedCatalog,
  type TestApp,
  createFranchiseOrganization,
} from './support/test-app.js';
import { giveIin } from './support/iin.js';

/** Модуль «Группы и залы»: расписание, конфликты, посещаемость, пробные (ТЗ 2.1.18–2.1.27). */
const P = PERMISSIONS;
const TZ = 'Asia/Almaty';
const ADMIN_PERMS: PermissionCode[] = [
  P.GROUPS_READ,
  P.GROUPS_MANAGE,
  P.SCHEDULE_READ,
  P.ATTENDANCE_READ,
  P.ATTENDANCE_MARK,
  P.ATTENDANCE_CORRECT,
  P.TRIALS_READ,
  P.TRIALS_MANAGE,
  P.TRIALS_FEEDBACK,
  P.CHILDREN_READ,
  P.BRANCHES_READ,
  P.BRANCHES_ANALYTICS_READ,
];
const METHODIST_PERMS: PermissionCode[] = [
  P.GROUPS_READ,
  P.SCHEDULE_READ,
  P.SCHEDULE_MANAGE,
  P.SCHEDULE_TRANSFER_APPROVE,
  P.ATTENDANCE_READ,
];
const COACH_PERMS: PermissionCode[] = [
  P.SCHEDULE_READ_OWN,
  P.ATTENDANCE_MARK_OWN,
  P.TRIALS_FEEDBACK_OWN,
  P.SCHEDULE_TRANSFER_REQUEST,
];

/** Ближайшая будущая дата с днём недели ISO `dow` (не сегодня). */
function nextDow(today: string, dow: number): string {
  for (let i = 1; i <= 7; i++) {
    const d = addDays(today, i);
    if (isoDayOfWeek(d) === dow) return d;
  }
  throw new Error('unreachable');
}

describe('Группы, расписание, посещаемость, пробные (integration)', () => {
  let t: TestApp;
  const tokens: Record<string, string> = {};
  const ids: Record<string, string> = {};
  const http = () => request(t.app.getHttpServer());
  const as = (who: string) => ({
    get: (url: string) => http().get(url).set('Authorization', `Bearer ${tokens[who]}`),
    post: (url: string) => http().post(url).set('Authorization', `Bearer ${tokens[who]}`),
    patch: (url: string) => http().patch(url).set('Authorization', `Bearer ${tokens[who]}`),
  });
  const today = todayIso();
  const todayDow = isoDayOfWeek(today);
  // Дни группы — не сегодняшний: занятия «сегодня» создаются в тестах явно.
  const d1 = (todayDow % 7) + 1;
  const d2 = (d1 % 7) + 1;
  const day1 = nextDow(today, d1);
  const day2 = nextDow(today, d2);
  type Key =
    | 'orgA'
    | 'orgB'
    | 'a1'
    | 'a2'
    | 'b1'
    | 'h1'
    | 'h2'
    | 'h3'
    | 'hB'
    | 'c1'
    | 'c2'
    | 'cB'
    | 'g1'
    | 'direction'
    | 'tariff1'
    | 'tariff2'
    | 'tariffSport';
  let f: Record<Key, string>;
  let slots: string[];

  async function ok<T>(promise: PromiseLike<request.Response>, status = 200): Promise<T> {
    const res = await promise;
    if (res.status !== status)
      throw new Error(`expected ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body as T;
  }
  const status = async (promise: PromiseLike<request.Response>) => (await promise).status;

  const lessonsOf = (who: string, query: Record<string, string>) =>
    ok<ScheduleResponse>(as(who).get('/api/v1/schedule/lessons').query(query));

  async function createChild(lastName: string, branchId = f.a1) {
    const created = await ok<{ id: string }>(
      as('admin')
        .post('/api/v1/children')
        .send({
          lastName,
          firstName: 'Тест',
          birthDate: '2018-04-10',
          status: 'TRIAL',
          branchId,
          newParent: {
            parent: {
              lastName,
              firstName: 'Родитель',
              phone: `+7 700 100 ${String(Math.floor(Math.random() * 9000) + 1000)}`,
            },
            relationshipType: 'MOTHER',
          },
        }),
      201,
    );
    await giveIin(t, created.id);
    return created;
  }

  async function enroll(childId: string, slotIds: string[], tariffId = f.tariff1) {
    return ok<{ id: string }>(
      as('admin')
        .post('/api/v1/enrollments')
        .send({
          childId,
          branchId: f.a1,
          coachId: f.c1,
          groupId: f.g1,
          tariffId,
          slotIds,
          startDate: today,
          durationMonths: 1,
          discount: { type: 'NONE' },
        }),
      201,
    );
  }

  /** Занятие группы «сегодня» (поздно вечером) по слоту — для отметок посещаемости. */
  async function todayLesson(slotId: string, startMinute = 23 * 60, hallId = f.h1) {
    return t.prisma.lesson.create({
      data: {
        organizationId: f.orgA,
        branchId: f.a1,
        hallId,
        coachId: f.c1,
        groupId: f.g1,
        slotId,
        kind: 'REGULAR',
        date: new Date(`${today}T00:00:00Z`),
        startMinute,
        endMinute: startMinute + 30,
        startsAt: instantOf(today, startMinute, TZ),
        endsAt: instantOf(today, startMinute + 30, TZ),
      },
    });
  }

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await resetDatabase(t.prisma);
    await seedCatalog(t.prisma, {
      administrator: ADMIN_PERMS,
      branch_manager: METHODIST_PERMS,
      coach: COACH_PERMS,
      network_manager: [P.TRIALS_ANALYTICS_READ, P.SCHEDULE_READ, P.GROUPS_READ],
    });
    const orgA = await t.prisma.organization.create({ data: { name: 'Сеть A', type: 'OWN' } });
    const orgB = await createFranchiseOrganization(t.prisma, {
      data: { name: 'Франчайзи B', type: 'FRANCHISE' },
    });
    const mk = (organizationId: string, name: string) =>
      t.prisma.branch.create({ data: { organizationId, name, city: 'Алматы', timeZone: TZ } });
    const a1 = await mk(orgA.id, 'Центральный');
    const a2 = await mk(orgA.id, 'Северный');
    const b1 = await mk(orgB.id, 'Франчайзи');
    const allDays = [1, 2, 3, 4, 5, 6, 7].map((d) => ({
      dayOfWeek: d,
      intervals: [{ from: '08:00', to: '23:59' }],
    }));
    const hall = (
      branch: { id: string; organizationId: string },
      name: string,
      availability: object | null,
    ) =>
      t.prisma.hall.create({
        data: {
          organizationId: branch.organizationId,
          branchId: branch.id,
          name,
          ...(availability ? { availability: availability as object } : {}),
        },
      });
    // Замечания 1.5: запись на пробное требует тарифа «Пробное» с ценой.
    await t.prisma.tariff.create({
      data: {
        name: 'Пробное',
        category: 'TRIAL',
        lessonsPerWeek: 1,
        priceVersions: {
          create: { amount: '2000', effectiveFrom: new Date('2026-01-01'), scope: 'NETWORK' },
        },
      },
    });
    const h1 = await hall(a1, 'Большой', allDays);
    const h2 = await hall(a1, 'Без графика', null);
    const h3 = await hall(a2, 'Северный зал', allDays);
    const hB = await hall(b1, 'Зал франчайзи', allDays);

    const users: [string, Parameters<typeof createUser>[1]][] = [
      ['admin', { email: 'admin@test.local', role: 'system_admin' }],
      [
        'adm',
        {
          email: 'adm@test.local',
          role: 'administrator',
          scopeType: 'BRANCH',
          organizationId: orgA.id,
          branchId: a1.id,
        },
      ],
      [
        'methodist',
        {
          email: 'met@test.local',
          role: 'branch_manager',
          scopeType: 'ORGANIZATION',
          organizationId: orgA.id,
        },
      ],
      [
        'coach1',
        {
          email: 'coach1@test.local',
          fullName: 'Тренер Один',
          role: 'coach',
          scopeType: 'ORGANIZATION',
          organizationId: orgA.id,
        },
      ],
      [
        'coach2',
        {
          email: 'coach2@test.local',
          fullName: 'Тренер Два',
          role: 'coach',
          scopeType: 'BRANCH',
          organizationId: orgA.id,
          branchId: a1.id,
        },
      ],
      ['head', { email: 'head@test.local', role: 'network_manager' }],
      [
        'admB',
        {
          email: 'admb@test.local',
          role: 'administrator',
          scopeType: 'BRANCH',
          organizationId: orgB.id,
          branchId: b1.id,
        },
      ],
    ];
    for (const [key, params] of users) {
      ids[key] = (await createUser(t.prisma, params)).id;
      tokens[key] = (await login(t.app, params.email)).accessToken;
    }
    await t.prisma.organizationTaskSettings.create({
      data: {
        organizationId: orgA.id,
        supervisorUserId: ids.head!,
        seniorCoachUserId: ids.methodist!,
      },
    });
    await t.prisma.branch.update({ where: { id: a1.id }, data: { administratorId: ids.adm! } });

    const post = <T>(url: string, body: object) => ok<T>(as('admin').post(url).send(body), 201);
    const direction = await post<{ id: string }>('/api/v1/directions', {
      name: 'Художественная гимнастика',
    });
    const c1 = await post<{ id: string }>('/api/v1/coaches', {
      fullName: 'Тренер Один',
      branchIds: [a1.id, a2.id],
      userId: ids.coach1,
    });
    const c2 = await post<{ id: string }>('/api/v1/coaches', {
      fullName: 'Тренер Два',
      branchIds: [a1.id],
      userId: ids.coach2,
    });
    const cB = await post<{ id: string }>('/api/v1/coaches', {
      fullName: 'Тренер B',
      branchIds: [b1.id],
    });
    const g1 = await post<{ id: string; slots: { id: string }[] }>('/api/v1/groups', {
      name: 'Начинающие',
      directionId: direction.id,
      level: 'BEGINNER',
      branchId: a1.id,
      hallId: h1.id,
      coachId: c1.id,
      slots: [d1, d2].map((d) => ({ dayOfWeek: d, startTime: '16:00', endTime: '17:30' })),
    });
    slots = g1.slots.map((s) => s.id);
    const price = { amount: '20000', effectiveFrom: '2026-01-01', scope: 'NETWORK' };
    const tariff1 = await post<{ id: string }>('/api/v1/tariffs', {
      name: 'Групповой 1 раз',
      category: 'GROUP',
      directionId: direction.id,
      level: 'BEGINNER',
      lessonsPerWeek: 1,
      lessonDurationMinutes: 90,
      price,
    });
    const tariff2 = await post<{ id: string }>('/api/v1/tariffs', {
      name: 'Групповой 2 раза',
      category: 'GROUP',
      directionId: direction.id,
      level: 'BEGINNER',
      lessonsPerWeek: 2,
      lessonDurationMinutes: 90,
      price,
    });
    const tariffSport = await post<{ id: string }>('/api/v1/tariffs', {
      name: 'Спортивный 1 раз',
      category: 'GROUP',
      directionId: direction.id,
      level: 'SPORT',
      lessonsPerWeek: 1,
      lessonDurationMinutes: 90,
      price,
    });
    f = {
      orgA: orgA.id,
      orgB: orgB.id,
      a1: a1.id,
      a2: a2.id,
      b1: b1.id,
      h1: h1.id,
      h2: h2.id,
      h3: h3.id,
      hB: hB.id,
      c1: c1.id,
      c2: c2.id,
      cB: cB.id,
      g1: g1.id,
      direction: direction.id,
      tariff1: tariff1.id,
      tariff2: tariff2.id,
      tariffSport: tariffSport.id,
    };
  });

  // -------------------------------------------------------------------------
  // Группы (1–7)
  // -------------------------------------------------------------------------
  it('1–7: реестр, карточка, смешанные уровни, подбор и ручные исключения тарифов, дети без дублей', async () => {
    // 1–2. Создание (в beforeEach) и редактирование: лимит и смешанные уровни без второй группы.
    await ok(as('admin').patch(`/api/v1/groups/${f.g1}`).send({ capacity: 10 }));
    const registry = await ok<GroupListResponse>(
      as('adm')
        .get('/api/v1/group-registry')
        .query({ search: 'Начин', sort: 'children', order: 'desc' }),
    );
    expect(registry.items).toHaveLength(1);
    expect(registry.items[0]).toMatchObject({
      capacity: 10,
      children: 0,
      freePlaces: 10,
      attendanceRate: null,
    });

    // 4. Автоподбор: спортивный тариф не подходит начальной группе, 1 и 2 раза — подходят.
    let tariffs = await ok<{ rows: GroupTariffRow[]; history: GroupTariffOverrideView[] }>(
      as('adm').get(`/api/v1/groups/${f.g1}/tariffs`),
    );
    const row = (id: string) => tariffs.rows.find((r) => r.tariff.id === id)!;
    expect(row(f.tariff1).available).toBe(true);
    expect(row(f.tariffSport).available).toBe(false);
    expect(row(f.tariffSport).reason).toMatch(/Уровень/);

    // 3. Смешанная группа: дополнительный уровень — тот же физический коллектив.
    await ok(
      as('admin')
        .patch(`/api/v1/groups/${f.g1}`)
        .send({ additionalLevels: ['SPORT'] }),
    );
    tariffs = await ok(as('adm').get(`/api/v1/groups/${f.g1}/tariffs`));
    expect(row(f.tariffSport).available).toBe(true);
    expect(await t.prisma.group.count()).toBe(1);

    // 5. Ручное исключение: с причиной, автором, отменой и историей.
    tariffs = await ok(
      as('adm')
        .post(`/api/v1/groups/${f.g1}/tariff-overrides`)
        .send({ tariffId: f.tariff2, mode: 'EXCLUDE', reason: 'Решение методиста' }),
      201,
    );
    expect(row(f.tariff2)).toMatchObject({
      available: false,
      reason: 'Тариф исключён для группы вручную',
    });
    expect(
      await status(
        as('adm')
          .post(`/api/v1/groups/${f.g1}/tariff-overrides`)
          .send({ tariffId: f.tariff2, mode: 'ALLOW', reason: 'x' }),
      ),
    ).toBe(409);
    // Исключённый тариф нельзя оформить на сервере.
    const child0 = await createChild('Исключённая');
    expect(
      await status(
        as('admin')
          .post('/api/v1/enrollments')
          .send({
            childId: child0.id,
            branchId: f.a1,
            coachId: f.c1,
            groupId: f.g1,
            tariffId: f.tariff2,
            slotIds: slots,
            startDate: today,
            durationMonths: 1,
            discount: { type: 'NONE' },
          }),
      ),
    ).toBe(400);
    const overrideId = row(f.tariff2).override!.id;
    tariffs = await ok(
      as('adm')
        .post(`/api/v1/groups/${f.g1}/tariff-overrides/${overrideId}/revoke`)
        .send({ reason: 'Пересмотр' }),
      201,
    );
    expect(row(f.tariff2).available).toBe(true);
    expect(tariffs.history[0]).toMatchObject({ revokeReason: 'Пересмотр', mode: 'EXCLUDE' });

    // 6–7. Дети — из действующих услуг, без дублей; свободные места от лимита. Вторая действующая
    // услуга того же ребёнка в той же группе запрещена правилом модуля зачисления.
    const child = await createChild('Двойная');
    await enroll(child.id, [slots[0]!]);
    expect(
      await status(
        as('admin')
          .post('/api/v1/enrollments')
          .send({
            childId: child.id,
            branchId: f.a1,
            coachId: f.c1,
            groupId: f.g1,
            tariffId: f.tariff1,
            slotIds: [slots[1]!],
            startDate: today,
            durationMonths: 1,
            discount: { type: 'NONE' },
          }),
      ),
    ).toBe(409);
    const other = await createChild('Вторая');
    await enroll(other.id, [slots[0]!]);
    const card = await ok<GroupDetail>(as('adm').get(`/api/v1/groups/${f.g1}/card`));
    expect(card).toMatchObject({ children: 2, activeServices: 2, freePlaces: 8 });
    const children = await ok<GroupChildRow[]>(as('adm').get(`/api/v1/groups/${f.g1}/children`));
    expect(children).toHaveLength(2);
    expect(children.find((c) => c.child.id === child.id)!.services[0]!.days).toHaveLength(1);
    expect(children[0]!.medical.status).toBe('NONE');
  });

  // -------------------------------------------------------------------------
  // Расписание (8–14)
  // -------------------------------------------------------------------------
  it('8–14: генерация без повторов, изменение шаблона, разовое, индивидуальное и пробное занятие', async () => {
    const gen = t.app.get(LessonGeneratorService);
    const range = { from: today, to: addDays(today, 13) };
    const before = await lessonsOf('admin', { ...range, groupId: f.g1 });
    // 8–9. Регулярное расписание → конкретные занятия на две недели (2 дня × 2 недели).
    expect(before.items.filter((l) => l.kind === 'REGULAR')).toHaveLength(4);
    expect(before.items[0]!.startTime).toBe('16:00');
    // Повторный запуск формирования не дублирует занятия.
    await gen.extendHorizon();
    await gen.extendHorizon();
    const again = await lessonsOf('admin', { ...range, groupId: f.g1 });
    expect(again.items).toHaveLength(4);

    // 10–11. Изменение шаблона: занятие со «следами» (отметка/исключение) сохраняется, нетронутые
    // будущие занятия старой версии удаляются, новые формируются по новой версии.
    const target = again.items.find((l) => l.date === day1)!;
    await ok(
      as('methodist')
        .post(`/api/v1/schedule/lessons/${target.id}/holiday`)
        .send({ reason: 'Перенос праздника' }),
    );
    const slot1 = (
      await t.prisma.scheduleSlot.findMany({ where: { groupId: f.g1, dayOfWeek: d1 } })
    )[0]!;
    await ok(as('admin').post(`/api/v1/groups/${f.g1}/slots/${slot1.id}/archive`), 204);
    await ok(
      as('admin')
        .post(`/api/v1/groups/${f.g1}/slots`)
        .send({ dayOfWeek: d1, startTime: '18:00', endTime: '19:30' }),
      201,
    );
    const after = await lessonsOf('admin', { ...range, groupId: f.g1 });
    const onDay1 = after.items.filter((l) => l.date === day1);
    expect(onDay1.map((l) => `${l.startTime}:${l.status}`).sort()).toEqual([
      '16:00:HOLIDAY',
      '18:00:SCHEDULED',
    ]);
    const slotRow = await t.prisma.scheduleSlot.findUniqueOrThrow({ where: { id: slot1.id } });
    expect(slotRow.effectiveTo).not.toBeNull();

    // 12–13. Разовые занятия: дополнительное для группы и индивидуальное с ребёнком.
    const child = await createChild('Индивидуальная');
    const extra = await ok<LessonDetail>(
      as('methodist').post('/api/v1/schedule/lessons').send({
        kind: 'ADDITIONAL',
        branchId: f.a1,
        hallId: f.h1,
        coachId: f.c1,
        groupId: f.g1,
        date: day2,
        startTime: '10:00',
        endTime: '11:00',
      }),
      201,
    );
    expect(extra).toMatchObject({ kind: 'ADDITIONAL', fromTemplate: false, group: { id: f.g1 } });
    const individual = await ok<LessonDetail>(
      as('methodist').post('/api/v1/schedule/lessons').send({
        kind: 'INDIVIDUAL',
        branchId: f.a1,
        hallId: f.h1,
        coachId: f.c2,
        childId: child.id,
        date: day2,
        startTime: '11:00',
        endTime: '12:00',
      }),
      201,
    );
    expect(individual.child?.id).toBe(child.id);
    expect(
      await status(
        as('methodist').post('/api/v1/schedule/lessons').send({
          kind: 'INDIVIDUAL',
          branchId: f.a1,
          hallId: f.h1,
          coachId: f.c2,
          date: day2,
          startTime: '12:00',
          endTime: '13:00',
        }),
      ),
    ).toBe(400);
    // Разовое занятие задним числом — нельзя.
    expect(
      await status(
        as('methodist')
          .post('/api/v1/schedule/lessons')
          .send({
            kind: 'ADDITIONAL',
            branchId: f.a1,
            hallId: f.h1,
            coachId: f.c1,
            groupId: f.g1,
            date: addDays(today, -1),
            startTime: '10:00',
            endTime: '11:00',
          }),
      ),
    ).toBe(400);

    // 14. Отдельное пробное занятие с тренером и залом.
    const trialChild = await createChild('Пробная');
    const trial = await ok<TrialBookingView>(
      as('adm').post('/api/v1/trials').send({
        childId: trialChild.id,
        branchId: f.a1,
        coachId: f.c2,
        hallId: f.h1,
        date: day2,
        startTime: '13:00',
        endTime: '14:00',
      }),
      201,
    );
    expect(trial.lesson.kind).toBe('TRIAL');
    expect(trial).toMatchObject({ status: 'BOOKED', attempt: 1 });
  });

  // -------------------------------------------------------------------------
  // Конфликты (15–23)
  // -------------------------------------------------------------------------
  it('15–23: занятость зала и тренера, регулярное ↔ разовое, соседние интервалы, гонка, график зала', async () => {
    const oneOff = (body: Record<string, unknown>) =>
      as('methodist')
        .post('/api/v1/schedule/lessons')
        .send({ kind: 'ADDITIONAL', branchId: f.a1, groupId: f.g1, date: day1, ...body });
    // 19. Разовое против регулярного: зал занят группой 16:00–17:30.
    const r19 = await oneOff({ hallId: f.h1, coachId: f.c2, startTime: '17:00', endTime: '18:00' });
    expect(r19.status).toBe(409);
    expect(JSON.stringify(r19.body.conflicts)).toMatch(/Начинающие/);
    // 20. Соседний интервал [17:30, 18:30) — без конфликта.
    await ok(oneOff({ hallId: f.h1, coachId: f.c2, startTime: '17:30', endTime: '18:30' }), 201);
    // 15. Два занятия в одном зале.
    expect(
      await status(oneOff({ hallId: f.h1, coachId: f.c1, startTime: '18:00', endTime: '19:00' })),
    ).toBe(409);
    // 16. Один тренер в двух залах одного филиала (тренер 1 ведёт группу 16:00–17:30 в зале «Большой»).
    expect(
      await status(oneOff({ hallId: f.h2, coachId: f.c1, startTime: '17:00', endTime: '18:00' })),
    ).toBe(409);
    // 17. Один тренер в двух филиалах.
    const r17 = await as('methodist')
      .post('/api/v1/schedule/lessons')
      .send({
        kind: 'ADDITIONAL',
        branchId: f.a2,
        childId: (await createChild('Северная', f.a2)).id,
        hallId: f.h3,
        coachId: f.c1,
        date: day1,
        startTime: '16:30',
        endTime: '17:00',
      });
    expect(r17.status).toBe(409);
    expect(JSON.stringify(r17.body.conflicts)).toMatch(/Тренер/);
    // 18. Регулярное против разового: новый слот поверх существующего разового занятия.
    expect(
      await status(
        as('admin')
          .post(`/api/v1/groups/${f.g1}/slots`)
          .send({ dayOfWeek: d1, startTime: '18:00', endTime: '19:00' }),
      ),
    ).toBe(409);
    // 22. Зал без графика: не считается доступным круглосуточно — предупреждение; вне графика — конфликт.
    const check = await ok<ConflictCheckResult>(
      as('methodist')
        .post('/api/v1/schedule/conflicts')
        .send({ hallId: f.h2, coachId: f.c2, date: day1, startTime: '06:00', endTime: '07:00' }),
    );
    expect(check.conflicts).toHaveLength(0);
    expect(check.warnings[0]).toMatch(/не задан график доступности/);
    expect(
      await status(oneOff({ hallId: f.h1, coachId: f.c2, startTime: '06:00', endTime: '07:00' })),
    ).toBe(409);
    // 21. Параллельное создание конфликтных занятий: успешно ровно одно.
    const results = await Promise.all(
      [0, 1, 2].map(() =>
        oneOff({ hallId: f.h1, coachId: f.c2, startTime: '20:00', endTime: '21:00' }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(
      await t.prisma.lesson.count({
        where: { hallId: f.h1, startMinute: 20 * 60, status: 'SCHEDULED' },
      }),
    ).toBe(1);
    // 23. Аренда: модели нет — проверка выполняется по пустому источнику, отражено в карточке зала.
    const hall = await ok<{ rentalConnected: boolean; summary: { regular: number } }>(
      as('adm')
        .get(`/api/v1/schedule/halls/${f.h1}`)
        .query({ from: today, to: addDays(today, 13) }),
    );
    expect(hall.rentalConnected).toBe(false);
    expect(hall.summary.regular).toBeGreaterThan(0);
  });

  // -------------------------------------------------------------------------
  // Посещаемость (24–34)
  // -------------------------------------------------------------------------
  it('24–34: отметки, медицинское предупреждение, история, права, табель и Excel', async () => {
    const kids = await Promise.all(['Анна', 'Белла', 'Вера', 'Галя'].map((n) => createChild(n)));
    for (const k of kids) await enroll(k.id, [slots[0]!]);
    const lesson = await todayLesson(slots[0]!);
    const roster = await ok<LessonRoster>(
      as('coach1').get(`/api/v1/attendance/lessons/${lesson.id}`),
    );
    expect(roster.rows).toHaveLength(4);
    expect(roster.canMark).toBe(true);
    // 28–29. Нет медсправки → предупреждение, но присутствие отмечается.
    expect(roster.rows[0]!.medical.status).toBe('NONE');
    const mark = (who: string, childId: string, body: Record<string, unknown>) =>
      as(who)
        .post(`/api/v1/attendance/lessons/${lesson.id}/marks`)
        .send({ childId, ...body });
    // 24–27. Каждый ребёнок отмечается отдельно.
    await ok(mark('coach1', kids[0]!.id, { status: 'PRESENT' }));
    await ok(mark('coach1', kids[1]!.id, { status: 'ABSENT' }));
    await ok(mark('coach1', kids[2]!.id, { status: 'SICK' }));
    const r = await ok<LessonRoster>(mark('coach1', kids[3]!.id, { status: 'VACATION' }));
    expect(r.rows.map((x) => x.mark?.status).sort()).toEqual([
      'ABSENT',
      'PRESENT',
      'SICK',
      'VACATION',
    ]);
    const markRow = await t.prisma.attendanceMark.findFirstOrThrow({
      where: { childId: kids[0]!.id },
    });
    expect(markRow.medicalWarning).toBe(true);
    // 33. Массовой отметки нет: массив детей не принимается.
    expect(
      await status(
        as('coach1')
          .post(`/api/v1/attendance/lessons/${lesson.id}/marks`)
          .send({ childIds: kids.map((k) => k.id), status: 'PRESENT' }),
      ),
    ).toBe(400);
    // 30–31. Изменение — только с причиной; история хранит прежнее значение.
    expect(await status(mark('coach1', kids[1]!.id, { status: 'PRESENT' }))).toBe(400);
    await ok(mark('coach1', kids[1]!.id, { status: 'PRESENT', reason: 'Опоздала, пришла позже' }));
    const history = await ok<
      { fromStatus: string | null; toStatus: string; reason: string | null }[]
    >(
      as('adm')
        .get('/api/v1/attendance/history')
        .query({ lessonId: lesson.id, childId: kids[1]!.id }),
    );
    expect(history.map((h) => [h.fromStatus, h.toStatus])).toEqual([
      ['ABSENT', 'PRESENT'],
      [null, 'ABSENT'],
    ]);
    // Исправление прошедшего дня — по праву attendance.correct.
    await t.prisma.lesson.update({
      where: { id: lesson.id },
      data: { date: new Date(`${addDays(today, -1)}T00:00:00Z`) },
    });
    expect(await status(mark('coach1', kids[2]!.id, { status: 'PRESENT', reason: 'Ошибка' }))).toBe(
      403,
    );
    await ok(mark('adm', kids[2]!.id, { status: 'PRESENT', reason: 'Справка не подтвердилась' }));
    // 32. Тренер чужой группы: занятие не видно (подмена ID не помогает).
    expect(await status(as('coach2').get(`/api/v1/attendance/lessons/${lesson.id}`))).toBe(404);
    expect(await status(mark('coach2', kids[0]!.id, { status: 'ABSENT', reason: 'x' }))).toBe(404);
    // Чужая организация.
    expect(await status(as('admB').get(`/api/v1/schedule/lessons/${lesson.id}`))).toBe(404);
    // Табель: отметки + праздничное занятие отдельно, не пропуск.
    const sheet = await ok<TimesheetResponse>(
      as('adm')
        .get('/api/v1/attendance/timesheet')
        .query({ from: addDays(today, -1), to: today, groupId: f.g1 }),
    );
    expect(sheet.summary.PRESENT).toBe(3);
    expect(sheet.summary.SICK).toBe(0);
    // 34. Excel.
    const xlsx = await as('adm')
      .get('/api/v1/attendance/timesheet/export')
      .query({ from: addDays(today, -1), to: today, groupId: f.g1 })
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(xlsx.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(new Uint8Array(xlsx.body as Buffer).buffer);
    const ws = wb.getWorksheet('Табель')!;
    expect(ws.rowCount).toBe(5);
    expect(ws.getRow(1).getCell(6).value).toBe('Ребёнок');
    // Отметки не создают финансовых операций: только исходящие события с recalculation=false.
    const events = await t.prisma.scheduleOutboxEvent.findMany({ where: { lessonId: lesson.id } });
    expect(events.length).toBeGreaterThan(0);
    expect(
      events.every((e) => (e.payload as { recalculation: boolean }).recalculation === false),
    ).toBe(true);
  });

  it('13 ТЗ 2.1.21: незаполненная посещаемость — задача тренеру, эскалация, автозакрытие без дублей', async () => {
    const kid = await createChild('Контроль');
    await enroll(kid.id, [slots[0]!]);
    const lesson = await todayLesson(slots[0]!, 8 * 60);
    const control = t.app.get(AttendanceService);
    const endOfDay = instantOf(addDays(today, 1), 1, TZ);
    await control.runControl(endOfDay);
    await control.runControl(endOfDay);
    const tasks = await t.prisma.task.findMany({ where: { lessonId: lesson.id } });
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({
      kind: 'ATTENDANCE_MISSING',
      assigneeId: ids.coach1,
      status: 'SUBMITTED',
    });
    // Вручную системную задачу не выполнить.
    expect(
      await status(as('admin').post(`/api/v1/tasks/${tasks[0]!.id}/actions/complete`).send({})),
    ).not.toBe(200);
    // На следующий день — администратор, старший тренер и руководство.
    await control.runControl(instantOf(addDays(today, 2), 1, TZ));
    const notices = await t.prisma.notification.findMany({
      where: { kind: 'attendance.escalation' },
    });
    expect(notices.map((n) => n.recipientUserId).sort()).toEqual(
      [ids.adm, ids.methodist, ids.head].sort(),
    );
    // Отметка закрывает задачу автоматически.
    await ok(
      as('coach1')
        .post(`/api/v1/attendance/lessons/${lesson.id}/marks`)
        .send({ childId: kid.id, status: 'PRESENT' }),
    );
    expect((await t.prisma.task.findUniqueOrThrow({ where: { id: tasks[0]!.id } })).status).toBe(
      'DONE',
    );
  });

  // -------------------------------------------------------------------------
  // Переносы и отмены (35–43)
  // -------------------------------------------------------------------------
  it('35–43: заявка тренера, согласование, отказ, отмена, праздник, замена, двойная обработка', async () => {
    const range = { from: today, to: addDays(today, 13), groupId: f.g1 };
    const list = (await lessonsOf('admin', range)).items;
    const [first, second, third] = list;
    const slotsBefore = await t.prisma.scheduleSlot.count({
      where: { groupId: f.g1, archivedAt: null },
    });
    // Тренер не переносит сам — только заявка.
    expect(
      await status(
        as('coach1')
          .post(`/api/v1/schedule/lessons/${first!.id}/reschedule`)
          .send({ date: first!.date, startTime: '18:00', endTime: '19:30', reason: 'x' }),
      ),
    ).toBe(403);
    // 35. Заявка тренера.
    const req = await ok<TransferRequestView>(
      as('coach1')
        .post(`/api/v1/schedule/lessons/${first!.id}/transfer-requests`)
        .send({ date: first!.date, startTime: '18:00', endTime: '19:30', reason: 'Соревнования' }),
      201,
    );
    expect(req.status).toBe('PENDING');
    expect(
      await t.prisma.notification.count({
        where: { kind: 'schedule.transfer_requested', recipientUserId: ids.methodist },
      }),
    ).toBe(1);
    // Чужой тренер заявку на это занятие не подаст.
    expect(
      await status(
        as('coach2')
          .post(`/api/v1/schedule/lessons/${first!.id}/transfer-requests`)
          .send({ date: first!.date, startTime: '18:00', endTime: '19:30', reason: 'x' }),
      ),
    ).toBe(404);
    // 36, 38, 42. Одобрение: перенос без изменения шаблона, связь с исходным.
    const approved = await ok<TransferRequestView>(
      as('methodist').post(`/api/v1/schedule/transfer-requests/${req.id}/approve`).send({}),
    );
    expect(approved.status).toBe('APPROVED');
    const original = await ok<LessonDetail>(
      as('admin').get(`/api/v1/schedule/lessons/${first!.id}`),
    );
    expect(original.status).toBe('RESCHEDULED');
    expect(original.replacementLessonId).toBe(approved.resultLessonId);
    const moved = await ok<LessonDetail>(
      as('admin').get(`/api/v1/schedule/lessons/${approved.resultLessonId}`),
    );
    expect(moved).toMatchObject({
      startTime: '18:00',
      origin: 'TRANSFER',
      originLessonId: first!.id,
      status: 'SCHEDULED',
    });
    expect(await t.prisma.scheduleSlot.count({ where: { groupId: f.g1, archivedAt: null } })).toBe(
      slotsBefore,
    );
    // 43. Повторная обработка невозможна.
    expect(
      await status(
        as('methodist').post(`/api/v1/schedule/transfer-requests/${req.id}/approve`).send({}),
      ),
    ).toBe(409);
    // 37. Отклонение: расписание не меняется.
    const req2 = await ok<TransferRequestView>(
      as('coach1')
        .post(`/api/v1/schedule/lessons/${second!.id}/transfer-requests`)
        .send({ date: second!.date, startTime: '19:00', endTime: '20:30', reason: 'Личное' }),
      201,
    );
    expect(
      await status(
        as('methodist').post(`/api/v1/schedule/transfer-requests/${req2.id}/reject`).send({}),
      ),
    ).toBe(400);
    await ok(
      as('methodist')
        .post(`/api/v1/schedule/transfer-requests/${req2.id}/reject`)
        .send({ comment: 'Нет свободного зала' }),
    );
    expect((await t.prisma.lesson.findUniqueOrThrow({ where: { id: second!.id } })).status).toBe(
      'SCHEDULED',
    );
    // 39. Конфликт переноса: на время другого занятия группы.
    expect(
      await status(
        as('methodist')
          .post(`/api/v1/schedule/lessons/${second!.id}/reschedule`)
          .send({ date: moved.date, startTime: '18:30', endTime: '19:00', reason: 'x' }),
      ),
    ).toBe(409);
    // 40. Отмена по вине школы: событие уведомления родителю, начисление не меняется.
    const kid = await createChild('Отмена');
    await enroll(kid.id, [slots.find((s) => s)!, ...slots.slice(1)].slice(0, 1));
    const cancelled = await ok<LessonDetail>(
      as('methodist')
        .post(`/api/v1/schedule/lessons/${second!.id}/cancel`)
        .send({ kind: 'SCHOOL', reason: 'Ремонт зала' }),
    );
    expect(cancelled).toMatchObject({ status: 'CANCELLED', cancelKind: 'SCHOOL' });
    const outbox = await t.prisma.scheduleOutboxEvent.findFirstOrThrow({
      where: { lessonId: second!.id, kind: 'LESSON_CANCELLED' },
    });
    expect(outbox.payload).toMatchObject({ chargeEffect: 'NONE', recalculation: false });
    // 42. Заменяющее занятие связано с отменённым; вторая замена невозможна.
    const replacement = await ok<LessonDetail>(
      as('methodist')
        .post(`/api/v1/schedule/lessons/${second!.id}/replacement`)
        .send({ date: addDays(today, 15), startTime: '10:00', endTime: '11:30', reason: 'Замена' }),
      201,
    );
    expect(replacement).toMatchObject({ origin: 'REPLACEMENT', originLessonId: second!.id });
    expect(
      await status(
        as('methodist')
          .post(`/api/v1/schedule/lessons/${second!.id}/replacement`)
          .send({ date: addDays(today, 16), startTime: '10:00', endTime: '11:30', reason: 'x' }),
      ),
    ).toBe(409);
    // Сроки 5/30 не утверждены — по умолчанию не применяются (замена через 15 дней прошла).
    // 41. Праздник.
    const holiday = await ok<LessonDetail>(
      as('methodist')
        .post(`/api/v1/schedule/lessons/${third!.id}/holiday`)
        .send({ reason: 'Наурыз' }),
    );
    expect(holiday.status).toBe('HOLIDAY');
    expect(holiday.events.map((e) => e.action)).toContain('holiday.manual');
  });

  // -------------------------------------------------------------------------
  // Пробные (44–53)
  // -------------------------------------------------------------------------
  it('44–53: запись, рабочий список, обратная связь, задачи 24/48 ч, повторное пробное, конверсия', async () => {
    const lesson = (
      await lessonsOf('admin', { from: today, to: addDays(today, 13), groupId: f.g1 })
    ).items[0]!;
    const kid = await createChild('Пробная');
    // 44. Запись существующего ребёнка в занятие группы.
    const booking = await ok<TrialBookingView>(
      as('adm')
        .post('/api/v1/trials')
        .send({ childId: kid.id, lessonId: lesson.id, comment: 'Звонок-напоминание' }),
      201,
    );
    expect(booking).toMatchObject({
      status: 'BOOKED',
      attempt: 1,
      group: { id: f.g1 },
      feedback: 'NONE',
    });
    expect(
      await status(as('adm').post('/api/v1/trials').send({ childId: kid.id, lessonId: lesson.id })),
    ).toBe(409);
    // 45. Ребёнок виден в рабочем списке сразу после записи.
    const listed = await ok<{ items: { id: string }[] }>(
      as('adm').get('/api/v1/children').query({ trial: 'UPCOMING' }),
    );
    expect(listed.items.map((c) => c.id)).toContain(kid.id);
    // Занятие «прошло»: сдвигаем на сегодня утром.
    await t.prisma.lesson.update({
      where: { id: lesson.id },
      data: {
        date: new Date(`${today}T00:00:00Z`),
        startMinute: 0,
        endMinute: 30,
        startsAt: instantOf(today, 0, TZ),
        endsAt: instantOf(today, 30, TZ),
      },
    });
    await ok(
      as('coach1')
        .post(`/api/v1/attendance/lessons/${lesson.id}/marks`)
        .send({ childId: kid.id, status: 'PRESENT' }),
    );
    // 47. Задача тренеру сразу после пробного; повтор фоновой проверки — без дублей.
    const trials = t.app.get(TrialsService);
    const end = instantOf(today, 30, TZ);
    await trials.runControl(new Date(end.getTime() + 60_000));
    await trials.runControl(new Date(end.getTime() + 120_000));
    const tasks = await t.prisma.task.findMany({ where: { kind: 'TRIAL_FEEDBACK' } });
    expect(tasks).toHaveLength(1);
    expect(tasks[0]!.assigneeId).toBe(ids.coach1);
    // 48. 24 ч — видно ответственному администратору; 49. 48 ч — руководителю.
    await trials.runControl(new Date(end.getTime() + 25 * 3_600_000));
    expect(
      await t.prisma.notification.count({
        where: { kind: 'trial.feedback_overdue', recipientUserId: ids.adm },
      }),
    ).toBe(1);
    expect(
      await t.prisma.notification.count({ where: { kind: 'trial.feedback_escalation' } }),
    ).toBe(0);
    await trials.runControl(new Date(end.getTime() + 49 * 3_600_000));
    expect(
      await t.prisma.notification.count({
        where: { kind: 'trial.feedback_escalation', recipientUserId: ids.head },
      }),
    ).toBe(1);
    // 46, 50. Обратная связь тренера закрывает задачу.
    expect(
      await status(
        as('coach2').post(`/api/v1/trials/${booking.id}/feedback`).send({ comment: 'x' }),
      ),
    ).toBe(404);
    expect(
      await status(
        as('coach1').post(`/api/v1/trials/${booking.id}/feedback`).send({ comment: '  ' }),
      ),
    ).toBe(400);
    await ok(
      as('coach1')
        .post(`/api/v1/trials/${booking.id}/feedback`)
        .send({ comment: 'Хорошая растяжка', recommendations: 'Начальная группа 2 раза' }),
    );
    expect((await t.prisma.task.findUniqueOrThrow({ where: { id: tasks[0]!.id } })).status).toBe(
      'DONE',
    );
    // 51. Изменение — с причиной, ревизии сохраняются.
    expect(
      await status(
        as('adm').post(`/api/v1/trials/${booking.id}/feedback`).send({ comment: 'Иначе' }),
      ),
    ).toBe(400);
    const fb = await ok<TrialFeedbackView>(
      as('adm')
        .post(`/api/v1/trials/${booking.id}/feedback`)
        .send({ comment: 'Отличная гибкость', reason: 'Уточнение', expectedVersion: 1 }),
    );
    expect(fb.indicator).toBe('FILLED');
    expect(fb.revisions.map((r) => r.version)).toEqual([2, 1]);
    // 53. Повторное пробное — следующая попытка, ребёнок в аналитике один.
    const lesson2 = (
      await lessonsOf('admin', { from: today, to: addDays(today, 13), groupId: f.g1 })
    ).items.find((l) => l.id !== lesson.id && l.displayStatus === 'SCHEDULED')!;
    const repeat = await ok<TrialBookingView>(
      as('adm').post('/api/v1/trials').send({ childId: kid.id, lessonId: lesson2.id }),
      201,
    );
    expect(repeat.attempt).toBe(2);
    // 52. Конверсия: первая продажа после пробного.
    await enroll(kid.id, [slots[0]!]);
    const sale = await t.prisma.serviceSale.findFirstOrThrow({ where: { childId: kid.id } });
    expect(sale.saleType).toBe('FIRST_SALE');
    const analytics = await ok<TrialAnalyticsResponse>(
      as('head')
        .get('/api/v1/trials/analytics')
        .query({ from: today, to: addDays(today, 13) }),
    );
    expect(analytics.totals).toMatchObject({
      bookings: 2,
      bookedChildren: 1,
      attended: 1,
      firstSales: 1,
      conversion: 100,
    });
    expect(analytics.formula.windowAgreed).toBe(false);
    expect(
      await status(as('coach1').get('/api/v1/trials/analytics').query({ from: today, to: today })),
    ).toBe(403);
  });

  // -------------------------------------------------------------------------
  // Интеграция (54–59)
  // -------------------------------------------------------------------------
  it('54–59: мощность по фактическому календарю без двойного учёта, сохранность данных, RBAC и изоляция', async () => {
    const week = { from: addDays(today, 1), to: addDays(today, 7) };
    const capacity = () =>
      ok<BranchCapacityView>(as('admin').get(`/api/v1/branches/${f.a1}/capacity`).query(week));
    const before = await capacity();
    // Две недели шаблона: внутри недели — 2 занятия по 1,5 ч.
    expect(before.totals.occupiedHours).toBe(3);
    const lessons = (await lessonsOf('admin', { ...week, groupId: f.g1 })).items;
    // 55. Перенос считается один раз, отмена освобождает часы.
    await ok(
      as('methodist')
        .post(`/api/v1/schedule/lessons/${lessons[0]!.id}/reschedule`)
        .send({ date: lessons[0]!.date, startTime: '19:00', endTime: '20:30', reason: 'x' }),
    );
    expect((await capacity()).totals.occupiedHours).toBe(3);
    await ok(
      as('methodist')
        .post(`/api/v1/schedule/lessons/${lessons[1]!.id}/cancel`)
        .send({ kind: 'SCHOOL', reason: 'x' }),
    );
    const after = await capacity();
    expect(after.totals.occupiedHours).toBe(1.5);
    expect(after.sources.find((s) => s.metric === 'Занятые часы')!.status).toBe('REAL');
    // 56–57. Группы, залы и слоты не удаляются.
    expect(await t.prisma.group.count()).toBe(1);
    expect(await t.prisma.hall.count()).toBe(4);
    await expect(t.prisma.group.delete({ where: { id: f.g1 } })).rejects.toThrow();
    // 58. Тренер видит только свои занятия; без прав — нет календаря.
    const mine = await lessonsOf('coach1', week);
    expect(mine.items.every((l) => l.coach.id === f.c1)).toBe(true);
    expect((await lessonsOf('coach2', week)).items).toHaveLength(0);
    const coachGroups = await ok<GroupListResponse>(as('coach2').get('/api/v1/group-registry'));
    expect(coachGroups.items).toHaveLength(0);
    // 59. Изоляция организаций.
    expect((await lessonsOf('admB', week)).items).toHaveLength(0);
    expect(await status(as('admB').get(`/api/v1/groups/${f.g1}/card`))).toBe(404);
    expect(await status(as('admB').get(`/api/v1/schedule/halls/${f.h1}`))).toBe(404);
  });
});
