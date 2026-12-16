import {
  PERMISSIONS,
  type ClientWorkEventActionResult,
  type MyBaseCounters,
  type MyBaseEventList,
  type MyBaseList,
  type NpsResponseView,
} from '@izumrud/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ClientWorkEventsService } from '../src/modules/children-parents/client-work/my-base/client-work-events.service.js';
import { today as todayAlmaty } from '../src/modules/finance/finance-core.js';
import {
  createTestApp,
  createUser,
  login,
  resetDatabase,
  seedCatalog,
  type TestApp,
} from './support/test-app.js';

/**
 * «Моя база» (ТЗ 2.4.2, фаза B10) на реальной PostgreSQL (*_test): область администратора, фильтры,
 * счётчики, автоснятие риска, дедупликация генерации, «сообщить результат родителю», CRM без
 * подключения (NOT_CONNECTED не блокирует), производительность на ~1000 детях. Данные синтетические.
 */
const P = PERMISSIONS;
const DAY = 86_400_000;
const addDays = (d: string, n: number) =>
  new Date(new Date(`${d}T00:00:00Z`).getTime() + n * DAY).toISOString().slice(0, 10);
const date = (d: string) => new Date(`${d}T00:00:00Z`);

describe('«Моя база» (integration)', () => {
  let t: TestApp;
  let events: ClientWorkEventsService;
  const tokens: Record<string, string> = {};
  const f: Record<string, string> = {};
  const today = todayAlmaty();
  let seq = 0;
  const http = () => request(t.app.getHttpServer());
  const as = (who: string) => ({
    get: (url: string) => http().get(url).set('Authorization', `Bearer ${tokens[who]}`),
    post: (url: string) => http().post(url).set('Authorization', `Bearer ${tokens[who]}`),
    put: (url: string) => http().put(url).set('Authorization', `Bearer ${tokens[who]}`),
  });
  async function ok<T>(p: PromiseLike<request.Response>, status = 200): Promise<T> {
    const res = await p;
    if (res.status !== status)
      throw new Error(`expected ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body as T;
  }
  const status = async (p: PromiseLike<request.Response>) => (await p).status;
  const base = (extra = '') => `/api/v1/client-work/my-base?organizationId=${f.orgA}${extra}`;
  const names = (l: MyBaseList) => l.items.map((i) => i.child.fullName).sort();

  async function mkChild(
    last: string,
    o: { birth?: string; status?: 'ACTIVE' | 'TRIAL'; org?: string; branch?: string } = {},
  ) {
    const org = o.org ?? f.orgA!;
    const child = await t.prisma.child.create({
      data: {
        organizationId: org,
        lastName: last,
        firstName: 'Тест',
        searchName: `${last} тест`.toLowerCase(),
        birthDate: date(o.birth ?? '2018-05-05'),
        status: o.status ?? 'ACTIVE',
      },
    });
    await t.prisma.childBranch.create({
      data: { childId: child.id, branchId: o.branch ?? f.a1!, organizationId: org },
    });
    return child.id;
  }
  async function assign(childId: string, userId: string, branch = f.a1!, org = f.orgA!) {
    await t.prisma.childResponsibleAdmin.create({
      data: {
        childId,
        branchId: branch,
        organizationId: org,
        userId,
        validFrom: new Date(Date.now() - 400 * DAY),
      },
    });
  }
  async function mkService(
    childId: string,
    start: string,
    plannedEnd: string | null,
    groupId: string | null = null,
  ) {
    return t.prisma.childService.create({
      data: {
        organizationId: f.orgA!,
        childId,
        branchId: f.a1!,
        groupId,
        tariffId: f.tariff!,
        category: 'GROUP',
        startDate: date(start),
        plannedEndDate: plannedEnd ? date(plannedEnd) : null,
      },
    });
  }
  async function mkCharge(childId: string, serviceId: string, amount: string, period: string) {
    const condition = await t.prisma.childServiceCondition.create({
      data: {
        serviceId,
        version: ++seq,
        kind: 'CREATED',
        validFrom: date(period),
        branchId: f.a1!,
        tariffId: f.tariff!,
        priceVersionId: f.pv!,
        tariffSnapshot: {},
        durationMonths: 1,
        basePrice: amount,
        finalPrice: amount,
        parentAmount: amount,
      },
    });
    return t.prisma.charge.create({
      data: {
        organizationId: f.orgA!,
        branchId: f.a1!,
        childId,
        serviceId,
        conditionId: condition.id,
        tariffId: f.tariff!,
        priceVersionId: f.pv!,
        category: 'GROUP',
        kind: 'MONTHLY',
        period: date(period),
        accrualDate: date(period),
        amount,
        calculation: { mode: 'FULL' },
        sourceKey: `mb:${++seq}`,
      },
    });
  }
  async function pay(childId: string, chargeId: string, amount: string) {
    const payment = await t.prisma.payment.create({
      data: {
        organizationId: f.orgA!,
        branchId: f.a1!,
        childId,
        methodId: f.method!,
        amount,
        paidOn: date(today),
      },
    });
    await t.prisma.paymentAllocation.create({
      data: {
        organizationId: f.orgA!,
        childId,
        chargeId,
        paymentId: payment.id,
        source: 'PAYMENT',
        amount,
        operationId: crypto.randomUUID(),
      },
    });
  }

  beforeAll(async () => {
    t = await createTestApp();
    events = t.app.get(ClientWorkEventsService);
    await resetDatabase(t.prisma);
    await seedCatalog(t.prisma, {
      administrator: [P.CHILDREN_READ, P.CLIENT_WORK_MANAGE, P.TASKS_READ],
      branch_manager: [P.CHILDREN_READ, P.CLIENT_WORK_ANALYTICS_READ],
      network_manager: [P.CHILDREN_READ, P.CLIENT_WORK_MANAGE, P.CLIENT_WORK_CONFIGURE],
    });
    const db = t.prisma;
    const orgA = await db.organization.create({ data: { name: 'Орг A', type: 'OWN' } });
    const orgB = await db.organization.create({ data: { name: 'Орг B', type: 'OWN' } });
    const a1 = await db.branch.create({ data: { organizationId: orgA.id, name: 'A1' } });
    const a2 = await db.branch.create({ data: { organizationId: orgA.id, name: 'A2' } });
    const b1 = await db.branch.create({ data: { organizationId: orgB.id, name: 'B1' } });
    Object.assign(f, { orgA: orgA.id, orgB: orgB.id, a1: a1.id, a2: a2.id, b1: b1.id });
    const users = [
      [
        'adm',
        {
          email: 'adm@test.local',
          fullName: 'Админ Один',
          role: 'administrator',
          scopeType: 'BRANCH',
          organizationId: orgA.id,
          branchId: a1.id,
        },
      ],
      [
        'adm2',
        {
          email: 'adm2@test.local',
          fullName: 'Админ Два',
          role: 'administrator',
          scopeType: 'BRANCH',
          organizationId: orgA.id,
          branchId: a1.id,
        },
      ],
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
      [
        'mgr',
        {
          email: 'mgr@test.local',
          role: 'branch_manager',
          scopeType: 'ORGANIZATION',
          organizationId: orgA.id,
        },
      ],
      [
        'net',
        {
          email: 'net@test.local',
          role: 'network_manager',
          scopeType: 'ORGANIZATION',
          organizationId: orgA.id,
        },
      ],
      ['nobody', { email: 'nobody@test.local' }],
    ] as const;
    for (const [k, params] of users) {
      f[k] = (await createUser(db, params)).id;
      tokens[k] = (await login(t.app, params.email)).accessToken;
    }
    const tariff = await db.tariff.create({
      data: { name: 'Групповой (тест)', category: 'GROUP' },
    });
    const pv = await db.tariffPriceVersion.create({
      data: {
        tariffId: tariff.id,
        amount: '30000',
        effectiveFrom: date('2026-01-01'),
        scope: 'NETWORK',
      },
    });
    const method = await db.paymentMethod.create({
      data: { organizationId: orgA.id, name: 'Наличные' },
    });
    const dir = await db.direction.create({ data: { name: 'Гимнастика' } });
    const hall = await db.hall.create({
      data: { organizationId: orgA.id, branchId: a1.id, name: 'Зал' },
    });
    const coach = await db.coach.create({
      data: { organizationId: orgA.id, fullName: 'Тренер Тест' },
    });
    const group = await db.group.create({
      data: {
        organizationId: orgA.id,
        branchId: a1.id,
        name: 'Группа Б',
        directionId: dir.id,
        level: 'BEGINNER',
        coachId: coach.id,
        hallId: hall.id,
      },
    });
    Object.assign(f, {
      tariff: tariff.id,
      pv: pv.id,
      method: method.id,
      group: group.id,
      hall: hall.id,
      coach: coach.id,
    });

    // База adm: Альфа (новичок, в группе), Бета (долг), Гамма (день рождения). adm2: Дельта. orgB: Эпсилон.
    f.alpha = await mkChild('Альфа');
    f.beta = await mkChild('Бета');
    f.gamma = await mkChild('Гамма', {
      birth: addDays(today, -2).replace(/^\d{4}/, (y) => String(Number(y) - 8)),
    });
    f.delta = await mkChild('Дельта');
    f.eps = await mkChild('Эпсилон', { org: orgB.id, branch: b1.id });
    f.trial = await mkChild('Пробный', { status: 'TRIAL' });
    for (const c of ['alpha', 'beta', 'gamma', 'trial']) await assign(f[c]!, f.adm!);
    await assign(f.delta!, f.adm2!);
    await assign(f.eps!, f.admB!, b1.id, orgB.id);
    // Альфа: начал обучение позавчера (день 3 = сегодня) в группе.
    f.alphaSvc = (await mkService(f.alpha!, addDays(today, -2), addDays(today, 60), group.id)).id;
    f.betaSvc = (await mkService(f.beta!, '2026-01-01', null)).id;
    await mkService(f.gamma!, '2025-06-01', null);
    await mkService(f.delta!, '2026-01-01', null);
    // Бета: неоплаченное начисление прошлого периода → UNPAID_CHARGES (на любую дату месяца).
    f.betaCharge = (await mkCharge(f.beta!, f.betaSvc!, '25000.00', '2026-01-01')).id;
  });

  afterAll(async () => {
    await t.close();
  });

  it('администратор видит только свою базу; чужая база и область — только руководителю', async () => {
    const mine = await ok<MyBaseList>(as('adm').get(base()));
    expect(names(mine)).toEqual(['Альфа Тест', 'Бета Тест', 'Гамма Тест', 'Пробный Тест']);
    expect(mine.scope).toMatchObject({ adminId: f.adm, canChooseAdmin: false });
    expect(await status(as('adm').get(base(`&adminId=${f.adm2}`)))).toBe(403);
    expect(await status(as('adm').get(base('&adminId=all')))).toBe(403);
    // Чужая организация: 404 (существование не раскрывается).
    expect(
      await status(as('adm').get(`/api/v1/client-work/my-base?organizationId=${f.orgB}`)),
    ).toBe(404);
    expect(await status(as('nobody').get(base()))).toBe(403);
    const other = await ok<MyBaseList>(as('mgr').get(base(`&adminId=${f.adm2}`)));
    expect(names(other)).toEqual(['Дельта Тест']);
    const all = await ok<MyBaseList>(as('mgr').get(base('&adminId=all')));
    expect(names(all)).toEqual([
      'Альфа Тест',
      'Бета Тест',
      'Гамма Тест',
      'Дельта Тест',
      'Пробный Тест',
    ]);
    // Руководитель без своей базы.
    expect((await ok<MyBaseList>(as('mgr').get(base()))).items).toHaveLength(0);
  });

  it('строка содержит группы, услуги, долг, посещаемость, допуск, риск; деньги — строкой', async () => {
    const l = await ok<MyBaseList>(as('adm').get(base()));
    const alpha = l.items.find((i) => i.child.id === f.alpha)!;
    expect(alpha.groups.map((g) => g.name)).toEqual(['Группа Б']);
    expect(alpha.services[0]).toMatchObject({ name: 'Групповой (тест)', groupName: 'Группа Б' });
    expect(alpha.debt).toBe('0.00');
    expect(alpha.medical.status).toBe('NONE');
    expect(alpha.attendance).toMatchObject({ present: 0, total: 0, percent: null, windowDays: 30 });
    expect(alpha.branches).toEqual([{ id: f.a1, name: 'A1' }]);
    expect(alpha.responsible.map((r) => r.fullName)).toEqual(['Админ Один']);
    const beta = l.items.find((i) => i.child.id === f.beta)!;
    expect(beta.debt).toBe('25000.00');
    expect(beta.riskReasons.map((r) => r.reason)).toEqual(['UNPAID_CHARGES']);
    // Q-ADM-02: правила ТЗ выключены настройками — показаны как выключенные, а не «нет риска».
    expect(l.disabledRiskRules.map((d) => d.reason)).toEqual(
      expect.arrayContaining(['LOW_ATTENDANCE', 'NO_MEDICAL_CLEARANCE']),
    );
    // Ни ИИН, ни медицинских документов в ответе.
    expect(JSON.stringify(l)).not.toMatch(/iin|Iin|documents/);
  });

  it('фильтры: группа, статус ребёнка, причина риска, филиал', async () => {
    expect(names(await ok(as('adm').get(base(`&groupId=${f.group}`))))).toEqual(['Альфа Тест']);
    expect(names(await ok(as('adm').get(base('&childStatus=TRIAL'))))).toEqual(['Пробный Тест']);
    expect(names(await ok(as('adm').get(base('&riskReason=UNPAID_CHARGES'))))).toEqual([
      'Бета Тест',
    ]);
    expect(names(await ok(as('adm').get(base('&riskReason=ANY'))))).toEqual(['Бета Тест']);
    expect(names(await ok(as('adm').get(base(`&branchId=${f.a1}&q=гам`))))).toEqual(['Гамма Тест']);
    // Филиал вне области администратора — 404 (существование не раскрывается).
    expect(await status(as('adm').get(base(`&branchId=${f.a2}`)))).toBe(404);
    expect(await status(as('adm').get(base('&riskReason=NOPE')))).toBe(400);
  });

  it('генерация плановой заботы и позитивных поводов идемпотентна (dedupe ребёнок+вид+период)', async () => {
    const r1 = await events.generate(f.orgA!, today);
    expect(r1.created.CARE_DAY3).toBe(1);
    expect(r1.created.POSITIVE_BIRTHDAY).toBe(1);
    const eventsAfter1 = await t.prisma.clientWorkEvent.count();
    const tasksAfter1 = await t.prisma.task.count();
    const r2 = await events.generate(f.orgA!, today);
    expect(r2.created).toEqual({});
    expect(r2.tasksCreated).toBe(0);
    expect(await t.prisma.clientWorkEvent.count()).toBe(eventsAfter1);
    expect(await t.prisma.task.count()).toBe(tasksAfter1);
    // Параллельный повтор тоже без дублей.
    await Promise.all([events.generate(f.orgA!, today), events.generate(f.orgA!, today)]);
    expect(await t.prisma.clientWorkEvent.count()).toBe(eventsAfter1);
    // Забота — системная задача общего механизма (ADR-042) ответственному с ключом источника.
    const day3 = await t.prisma.clientWorkEvent.findFirstOrThrow({
      where: { childId: f.alpha, type: 'CARE_DAY3' },
      include: { task: true },
    });
    expect(day3.task).toMatchObject({
      kind: 'CLIENT_CARE',
      assigneeId: f.adm,
      childId: f.alpha,
      sourceKey: day3.dedupeKey,
      status: 'SUBMITTED',
    });
    expect(day3.dedupeKey).toBe(`cw:CARE_DAY3:${f.alpha}:${addDays(today, -2)}`);
    // Позитивный повод — без задачи. Ребёнок со статусом TRIAL событий не получает.
    const bday = await t.prisma.clientWorkEvent.findFirstOrThrow({
      where: { childId: f.gamma, type: 'POSITIVE_BIRTHDAY' },
    });
    expect(bday.taskId).toBeNull();
    expect(bday.detail).toBe('8 лет');
    expect(await t.prisma.clientWorkEvent.count({ where: { childId: f.trial } })).toBe(0);
    // Повтор на следующий день: день 3 уже был — новых событий заботы нет.
    const r3 = await events.generate(f.orgA!, addDays(today, 1));
    expect(r3.created.CARE_DAY3 ?? 0).toBe(0);
  });

  it('счётчики по категориям и список событий раздела', async () => {
    const c = await ok<MyBaseCounters>(
      as('adm').get(`/api/v1/client-work/my-base/counters?organizationId=${f.orgA}`),
    );
    expect(c).toMatchObject({ total: 4, risks: 1, byRiskReason: { UNPAID_CHARGES: 1 } });
    expect(c.care).toBeGreaterThanOrEqual(1);
    expect(c.positive).toBe(1);
    expect(c.followUp).toBe(0);
    const care = await ok<MyBaseEventList>(
      as('adm').get(`/api/v1/client-work/my-base/events?organizationId=${f.orgA}&section=CARE`),
    );
    const d3 = care.items.find((i) => i.type === 'CARE_DAY3')!;
    expect(d3).toMatchObject({
      child: { id: f.alpha },
      responsible: { id: f.adm },
      dueOn: today,
      priority: 'NORMAL',
      status: 'OPEN',
      overdue: false,
    });
    expect(d3.recommendedAction).toBeTruthy();
    const risks = await ok<MyBaseEventList>(
      as('adm').get(`/api/v1/client-work/my-base/events?organizationId=${f.orgA}&section=RISK`),
    );
    expect(risks.items.map((i) => i.child.id)).toEqual([f.beta]);
    expect(risks.items[0]!.riskReasons[0]!.reason).toBe('UNPAID_CHARGES');
    // Другой администратор видит только события своей базы (Дельта — квартальный контакт).
    const other = await ok<MyBaseEventList>(
      as('adm2').get(`/api/v1/client-work/my-base/events?organizationId=${f.orgA}&section=CARE`),
    );
    expect(other.items.map((i) => i.child.id)).toEqual([f.delta]);
    expect(other.items[0]!.type).toBe('CARE_QUARTERLY');
    // Новичок с заботой 3-го дня квартальным контактом не дублируется; ребёнок с риском — не получает.
    expect(care.items.filter((i) => i.child.id === f.alpha).map((i) => i.type)).toEqual([
      'CARE_DAY3',
    ]);
    expect(care.items.some((i) => i.child.id === f.beta)).toBe(false);
  });

  it('результат контакта по событию: контакт + закрытие задачи; повтор — 409; чужой — 404', async () => {
    const ev = await t.prisma.clientWorkEvent.findFirstOrThrow({
      where: { childId: f.alpha, type: 'CARE_DAY3' },
    });
    const body = {
      type: 'CALL',
      contactedAt: new Date().toISOString(),
      result: 'Всё нравится',
      nextAction: 'Перезвонить',
      nextActionAt: addDays(today, 5),
    };
    expect(
      await status(as('admB').post(`/api/v1/client-work/events/${ev.id}/complete`).send(body)),
    ).toBe(404);
    const res = await ok<ClientWorkEventActionResult>(
      as('adm').post(`/api/v1/client-work/events/${ev.id}/complete`).send(body),
    );
    expect(res.event.status).toBe('DONE');
    expect(res.event.task?.status).toBe('DONE');
    const contact = await t.prisma.childContact.findFirstOrThrow({ where: { childId: f.alpha } });
    expect(contact).toMatchObject({ adminUserId: f.adm, result: 'Всё нравится' });
    expect(
      await status(as('adm').post(`/api/v1/client-work/events/${ev.id}/complete`).send(body)),
    ).toBe(409);
    const audit = await t.prisma.auditLog.findFirstOrThrow({
      where: { action: 'client_work.event_completed' },
    });
    expect(JSON.stringify(audit)).not.toContain('Всё нравится');
    // Следующее действие из контакта видно в строке.
    const l = await ok<MyBaseList>(as('adm').get(base()));
    expect(l.items.find((i) => i.child.id === f.alpha)!.nextAction).toMatchObject({
      source: 'CONTACT',
      dueOn: addDays(today, 5),
      overdue: false,
    });

    // NPS по завершённому событию: 0–10, повтор формы не создаёт второй записи, хороший → позитивный повод.
    const nps = { requestKey: crypto.randomUUID(), score: 10, comment: 'Спасибо', eventId: ev.id };
    expect(
      await status(
        as('adm')
          .post(`/api/v1/children/${f.alpha}/nps`)
          .send({ ...nps, score: 11, requestKey: crypto.randomUUID() }),
      ),
    ).toBe(400);
    const n1 = await ok<NpsResponseView>(
      as('adm').post(`/api/v1/children/${f.alpha}/nps`).send(nps),
      201,
    );
    const n2 = await ok<NpsResponseView>(
      as('adm').post(`/api/v1/children/${f.alpha}/nps`).send(nps),
      201,
    );
    expect(n2.id).toBe(n1.id);
    expect(n1).toMatchObject({ trigger: 'CARE_EVENT', score: 10 });
    expect(await t.prisma.npsResponse.count()).toBe(1);
    expect(
      await t.prisma.clientWorkEvent.count({ where: { childId: f.alpha, type: 'POSITIVE_NPS' } }),
    ).toBe(1);
    // Опрос NPS через CRM без подключения: честный NOT_CONNECTED, не блокирует.
    const survey = await ok<ClientWorkEventActionResult>(
      as('adm')
        .post(`/api/v1/client-work/events/${ev.id}/nps-survey`)
        .send({ requestKey: crypto.randomUUID() }),
    );
    expect(survey.message).toMatch(/не подключена/);
    expect(survey.event.crmEvent?.status).toBe('NOT_CONNECTED');
    // NPS по открытому событию — нельзя.
    const open = await t.prisma.clientWorkEvent.findFirst({
      where: { category: 'CARE', closedAt: null, childId: f.gamma },
    });
    expect(open).not.toBeNull();
    if (open)
      expect(
        await status(
          as('adm')
            .post(`/api/v1/children/${open.childId}/nps`)
            .send({ requestKey: crypto.randomUUID(), score: 5, eventId: open.id }),
        ),
      ).toBe(400);
  });

  it('«Поздравить» без CRM: NOT_CONNECTED, повод остаётся открытым; «Скрыть» закрывает', async () => {
    const ev = await t.prisma.clientWorkEvent.findFirstOrThrow({
      where: { childId: f.gamma, type: 'POSITIVE_BIRTHDAY' },
    });
    const key = crypto.randomUUID();
    const r = await ok<ClientWorkEventActionResult>(
      as('adm').post(`/api/v1/client-work/events/${ev.id}/congratulate`).send({ requestKey: key }),
    );
    expect(r.message).toMatch(/не подключена/);
    expect(r.event).toMatchObject({ status: 'OPEN', crmEvent: { status: 'NOT_CONNECTED' } });
    const outbox = await t.prisma.integrationOutboxEvent.findFirstOrThrow({
      where: { childId: f.gamma, kind: 'CONGRATULATE' },
    });
    expect(outbox.status).toBe('NOT_CONNECTED');
    // Повтор с тем же ключом — тот же outbox-событие.
    await ok(
      as('adm').post(`/api/v1/client-work/events/${ev.id}/congratulate`).send({ requestKey: key }),
    );
    expect(
      await t.prisma.integrationOutboxEvent.count({
        where: { childId: f.gamma, kind: 'CONGRATULATE' },
      }),
    ).toBe(1);
    // Забота не скрывается (только результатом контакта).
    const care = await t.prisma.clientWorkEvent.findFirst({
      where: { category: 'CARE', childId: f.alpha },
    });
    expect(await status(as('adm').post(`/api/v1/client-work/events/${care!.id}/dismiss`))).toBe(
      400,
    );
    const d = await ok<ClientWorkEventActionResult>(
      as('adm').post(`/api/v1/client-work/events/${ev.id}/dismiss`),
    );
    expect(d.event.status).toBe('DISMISSED');
    // Триггер БД: событие не удаляется и не открывается повторно.
    await expect(t.prisma.clientWorkEvent.delete({ where: { id: ev.id } })).rejects.toThrow();
    await expect(
      t.prisma.clientWorkEvent.update({
        where: { id: ev.id },
        data: { closedAt: null, closeKind: null },
      }),
    ).rejects.toThrow();
  });

  it('риск снимается автоматически; закрытие рабочей задачи не скрывает долг', async () => {
    // Просроченная задача по Альфе → OVERDUE_TASK.
    const task = await t.prisma.task.create({
      data: {
        organizationId: f.orgA!,
        branchId: f.a1!,
        kind: 'GENERAL',
        childId: f.beta,
        title: 'Связаться',
        basis: 'тест',
        status: 'IN_PROGRESS',
        dueAt: new Date(Date.now() - 3_600_000),
        assigneeId: f.adm,
      },
    });
    let l = await ok<MyBaseList>(as('adm').get(base('&riskReason=OVERDUE_TASK')));
    expect(l.items.map((i) => i.child.id)).toEqual([f.beta]);
    // Рабочая задача закрыта — OVERDUE_TASK снят, долг (UNPAID_CHARGES) остаётся.
    await t.prisma.task.update({
      where: { id: task.id },
      data: { status: 'DONE', closedAt: new Date() },
    });
    l = await ok<MyBaseList>(as('adm').get(base('&riskReason=ANY')));
    expect(l.items.map((i) => i.child.id)).toEqual([f.beta]);
    expect(l.items[0]!.riskReasons.map((r) => r.reason)).toEqual(['UNPAID_CHARGES']);
    // Оплата погашает долг — риск снимается без ручных действий.
    await pay(f.beta!, f.betaCharge!, '25000.00');
    l = await ok<MyBaseList>(as('adm').get(base('&riskReason=ANY')));
    expect(l.items).toHaveLength(0);
    const c = await ok<MyBaseCounters>(
      as('adm').get(`/api/v1/client-work/my-base/counters?organizationId=${f.orgA}`),
    );
    expect(c.risks).toBe(0);
  });

  it('просроченное действие и рабочий статус — фильтры', async () => {
    await t.prisma.childContact.create({
      data: {
        childId: f.gamma!,
        adminUserId: f.adm,
        contactedAt: new Date(Date.now() - 5 * DAY),
        type: 'CALL',
        result: 'Не дозвонились',
        nextAction: 'Перезвонить',
        nextActionAt: date(addDays(today, -1)),
      },
    });
    expect(names(await ok(as('adm').get(base('&overdueAction=true'))))).toEqual(['Гамма Тест']);
    const def = await t.prisma.workStatusDefinition.upsert({
      where: { name: 'Ходит (B10)' },
      create: { name: 'Ходит (B10)', color: '#00aa00' },
      update: { active: true },
    });
    await ok(as('adm').post(`/api/v1/children/${f.alpha}/work-status`).send({ statusId: def.id }));
    const l = await ok<MyBaseList>(as('adm').get(base(`&workStatusId=${def.id}`)));
    expect(names(l)).toEqual(['Альфа Тест']);
    expect(l.items[0]!.workStatus).toMatchObject({ name: 'Ходит (B10)' });
    // Рабочий статус не меняет статус ребёнка.
    expect((await t.prisma.child.findUniqueOrThrow({ where: { id: f.alpha } })).status).toBe(
      'ACTIVE',
    );
  });

  it('выполненный запрос в отдел учёта → «сообщить результат родителю» (dedupe)', async () => {
    const task = await t.prisma.task.create({
      data: {
        organizationId: f.orgA!,
        branchId: f.a1!,
        kind: 'ACCOUNTING_REQUEST',
        requestType: 'CHARGE_CORRECTION',
        childId: f.beta,
        title: 'Исправить начисление',
        basis: 'тест',
        status: 'IN_PROGRESS',
        authorId: f.adm,
      },
    });
    const def = await t.prisma.workStatusDefinition.upsert({
      where: { name: 'Запрос в отдел учёта (B10)' },
      create: { name: 'Запрос в отдел учёта (B10)', color: '#0000aa' },
      update: { active: true },
    });
    await ok(
      as('adm')
        .post(`/api/v1/children/${f.beta}/work-status`)
        .send({ statusId: def.id, taskId: task.id }),
    );
    expect(await events.generateFollowUps()).toBe(0);
    // Выполнение задачи отделом учёта (в проде — через проведённую операцию «Финансов»).
    await t.prisma.task.update({
      where: { id: task.id },
      data: { status: 'DONE', closedAt: new Date(), financialOperationRef: `test-op:${task.id}` },
    });
    expect(await events.generateFollowUps()).toBe(1);
    expect(await events.generateFollowUps()).toBe(0);
    const ev = await t.prisma.clientWorkEvent.findFirstOrThrow({
      where: { type: 'RESULT_TO_PARENT' },
      include: { task: true },
    });
    expect(ev).toMatchObject({
      childId: f.beta,
      responsibleUserId: f.adm,
      sourceId: task.id,
      category: 'FOLLOW_UP',
    });
    expect(ev.task).toMatchObject({ kind: 'CLIENT_CARE', assigneeId: f.adm, status: 'SUBMITTED' });
    const fu = await ok<MyBaseEventList>(
      as('adm').get(
        `/api/v1/client-work/my-base/events?organizationId=${f.orgA}&section=FOLLOW_UP`,
      ),
    );
    expect(fu.items).toHaveLength(1);
    expect(fu.items[0]!.priority).toBe('HIGH');
  });

  it('настройки заботы: чтение администратором, изменение — только client_work.configure, с аудитом', async () => {
    const url = `/api/v1/organizations/${f.orgA}/client-care-settings`;
    const s = await ok<{ day3Day: number; paymentReminderDays: number }>(as('adm').get(url));
    expect(s).toMatchObject({ day3Day: 3, paymentReminderDays: 3 });
    expect(await status(as('adm').put(url).send({ day3Day: 2 }))).toBe(403);
    expect(await status(as('net').put(url).send({ week2Day: 20 }))).toBe(400);
    await ok(as('net').put(url).send({ day3Day: 2, npsPositiveThreshold: null }));
    expect(
      await ok<{ day3Day: number; npsPositiveThreshold: null }>(as('adm').get(url)),
    ).toMatchObject({ day3Day: 2, npsPositiveThreshold: null });
    expect(
      await t.prisma.auditLog.count({ where: { action: 'client_care_settings.updated' } }),
    ).toBe(1);
    expect(
      await status(as('adm').get(`/api/v1/organizations/${f.orgB}/client-care-settings`)),
    ).toBe(404);
  });

  it('производительность: ~1000 закреплённых детей — список и счётчики < 1 с', async () => {
    const perf = await createUser(t.prisma, {
      email: 'perf@test.local',
      role: 'administrator',
      scopeType: 'BRANCH',
      organizationId: f.orgA,
      branchId: f.a2,
    });
    tokens.perf = (await login(t.app, 'perf@test.local')).accessToken;
    const lesson = await t.prisma.lesson.create({
      data: {
        organizationId: f.orgA!,
        branchId: f.a1!,
        hallId: f.hall!,
        coachId: f.coach!,
        groupId: f.group,
        kind: 'REGULAR',
        date: date(addDays(today, -3)),
        startMinute: 600,
        endMinute: 660,
        startsAt: new Date(Date.now() - 3 * DAY),
        endsAt: new Date(Date.now() - 3 * DAY + 3_600_000),
      },
    });
    await t.prisma.$executeRaw`
      WITH c AS (
        INSERT INTO children (id, organization_id, last_name, first_name, birth_date, status, search_name, updated_at)
        SELECT gen_random_uuid(), ${f.orgA}::uuid, 'Перф' || lpad(g::text, 4, '0'), 'Тест',
               date '2017-01-01' + (g % 700), 'ACTIVE', 'перф' || lpad(g::text, 4, '0') || ' тест', now()
          FROM generate_series(1, 1000) g RETURNING id),
      b AS (INSERT INTO child_branches (child_id, branch_id, organization_id)
            SELECT id, ${f.a2}::uuid, ${f.orgA}::uuid FROM c RETURNING child_id),
      r AS (INSERT INTO child_responsible_admins (id, child_id, branch_id, organization_id, user_id, valid_from)
            SELECT gen_random_uuid(), child_id, ${f.a2}::uuid, ${f.orgA}::uuid, ${perf.id}::uuid, now() - interval '400 days' FROM b RETURNING child_id),
      s AS (INSERT INTO child_services (id, organization_id, child_id, branch_id, group_id, tariff_id, category, start_date, updated_at)
            SELECT gen_random_uuid(), ${f.orgA}::uuid, child_id, ${f.a2}::uuid, ${f.group}::uuid, ${f.tariff}::uuid, 'GROUP', date '2026-01-01', now() FROM r RETURNING child_id),
      k AS (INSERT INTO child_contacts (id, child_id, admin_user_id, contacted_at, type, result, next_action_at)
            SELECT gen_random_uuid(), child_id, ${perf.id}::uuid, now() - interval '3 days', 'CALL', 'ok', current_date + 3 FROM s RETURNING child_id)
      INSERT INTO attendance_marks (id, organization_id, branch_id, lesson_id, child_id, status, updated_at)
      SELECT gen_random_uuid(), ${f.orgA}::uuid, ${f.a1}::uuid, ${lesson.id}::uuid, child_id, 'PRESENT', now() FROM k`;
    // Прогрев (компиляция планов), затем замер.
    await ok(as('perf').get(base('&pageSize=50')));
    let t0 = performance.now();
    const list = await ok<MyBaseList>(as('perf').get(base('&pageSize=50')));
    const listMs = performance.now() - t0;
    expect(list.meta.total).toBe(1000);
    expect(list.items[0]!.attendance.total).toBe(1);
    t0 = performance.now();
    const filtered = await ok<MyBaseList>(
      as('perf').get(base('&riskReason=ANY&overdueAction=false&pageSize=100')),
    );
    const filteredMs = performance.now() - t0;
    t0 = performance.now();
    const counters = await ok<MyBaseCounters>(
      as('perf').get(`/api/v1/client-work/my-base/counters?organizationId=${f.orgA}`),
    );
    const countersMs = performance.now() - t0;
    t0 = performance.now();
    const gen = await events.generate(f.orgA!, today);
    const genMs = performance.now() - t0;
    // eslint-disable-next-line no-console -- замер производительности выводится в отчёт теста
    console.log(
      `my-base perf: list ${listMs.toFixed(0)} ms, risk-filter ${filteredMs.toFixed(0)} ms, counters ${countersMs.toFixed(0)} ms, generate ${genMs.toFixed(0)} ms (${JSON.stringify(gen.created)})`,
    );
    expect(counters.total).toBe(1000);
    expect(filtered.meta.total).toBe(0);
    expect(listMs).toBeLessThan(1000);
    expect(filteredMs).toBeLessThan(1000);
    expect(countersMs).toBeLessThan(1000);
  });
});
