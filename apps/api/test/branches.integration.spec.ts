import { randomUUID } from 'node:crypto';
import {
  PERMISSIONS,
  type BranchCapacityView,
  type BranchDetail,
  type BranchListResponse,
  type BranchProfileView,
  type EquipmentItemView,
  type EquipmentListResponse,
  type EquipmentMovementView,
  type PermissionCode,
  type ProfileHistoryView,
} from '@izumrud/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuditService, type AuditEntry } from '../src/modules/audit/audit.service.js';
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

/** Модуль «Филиалы» (ТЗ 2.1.14–2.1.17) на реальной PostgreSQL. Данные синтетические. */
const P = PERMISSIONS;
const BRANCH_ALL: PermissionCode[] = [
  P.BRANCHES_READ,
  P.BRANCHES_CREATE,
  P.BRANCHES_UPDATE,
  P.BRANCHES_STATUS,
  P.BRANCH_PROFILE_READ,
  P.BRANCH_PROFILE_MANAGE,
  P.EQUIPMENT_READ,
  P.EQUIPMENT_MANAGE,
  P.EQUIPMENT_MOVE,
  P.BRANCHES_ANALYTICS_READ,
  P.GROUPS_READ,
  P.CHILDREN_READ,
  P.SERVICES_READ,
];
/** Администратор филиала: без создания филиалов и смены статуса. */
const BRANCH_ADMIN: PermissionCode[] = BRANCH_ALL.filter(
  (p) => p !== P.BRANCHES_CREATE && p !== P.BRANCHES_STATUS,
);

/** Ближайший понедельник после сегодняшнего дня — неделя расчёта мощности в будущем. */
function nextMonday(today: string): string {
  const d = new Date(`${today}T00:00:00Z`);
  const dow = d.getUTCDay() === 0 ? 7 : d.getUTCDay();
  return addDays(today, 8 - dow);
}

