import {
  PERMISSIONS,
  type PermissionCode,
  type SubstitutionDetail,
  type SubstitutionView,
} from '@izumrud/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { todayIso } from '../src/modules/children-parents/shared/normalize.js';
import { addDays, instantOf, isoDayOfWeek } from '../src/modules/schedule/schedule-time.js';
import { LessonGeneratorService } from '../src/modules/schedule/lesson-generator.service.js';
import { SubstitutionsService } from '../src/modules/schedule/substitutions.service.js';
import {
  createTestApp,
  createUser,
  login,
  resetDatabase,
  seedCatalog,
  type TestApp,
  createFranchiseOrganization,
} from './support/test-app.js';

/** Замены тренеров с двойным подтверждением (ТЗ 2.3.5): реальная PostgreSQL *_test. */
const P = PERMISSIONS;
const TZ = 'Asia/Almaty';
const METHODIST_PERMS: PermissionCode[] = [
  P.SCHEDULE_READ,
  P.SCHEDULE_SUBSTITUTIONS_MANAGE,
  P.SCHEDULE_SUBSTITUTIONS_APPROVE,
];
const COACH_PERMS: PermissionCode[] = [P.SCHEDULE_READ_OWN, P.SCHEDULE_SUBSTITUTIONS_CONFIRM_OWN];

