import {
  PERMISSIONS,
  type ChildLifecycleView,
  type ExpulsionLeaveReasonsView,
  type LeaveReasonView,
  type LeaveReport,
} from '@izumrud/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createTestApp,
  createUser,
  login,
  resetDatabase,
  seedCatalog,
  type TestApp,
} from './support/test-app.js';

/**
 * Жизненный цикл ребёнка и причины ухода (ТЗ 2.4.1, 2.5.3; B11) на реальной PostgreSQL (*_test).
 * Данные синтетические; «ИИН» и медицинские сведения — заведомо фиктивные маркеры для проверки утечек.
 */
const P = PERMISSIONS;
const FAKE_IIN_CIPHERTEXT = 'synthetic-iin-ciphertext-MARKER-000';
const MEDICAL_MARKER = 'synthetic-medical-MARKER';

describe('Жизненный цикл и причины ухода (integration)', () => {
  let t: TestApp;
  const tokens: Record<string, string> = {};
  const f: Record<string, string> = {};
  const http = () => request(t.app.getHttpServer());
  const as = (who: string) => ({
    get: (url: string) => http().get(url).set('Authorization', `Bearer ${tokens[who]}`),
    post: (url: string) => http().post(url).set('Authorization', `Bearer ${tokens[who]}`),
    patch: (url: string) => http().patch(url).set('Authorization', `Bearer ${tokens[who]}`),
  });
  async function ok<T>(p: PromiseLike<request.Response>, status = 200): Promise<T> {
    const res = await p;
    if (res.status !== status)
      throw new Error(`expected ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body as T;
  }
  const status = async (p: PromiseLike<request.Response>) => (await p).status;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    await seedCatalog(t.prisma, {
      network_manager: [
        P.CHILDREN_READ,
        P.CHILDREN_LIFECYCLE_READ,
        P.CHILDREN_HISTORY_READ,
        P.TRIALS_READ,
        P.SERVICES_READ,
        P.ATTENDANCE_READ,
        P.FINANCE_READ,
        P.CLIENT_WORK_MANAGE,
        P.CLIENT_WORK_CONFIGURE,
        P.CLIENT_WORK_ANALYTICS_READ,
      ],
      // Руководитель филиала: лента без финансов/пробных/услуг/посещаемости.
      branch_manager: [P.CHILDREN_READ, P.CHILDREN_LIFECYCLE_READ, P.CLIENT_WORK_ANALYTICS_READ],
      administrator: [P.CHILDREN_READ, P.CLIENT_WORK_MANAGE],
      coach: [P.CHILDREN_READ],
    });
    const db = t.prisma;
    const orgA = await db.organization.create({ data: { name: 'Орг A', type: 'OWN' } });
    const orgB = await db.organization.create({ data: { name: 'Орг B', type: 'OWN' } });
    const a1 = await db.branch.create({ data: { organizationId: orgA.id, name: 'A1' } });
    const a2 = await db.branch.create({ data: { organizationId: orgA.id, name: 'A2' } });
    const b1 = await db.branch.create({ data: { organizationId: orgB.id, name: 'B1' } });
    Object.assign(f, { orgA: orgA.id, orgB: orgB.id, a1: a1.id, a2: a2.id, b1: b1.id });

    const net = await createUser(db, { email: 'net@test.local', role: 'network_manager' });
    const bm = await createUser(db, {
      email: 'bm@test.local',
      role: 'branch_manager',
      scopeType: 'BRANCH',
      organizationId: orgA.id,
      branchId: a1.id,
    });
    const adm = await createUser(db, {
      email: 'adm@test.local',
      fullName: 'Админ Ответственный',
      role: 'administrator',
      scopeType: 'BRANCH',
      organizationId: orgA.id,
      branchId: a1.id,
    });
    await createUser(db, {
      email: 'adm2@test.local',
      role: 'administrator',
      scopeType: 'BRANCH',
      organizationId: orgA.id,
      branchId: a2.id,
    });
    await createUser(db, {
      email: 'coach@test.local',
      role: 'coach',
      scopeType: 'BRANCH',
      organizationId: orgA.id,
      branchId: a1.id,
    });
    f.net = net.id;
    f.bm = bm.id;
    f.adm = adm.id;
    for (const [k, e] of [
      ['net', 'net@test.local'],
      ['bm', 'bm@test.local'],
      ['adm', 'adm@test.local'],
      ['adm2', 'adm2@test.local'],
      ['coach', 'coach@test.local'],
    ] as const)
      tokens[k] = (await login(t.app, e)).accessToken;

    // --- Ребёнок с историей ---------------------------------------------------
    const child = await db.child.create({
      data: {
        organizationId: orgA.id,
        lastName: 'Синтетиков',
        firstName: 'Жизнь',
        searchName: 'синтетиков жизнь',
        birthDate: new Date('2018-03-03T00:00:00Z'),
        status: 'EXPELLED',
        iinEncrypted: FAKE_IIN_CIPHERTEXT,
        iinHash: 'f'.repeat(64),
        iinKeyVersion: 1,
        createdById: adm.id,
        createdAt: new Date('2026-01-05T08:00:00Z'),
      },
    });
    f.child = child.id;
    await db.childBranch.create({
      data: { childId: child.id, branchId: a1.id, organizationId: orgA.id },
    });
    await db.childStatusHistory.createMany({
      data: [
        { childId: child.id, newStatus: 'TRIAL', changedAt: new Date('2026-01-05T08:00:00Z') },
        {
          childId: child.id,
          previousStatus: 'TRIAL',
          newStatus: 'ACTIVE',
          changedAt: new Date('2026-01-20T08:00:00Z'),
        },
        {
          childId: child.id,
          previousStatus: 'ACTIVE',
          newStatus: 'EXPELLED',
          reason: 'Отчисление',
          changedAt: new Date('2026-03-31T08:00:00Z'),
        },
      ],
    });
    await db.childResponsibleAdmin.create({
      data: {
        childId: child.id,
        branchId: a1.id,
        organizationId: orgA.id,
        userId: adm.id,
        validFrom: new Date('2026-01-05T08:00:00Z'),
      },
    });
    // Медицинские сведения — не должны попасть в ленту.
    await db.childMedicalSuspension.create({
      data: { childId: child.id, startsOn: new Date('2026-02-01'), reason: MEDICAL_MARKER },
    });

    const hall = await db.hall.create({
      data: { organizationId: orgA.id, branchId: a1.id, name: 'Зал' },
    });
    const coach = await db.coach.create({
      data: { organizationId: orgA.id, fullName: 'Тренер Тестовый' },
    });
    // Индивидуальные занятия ребёнка — без группы (регулярные требуют группу).
    const mkLesson = (date: string, kind: 'TRIAL' | 'INDIVIDUAL' = 'INDIVIDUAL') =>
      db.lesson.create({
        data: {
          organizationId: orgA.id,
          branchId: a1.id,
          hallId: hall.id,
          coachId: coach.id,
          kind,
          ...(kind === 'INDIVIDUAL' ? { childId: child.id } : {}),
          date: new Date(`${date}T00:00:00Z`),
          startMinute: 600,
          endMinute: 660,
          startsAt: new Date(`${date}T05:00:00Z`),
          endsAt: new Date(`${date}T06:00:00Z`),
        },
      });
    const trialLesson = await mkLesson('2026-01-10', 'TRIAL');
    const booking = await db.trialBooking.create({
      data: {
        organizationId: orgA.id,
        branchId: a1.id,
        childId: child.id,
        lessonId: trialLesson.id,
        coachId: coach.id,
        status: 'ATTENDED',
        createdAt: new Date('2026-01-06T08:00:00Z'),
      },
    });
    await db.trialFeedback.create({
      data: {
        trialBookingId: booking.id,
        comment: 'Синтетический отзыв тренера',
        authorId: net.id,
      },
    });

    const tariff = await db.tariff.create({
      data: { name: 'Группа 8 занятий', category: 'GROUP' },
    });
    const service = await db.childService.create({
      data: {
        organizationId: orgA.id,
        childId: child.id,
        branchId: a1.id,
        tariffId: tariff.id,
        category: 'GROUP',
        startDate: new Date('2026-01-20'),
        saleType: 'FIRST_SALE',
        status: 'ENDED',
        endedOn: new Date('2026-03-31'),
        endReason: 'EXPELLED',
      },
    });
    f.service = service.id;
    await db.serviceSale.create({
      data: {
        serviceId: service.id,
        childId: child.id,
        saleType: 'FIRST_SALE',
        attribution: 'SALES',
        finalPrice: '25000.00',
        soldAt: new Date('2026-01-19T08:00:00Z'),
        branchId: a1.id,
      },
    });
    const method = await db.paymentMethod.create({
      data: { organizationId: orgA.id, name: 'Наличные' },
    });
    await db.payment.create({
      data: {
        organizationId: orgA.id,
        branchId: a1.id,
        childId: child.id,
        methodId: method.id,
        amount: '25000.00',
        paidOn: new Date('2026-01-21'),
      },
    });
    await db.debtSnapshot.create({
      data: {
        childId: child.id,
        organizationId: orgA.id,
        branchId: a1.id,
        month: new Date('2026-02-01'),
        debt: '12500.00',
      },
    });
    // Перерасчёт по болезни (медицинское основание) — не показывается; по отпуску — показывается.
    for (const kind of ['SICK', 'VACATION'] as const)
      await db.recalculationRequest.create({
        data: {
          organizationId: orgA.id,
          branchId: a1.id,
          childId: child.id,
          serviceId: service.id,
          kind,
          periodFrom: new Date('2026-02-10'),
          periodTo: new Date('2026-02-20'),
          days: 10,
          basis: kind === 'SICK' ? MEDICAL_MARKER : 'Заявление',
          warnings: [],
        },
      });
    // Посещаемость: февраль — 1 присутствие, 2 пропуска подряд, болезнь.
    for (const [date, st] of [
      ['2026-02-02', 'PRESENT'],
      ['2026-02-04', 'ABSENT'],
      ['2026-02-06', 'ABSENT'],
      ['2026-02-09', 'SICK'],
    ] as const) {
      const lesson = await mkLesson(date);
      await db.attendanceMark.create({
        data: {
          organizationId: orgA.id,
          branchId: a1.id,
          lessonId: lesson.id,
          childId: child.id,
          status: st,
          comment: st === 'SICK' ? MEDICAL_MARKER : null,
        },
      });
    }
    const contact = await db.childContact.create({
      data: {
        childId: child.id,
        branchId: a1.id,
        adminUserId: adm.id,
        contactedAt: new Date('2026-04-01T09:00:00Z'),
        type: 'CALL',
        result: 'Обсудили уход',
      },
    });
    f.contact = contact.id;
    await db.integrationOutboxEvent.create({
      data: {
        organizationId: orgA.id,
        branchId: a1.id,
        kind: 'LEAVE_REASON_SURVEY',
        entityType: 'Child',
        entityId: child.id,
        childId: child.id,
        payload: { secret: 'synthetic-crm-payload-MARKER' },
        dedupeKey: `survey:${child.id}`,
        status: 'NOT_CONNECTED',
      },
    });
    const expulsion = await db.childExpulsion.create({
      data: {
        organizationId: orgA.id,
        childId: child.id,
        branchId: a1.id,
        expelledOn: new Date('2026-03-31'),
        reason: 'Заявление родителя',
        createdById: adm.id,
        createdAt: new Date('2026-03-31T08:00:00Z'),
      },
    });
    f.expulsion = expulsion.id;

    // Второй ребёнок (A1) и ребёнок другой организации — для отчёта и области.
    const child2 = await db.child.create({
      data: {
        organizationId: orgA.id,
        lastName: 'Второй',
        firstName: 'Тест',
        searchName: 'второй тест',
        birthDate: new Date('2017-01-01T00:00:00Z'),
        status: 'EXPELLED',
      },
    });
    await db.childBranch.create({
      data: { childId: child2.id, branchId: a1.id, organizationId: orgA.id },
    });
    const exp2 = await db.childExpulsion.create({
      data: {
        organizationId: orgA.id,
        childId: child2.id,
        branchId: a1.id,
        expelledOn: new Date('2026-03-15'),
        reason: 'Переезд',
      },
    });
    f.child2 = child2.id;
    f.exp2 = exp2.id;
    const childB = await db.child.create({
      data: {
        organizationId: orgB.id,
        lastName: 'Чужой',
        firstName: 'Тест',
        searchName: 'чужой тест',
        birthDate: new Date('2017-01-01T00:00:00Z'),
        status: 'EXPELLED',
      },
    });
    await db.childBranch.create({
      data: { childId: childB.id, branchId: b1.id, organizationId: orgB.id },
    });
    await db.childExpulsion.create({
      data: {
        organizationId: orgB.id,
        childId: childB.id,
        branchId: b1.id,
        expelledOn: new Date('2026-03-20'),
        reason: 'Другое',
      },
    });
    f.childB = childB.id;
  });

  afterAll(async () => {
    await t?.close();
  });

  // -------------------------------------------------------------------------
  describe('Справочник причин', () => {
    it('пустой по умолчанию; создание — только client_work.configure уровня организации', async () => {
      expect(
        await ok<LeaveReasonView[]>(
          as('net').get(`/api/v1/leave-reasons?organizationId=${f.orgA}`),
        ),
      ).toEqual([]);
      expect(
        await status(
          as('adm').post('/api/v1/leave-reasons').send({ organizationId: f.orgA, name: 'X' }),
        ),
      ).toBe(403);
      const r1 = await ok<LeaveReasonView>(
        as('net').post('/api/v1/leave-reasons').send({ organizationId: f.orgA, name: 'Переезд' }),
        201,
      );
      const r2 = await ok<LeaveReasonView>(
        as('net')
          .post('/api/v1/leave-reasons')
          .send({ organizationId: f.orgA, name: 'Расписание не подходит' }),
        201,
      );
      const r3 = await ok<LeaveReasonView>(
        as('net').post('/api/v1/leave-reasons').send({ organizationId: f.orgA, name: 'Архивная' }),
        201,
      );
      Object.assign(f, { r1: r1.id, r2: r2.id, r3: r3.id });
      expect(
        await status(
          as('net').post('/api/v1/leave-reasons').send({ organizationId: f.orgA, name: 'переезд' }),
        ),
      ).toBe(409);
      const rb = await ok<LeaveReasonView>(
        as('net').post('/api/v1/leave-reasons').send({ organizationId: f.orgB, name: 'Чужая' }),
        201,
      );
      f.rB = rb.id;
      await ok(as('net').patch(`/api/v1/leave-reasons/${r3.id}`).send({ active: false }));
      const listAdm = await ok<LeaveReasonView[]>(
        as('adm').get(`/api/v1/leave-reasons?organizationId=${f.orgA}&includeInactive=true`),
      );
      expect(listAdm.map((r) => r.name)).toEqual(['Переезд', 'Расписание не подходит']);
      expect(
        (
          await ok<LeaveReasonView[]>(
            as('net').get(`/api/v1/leave-reasons?organizationId=${f.orgA}&includeInactive=true`),
          )
        ).length,
      ).toBe(3);
      // Администратор филиала орг. A не видит справочник орг. B; тренер — без права.
      expect(await status(as('adm').get(`/api/v1/leave-reasons?organizationId=${f.orgB}`))).toBe(
        403,
      );
      expect(await status(as('coach').get(`/api/v1/leave-reasons?organizationId=${f.orgA}`))).toBe(
        403,
      );
      // Удаления нет — запрещено БД.
      await expect(t.prisma.leaveReason.delete({ where: { id: r3.id } })).rejects.toThrow();
    });
  });

  // -------------------------------------------------------------------------
  describe('Причины ухода ADMIN / PARENT', () => {
    const url = () => `/api/v1/children/${f.child}/leave-reasons`;

    it('ADMIN — только по справочнику своей организации, активная причина', async () => {
      expect(
        await status(
          as('adm')
            .post(url())
            .send({ expulsionId: f.expulsion, source: 'ADMIN', comment: 'текст' }),
        ),
      ).toBe(400);
      expect(
        await status(
          as('adm').post(url()).send({ expulsionId: f.expulsion, source: 'ADMIN', reasonId: f.rB }),
        ),
      ).toBe(400);
      expect(
        await status(
          as('adm').post(url()).send({ expulsionId: f.expulsion, source: 'ADMIN', reasonId: f.r3 }),
        ),
      ).toBe(400);
      // Чужое отчисление (другого ребёнка) — 404.
      expect(
        await status(
          as('adm').post(url()).send({ expulsionId: f.exp2, source: 'ADMIN', reasonId: f.r1 }),
        ),
      ).toBe(404);
    });

    it('без права/вне области: 403/404', async () => {
      expect(
        await status(
          as('coach')
            .post(url())
            .send({ expulsionId: f.expulsion, source: 'ADMIN', reasonId: f.r1 }),
        ),
      ).toBe(403);
      expect(
        await status(
          as('adm2')
            .post(url())
            .send({ expulsionId: f.expulsion, source: 'ADMIN', reasonId: f.r1 }),
        ),
      ).toBe(404);
    });

    it('две раздельные записи; замена своей — новая версия, история сохраняется', async () => {
      const v1 = await ok<ExpulsionLeaveReasonsView>(
        as('adm').post(url()).send({
          expulsionId: f.expulsion,
          source: 'ADMIN',
          reasonId: f.r2,
          comment: 'После разговора',
          contactId: f.contact,
          requestKey: 'req-admin-0001',
        }),
        201,
      );
      expect(v1.admin?.reason?.id).toBe(f.r2);
      expect(v1.parent).toBeNull();
      expect(v1.mismatch).toBeNull();

      // Повтор с тем же ключом — без новой записи; тот же ключ с другими данными — 409.
      await ok(
        as('adm').post(url()).send({
          expulsionId: f.expulsion,
          source: 'ADMIN',
          reasonId: f.r2,
          comment: 'После разговора',
          contactId: f.contact,
          requestKey: 'req-admin-0001',
        }),
        201,
      );
      const reused = await as('adm').post(url()).send({
        expulsionId: f.expulsion,
        source: 'ADMIN',
        reasonId: f.r1,
        requestKey: 'req-admin-0001',
      });
      expect(reused.status).toBe(409);
      expect((reused.body as { code: string }).code).toBe('IDEMPOTENCY_KEY_REUSED');

      // Родитель: слова родителя без пункта справочника — сравнить нельзя.
      const v2 = await ok<ExpulsionLeaveReasonsView>(
        as('adm').post(url()).send({
          expulsionId: f.expulsion,
          source: 'PARENT',
          comment: 'Сказали, что переезжают',
        }),
        201,
      );
      expect(v2.admin?.reason?.id).toBe(f.r2);
      expect(v2.parent?.comment).toBe('Сказали, что переезжают');
      expect(v2.mismatch).toBeNull();

      // Родитель — сопоставлено со справочником: «Переезд» ≠ «Расписание» → расхождение.
      const v3 = await ok<ExpulsionLeaveReasonsView>(
        as('adm').post(url()).send({ expulsionId: f.expulsion, source: 'PARENT', reasonId: f.r1 }),
        201,
      );
      expect(v3.admin?.reason?.id).toBe(f.r2); // ADMIN не перезаписан записью PARENT
      expect(v3.parent?.reason?.id).toBe(f.r1);
      expect(v3.mismatch).toBe(true);
      expect(v3.history).toHaveLength(3);
      const closed = v3.history.find((h) => h.source === 'PARENT' && h.supersededAt);
      expect(closed?.comment).toBe('Сказали, что переезжают');
      expect(v3.parent?.previousId).toBe(closed?.id);

      // Запись неизменяема на уровне БД.
      await expect(
        t.prisma.childLeaveReason.update({
          where: { id: v3.admin!.id },
          data: { comment: 'подмена' },
        }),
      ).rejects.toThrow();
      await expect(
        t.prisma.childLeaveReason.delete({ where: { id: v3.admin!.id } }),
      ).rejects.toThrow();
      // Свободный текст отчисления не изменён.
      const exp = await t.prisma.childExpulsion.findUniqueOrThrow({ where: { id: f.expulsion } });
      expect(exp.reason).toBe('Заявление родителя');

      // Аудит — без текста слов родителя.
      const audits = await t.prisma.auditLog.findMany({
        where: { action: { startsWith: 'child.leave_reason' }, entityId: f.child },
      });
      expect(audits).toHaveLength(3);
      expect(JSON.stringify(audits)).not.toContain('переезжают');
    });

    it('чтение причин ребёнка: lifecycle.read или client_work.manage', async () => {
      const list = await ok<ExpulsionLeaveReasonsView[]>(as('bm').get(url()));
      expect(list[0]?.mismatch).toBe(true);
      expect(await status(as('coach').get(url()))).toBe(403);
    });

    it('параллельные записи одного источника: одна актуальная версия', async () => {
      const send = (reasonId: string) =>
        as('adm')
          .post(`/api/v1/children/${f.child2}/leave-reasons`)
          .send({ expulsionId: f.exp2, source: 'ADMIN', reasonId });
      const res = await Promise.all([send(f.r1!), send(f.r2!), send(f.r1!), send(f.r2!)]);
      expect(res.every((r) => r.status === 201 || r.status === 409)).toBe(true);
      const current = await t.prisma.childLeaveReason.count({
        where: { expulsionId: f.exp2, source: 'ADMIN', supersededAt: null },
      });
      expect(current).toBe(1);
      // Итог для отчёта: администратор и родитель совпадают → расхождения нет.
      const now = await t.prisma.childLeaveReason.findFirstOrThrow({
        where: { expulsionId: f.exp2, source: 'ADMIN', supersededAt: null },
      });
      await ok(
        as('adm')
          .post(`/api/v1/children/${f.child2}/leave-reasons`)
          .send({ expulsionId: f.exp2, source: 'PARENT', reasonId: now.reasonId }),
        201,
      );
    });
  });

  // -------------------------------------------------------------------------
  describe('Лента жизненного цикла', () => {
    const url = (q = '') => `/api/v1/children/${f.child}/lifecycle?pageSize=100${q}`;

    it('собирается из журналов, по порядку, со ссылками на источник', async () => {
      const v = await ok<ChildLifecycleView>(as('net').get(url()));
      const types = v.items.map((e) => e.type);
      for (const tp of [
        'CHILD_CREATED',
        'STATUS_CHANGED',
        'RESPONSIBLE_ASSIGNED',
        'TRIAL_BOOKED',
        'TRIAL_RESULT',
        'TRIAL_FEEDBACK',
        'SERVICE_SOLD',
        'PAYMENT',
        'DEBT_MONTH_END',
        'VACATION_RECALC',
        'ATTENDANCE_MONTH',
        'CONTACT',
        'CRM_ACTION',
        'EXPULSION',
        'LEAVE_REASON',
      ])
        expect(types).toContain(tp);
      // Закрытие услуги при отчислении — одно событие EXPULSION, без дубля SERVICE_ENDED.
      expect(types).not.toContain('SERVICE_ENDED');
      expect(v.hiddenTypes).toEqual([]);
      const ats = v.items.map((e) => e.at);
      expect([...ats].sort()).toEqual(ats);
      expect(v.items[0]?.type).toBe('CHILD_CREATED');
      for (const e of v.items) expect(e.source.id).toBeTruthy();

      const sale = v.items.find((e) => e.type === 'SERVICE_SOLD');
      expect(sale?.type === 'SERVICE_SOLD' && sale.data.finalPrice).toBe('25000.00');
      expect(sale?.type === 'SERVICE_SOLD' && sale.data.saleType).toBe('FIRST_SALE');
      const pay = v.items.find((e) => e.type === 'PAYMENT');
      expect(pay?.type === 'PAYMENT' && pay.data.amount).toBe('25000.00');
      const att = v.items.find((e) => e.type === 'ATTENDANCE_MONTH');
      expect(att?.type === 'ATTENDANCE_MONTH' && att.data).toMatchObject({
        month: '2026-02-01',
        present: 1,
        missed: 2,
        otherAbsences: 1,
        longestMissedStreak: 2,
      });
      const vac = v.items.filter((e) => e.type === 'VACATION_RECALC');
      expect(vac).toHaveLength(1);
      expect(v.summary).toMatchObject({
        status: 'EXPELLED',
        firstServiceOn: '2026-01-20',
        lastExpelledOn: '2026-03-31',
        returnsCount: 0,
      });
      expect(v.summary.firstTrialAt).toBe('2026-01-10T05:00:00.000Z');
      const exp = v.items.find((e) => e.type === 'EXPULSION');
      expect(exp?.branch?.name).toBe('A1');
      expect(exp?.actor?.fullName).toBe('Админ Ответственный');
    });

    it('ИИН, медицинские сведения и payload CRM не попадают в ленту', async () => {
      const raw = JSON.stringify((await as('net').get(url())).body);
      expect(raw).not.toContain(FAKE_IIN_CIPHERTEXT);
      expect(raw).not.toContain('f'.repeat(64));
      expect(raw).not.toContain(MEDICAL_MARKER);
      expect(raw).not.toContain('synthetic-crm-payload-MARKER');
      expect(raw).not.toContain('Синтетический отзыв тренера');
      expect(raw.toLowerCase()).not.toContain('iin');
    });

    it('типы событий фильтруются правами; суммы — только при finance.read', async () => {
      const v = await ok<ChildLifecycleView>(as('bm').get(url()));
      const types = new Set(v.items.map((e) => e.type));
      for (const hidden of [
        'TRIAL_BOOKED',
        'SERVICE_SOLD',
        'EXPULSION',
        'ATTENDANCE_MONTH',
        'VACATION_RECALC',
        'RECALCULATION',
        'CARD_CHANGED',
        'CRM_ACTION',
      ] as const) {
        expect(types.has(hidden)).toBe(false);
        expect(v.hiddenTypes).toContain(hidden);
      }
      expect(types.has('STATUS_CHANGED')).toBe(true);
      expect(types.has('LEAVE_REASON')).toBe(true);
      const pay = v.items.find((e) => e.type === 'PAYMENT');
      expect(pay?.type === 'PAYMENT' && pay.data.amount).toBeNull();
      const debt = v.items.find((e) => e.type === 'DEBT_MONTH_END');
      expect(debt?.type === 'DEBT_MONTH_END' && debt.data.amount).toBeNull();
      expect(v.summary.currentDebt).toBeNull();
      expect(v.summary.firstTrialAt).toBeNull();
      expect(JSON.stringify(v)).not.toContain('25000');
      expect(JSON.stringify(v)).not.toContain('12500');
    });

    it('без children.lifecycle.read — 403; вне области — 404', async () => {
      expect(await status(as('adm').get(url()))).toBe(403);
      expect(await status(as('bm').get(`/api/v1/children/${f.childB}/lifecycle`))).toBe(404);
    });

    it('пагинация, порядок и фильтр типов', async () => {
      const all = await ok<ChildLifecycleView>(as('net').get(url()));
      const p1 = await ok<ChildLifecycleView>(
        as('net').get(`/api/v1/children/${f.child}/lifecycle?page=1&pageSize=3&order=desc`),
      );
      expect(p1.items).toHaveLength(3);
      expect(p1.meta.total).toBe(all.meta.total);
      expect(p1.items[0]?.id).toBe(all.items[all.items.length - 1]?.id);
      const only = await ok<ChildLifecycleView>(as('net').get(url('&types=PAYMENT,EXPULSION')));
      expect(new Set(only.items.map((e) => e.type))).toEqual(new Set(['PAYMENT', 'EXPULSION']));
      expect(await status(as('net').get(url('&types=BOGUS')))).toBe(400);
    });
  });

  // -------------------------------------------------------------------------
  describe('Отчёт: причины рядом и расхождения', () => {
    const url = (q: string) => `/api/v1/leave-reasons/report?from=2026-03-01&to=2026-03-31${q}`;

    it('уходы за период в области; обе причины рядом; счётчики', async () => {
      const r = await ok<LeaveReport>(as('net').get(url('')));
      expect(r.summary.departures).toBe(3); // два в A1 + один в орг. B
      const row = r.items.find((i) => i.expulsionId === f.expulsion)!;
      expect(row.admin?.reason?.name).toBe('Расписание не подходит');
      expect(row.parent?.reason?.name).toBe('Переезд');
      expect(row.mismatch).toBe(true);
      expect(row.responsibleAdmin?.id).toBe(f.adm);
      expect(r.summary.mismatches).toBe(1);
      expect(r.summary.withBoth).toBe(2);
      const none = r.summary.byReason.find((b) => b.reason === null);
      expect(none).toMatchObject({ admin: 1, parent: 1 });
      expect(r.summary.byReason[r.summary.byReason.length - 1]?.reason).toBeNull();
      expect(JSON.stringify(r)).not.toContain(FAKE_IIN_CIPHERTEXT);
    });

    it('фильтры: филиал, администратор, причина, только расхождения', async () => {
      expect((await ok<LeaveReport>(as('net').get(url(`&branchId=${f.a1}`)))).meta.total).toBe(2);
      expect((await ok<LeaveReport>(as('net').get(url(`&adminId=${f.adm}`)))).meta.total).toBe(1);
      expect(
        (await ok<LeaveReport>(as('net').get(url(`&reasonId=${f.r2}`)))).meta.total,
      ).toBeGreaterThanOrEqual(1);
      const mm = await ok<LeaveReport>(as('net').get(url('&mismatchOnly=true')));
      expect(mm.items.map((i) => i.expulsionId)).toEqual([f.expulsion]);
    });

    it('область: руководитель филиала видит только свой филиал; фильтр не расширяет доступ', async () => {
      const r = await ok<LeaveReport>(as('bm').get(url('')));
      expect(r.meta.total).toBe(2);
      expect((await ok<LeaveReport>(as('bm').get(url(`&branchId=${f.b1}`)))).meta.total).toBe(0);
      expect(await status(as('adm').get(url('')))).toBe(403);
      expect(
        await status(as('net').get('/api/v1/leave-reasons/report?from=2026-04-01&to=2026-03-01')),
      ).toBe(400);
    });
  });
});