describe('Модуль «Филиалы» (integration)', () => {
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
  const monday = nextMonday(today);
  const week = { from: monday, to: addDays(monday, 6) };
  let f: {
    orgA: string;
    orgB: string;
    orgC: string;
    a1: string;
    a2: string;
    b1: string;
    c1: string;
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
    vi.restoreAllMocks();
    storage.objects.clear();
    await resetDatabase(t.prisma);
    await seedCatalog(t.prisma, {
      network_manager: BRANCH_ALL,
      administrator: BRANCH_ALL,
      branch_manager: BRANCH_ADMIN,
      coach: [P.CHILDREN_READ],
    });
    const orgA = await t.prisma.organization.create({
      data: { name: 'Собственная сеть A', type: 'OWN' },
    });
    const orgB = await createFranchiseOrganization(t.prisma, {
      data: { name: 'Франчайзи B', type: 'FRANCHISE' },
    });
    const orgC = await createFranchiseOrganization(t.prisma, {
      data: { name: 'Франчайзи C', type: 'FRANCHISE' },
    });
    const a1 = await t.prisma.branch.create({
      data: {
        organizationId: orgA.id,
        name: 'Центральный',
        city: 'Алматы',
        address: 'ул. Тестовая, 1',
      },
    });
    const a2 = await t.prisma.branch.create({
      data: {
        organizationId: orgA.id,
        name: 'Западный',
        city: 'Астана',
        address: 'пр. Пробный, 5',
      },
    });
    const b1 = await t.prisma.branch.create({
      data: { organizationId: orgB.id, name: 'Франчайзи-1', city: 'Шымкент' },
    });
    const c1 = await t.prisma.branch.create({
      data: { organizationId: orgC.id, name: 'Франчайзи-C1' },
    });
    f = { orgA: orgA.id, orgB: orgB.id, orgC: orgC.id, a1: a1.id, a2: a2.id, b1: b1.id, c1: c1.id };
    const users = [
      { key: 'admin', role: 'system_admin' as const },
      { key: 'org', role: 'network_manager' as const, org: orgA.id },
      { key: 'a1', role: 'branch_manager' as const, org: orgA.id, branch: a1.id },
      { key: 'fr', role: 'administrator' as const, org: orgB.id },
      { key: 'coach', role: 'coach' as const, org: orgA.id, branch: a1.id },
    ];
    for (const u of users) {
      const row = await createUser(t.prisma, {
        email: `${u.key}@example.test`,
        fullName: `Сотрудник ${u.key}`,
        role: u.role,
        ...(u.branch
          ? { scopeType: 'BRANCH' as const, organizationId: u.org, branchId: u.branch }
          : u.org
            ? { scopeType: 'ORGANIZATION' as const, organizationId: u.org }
            : {}),
      });
      ids[u.key] = row.id;
      tokens[u.key] = (await login(t.app, `${u.key}@example.test`)).accessToken;
    }
  });

  const branchBody = (overrides: Record<string, unknown> = {}) => ({
    name: 'Южный',
    organizationId: f.orgA,
    type: 'OWN',
    city: 'Алматы',
    address: 'мкр. Синтетический, 10',
    latitude: '43.238949',
    longitude: '76.889709',
    phone: '+7 700 000 0001',
    email: 'south@example.test',
    contactPerson: 'Контактова Анна',
    workingHours: [1, 2, 3, 4, 5].map((d) => ({
      dayOfWeek: d,
      intervals: [{ from: '09:00', to: '21:00' }],
    })),
    comment: 'Тестовый филиал',
    ...overrides,
  });

  /** Зал + группа с расписанием через существующий API «Группы и залы». */
  async function hallWithGroup(
    branchId: string,
    hallName: string,
    days: number[],
    start = '17:00',
  ) {
    const direction =
      (await t.prisma.direction.findFirst()) ??
      (await ok<{ id: string }>(
        as('admin').post('/api/v1/directions').send({ name: 'Гимнастика' }),
        201,
      ));
    const coach = await ok<{ id: string }>(
      as('admin')
        .post('/api/v1/coaches')
        .send({ fullName: `Тренер ${hallName}`, branchIds: [branchId] }),
      201,
    );
    const hall = await ok<{ id: string }>(
      as('admin').post('/api/v1/halls').send({ branchId, name: hallName }),
      201,
    );
    const group = await ok<{ id: string; slots: { id: string }[] }>(
      as('admin')
        .post('/api/v1/groups')
        .send({
          branchId,
          name: `Группа ${hallName}`,
          directionId: direction.id,
          level: 'BEGINNER',
          coachId: coach.id,
          hallId: hall.id,
          capacity: 10,
          slots: days.map((d) => ({
            dayOfWeek: d,
            startTime: start,
            endTime: `${String(Number(start.slice(0, 2)) + 1).padStart(2, '0')}:00`,
          })),
        }),
      201,
    );
    return {
      hallId: hall.id,
      groupId: group.id,
      coachId: coach.id,
      slotIds: group.slots.map((s) => s.id),
      directionId: direction.id,
    };
  }

  // 1–3. Создание
  it('1–3: собственный и франчайзинговый филиал; недопустимая организация-владелец', async () => {
    const own = await ok<BranchDetail>(as('org').post('/api/v1/branches').send(branchBody()), 201);
    expect(own).toMatchObject({
      type: 'OWN',
      organization: { id: f.orgA, type: 'OWN' },
      createdBy: { id: ids.org },
      latitude: '43.238949',
      workingHours: expect.arrayContaining([
        { dayOfWeek: 1, intervals: [{ from: '09:00', to: '21:00' }] },
      ]),
    });
    const audit = await t.prisma.auditLog.findFirstOrThrow({
      where: { action: 'branch.created', entityId: own.id },
    });
    expect(audit.actorUserId).toBe(ids.org);

    // Франчайзинговый филиал — в организации-франчайзи (ссылка на владельца, не текст).
    const fr = await ok<BranchDetail>(
      as('fr')
        .post('/api/v1/branches')
        .send(branchBody({ name: 'Франчайзи-2', organizationId: f.orgB, type: 'FRANCHISE' })),
      201,
    );
    expect(fr.organization).toMatchObject({ id: f.orgB, name: 'Франчайзи B', type: 'FRANCHISE' });

    // Несовпадение типа и организации, чужая организация, подмена organizationId.
    expect(
      (
        await as('org')
          .post('/api/v1/branches')
          .send(branchBody({ type: 'FRANCHISE' }))
      ).status,
    ).toBe(400);
    expect(
      (
        await as('admin')
          .post('/api/v1/branches')
          .send(branchBody({ organizationId: f.orgB }))
      ).status,
    ).toBe(400);
    expect(
      (
        await as('org')
          .post('/api/v1/branches')
          .send(branchBody({ organizationId: f.orgB, type: 'FRANCHISE' }))
      ).status,
    ).toBe(403);
    expect(
      (
        await as('fr')
          .post('/api/v1/branches')
          .send(branchBody({ organizationId: f.orgC, type: 'FRANCHISE' }))
      ).status,
    ).toBe(403);
    expect(
      (
        await as('org')
          .post('/api/v1/branches')
          .send(branchBody({ organizationId: randomUUID() }))
      ).status,
    ).toBe(403);
    // Проверка обязательных полей и графика.
    expect(
      (await as('org').post('/api/v1/branches').send({ organizationId: f.orgA, type: 'OWN' }))
        .status,
    ).toBe(400);
    expect(
      (
        await as('org')
          .post('/api/v1/branches')
          .send(
            branchBody({
              name: 'Кривой график',
              workingHours: [{ dayOfWeek: 1, intervals: [{ from: '21:00', to: '09:00' }] }],
            }),
          )
      ).status,
    ).toBe(400);
    expect((await as('org').post('/api/v1/branches').send(branchBody())).status).toBe(409); // дубль названия
    // Администратор — только сотрудник с доступом к организации.
    expect(
      (
        await as('org')
          .post('/api/v1/branches')
          .send(branchBody({ name: 'С чужим админом', administratorId: ids.fr }))
      ).status,
    ).toBe(400);
    const organizations = await ok<{ id: string }[]>(
      as('org').get('/api/v1/branches/organizations?type=OWN'),
    );
    expect(organizations.map((o) => o.id)).toEqual([f.orgA]);
  });

  // 4. Фильтры, поиск, сортировка, пагинация
  it('4: фильтрация, поиск по названию/адресу/городу, сортировка и пагинация', async () => {
    await ok(as('admin').patch(`/api/v1/branches/${f.a2}`).send({ administratorId: ids.org }));
    const list = (q: string, who = 'admin') =>
      ok<BranchListResponse>(as(who).get(`/api/v1/branches?${q}`));
    expect((await list('city=Астана')).items.map((b) => b.id)).toEqual([f.a2]);
    expect((await list('type=FRANCHISE')).items.map((b) => b.id).sort()).toEqual(
      [f.b1, f.c1].sort(),
    );
    expect((await list('search=Тестовая')).items.map((b) => b.id)).toEqual([f.a1]);
    expect((await list('search=шымк')).items.map((b) => b.id)).toEqual([f.b1]);
    expect((await list(`administratorId=${ids.org}`)).items.map((b) => b.id)).toEqual([f.a2]);
    const sorted = await list('sort=name&order=desc&pageSize=2&page=1');
    expect(sorted.meta).toMatchObject({ total: 4, totalPages: 2, pageSize: 2 });
    expect(sorted.items.map((b) => b.name)).toEqual(['Центральный', 'Франчайзи-C1']);
    const all = await list('');
    expect(all.facets.cities).toEqual(['Алматы', 'Астана', 'Шымкент']);
    // Финансы подключены (ТЗ 2.1.14): реальные суммы из начислений — без начислений ровно 0,
    // а не подставленное значение; посещаемость в реестре по-прежнему не подставляется.
    expect(all.items[0]!.revenue).toEqual({ status: 'AVAILABLE', data: { amount: '0.00' } });
    expect(all.items[0]!.debt).toEqual({ status: 'AVAILABLE', data: { amount: '0.00' } });
    expect(all.items[0]!.attendance.status).toBe('NOT_CONNECTED');
    await ok(
      as('admin')
        .post(`/api/v1/branches/${f.c1}/status`)
        .send({ status: 'ARCHIVED', reason: 'Закрыт' }),
    );
    expect((await list('status=ARCHIVED')).items.map((b) => b.id)).toEqual([f.c1]);
  });

  // 5–6, 18–19. Карточка, контакты, счётчики из реальных связей
  it('5–6, 18–19: карточка, контакты; уникальные дети и записи в группы', async () => {
    const g1 = await hallWithGroup(f.a1, 'Зал 1', [1, 3]);
    const g2 = await hallWithGroup(f.a1, 'Зал 2', [2, 4]);
    const tariff = await ok<{ id: string }>(
      as('admin')
        .post('/api/v1/tariffs')
        .send({
          name: 'Групповой 2 раза',
          category: 'GROUP',
          directionId: g1.directionId,
          level: 'BEGINNER',
          lessonsPerWeek: 2,
          lessonDurationMinutes: 60,
          price: { amount: '20000', effectiveFrom: '2026-01-01', scope: 'NETWORK' },
        }),
      201,
    );
    const child = async (name: string) => {
      const created = await ok<{ id: string }>(
        as('admin')
          .post('/api/v1/children')
          .send({
            lastName: name,
            firstName: 'Алина',
            birthDate: '2018-04-10',
            status: 'TRIAL',
            branchId: f.a1,
            newParent: {
              parent: {
                lastName: name,
                firstName: 'Мама',
                phone: `+7 700 600 ${String(Math.floor(Math.random() * 9000) + 1000)}`,
              },
              relationshipType: 'MOTHER',
            },
          }),
        201,
      );
      await giveIin(t, created.id);
      return created;
    };
    const enroll = (childId: string, g: typeof g1) =>
      ok(
        as('admin')
          .post('/api/v1/enrollments')
          .send({
            childId,
            branchId: f.a1,
            groupId: g.groupId,
            coachId: g.coachId,
            tariffId: tariff.id,
            slotIds: g.slotIds,
            startDate: today,
            durationMonths: 1,
            discount: { type: 'NONE' },
          }),
        201,
      );
    const c1 = await child('Двухгрупповая');
    const c2 = await child('Одногрупповая');
    await enroll(c1.id, g1);
    await enroll(c1.id, g2); // один ребёнок — две группы
    await enroll(c2.id, g1);

    const card = await ok<BranchDetail>(as('a1').get(`/api/v1/branches/${f.a1}`));
    expect(card.counts).toEqual({ halls: 2, groups: 2, children: 2, coaches: 2 });
    expect(card.abilities).toMatchObject({
      update: true,
      changeStatus: false,
      manageEquipment: true,
    });
    const cap = await ok<BranchCapacityView>(
      as('a1').get(`/api/v1/branches/${f.a1}/capacity?from=${week.from}&to=${week.to}`),
    );
    expect(cap.uniqueChildren).toBe(2);
    expect(cap.groups).toEqual({ count: 2, capacity: 20, enrollments: 3, freePlaces: 17 });

    // 6. Контакты: изменение с историей «было/стало».
    const updated = await ok<BranchDetail>(
      as('a1').patch(`/api/v1/branches/${f.a1}`).send({
        phone: '+7 700 111 2233',
        email: 'center@example.test',
        contactPerson: 'Новая Контактная',
      }),
    );
    expect(updated).toMatchObject({ phone: '+7 700 111 2233', email: 'center@example.test' });
    const history = await ok<
      { action: string; diff: { data?: Record<string, { from: unknown; to: unknown }> } }[]
    >(as('a1').get(`/api/v1/branches/${f.a1}/history`));
    const change = history.find((h) => h.action === 'branch.updated')!;
    expect(JSON.stringify(change.diff)).toContain('+7 700 111 2233');
    // Архивирование с действующими услугами запрещено (и недоступно администратору филиала).
    expect(
      (
        await as('a1')
          .post(`/api/v1/branches/${f.a1}/status`)
          .send({ status: 'ARCHIVED', reason: 'x' })
      ).status,
    ).toBe(403);
    expect(
      (
        await as('org')
          .post(`/api/v1/branches/${f.a1}/status`)
          .send({ status: 'ARCHIVED', reason: 'x' })
      ).status,
    ).toBe(409);
  });

  // 7–14. Анкета: шаги, черновик, обязательные поля, корректировки, второй зал, площади
  it('7–14: шестишаговая анкета, черновик, обязательные поля, второй зал и история площади без двойного учёта', async () => {
    const { hallId } = await hallWithGroup(f.a1, 'Большой зал', [1, 3, 5]);
    const url = `/api/v1/branches/${f.a1}/profile`;
    const empty = await ok<BranchProfileView>(as('a1').get(url));
    expect(empty).toMatchObject({ exists: false, status: 'DRAFT', currentStep: 1 });

    // Черновик по шагам: данные не теряются между разделами.
    await ok(
      as('a1')
        .put(url)
        .send({
          currentStep: 1,
          totalAreaSqm: '300',
          data: { general: { objectType: 'Помещение в ТЦ', actualAsOf: '2026-11-01' } },
        }),
    );
    await ok(
      as('a1')
        .put(url)
        .send({
          currentStep: 3,
          data: { equipment: { carpetCondition: 'Хорошее', unknownField: 'x' } },
        }),
    );
    const draft = await ok<BranchProfileView>(
      as('a1')
        .put(url)
        .send({
          currentStep: 5,
          data: { safety: { accessibility: 'Пандус', safety: 'Огнетушители' } },
        }),
    );
    expect(draft).toMatchObject({ currentStep: 5, totalAreaSqm: '300.00' });
    expect(draft.data.general).toMatchObject({ objectType: 'Помещение в ТЦ' });
    expect(draft.data.equipment).toEqual({ carpetCondition: 'Хорошее' }); // посторонние поля не сохраняются
    expect(draft.data.safety).toMatchObject({ accessibility: 'Пандус' });

    // Обязательные поля: площадь зала не указана → завершить нельзя.
    expect(draft.missingRequired.map((m) => m.label)).toEqual(['Площадь зала «Большой зал», м²']);
    expect((await as('a1').post(`${url}/complete`)).status).toBe(400);
    await ok(
      as('a1')
        .patch(`${url}/halls/${hallId}`)
        .send({
          purpose: 'Основной',
          area: {
            value: '180',
            kind: 'ACTUAL_CHANGE',
            effectiveFrom: '2026-11-01',
            reason: 'Замер',
          },
        }),
    );
    const done = await ok<BranchProfileView>(as('a1').post(`${url}/complete`));
    expect(done).toMatchObject({
      status: 'COMPLETED',
      completedBy: { id: ids.a1 },
      totalAreaSqm: '300.00',
      hallsAreaSum: '180.00',
      areaDifference: '120.00',
    });
    expect((await as('a1').post(`${url}/complete`)).status).toBe(409);

    // 10. Повторное редактирование после завершения — с причиной.
    expect(
      (
        await as('a1')
          .put(url)
          .send({ data: { amenities: { description: 'Две раздевалки' } } })
      ).status,
    ).toBe(400);
    await ok(
      as('a1')
        .put(url)
        .send({ data: { amenities: { description: 'Две раздевалки' } }, reason: 'Ремонт' }),
    );
    expect((await as('a1').put(url).send({ totalAreaSqm: '500' })).status).toBe(400); // площадь — только с историей

    // 11. Второй зал (взяли в аренду) — без дубля существующего.
    expect(
      (
        await as('a1')
          .post(`${url}/halls`)
          .send({ name: 'большой зал', areaSqm: '50', usedFrom: today })
      ).status,
    ).toBe(409);
    const withSecond = await ok<BranchProfileView>(
      as('a1').post(`${url}/halls`).send({
        name: 'Арендованный зал',
        areaSqm: '120',
        usedFrom: today,
        purpose: 'Хореография',
      }),
      201,
    );
    // 14. Общая площадь не увеличилась автоматически на площадь зала.
    expect(withSecond).toMatchObject({
      totalAreaSqm: '300.00',
      hallsAreaSum: '300.00',
      areaDifference: '0.00',
    });

    // 12. Явное увеличение общей площади с даты; 13. история; исправление ошибки отличается.
    const grown = await ok<BranchProfileView>(
      as('a1').post(`${url}/area`).send({
        value: '420',
        kind: 'ACTUAL_CHANGE',
        effectiveFrom: today,
        reason: 'Аренда второго зала',
      }),
    );
    expect(grown).toMatchObject({
      totalAreaSqm: '420.00',
      hallsAreaSum: '300.00',
      areaDifference: '120.00',
    });
    await ok(
      as('a1').post(`${url}/area`).send({
        value: '415.5',
        kind: 'CORRECTION',
        effectiveFrom: today,
        reason: 'Опечатка в замере',
      }),
    );
    expect(
      (
        await as('a1').post(`${url}/area`).send({
          value: '430',
          kind: 'ACTUAL_CHANGE',
          effectiveFrom: '2026-10-01',
          reason: 'Задним числом',
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await as('a1')
          .post(`${url}/area`)
          .send({
            value: '430',
            kind: 'ACTUAL_CHANGE',
            effectiveFrom: addDays(today, 5),
            reason: 'Будущее',
          })
      ).status,
    ).toBe(400);
    const hist = await ok<ProfileHistoryView>(as('a1').get(`${url}/history`));
    const total = hist.areaChanges.filter((a) => a.target === 'BRANCH_TOTAL').reverse();
    expect(total.map((a) => [a.kind, a.oldValue, a.newValue])).toEqual([
      ['INITIAL', null, '300.00'],
      ['ACTUAL_CHANGE', '300.00', '420.00'],
      ['CORRECTION', '420.00', '415.50'],
    ]);
    expect(total[1]).toMatchObject({
      effectiveFrom: today,
      reason: 'Аренда второго зала',
      createdBy: { id: ids.a1 },
    });
    const halls = hist.areaChanges.filter((a) => a.target === 'HALL');
    expect(halls.map((a) => a.hall?.name).sort()).toEqual(['Арендованный зал', 'Большой зал']);
    expect(hist.events.map((e) => e.action)).toEqual(
      expect.arrayContaining([
        'branch.profile.completed',
        'branch.profile.changed',
        'branch.hall.added',
        'branch.area.changed',
      ]),
    );
    // История неизменяема.
    await expect(
      t.prisma.branchAreaChange.deleteMany({ where: { branchId: f.a1 } }),
    ).rejects.toThrow();

    // Зал с группами нельзя закрыть; закрытый зал не удаляется и остаётся в истории.
    expect(
      (
        await as('a1')
          .patch(`${url}/halls/${hallId}`)
          .send({ endUsage: { usedTo: today, reason: 'x' } })
      ).status,
    ).toBe(409);
    const second = withSecond.halls.find((h) => h.name === 'Арендованный зал')!;
    const ended = await ok<BranchProfileView>(
      as('a1')
        .patch(`${url}/halls/${second.id}`)
        .send({ endUsage: { usedTo: today, reason: 'Аренда окончена' } }),
    );
    expect(ended.halls.find((h) => h.id === second.id)).toMatchObject({
      status: 'ARCHIVED',
      usedTo: today,
    });
    await expect(t.prisma.hall.delete({ where: { id: second.id } })).rejects.toThrow();
  });

  // 15–17. Мощность
  it('15–17: занятые и свободные часы из расписания; нулевая доступность; нет выдуманных часов', async () => {
    const { hallId } = await hallWithGroup(f.a1, 'Зал мощности', [1, 3, 5]);
    const url = `/api/v1/branches/${f.a1}`;
    const capacity = () =>
      ok<BranchCapacityView>(as('a1').get(`${url}/capacity?from=${week.from}&to=${week.to}`));

    // Без графика доступности: занятые часы реальные, доступные — неизвестны.
    let cap = await capacity();
    expect(cap.halls[0]).toMatchObject({
      availabilityDefined: false,
      availableHours: null,
      occupiedHours: 3,
      freeHours: null,
      load: { status: 'NO_DATA' },
    });
    expect(cap.totals.load.status).toBe('NO_DATA');
    expect(cap.sources.find((s) => s.metric === 'Доступные часы')?.status).toBe('NOT_CONNECTED');

    const weekdays = [1, 2, 3, 4, 5].map((d) => ({
      dayOfWeek: d,
      intervals: [{ from: '09:00', to: '21:00' }],
    }));
    await ok(as('a1').patch(`${url}/profile/halls/${hallId}`).send({ availability: weekdays }));
    cap = await capacity();
    expect(cap.halls[0]).toMatchObject({
      availableHours: 60,
      occupiedHours: 3,
      freeHours: 57,
      load: { status: 'AVAILABLE', percent: 5 },
    });
    expect(cap.totals).toMatchObject({
      activeHalls: 1,
      availableHours: 60,
      occupiedHours: 3,
      load: { status: 'AVAILABLE', percent: 5 },
    });

    // Новый зал без графика — доступные часы филиала не растут.
    await ok(
      as('a1')
        .post(`${url}/profile/halls`)
        .send({ name: 'Новый зал', areaSqm: '90', usedFrom: today }),
      201,
    );
    cap = await capacity();
    expect(cap.totals.availableHours).toBe(60);
    expect(cap.halls.find((h) => h.name === 'Новый зал')).toMatchObject({
      availableHours: null,
      load: { status: 'NO_DATA' },
    });
    expect(cap.sources.find((s) => s.metric === 'Доступные часы')?.status).toBe('PARTIAL');

    // Нулевая доступность зала — «Нет доступного времени».
    const zero = await ok<BranchProfileView>(
      as('a1')
        .post(`${url}/profile/halls`)
        .send({ name: 'Склад-зал', areaSqm: '40', usedFrom: today, availability: [] }),
      201,
    );
    cap = await capacity();
    expect(
      cap.halls.find((h) => h.id === zero.halls.find((x) => x.name === 'Склад-зал')!.id),
    ).toMatchObject({
      availableHours: 0,
      load: { status: 'NO_AVAILABLE_TIME' },
    });

    // После добавления графика новому залу доступные часы растут на реальную величину.
    const newHall = zero.halls.find((h) => h.name === 'Новый зал')!;
    await ok(
      as('a1')
        .patch(`${url}/profile/halls/${newHall.id}`)
        .send({ availability: [{ dayOfWeek: 6, intervals: [{ from: '10:00', to: '14:00' }] }] }),
    );
    cap = await capacity();
    expect(cap.totals.availableHours).toBe(64);
    // Реестр показывает ту же загрузку.
    const list = await ok<BranchListResponse>(
      as('a1').get(`/api/v1/branches?from=${week.from}&to=${week.to}`),
    );
    expect(list.items[0]!.load).toEqual(cap.totals.load);
    expect((await as('a1').get(`${url}/capacity?from=${week.to}&to=${week.from}`)).status).toBe(
      400,
    );
  });

  it('15a: несколько интервалов доступности и второй зал — мощность пересчитывается по реальному графику', async () => {
    const { hallId } = await hallWithGroup(f.a1, 'Зал интервалов', [1, 3]);
    const url = `/api/v1/branches/${f.a1}`;
    await ok(
      as('a1')
        .patch(`${url}/profile/halls/${hallId}`)
        .send({
          availability: [1, 3].map((d) => ({
            dayOfWeek: d,
            intervals: [
              { from: '09:00', to: '12:00' },
              { from: '16:00', to: '21:00' },
            ],
          })),
        }),
    );
    // Пересекающиеся интервалы отклоняются.
    expect(
      (
        await as('a1')
          .patch(`${url}/profile/halls/${hallId}`)
          .send({
            availability: [
              {
                dayOfWeek: 2,
                intervals: [
                  { from: '09:00', to: '12:00' },
                  { from: '11:00', to: '13:00' },
                ],
              },
            ],
          })
      ).status,
    ).toBe(400);
    const capacity = () =>
      ok<BranchCapacityView>(as('a1').get(`${url}/capacity?from=${week.from}&to=${week.to}`));
    let cap = await capacity();
    expect(cap.halls[0]).toMatchObject({
      availableHours: 16,
      occupiedHours: 2,
      freeHours: 14,
      load: { status: 'AVAILABLE', percent: 12.5 },
    });
    // Второй зал с графиком, начинающий использоваться в середине недели.
    await ok(
      as('a1')
        .post(`${url}/profile/halls`)
        .send({
          name: 'Второй зал',
          areaSqm: '100',
          usedFrom: addDays(week.from, 3),
          availability: [4, 5].map((d) => ({
            dayOfWeek: d,
            intervals: [
              { from: '10:00', to: '13:00' },
              { from: '15:00', to: '18:00' },
            ],
          })),
        }),
      201,
    );
    cap = await capacity();
    expect(cap.totals).toMatchObject({
      activeHalls: 1, // второй зал начнёт работать позже — сейчас не действующий
      availableHours: 28,
      occupiedHours: 2,
      freeHours: 26,
    });
    expect(cap.totals.load).toEqual({ status: 'AVAILABLE', percent: 7.1 });
  });

  // 20–27. Оснащение
  it('20–27: единица и партия, перемещения (частичное, сверх остатка, атомарность, повтор), история', async () => {
    const cat = await ok<{ id: string }>(
      as('admin').post('/api/v1/equipment-categories').send({ name: 'Ковры и маты' }),
      201,
    );
    expect(
      (await as('a1').post('/api/v1/equipment-categories').send({ name: 'Своя категория' })).status,
    ).toBe(403);
    const base = `/api/v1/branches/${f.a1}/equipment`;
    const unit = await ok<EquipmentItemView>(
      as('a1').post(base).send({
        categoryId: cat.id,
        kind: 'UNIT',
        name: 'Ковёр 12×12',
        inventoryNumber: 'INV-001',
        quantity: 1,
        condition: 'GOOD',
        receivedOn: '2026-10-01',
      }),
      201,
    );
    expect(unit).toMatchObject({
      kind: 'UNIT',
      quantity: 1,
      inventoryNumber: 'INV-001',
      createdBy: { id: ids.a1 },
    });
    // Номер единицы уникален в организации; единице номер обязателен.
    expect(
      (
        await as('org').post(`/api/v1/branches/${f.a2}/equipment`).send({
          categoryId: cat.id,
          kind: 'UNIT',
          name: 'Другой',
          inventoryNumber: 'inv-001',
          quantity: 1,
          condition: 'NEW',
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await as('a1').post(base).send({
          categoryId: cat.id,
          kind: 'UNIT',
          name: 'Без номера',
          quantity: 1,
          condition: 'NEW',
        })
      ).status,
    ).toBe(400);
    // 21. Количественная позиция без номера на каждую единицу.
    const mats = await ok<EquipmentItemView>(
      as('a1').post(base).send({
        categoryId: cat.id,
        kind: 'BATCH',
        name: 'Мат гимнастический',
        quantity: 20,
        unit: 'шт.',
        condition: 'GOOD',
      }),
      201,
    );

    // 22–23. Частичное перемещение в другой филиал (администратор организации).
    const move = (itemId: string, body: Record<string, unknown>, who = 'org') =>
      as(who)
        .post(`/api/v1/equipment/${itemId}/move`)
        .send({ movedOn: today, reason: 'Открытие зала', requestKey: randomUUID(), ...body });
    const key = randomUUID();
    const moved = await ok<EquipmentMovementView>(
      move(mats.id, { toBranchId: f.a2, quantity: 5, requestKey: key }),
    );
    expect(moved).toMatchObject({
      from: { branch: { id: f.a1 } },
      to: { branch: { id: f.a2 } },
      quantity: 5,
      reason: 'Открытие зала',
      createdBy: { id: ids.org },
    });
    const qty = async (id: string) =>
      (await t.prisma.equipmentItem.findUniqueOrThrow({ where: { id } })).quantity;
    expect(await qty(mats.id)).toBe(15);
    expect(await qty(moved.targetItemId)).toBe(5);

    // 26. Повтор той же операции — без второго перемещения.
    const replay = await ok<EquipmentMovementView>(
      move(mats.id, { toBranchId: f.a2, quantity: 5, requestKey: key }),
    );
    expect(replay.id).toBe(moved.id);
    expect(await qty(mats.id)).toBe(15);
    expect(await t.prisma.equipmentMovement.count()).toBe(1);
    // Второе перемещение в тот же филиал пополняет ту же партию.
    const again = await ok<EquipmentMovementView>(move(mats.id, { toBranchId: f.a2, quantity: 3 }));
    expect(again.targetItemId).toBe(moved.targetItemId);
    expect(await qty(moved.targetItemId)).toBe(8);

    // 24. Сверх остатка и неположительное количество — отказ.
    expect((await move(mats.id, { toBranchId: f.a2, quantity: 13 })).status).toBe(400);
    expect((await move(mats.id, { toBranchId: f.a2, quantity: 0 })).status).toBe(400);
    expect((await move(mats.id, { toBranchId: f.a2, quantity: -1 })).status).toBe(400);
    // Параллельные перемещения не уводят остаток в минус.
    const results = await Promise.all(
      [1, 2, 3].map(() => move(mats.id, { toBranchId: f.a2, quantity: 5 })),
    );
    expect(results.filter((r) => r.status === 200)).toHaveLength(2);
    expect(await qty(mats.id)).toBe(2);
    expect(await qty(moved.targetItemId)).toBe(18);

    // 25. Атомарность: сбой при записи истории — ни списания, ни поступления.
    const original = AuditService.prototype.record;
    vi.spyOn(AuditService.prototype, 'record').mockImplementation(async function (
      this: AuditService,
      entry: AuditEntry,
      tx,
    ) {
      if (entry.action === 'equipment.moved') throw new Error('Сбой записи журнала');
      return original.call(this, entry, tx);
    });
    expect((await move(mats.id, { toBranchId: f.a2, quantity: 1 })).status).toBe(500);
    vi.restoreAllMocks();
    expect(await qty(mats.id)).toBe(2);
    expect(await qty(moved.targetItemId)).toBe(18);
    expect(await t.prisma.equipmentMovement.count()).toBe(4);

    // Единица перемещается целиком, номер сохраняется.
    expect((await move(unit.id, { toBranchId: f.a2, quantity: 2 })).status).toBe(400);
    const unitMove = await ok<EquipmentMovementView>(
      move(unit.id, { toBranchId: f.a2, quantity: 1 }),
    );
    expect(unitMove.targetItemId).toBe(unit.id);
    const movedUnit = await t.prisma.equipmentItem.findUniqueOrThrow({ where: { id: unit.id } });
    expect(movedUnit).toMatchObject({ branchId: f.a2, inventoryNumber: 'INV-001', quantity: 1 });

    // 27. История: откуда, куда, сколько, когда, кто, основание — не удаляется.
    const history = await ok<{ movements: EquipmentMovementView[]; events: { action: string }[] }>(
      as('org').get(`/api/v1/equipment/${mats.id}/history`),
    );
    expect(history.movements).toHaveLength(4);
    expect(history.movements.every((m) => m.from.branch.id === f.a1 && m.reason)).toBe(true);
    await expect(t.prisma.equipmentMovement.deleteMany({})).rejects.toThrow();
    const a2List = await ok<EquipmentListResponse>(
      as('org').get(`/api/v1/branches/${f.a2}/equipment`),
    );
    expect(a2List.items.map((i) => [i.name, i.quantity]).sort()).toEqual([
      ['Ковёр 12×12', 1],
      ['Мат гимнастический', 18],
    ]);
    const search = await ok<EquipmentListResponse>(
      as('org').get(`/api/v1/branches/${f.a2}/equipment?search=inv-001`),
    );
    expect(search.items).toHaveLength(1);
    // Пересчёт количества партии — только с причиной.
    expect(
      (await as('a1').patch(`/api/v1/equipment/${mats.id}`).send({ quantity: 1 })).status,
    ).toBe(400);
    await ok(
      as('a1')
        .patch(`/api/v1/equipment/${mats.id}`)
        .send({ quantity: 1, reason: 'Инвентаризация' }),
    );
  });

  // 28–29. Права и изоляция
  it('28–29: администратор филиала ограничен своим филиалом; франчайзи изолирован', async () => {
    const cat = await ok<{ id: string }>(
      as('admin').post('/api/v1/equipment-categories').send({ name: 'Инвентарь' }),
      201,
    );
    const own = await ok<BranchListResponse>(as('a1').get('/api/v1/branches'));
    expect(own.items.map((b) => b.id)).toEqual([f.a1]);
    expect(own.abilities.create).toBe(false);
    expect((await as('a1').get(`/api/v1/branches/${f.a2}`)).status).toBe(404);
    expect(
      (await as('a1').patch(`/api/v1/branches/${f.a2}`).send({ phone: '+7 700 000 0000' })).status,
    ).toBe(404);
    expect((await as('a1').post('/api/v1/branches').send(branchBody())).status).toBe(403);
    expect((await as('a1').get(`/api/v1/branches/${f.a2}/equipment`)).status).toBe(404);
    expect((await as('a1').get(`/api/v1/branches/${f.a2}/profile`)).status).toBe(404);
    // Своё оснащение нельзя переместить в чужой филиал без прав в нём.
    const item = await ok<EquipmentItemView>(
      as('a1').post(`/api/v1/branches/${f.a1}/equipment`).send({
        categoryId: cat.id,
        kind: 'BATCH',
        name: 'Скакалка',
        quantity: 10,
        condition: 'NEW',
      }),
      201,
    );
    expect(
      (
        await as('a1').post(`/api/v1/equipment/${item.id}/move`).send({
          toBranchId: f.a2,
          quantity: 1,
          movedOn: today,
          reason: 'x',
          requestKey: randomUUID(),
        })
      ).status,
    ).toBe(403);
    // Между организациями — нельзя даже системному администратору (разные учётные области).
    expect(
      (
        await as('admin').post(`/api/v1/equipment/${item.id}/move`).send({
          toBranchId: f.b1,
          quantity: 1,
          movedOn: today,
          reason: 'x',
          requestKey: randomUUID(),
        })
      ).status,
    ).toBe(400);

    // Франчайзи видит только свои филиалы.
    const fr = await ok<BranchListResponse>(as('fr').get('/api/v1/branches'));
    expect(fr.items.map((b) => b.id)).toEqual([f.b1]);
    expect((await as('fr').get(`/api/v1/branches/${f.a1}`)).status).toBe(404);
    expect((await as('fr').get(`/api/v1/branches/${f.c1}`)).status).toBe(404);
    expect((await as('fr').get(`/api/v1/equipment/${item.id}`)).status).toBe(404);
    expect((await as('fr').get(`/api/v1/branches/${f.a1}/capacity`)).status).toBe(404);
    const orgs = await ok<{ id: string }[]>(as('fr').get('/api/v1/branches/organizations'));
    expect(orgs.map((o) => o.id)).toEqual([f.orgB]);
    // Руководитель собственной сети не видит франчайзи.
    const ownNet = await ok<BranchListResponse>(as('org').get('/api/v1/branches'));
    expect(ownNet.items.map((b) => b.id).sort()).toEqual([f.a1, f.a2].sort());
    // Без разрешения — 403 на уровне API.
    expect((await as('coach').get('/api/v1/branches')).status).toBe(403);
  });

  // 30. Прежний функционал
  it('30: дети, зачисления и тарифы работают как прежде', async () => {
    const child = await ok<{ id: string }>(
      as('admin')
        .post('/api/v1/children')
        .send({
          lastName: 'Прежняя',
          firstName: 'Алина',
          birthDate: '2018-04-10',
          status: 'TRIAL',
          branchId: f.a1,
          newParent: {
            parent: { lastName: 'Прежняя', firstName: 'Мама', phone: '+7 700 600 0001' },
            relationshipType: 'MOTHER',
          },
        }),
      201,
    );
    const list = await ok<{ items: { id: string }[] }>(
      as('admin').get('/api/v1/children?search=Прежняя'),
    );
    expect(list.items.map((c) => c.id)).toEqual([child.id]);
    expect((await as('admin').get('/api/v1/tariffs')).status).toBe(200);
    const g = await hallWithGroup(f.a1, 'Зал прежний', [2, 4]);
    expect((await as('admin').get(`/api/v1/groups?branchId=${f.a1}`)).status).toBe(200);
    expect(
      (await as('admin').get(`/api/v1/enrollments/options?branchId=${f.a1}&groupId=${g.groupId}`))
        .status,
    ).toBe(200);
    expect(
      (await as('admin').get(`/api/v1/access/branches?permission=${P.CHILDREN_READ}`)).status,
    ).toBe(200);
  });
});