describe('Замены тренеров (integration)', () => {
  let t: TestApp;
  const tokens: Record<string, string> = {};
  const ids: Record<string, string> = {};
  const coachIds: Record<string, string> = {};
  const lessonIds: Record<string, string> = {};
  let orgA: string;
  let branchA: string;
  let hallA: string;
  let childId: string;
  const today = todayIso();
  const yesterday = addDays(today, -1);
  const tomorrow = addDays(today, 1);
  const http = () => request(t.app.getHttpServer());
  const as = (who: string) => ({
    get: (url: string) => http().get(url).set('Authorization', `Bearer ${tokens[who]}`),
    post: (url: string) => http().post(url).set('Authorization', `Bearer ${tokens[who]}`),
  });
  const url = (path: string) => `/api/v1/schedule/${path}`;

  async function mkLesson(
    coach: string,
    date: string,
    startMinute: number,
    mark = false,
    hall = hallA,
  ) {
    const endMinute = startMinute + 60;
    const lesson = await t.prisma.lesson.create({
      data: {
        organizationId: orgA,
        branchId: branchA,
        hallId: hall,
        coachId: coachIds[coach]!,
        kind: 'ADDITIONAL',
        title: 'Индивидуальное (тест)',
        date: new Date(`${date}T00:00:00.000Z`),
        startMinute,
        endMinute,
        startsAt: instantOf(date, startMinute, TZ),
        endsAt: instantOf(date, endMinute, TZ),
      },
    });
    if (mark)
      await t.prisma.attendanceMark.create({
        data: {
          organizationId: orgA,
          branchId: branchA,
          lessonId: lesson.id,
          childId,
          status: 'PRESENT',
        },
      });
    return lesson.id;
  }

  const assign = (who: string, lesson: string, substitute: string, extra: object = {}) =>
    as(who)
      .post(url(`lessons/${lessonIds[lesson]}/substitution`))
      .send({ substituteCoachId: coachIds[substitute], basis: 'Болезнь тренера', ...extra });

  async function created(lesson: string, substitute = 'coach2') {
    const res = await assign('methodist', lesson, substitute);
    expect(res.status).toBe(201);
    return res.body as SubstitutionDetail;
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
      branch_manager: METHODIST_PERMS,
      coach: COACH_PERMS,
      administrator: [P.SCHEDULE_READ],
    });
    const org = await t.prisma.organization.create({ data: { name: 'Сеть A', type: 'OWN' } });
    const orgB = await createFranchiseOrganization(t.prisma, {
      data: { name: 'Франчайзи B', type: 'FRANCHISE' },
    });
    orgA = org.id;
    const branch = await t.prisma.branch.create({
      data: { organizationId: orgA, name: 'Центральный', city: 'Алматы', timeZone: TZ },
    });
    branchA = branch.id;
    hallA = (
      await t.prisma.hall.create({
        data: { organizationId: orgA, branchId: branchA, name: 'Большой' },
      })
    ).id;
    childId = (
      await t.prisma.child.create({
        data: {
          organizationId: orgA,
          lastName: 'Тестов',
          firstName: 'Ребёнок',
          birthDate: new Date('2018-04-10'),
          status: 'TRIAL',
          searchName: 'тестов ребенок',
        },
      })
    ).id;

    const users: [string, Parameters<typeof createUser>[1]][] = [
      ['admin', { email: 'admin@test.local', role: 'system_admin' }],
      [
        'methodist',
        {
          email: 'met@test.local',
          role: 'branch_manager',
          scopeType: 'ORGANIZATION',
          organizationId: orgA,
        },
      ],
      [
        'methodistB',
        {
          email: 'metb@test.local',
          role: 'branch_manager',
          scopeType: 'ORGANIZATION',
          organizationId: orgB.id,
        },
      ],
      [
        'reader',
        {
          email: 'reader@test.local',
          role: 'administrator',
          scopeType: 'ORGANIZATION',
          organizationId: orgA,
        },
      ],
      ...(['coach1', 'coach2', 'coach3', 'dual'] as const).map(
        (k) =>
          [
            k,
            {
              email: `${k}@test.local`,
              fullName: `Тренер ${k}`,
              role: 'coach',
              scopeType: 'ORGANIZATION',
              organizationId: orgA,
            },
          ] as [string, Parameters<typeof createUser>[1]],
      ),
    ];
    for (const [key, params] of users) {
      ids[key] = (await createUser(t.prisma, params)).id;
      tokens[key] = (await login(t.app, params.email)).accessToken;
    }
    // «Двойной» пользователь: тренер и методист одновременно.
    const methodistRole = await t.prisma.role.findUniqueOrThrow({
      where: { code: 'branch_manager' },
    });
    await t.prisma.accessAssignment.create({
      data: {
        userId: ids.dual!,
        roleId: methodistRole.id,
        scopeType: 'ORGANIZATION',
        organizationId: orgA,
      },
    });
    tokens.dual = (await login(t.app, 'dual@test.local')).accessToken;

    for (const key of ['coach1', 'coach2', 'coach3', 'dual']) {
      const coach = await t.prisma.coach.create({
        data: {
          organizationId: orgA,
          fullName: `Тренер ${key}`,
          userId: ids[key]!,
          branches: { create: { branchId: branchA } },
        },
      });
      coachIds[key] = coach.id;
    }
    lessonIds.past = await mkLesson('coach1', yesterday, 10 * 60, true);
    lessonIds.pastNoMarks = await mkLesson('coach1', yesterday, 12 * 60);
    lessonIds.future = await mkLesson('coach1', tomorrow, 10 * 60);
    lessonIds.future2 = await mkLesson('coach1', tomorrow, 14 * 60);
    const hall2 = await t.prisma.hall.create({
      data: { organizationId: orgA, branchId: branchA, name: 'Малый' },
    });
    lessonIds.busy2 = await mkLesson('coach2', tomorrow, 10 * 60 + 30, false, hall2.id); // пересекается с future
  });

  describe('назначение', () => {
    it('методист назначает замену: тренер занятия меняется, история, аудит, outbox', async () => {
      const sub = await created('future2');
      expect(sub.status).toBe('PENDING');
      expect(sub.displayStatus).toBe('PENDING');
      expect(sub.replacedCoach.id).toBe(coachIds.coach1);
      expect(sub.substituteCoach.id).toBe(coachIds.coach2);
      expect(sub.eligibleForPayroll).toBe(false);
      expect(sub.events.map((e) => e.action)).toEqual(['created']);
      const lesson = await t.prisma.lesson.findUniqueOrThrow({ where: { id: lessonIds.future2 } });
      expect(lesson.coachId).toBe(coachIds.coach2);
      expect(lesson.slotId).toBeNull();
      expect(
        await t.prisma.lessonEvent.count({
          where: { lessonId: lessonIds.future2, action: 'coach_substituted' },
        }),
      ).toBe(1);
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'schedule.substitution_created', entityId: sub.id },
        }),
      ).toBe(1);
      expect(
        await t.prisma.scheduleOutboxEvent.count({
          where: { kind: 'COACH_SUBSTITUTED', lessonId: lessonIds.future2 },
        }),
      ).toBe(1);
      // Тренер занятия теперь замещающий: видит свою замену.
      const mine = await as('coach2').get(url('substitutions?mine=true'));
      expect(mine.status).toBe(200);
      expect((mine.body.items as SubstitutionView[]).map((s) => s.id)).toEqual([sub.id]);
    });

    it('права и область: тренер, читатель, чужая организация', async () => {
      expect((await assign('coach1', 'future', 'coach2')).status).toBe(403);
      expect((await assign('reader', 'future', 'coach2')).status).toBe(403);
      expect((await assign('methodistB', 'future', 'coach2')).status).toBe(404);
      expect(await t.prisma.coachSubstitution.count()).toBe(0);
    });

    it('валидация: основание обязательно, тот же тренер, чужой/неизвестный тренер', async () => {
      expect((await assign('methodist', 'future', 'coach2', { basis: '  ' })).status).toBe(400);
      expect((await assign('methodist', 'future', 'coach1')).status).toBe(400);
      const other = await t.prisma.organization.create({ data: { name: 'Другая', type: 'OWN' } });
      const foreign = await t.prisma.coach.create({
        data: { organizationId: other.id, fullName: 'Чужой тренер' },
      });
      const res = await as('methodist')
        .post(url(`lessons/${lessonIds.future}/substitution`))
        .send({ substituteCoachId: foreign.id, basis: 'x' });
      expect(res.status).toBe(400);
    });

    it('конфликт расписания замещающего блокирует назначение', async () => {
      const res = await assign('methodist', 'future', 'coach2', {}); // busy2 пересекается
      // coach2 занят в 10:30–11:30, занятие 10:00–11:00
      expect(res.status).toBe(409);
      expect(await t.prisma.coachSubstitution.count()).toBe(0);
      const lesson = await t.prisma.lesson.findUniqueOrThrow({ where: { id: lessonIds.future } });
      expect(lesson.coachId).toBe(coachIds.coach1);
    });

    it('вторая действующая замена на занятие невозможна, после отмены — можно', async () => {
      const first = await created('future2');
      expect((await assign('methodist', 'future2', 'coach3')).status).toBe(409);
      const cancel = await as('methodist')
        .post(url(`substitutions/${first.id}/cancel`))
        .send({ reason: 'Ошибка назначения' });
      expect(cancel.status).toBe(200);
      expect((await assign('methodist', 'future2', 'coach3')).status).toBe(201);
    });

    it('идемпотентность по requestKey', async () => {
      const a = await assign('methodist', 'future2', 'coach3', { requestKey: 'key-1' });
      const b = await assign('methodist', 'future2', 'coach3', { requestKey: 'key-1' });
      expect(a.status).toBe(201);
      expect(b.status).toBe(201);
      expect((b.body as SubstitutionDetail).id).toBe((a.body as SubstitutionDetail).id);
      expect(await t.prisma.coachSubstitution.count()).toBe(1);
      const other = await assign('methodist', 'future', 'coach3', { requestKey: 'key-1' });
      expect(other.status).toBe(409);
    });

    it('гонка: два одновременных назначения на одно занятие — успешно ровно одно', async () => {
      const [a, b] = await Promise.all([
        assign('methodist', 'future2', 'coach2'),
        assign('methodist', 'future2', 'coach3'),
      ]);
      expect([a.status, b.status].sort()).toEqual([201, 409]);
      expect(
        await t.prisma.coachSubstitution.count({
          where: { lessonId: lessonIds.future2, status: { not: 'CANCELLED' } },
        }),
      ).toBe(1);
    });
  });

  describe('подтверждения и статусная машина', () => {
    it('Ожидает → Проведена, ожидает → Подтверждена; только после обоих; зарплатный флаг', async () => {
      const sub = await created('past');
      // Занятие прошло и отмечено → вычисляемый статус.
      const detail = (await as('methodist').get(url(`substitutions/${sub.id}`)))
        .body as SubstitutionDetail;
      expect(detail.displayStatus).toBe('HELD_AWAITING_CONFIRMATION');
      expect(detail.displayStatusLabel).toBe('Проведена, ожидает подтверждения');
      expect(detail.lessonHeld && detail.attendanceMarked).toBe(true);

      const s = await as('coach2').post(url(`substitutions/${sub.id}/confirm-substitute`));
      expect(s.status).toBe(200);
      const afterFirst = s.body as SubstitutionDetail;
      expect(afterFirst.status).toBe('PENDING');
      expect(afterFirst.substituteConfirmation.confirmed).toBe(true);
      expect(afterFirst.methodistConfirmation.confirmed).toBe(false);
      expect(afterFirst.eligibleForPayroll).toBe(false);

      const m = await as('methodist').post(url(`substitutions/${sub.id}/confirm-methodist`));
      expect(m.status).toBe(200);
      const done = m.body as SubstitutionDetail;
      expect(done.status).toBe('CONFIRMED');
      expect(done.displayStatus).toBe('CONFIRMED');
      expect(done.eligibleForPayroll).toBe(true);
      expect(done.confirmedAt).not.toBeNull();
      expect(done.events.map((e) => e.action)).toEqual([
        'created',
        'substitute_confirmed',
        'methodist_confirmed',
        'confirmed',
      ]);
    });

    it('подтверждение до проведения и без отметок посещаемости запрещено', async () => {
      const future = await created('future2');
      expect(
        (await as('coach2').post(url(`substitutions/${future.id}/confirm-substitute`))).status,
      ).toBe(409);
      expect(
        (await as('methodist').post(url(`substitutions/${future.id}/confirm-methodist`))).status,
      ).toBe(409);
      const noMarks = await created('pastNoMarks', 'coach3');
      expect(
        (await as('coach3').post(url(`substitutions/${noMarks.id}/confirm-substitute`))).status,
      ).toBe(409);
      expect(
        (await as('methodist').get(url(`substitutions/${noMarks.id}`))).body.displayStatus,
      ).toBe('PENDING');
    });

    it('замещающий подтверждает только свою замену; заменяемый и посторонний — нет', async () => {
      const sub = await created('past');
      expect(
        (await as('coach1').post(url(`substitutions/${sub.id}/confirm-substitute`))).status,
      ).toBe(403);
      expect(
        (await as('coach3').post(url(`substitutions/${sub.id}/confirm-substitute`))).status,
      ).toBe(404);
      // Методист без связи с замещающим тренером не подтверждает «за него».
      expect(
        (await as('methodist').post(url(`substitutions/${sub.id}/confirm-substitute`))).status,
      ).toBe(403);
      expect(
        (await as('admin').post(url(`substitutions/${sub.id}/confirm-substitute`))).status,
      ).toBe(403);
      expect(
        (await as('coach2').post(url(`substitutions/${sub.id}/confirm-methodist`))).status,
      ).toBe(403);
      expect(
        (await as('reader').post(url(`substitutions/${sub.id}/confirm-methodist`))).status,
      ).toBe(403);
      expect(
        (await as('methodistB').post(url(`substitutions/${sub.id}/confirm-methodist`))).status,
      ).toBe(404);
      expect(
        await t.prisma.coachSubstitution.count({ where: { substituteConfirmedAt: { not: null } } }),
      ).toBe(0);
    });

    it('методист не может быть замещающим (одно лицо)', async () => {
      const sub = await created('past', 'dual');
      const res = await as('dual').post(url(`substitutions/${sub.id}/confirm-methodist`));
      expect(res.status).toBe(403);
      // Но как замещающий тренер он подтвердить может.
      expect(
        (await as('dual').post(url(`substitutions/${sub.id}/confirm-substitute`))).status,
      ).toBe(200);
      // Другой методист завершает.
      const final = await as('methodist').post(url(`substitutions/${sub.id}/confirm-methodist`));
      expect((final.body as SubstitutionDetail).status).toBe('CONFIRMED');
    });

    it('повторное подтверждение идемпотентно: без новых событий и записей аудита', async () => {
      const sub = await created('past');
      const first = await as('coach2').post(url(`substitutions/${sub.id}/confirm-substitute`));
      const again = await as('coach2').post(url(`substitutions/${sub.id}/confirm-substitute`));
      expect(again.status).toBe(200);
      expect(again.body.substituteConfirmation.at).toBe(first.body.substituteConfirmation.at);
      expect(
        await t.prisma.coachSubstitutionEvent.count({
          where: { substitutionId: sub.id, action: 'substitute_confirmed' },
        }),
      ).toBe(1);
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'schedule.substitution_substitute_confirmed', entityId: sub.id },
        }),
      ).toBe(1);
    });

    it('гонка: параллельные подтверждения методиста дают одну отметку', async () => {
      const sub = await created('past');
      await as('coach2').post(url(`substitutions/${sub.id}/confirm-substitute`));
      const res = await Promise.all([
        as('methodist').post(url(`substitutions/${sub.id}/confirm-methodist`)),
        as('methodist').post(url(`substitutions/${sub.id}/confirm-methodist`)),
        as('admin').post(url(`substitutions/${sub.id}/confirm-methodist`)),
      ]);
      expect(res.map((r) => r.status)).toEqual([200, 200, 200]);
      expect(
        await t.prisma.coachSubstitutionEvent.count({
          where: { substitutionId: sub.id, action: 'confirmed' },
        }),
      ).toBe(1);
      expect(
        await t.prisma.coachSubstitutionEvent.count({
          where: { substitutionId: sub.id, action: 'methodist_confirmed' },
        }),
      ).toBe(1);
    });
  });

  describe('отмена', () => {
    it('причина обязательна; тренер возвращается заменяемому; повтор идемпотентен', async () => {
      const sub = await created('future2');
      expect(
        (
          await as('methodist')
            .post(url(`substitutions/${sub.id}/cancel`))
            .send({ reason: ' ' })
        ).status,
      ).toBe(400);
      expect(
        (
          await as('coach2')
            .post(url(`substitutions/${sub.id}/cancel`))
            .send({ reason: 'x' })
        ).status,
      ).toBe(403);
      const res = await as('methodist')
        .post(url(`substitutions/${sub.id}/cancel`))
        .send({ reason: 'Тренер выздоровел' });
      expect(res.status).toBe(200);
      const body = res.body as SubstitutionDetail;
      expect(body.status).toBe('CANCELLED');
      expect(body.cancelReason).toBe('Тренер выздоровел');
      expect(body.events.map((e) => e.action)).toEqual(['created', 'cancelled']);
      expect(
        (await t.prisma.lesson.findUniqueOrThrow({ where: { id: lessonIds.future2 } })).coachId,
      ).toBe(coachIds.coach1);
      const again = await as('methodist')
        .post(url(`substitutions/${sub.id}/cancel`))
        .send({ reason: 'ещё раз' });
      expect(again.status).toBe(200);
      expect(
        await t.prisma.coachSubstitutionEvent.count({
          where: { substitutionId: sub.id, action: 'cancelled' },
        }),
      ).toBe(1);
      // Отменённую подтвердить нельзя.
      expect(
        (await as('coach2').post(url(`substitutions/${sub.id}/confirm-substitute`))).status,
      ).toBe(409);
    });

    it('подтверждённую замену отменить нельзя', async () => {
      const sub = await created('past');
      await as('coach2').post(url(`substitutions/${sub.id}/confirm-substitute`));
      await as('methodist').post(url(`substitutions/${sub.id}/confirm-methodist`));
      const res = await as('methodist')
        .post(url(`substitutions/${sub.id}/cancel`))
        .send({ reason: 'поздно' });
      expect(res.status).toBe(409);
      expect(
        (await t.prisma.coachSubstitution.findUniqueOrThrow({ where: { id: sub.id } })).status,
      ).toBe('CONFIRMED');
    });
  });

  describe('чтение и область', () => {
    it('тренер видит только свои замены, чужая организация — ничего', async () => {
      const sub = await created('future2');
      const l3 = (await as('coach3').get(url('substitutions'))).body.items as SubstitutionView[];
      expect(l3).toEqual([]);
      expect((await as('coach3').get(url(`substitutions/${sub.id}`))).status).toBe(404);
      expect((await as('methodistB').get(url(`substitutions/${sub.id}`))).status).toBe(404);
      expect((await as('methodistB').get(url('substitutions'))).body.meta.total).toBe(0);
      expect((await as('coach1').get(url('substitutions'))).body.meta.total).toBe(1);
      expect((await as('methodist').get(url('substitutions'))).body.meta.total).toBe(1);
      const byLesson = await as('methodist').get(
        url(`substitutions?lessonId=${lessonIds.future2}&pageSize=1`),
      );
      expect(byLesson.body.items.map((i: SubstitutionView) => i.id)).toEqual([sub.id]);
      const otherLesson = await as('methodist').get(
        url(`substitutions?lessonId=${lessonIds.future}`),
      );
      expect(otherLesson.body.meta.total).toBe(0);
      // total точный независимо от размера страницы
      await created('pastNoMarks', 'coach3');
      const paged = await as('methodist').get(url('substitutions?pageSize=1&page=2'));
      expect(paged.body.items).toHaveLength(1);
      expect(paged.body.meta).toMatchObject({ page: 2, pageSize: 1, total: 2, totalPages: 2 });
      const filtered = await as('methodist').get(url('substitutions?status=PENDING'));
      expect(filtered.body.items).toHaveLength(2);
      expect(filtered.body.meta).toMatchObject({ page: 1, pageSize: 20, total: 2, totalPages: 1 });
      expect(
        (await as('methodist').get(url('substitutions?status=CONFIRMED'))).body.items,
      ).toHaveLength(0);
    });
  });

  describe('смена тренера/зала группы (retargetFuture)', () => {
    it('занятие с действующей заменой сохраняет замещающего, меняется только зал', async () => {
      const direction = await t.prisma.direction.create({ data: { name: 'Гимнастика (тест)' } });
      const hall2 = await t.prisma.hall.create({
        data: { organizationId: orgA, branchId: branchA, name: 'Новый зал' },
      });
      const group = await t.prisma.group.create({
        data: {
          organizationId: orgA,
          branchId: branchA,
          name: 'Группа замен',
          directionId: direction.id,
          level: 'BEGINNER',
          coachId: coachIds.coach1!,
          hallId: hallA,
        },
      });
      const slot = await t.prisma.scheduleSlot.create({
        data: {
          groupId: group.id,
          branchId: branchA,
          hallId: hallA,
          coachId: coachIds.coach1!,
          // День шаблона не совпадает с датами занятий теста: проекция шаблона не создаёт конфликтов.
          dayOfWeek: isoDayOfWeek(addDays(today, 4)),
          startMinute: 16 * 60,
          endMinute: 17 * 60,
        },
      });
      const mkRegular = async (date: string, startMinute: number) =>
        (
          await t.prisma.lesson.create({
            data: {
              organizationId: orgA,
              branchId: branchA,
              hallId: hallA,
              coachId: coachIds.coach1!,
              groupId: group.id,
              slotId: slot.id,
              kind: 'REGULAR',
              date: new Date(`${date}T00:00:00.000Z`),
              startMinute,
              endMinute: startMinute + 60,
              startsAt: instantOf(date, startMinute, TZ),
              endsAt: instantOf(date, startMinute + 60, TZ),
            },
          })
        ).id;
      const substituted = await mkRegular(addDays(today, 2), 16 * 60);
      const plain = await mkRegular(addDays(today, 3), 16 * 60);
      const res = await as('methodist')
        .post(url(`lessons/${substituted}/substitution`))
        .send({ substituteCoachId: coachIds.coach2, basis: 'Болезнь' });
      expect(res.status).toBe(201);

      const moved = await t.prisma.$transaction((tx) =>
        t.app
          .get(LessonGeneratorService)
          .retargetFuture(tx, group.id, { coachId: coachIds.coach3!, hallId: hall2.id }),
      );
      expect(moved).toBe(1); // тренер сменён только у занятия без замены
      const a = await t.prisma.lesson.findUniqueOrThrow({ where: { id: substituted } });
      const b = await t.prisma.lesson.findUniqueOrThrow({ where: { id: plain } });
      expect(a.coachId).toBe(coachIds.coach2);
      expect(a.hallId).toBe(hall2.id);
      expect(b.coachId).toBe(coachIds.coach3);
      expect(b.hallId).toBe(hall2.id);
    });
  });

  describe('защита на уровне БД', () => {
    it('частичный UNIQUE, CHECK, триггеры неизменяемости и append-only истории', async () => {
      const sub = await created('future2');
      const base = {
        organizationId: orgA,
        branchId: branchA,
        lessonId: lessonIds.future2!,
        replacedCoachId: coachIds.coach1!,
        substituteCoachId: coachIds.coach3!,
        basis: 'прямая вставка',
      };
      await expect(t.prisma.coachSubstitution.create({ data: base })).rejects.toThrow();
      await expect(
        t.prisma.coachSubstitution.create({
          data: { ...base, lessonId: lessonIds.future!, substituteCoachId: coachIds.coach1! },
        }),
      ).rejects.toThrow();
      // CONFIRMED без отметок невозможен.
      await expect(
        t.prisma.coachSubstitution.update({ where: { id: sub.id }, data: { status: 'CONFIRMED' } }),
      ).rejects.toThrow();
      // Флаг зарплаты без CONFIRMED невозможен.
      await expect(
        t.prisma.coachSubstitution.update({
          where: { id: sub.id },
          data: { payrollEligible: true },
        }),
      ).rejects.toThrow();
      // Основание и тренеры неизменяемы; удаление запрещено.
      await expect(
        t.prisma.coachSubstitution.update({ where: { id: sub.id }, data: { basis: 'иное' } }),
      ).rejects.toThrow();
      await expect(t.prisma.coachSubstitution.delete({ where: { id: sub.id } })).rejects.toThrow();
      // История неизменяема.
      const event = await t.prisma.coachSubstitutionEvent.findFirstOrThrow({
        where: { substitutionId: sub.id },
      });
      await expect(
        t.prisma.coachSubstitutionEvent.update({ where: { id: event.id }, data: { reason: 'x' } }),
      ).rejects.toThrow();
      await expect(
        t.prisma.coachSubstitutionEvent.delete({ where: { id: event.id } }),
      ).rejects.toThrow();
      // Терминальная запись — только чтение.
      await as('methodist')
        .post(url(`substitutions/${sub.id}/cancel`))
        .send({ reason: 'тест' });
      await expect(
        t.prisma.coachSubstitution.update({
          where: { id: sub.id },
          data: { cancelReason: 'правка' },
        }),
      ).rejects.toThrow();
    });
  });

  describe('выборка для зарплаты (B8)', () => {
    it('только подтверждённые, по периоду, одна запись на занятие, без сумм', async () => {
      const service = t.app.get(SubstitutionsService);
      const confirmed = await created('past');
      await created('pastNoMarks', 'coach3'); // не подтверждена
      const cancelled = await created('future2');
      await as('methodist')
        .post(url(`substitutions/${cancelled.id}/cancel`))
        .send({ reason: 'отмена' });
      await as('coach2').post(url(`substitutions/${confirmed.id}/confirm-substitute`));
      await as('methodist').post(url(`substitutions/${confirmed.id}/confirm-methodist`));

      const rows = await service.confirmedForPayroll({
        from: yesterday,
        to: yesterday,
        organizationId: orgA,
      });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        substitutionId: confirmed.id,
        lessonId: lessonIds.past,
        replacedCoachId: coachIds.coach1,
        substituteCoachId: coachIds.coach2,
        date: yesterday,
      });
      expect(Object.keys(rows[0]!).some((k) => /amount|sum|money|rate/i.test(k))).toBe(false);
      expect(await service.confirmedForPayroll({ from: tomorrow, to: tomorrow })).toHaveLength(0);
      const viaApi = await as('methodist').get(url('substitutions?payrollEligible=true'));
      expect(viaApi.body.items).toHaveLength(1);
    });
  });
});
