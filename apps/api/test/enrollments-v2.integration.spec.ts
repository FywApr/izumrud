import { randomUUID } from 'node:crypto';
import {
  PERMISSIONS,
  type ChildServicesView,
  type ExpelResult,
  type ExpulsionView,
  type GeneratedDocumentView,
  type PermissionCode,
  type QuoteResult,
  type ServiceDetail,
} from '@izumrud/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { todayIso } from '../src/modules/children-parents/shared/normalize.js';
import { addDays, addMonths } from '../src/modules/enrollments-services/domain/enrollment-rules.js';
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

/**
 * Актуализация «Зачисление и услуги» по ТЗ ред. 1.1 (замечания от 14.11.2026): обязательные
 * сценарии промпта №2.1. Данные синтетические; финансовых операций нет (модуль не подключён).
 */
const P = PERMISSIONS;
const BRANCH_STAFF: PermissionCode[] = [
  P.CHILDREN_READ,
  P.CHILDREN_CREATE,
  P.CHILDREN_UPDATE,
  P.CHILDREN_ARCHIVE,
  P.PARENTS_READ,
  P.PARENTS_CREATE,
  P.GROUPS_READ,
  P.TARIFFS_READ,
  P.SERVICES_READ,
  P.SERVICES_ENROLL,
  P.SERVICES_CHANGE,
  P.SERVICES_END,
  P.SERVICES_EXPEL,
  P.SERVICES_TRANSFER,
  P.DOCUMENTS_READ,
  P.DOCUMENTS_GENERATE,
  P.CHILDREN_RESPONSIBLE_ASSIGN,
];
const MANAGEMENT: PermissionCode[] = [...BRANCH_STAFF, P.SERVICES_CHANGE_APPROVE];

/** Дата перевода в середине месяца, не раньше завтрашнего дня. */
function midMonthFrom(today: string): string {
  let d = addDays(today, 1);
  if (d.endsWith('-01')) d = addDays(d, 1);
  return d;
}

describe('«Зачисление и услуги» по ТЗ ред. 1.1 (integration)', () => {
  const storage = new FakeStorage();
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

  let f: {
    orgA: string;
    branchA1: string;
    branchB1: string;
    catFirst: string;
    catHigh: string;
    coach1: string;
    coach2: string;
    group1: string;
    group2: string;
    slots1: string[];
    slots2: string[];
    tariff2: string;
    tariff3: string;
    tariffSport: string;
    tariffInd: string;
    tariffVoucher: string;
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
      branch_manager: BRANCH_STAFF,
      administrator: [P.CHILDREN_READ, P.SERVICES_READ],
      network_manager: MANAGEMENT,
    });
    const orgA = await t.prisma.organization.create({
      data: { name: 'Организация A', type: 'OWN' },
    });
    const orgB = await createFranchiseOrganization(t.prisma, {
      data: { name: 'Франчайзи B', type: 'FRANCHISE' },
    });
    const a1 = await t.prisma.branch.create({
      data: { organizationId: orgA.id, name: 'Филиал A1', address: 'г. Тест, ул. Пробная, 1' },
    });
    const b1 = await t.prisma.branch.create({
      data: { organizationId: orgB.id, name: 'Филиал B1' },
    });
    const users = [
      { key: 'admin', role: 'system_admin' as const },
      { key: 'org', role: 'network_manager' as const, org: orgA.id },
      { key: 'a1', role: 'branch_manager' as const, org: orgA.id, branch: a1.id },
      { key: 'adm1', role: 'administrator' as const, org: orgA.id, branch: a1.id },
      { key: 'adm2', role: 'administrator' as const, org: orgA.id, branch: a1.id },
      { key: 'b1', role: 'branch_manager' as const, org: orgB.id, branch: b1.id },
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

    const post = <T>(url: string, body: Record<string, unknown>) =>
      ok<T>(as('admin').post(url).send(body), 201);
    const direction = await post<{ id: string }>('/api/v1/directions', {
      name: 'Художественная гимнастика',
    });
    const catFirst = await post<{ id: string }>('/api/v1/coach-categories', {
      name: 'Первая категория',
      sortOrder: 1,
    });
    const catHigh = await post<{ id: string }>('/api/v1/coach-categories', {
      name: 'Высшая категория',
      sortOrder: 2,
    });
    const c1 = await post<{ id: string; category: { id: string } | null }>('/api/v1/coaches', {
      fullName: 'Тренерова Анна',
      branchIds: [a1.id],
      categoryId: catFirst.id,
    });
    expect(c1.category?.id).toBe(catFirst.id);
    const c2 = await post<{ id: string }>('/api/v1/coaches', {
      fullName: 'Тренерова Белла',
      branchIds: [a1.id],
      categoryId: catHigh.id,
    });
    const hall = await post<{ id: string }>('/api/v1/halls', { branchId: a1.id, name: 'Зал 1' });
    const group = (body: Record<string, unknown>) =>
      post<{ id: string; slots: { id: string }[] }>('/api/v1/groups', {
        directionId: direction.id,
        level: 'BEGINNER',
        branchId: a1.id,
        hallId: hall.id,
        ...body,
      });
    const g1 = await group({
      name: 'Начальная Пн/Ср/Пт',
      coachId: c1.id,
      slots: [1, 3, 5].map((d) => ({ dayOfWeek: d, startTime: '17:00', endTime: '18:00' })),
    });
    const g2 = await group({
      name: 'Начальная Вт/Чт',
      coachId: c2.id,
      slots: [2, 4].map((d) => ({ dayOfWeek: d, startTime: '17:00', endTime: '18:00' })),
    });
    const price = (amount: string, extra: Record<string, unknown> = {}) => ({
      amount,
      effectiveFrom: '2026-01-01',
      scope: 'NETWORK',
      ...extra,
    });
    const base = { category: 'GROUP', directionId: direction.id, lessonDurationMinutes: 60 };
    const t2 = await post<{ id: string }>('/api/v1/tariffs', {
      ...base,
      level: 'BEGINNER',
      name: 'Групповой 2 раза',
      lessonsPerWeek: 2,
      lessonsPerMonth: 8,
      price: price('20000'),
    });
    const t3 = await post<{ id: string }>('/api/v1/tariffs', {
      ...base,
      level: 'BEGINNER',
      name: 'Групповой 3 раза',
      lessonsPerWeek: 3,
      lessonsPerMonth: 12,
      price: price('27000'),
    });
    const tSport = await post<{ id: string }>('/api/v1/tariffs', {
      ...base,
      level: 'SPORT',
      name: 'Спортивная 2 раза',
      lessonsPerWeek: 2,
      lessonsPerMonth: 8,
      price: price('30000'),
    });
    // ТЗ 2.2.3: один тариф, цена по категории тренера.
    const tInd = await post<{ id: string }>('/api/v1/tariffs', {
      name: 'Индивидуальное занятие',
      category: 'INDIVIDUAL',
      lessonDurationMinutes: 60,
      priceByCoachCategory: true,
      price: price('3000', { coachCategoryId: catFirst.id }),
    });
    await t.prisma.tariffPriceVersion.create({
      data: {
        tariffId: tInd.id,
        amount: '5000',
        effectiveFrom: new Date(today),
        scope: 'NETWORK',
        coachCategoryId: catHigh.id,
      },
    });
    const tVoucher = await t.prisma.tariff.create({
      data: {
        name: 'Ваучер с доплатой',
        category: 'VOUCHER_WITH_SURCHARGE',
        directionId: (base as { directionId: string }).directionId,
        level: 'BEGINNER',
        lessonDurationMinutes:
          (base as { lessonDurationMinutes?: number }).lessonDurationMinutes ?? 60,
        lessonsPerWeek: 2,
        priceVersions: {
          create: {
            amount: '5000',
            surchargeAmount: '800',
            effectiveFrom: new Date('2026-01-01'),
            scope: 'NETWORK',
          },
        },
      },
    });
    f = {
      orgA: orgA.id,
      branchA1: a1.id,
      branchB1: b1.id,
      catFirst: catFirst.id,
      catHigh: catHigh.id,
      coach1: c1.id,
      coach2: c2.id,
      group1: g1.id,
      group2: g2.id,
      slots1: g1.slots.map((s) => s.id),
      slots2: g2.slots.map((s) => s.id),
      tariff2: t2.id,
      tariff3: t3.id,
      tariffSport: tSport.id,
      tariffInd: tInd.id,
      tariffVoucher: tVoucher.id,
    };
  });

  async function createChild(lastName = 'Тестова') {
    const created = await ok<{ id: string; parents: { parentId: string }[] }>(
      as('a1')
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

  const enrollBody = (childId: string, overrides: Record<string, unknown> = {}) => ({
    childId,
    branchId: f.branchA1,
    coachId: f.coach1,
    groupId: f.group1,
    tariffId: f.tariff2,
    slotIds: f.slots1.slice(0, 2),
    startDate: today,
    durationMonths: 1,
    discount: { type: 'NONE' },
    ...overrides,
  });
  const enroll = (who: string, body: Record<string, unknown>) =>
    ok<ServiceDetail>(as(who).post('/api/v1/enrollments').send(body), 201);
  const assignResponsible = (childId: string, who: 'adm1' | 'adm2') =>
    ok(
      as('a1')
        .post(`/api/v1/children/${childId}/responsible`)
        .send({ branchId: f.branchA1, userId: ids[who] }),
      201,
    );
  const officialTemplate = async (type: 'EXPULSION_ORDER' | 'DETACHMENT_SHEET', name: string) => {
    const tpl = await ok<{ id: string }>(
      as('admin')
        .post('/api/v1/document-templates')
        .send({
          type,
          name,
          content: `# ${name}\nРебёнок: {{child.fullName}}\nОснование: {{basis}}\n{{operation}}\n[[подпись]]`,
        }),
      201,
    );
    await ok(as('admin').patch(`/api/v1/document-templates/${tpl.id}`).send({ isOfficial: true }));
    return tpl.id;
  };

  // 1. Меддопуск не блокирует оформление
  it('1: оформление при недействующем меддопуске не блокируется — только предупреждение', async () => {
    const child = await createChild();
    const quote = await ok<QuoteResult>(
      as('a1').post('/api/v1/enrollments/quote').send(enrollBody(child.id)),
    );
    expect(quote.medical.status).toBe('NONE');
    expect(quote.notes.join(' ')).toMatch(/Медицинский допуск.*не блокируется/);
    const service = await enroll('a1', enrollBody(child.id));
    expect(service.status).toBe('ACTIVE');
    const audit = await t.prisma.auditLog.findFirstOrThrow({
      where: { action: 'service.enrolled', entityId: service.id },
    });
    // Медицинские сведения в журнал аудита не попадают (CLAUDE.md, правило 5).
    expect(JSON.stringify(audit.diff)).not.toMatch(/medical/i);
  });

  // 2–4. Продление / возврат и атрибуция ответственному администратору
  it('2–4: продление и возврат атрибутируются ответственному администратору; смена администратора не переписывает старые продажи', async () => {
    const child = await createChild('Продлеева');
    await assignResponsible(child.id, 'adm1');
    const first = await enroll('a1', enrollBody(child.id, { startDate: addMonths(today, -6) }));
    // Первая продажа — отдел продаж, без снимка администратора.
    expect(first.sale).toMatchObject({ saleType: 'FIRST_SALE', attribution: 'SALES' });
    expect(first.sale?.responsibleAdmin).toBeNull();
    await ok(
      as('a1')
        .post(`/api/v1/children/${child.id}/expel`)
        .send({ endDate: addDays(today, -20), reason: 'Каникулы' }),
    );
    const quote = await ok<QuoteResult>(
      as('a1').post('/api/v1/enrollments/quote').send(enrollBody(child.id)),
    );
    expect(quote.saleType).toBe('RENEWAL');
    expect(quote.responsibleAdmin?.id).toBe(ids.adm1);
    const renewal = await enroll('a1', enrollBody(child.id));
    expect(renewal.sale).toMatchObject({
      saleType: 'RENEWAL',
      attribution: 'RENEWAL',
      branch: { id: f.branchA1 },
      responsibleAdmin: { id: ids.adm1 },
      soldBy: { id: ids.a1 },
    });
    expect(renewal.saleResponsibleAdmin?.id).toBe(ids.adm1);

    // Смена ответственного: старая продажа сохраняет атрибуцию.
    await assignResponsible(child.id, 'adm2');
    const old = await ok<ServiceDetail>(as('a1').get(`/api/v1/services/${renewal.id}`));
    expect(old.sale?.responsibleAdmin?.id).toBe(ids.adm1);
    // Продажа неизменяема на уровне БД.
    await expect(
      t.prisma.serviceSale.update({
        where: { serviceId: renewal.id },
        data: { responsibleAdminId: ids.adm2 },
      }),
    ).rejects.toThrow();

    // Возврат клиента (разрыв ≥ 3 мес.) — автоматически, с пометкой и снимком администратора.
    const back = await createChild('Вернулова');
    await assignResponsible(back.id, 'adm2');
    await enroll('a1', enrollBody(back.id, { startDate: addMonths(today, -12) }));
    await ok(
      as('a1')
        .post(`/api/v1/children/${back.id}/expel`)
        .send({ endDate: addMonths(today, -4), reason: 'Перерыв' }),
    );
    const returning = await enroll('a1', enrollBody(back.id));
    expect(returning.sale).toMatchObject({
      saleType: 'RETURNING_CLIENT',
      attribution: 'SALES_OR_RENEWAL',
      responsibleAdmin: { id: ids.adm2 },
    });

    // Без ответственного: продление сохраняется без атрибуции, с предупреждением.
    const orphan = await createChild('Безответова');
    await enroll('a1', enrollBody(orphan.id, { startDate: addMonths(today, -3) }));
    await ok(
      as('a1')
        .post(`/api/v1/children/${orphan.id}/expel`)
        .send({ endDate: addDays(today, -5), reason: 'Перерыв' }),
    );
    const orphanQuote = await ok<QuoteResult>(
      as('a1').post('/api/v1/enrollments/quote').send(enrollBody(orphan.id)),
    );
    expect(orphanQuote.responsibleAdmin).toBeNull();
    expect(orphanQuote.notes.join(' ')).toMatch(/не назначен/);
    const orphanSale = await enroll('a1', enrollBody(orphan.id));
    expect(orphanSale.sale).toMatchObject({ saleType: 'RENEWAL', responsibleAdmin: null });
  });

  // 5–6. Несколько услуг независимы; завершение одной — не отчисление
  it('5–6: несколько услуг работают независимо; завершение одной не отчисляет ребёнка', async () => {
    const child = await createChild();
    const s1 = await enroll('a1', enrollBody(child.id));
    const s2 = await enroll(
      'a1',
      enrollBody(child.id, { groupId: f.group2, coachId: f.coach2, slotIds: f.slots2 }),
    );
    await ok(
      as('a1')
        .post(`/api/v1/services/${s1.id}/end`)
        .send({ endDate: today, reason: 'Переходит только в одну группу' }),
    );
    const view = await ok<ChildServicesView>(as('a1').get(`/api/v1/children/${child.id}/services`));
    expect(view.active.map((s) => s.id)).toEqual([s2.id]);
    expect(view.ended.map((s) => s.id)).toEqual([s1.id]);
    expect(view.ended[0]).toMatchObject({ endReason: 'COMPLETED' });
    expect(view.expulsions).toEqual([]);
    const childRow = await t.prisma.child.findUniqueOrThrow({ where: { id: child.id } });
    expect(childRow.status).toBe('ACTIVE');
    const s2Detail = await ok<ServiceDetail>(as('a1').get(`/api/v1/services/${s2.id}`));
    expect(s2Detail.conditions).toHaveLength(1);
  });

  // 7–9. Документы отчисления по утверждённым шаблонам, без дублей, PDF не меняется
  it('7–9: отчисление формирует приказ и открепительный лист по утверждённым шаблонам, без дублей; PDF не меняется при новой версии шаблона', async () => {
    // Технический образец (не утверждён) автоматически не применяется.
    await ok(
      as('admin').post('/api/v1/document-templates').send({
        type: 'EXPULSION_ORDER',
        name: 'Технический образец',
        content: '# Образец\n{{child.fullName}}',
      }),
      201,
    );
    const noTplChild = await createChild('Беззаготовкина');
    await enroll('a1', enrollBody(noTplChild.id));
    const noTpl = await ok<ExpelResult>(
      as('a1')
        .post(`/api/v1/children/${noTplChild.id}/expel`)
        .send({ endDate: today, reason: 'Переезд' }),
    );
    expect(noTpl.expulsion.documents.map((d) => d.status)).toEqual([
      'TEMPLATE_REQUIRED',
      'TEMPLATE_REQUIRED',
    ]);
    expect(await t.prisma.generatedDocument.count({ where: { childId: noTplChild.id } })).toBe(0);

    const orderTpl = await officialTemplate('EXPULSION_ORDER', 'Приказ на отчисление');
    await officialTemplate('DETACHMENT_SHEET', 'Открепительный лист');

    // Шаблон утвердили позже — повтор формирования по прежнему отчислению.
    const retried = await ok<ExpulsionView>(
      as('a1').post(`/api/v1/children/${noTplChild.id}/expulsions/${noTpl.expulsion.id}/documents`),
    );
    expect(retried.documents.every((d) => d.status === 'GENERATED')).toBe(true);

    const child = await createChild('Отчислова');
    const s1 = await enroll('a1', enrollBody(child.id));
    const s2 = await enroll(
      'a1',
      enrollBody(child.id, { groupId: f.group2, coachId: f.coach2, slotIds: f.slots2 }),
    );
    const result = await ok<ExpelResult>(
      as('a1')
        .post(`/api/v1/children/${child.id}/expel`)
        .send({ endDate: today, reason: 'Переезд' }),
    );
    expect(result.closedServiceIds.sort()).toEqual([s1.id, s2.id].sort());
    expect(result.expulsion.closedServiceIds.sort()).toEqual([s1.id, s2.id].sort());
    expect(result.expulsion.documents.map((d) => [d.type, d.status])).toEqual([
      ['EXPULSION_ORDER', 'GENERATED'],
      ['DETACHMENT_SHEET', 'GENERATED'],
    ]);
    expect(result.finance.status).toBe('NOT_CONNECTED');
    expect(result.expulsions).toHaveLength(1);

    // Документы в карточке: открываются и скачиваются, этап «Сформирован», не «Подписан».
    const docs = await ok<GeneratedDocumentView[]>(
      as('a1').get(`/api/v1/children/${child.id}/generated-documents`),
    );
    expect(docs).toHaveLength(2);
    expect(
      docs.every((d) => d.expulsionId === result.expulsion.id && d.stage === 'GENERATED'),
    ).toBe(true);
    const order = docs.find((d) => d.type === 'EXPULSION_ORDER')!;
    const content = await as('a1').get(
      `/api/v1/children/${child.id}/generated-documents/${order.id}/content?inline=true`,
    );
    expect(content.status).toBe(200);
    expect(content.headers['content-type']).toContain('application/pdf');

    // 8. Повторное отчисление и повтор формирования не создают дублей (в т.ч. параллельно).
    const again = await as('a1')
      .post(`/api/v1/children/${child.id}/expel`)
      .send({ endDate: today, reason: 'Повтор' });
    expect(again.status).toBe(409);
    const url = `/api/v1/children/${child.id}/expulsions/${result.expulsion.id}/documents`;
    await Promise.all([as('a1').post(url), as('a1').post(url), as('a1').post(url)]);
    expect(await t.prisma.generatedDocument.count({ where: { childId: child.id } })).toBe(2);
    expect(await t.prisma.childExpulsion.count({ where: { childId: child.id } })).toBe(1);

    // 9. Новая версия шаблона не меняет ранее сформированный PDF.
    const before = await t.prisma.generatedDocument.findUniqueOrThrow({
      where: { id: order.id },
      include: { file: true },
    });
    const bytesBefore = Buffer.from(storage.objects.get(before.file.storageKey)!);
    await ok(
      as('admin')
        .post(`/api/v1/document-templates/${orderTpl}/versions`)
        .send({ content: '# Приказ (ред. 2)\n{{child.fullName}}', comment: 'Новая форма' }),
      201,
    );
    await ok(as('a1').post(url));
    const after = await t.prisma.generatedDocument.findUniqueOrThrow({
      where: { id: order.id },
      include: { file: true },
    });
    expect(after.templateVersion).toBe(1);
    expect(after.renderedContent).toBe(before.renderedContent);
    expect(storage.objects.get(after.file.storageKey)!.equals(bytesBefore)).toBe(true);

    // Этапы: «Подписан» не ставится автоматически, только после «Готов к печати» и с комментарием.
    const stage = (body: Record<string, unknown>) =>
      as('a1')
        .post(`/api/v1/children/${child.id}/generated-documents/${order.id}/stage`)
        .send(body);
    expect((await stage({ stage: 'SIGNED', note: 'x' })).status).toBe(409);
    const ready = await ok<GeneratedDocumentView>(stage({ stage: 'READY_TO_PRINT' }));
    expect(ready.stage).toBe('READY_TO_PRINT');
    expect((await stage({ stage: 'SIGNED' })).status).toBe(400);
    const signed = await ok<GeneratedDocumentView>(
      stage({ stage: 'SIGNED', note: 'Подписан директором на бумаге, оригинал в личном деле' }),
    );
    expect(signed).toMatchObject({ stage: 'SIGNED', signedBy: { id: ids.a1 } });
    await expect(
      t.prisma.generatedDocument.update({
        where: { id: order.id },
        data: { signatureNote: 'исправлено' },
      }),
    ).rejects.toThrow();
  });

  // 10–11. Смешанные уровни и проверка по расписанию
  it('10–11: смешанная группа без второй физической группы; тариф проверяется по расписанию и совместимости', async () => {
    const options = (groupId: string) =>
      ok<{ tariffs: { id: string; compatible: boolean; incompatibilityReason: string | null }[] }>(
        as('a1').get(`/api/v1/enrollments/options?branchId=${f.branchA1}&groupId=${groupId}`),
      );
    const sportBefore = (await options(f.group1)).tariffs.find((x) => x.id === f.tariffSport)!;
    expect(sportBefore.compatible).toBe(false);
    const sportChild = await createChild('Спортова');
    expect(
      (
        await as('a1')
          .post('/api/v1/enrollments')
          .send(enrollBody(sportChild.id, { tariffId: f.tariffSport }))
      ).status,
    ).toBe(400);
    // Группа два дня: тариф «3 раза» недоступен, «2 раза» — доступен.
    const g2 = (await options(f.group2)).tariffs;
    expect(g2.find((x) => x.id === f.tariff3)!.compatible).toBe(false);
    expect(g2.find((x) => x.id === f.tariff2)!.compatible).toBe(true);
    // Дни сверх тарифа и чужие дни — отказ.
    const child = await createChild();
    expect(
      (
        await as('a1')
          .post('/api/v1/enrollments')
          .send(enrollBody(child.id, { slotIds: f.slots1 }))
      ).status,
    ).toBe(400);
    expect(
      (
        await as('a1')
          .post('/api/v1/enrollments')
          .send(enrollBody(child.id, { slotIds: [f.slots1[0], f.slots2[0]] }))
      ).status,
    ).toBe(400);

    // Согласованное исключение: группа допускает и спортивный уровень.
    const groupsBefore = await t.prisma.group.count();
    const updated = await ok<{ additionalLevels: string[] }>(
      as('admin')
        .patch(`/api/v1/groups/${f.group1}`)
        .send({ additionalLevels: ['SPORT'] }),
    );
    expect(updated.additionalLevels).toEqual(['SPORT']);
    expect((await options(f.group1)).tariffs.find((x) => x.id === f.tariffSport)!.compatible).toBe(
      true,
    );
    const sport = await enroll('a1', enrollBody(sportChild.id, { tariffId: f.tariffSport }));
    const beginner = await enroll('a1', enrollBody(child.id));
    expect(sport.group?.id).toBe(f.group1);
    expect(beginner.group?.id).toBe(f.group1);
    expect(await t.prisma.group.count()).toBe(groupsBefore);
  });

  // 12–13. Индивидуальное занятие: цена по категории тренера, историческая цена
  it('12–13: цена индивидуального занятия по категории тренера; смена категории не меняет историческую цену', async () => {
    const indBody = (childId: string, coachId: string) =>
      enrollBody(childId, {
        groupId: undefined,
        coachId,
        tariffId: f.tariffInd,
        slotIds: [],
      });
    const c1 = await createChild('Индивидова');
    const first = await enroll('a1', indBody(c1.id, f.coach1));
    expect(first.conditions[0]).toMatchObject({ basePrice: '3000.00', finalPrice: '3000.00' });
    expect(first.conditions[0]!.tariffSnapshot.coachCategory?.id).toBe(f.catFirst);
    const c2 = await createChild('Высшева');
    const high = await enroll('a1', indBody(c2.id, f.coach2));
    expect(high.conditions[0]).toMatchObject({ basePrice: '5000.00' });
    expect(high.tariff.id).toBe(first.tariff.id); // один тариф, не тариф на тренера

    // Категория тренера повышена — старая услуга сохраняет цену и снимок категории.
    await ok(as('admin').patch(`/api/v1/coaches/${f.coach1}`).send({ categoryId: f.catHigh }));
    const old = await ok<ServiceDetail>(as('a1').get(`/api/v1/services/${first.id}`));
    expect(old.conditions[0]).toMatchObject({ basePrice: '3000.00' });
    expect(old.conditions[0]!.tariffSnapshot.coachCategory?.id).toBe(f.catFirst);
    const c3 = await createChild('Новичкова');
    const quote = await ok<QuoteResult>(
      as('a1').post('/api/v1/enrollments/quote').send(indBody(c3.id, f.coach1)),
    );
    expect(quote).toMatchObject({ basePrice: '5000.00', coachCategory: { id: f.catHigh } });

    // Без категории у тренера цена не подставляется.
    await ok(as('admin').patch(`/api/v1/coaches/${f.coach1}`).send({ categoryId: null }));
    const noCat = await as('a1').post('/api/v1/enrollments/quote').send(indBody(c3.id, f.coach1));
    expect(noCat.status).toBe(400);
    expect(JSON.stringify(noCat.body)).toMatch(/категори/);
  });

  // 14–16. Перевод: две части периода, без повторной обработки; история условий
  it('14–16: перевод сохраняет две части периода и не обрабатывается повторно; история условий и событие родителю', async () => {
    const child = await createChild();
    const service = await enroll('a1', enrollBody(child.id));
    const transferDate = midMonthFrom(today);
    const body = {
      branchId: f.branchA1,
      groupId: f.group1,
      tariffId: f.tariff3,
      slotIds: f.slots1,
      transferDate,
      reason: 'Переход на 3 раза',
      requestKey: randomUUID(),
    };
    // Та же группа и тренер — это не перевод; переводим в другую группу.
    const toGroup2 = {
      ...body,
      groupId: f.group2,
      tariffId: f.tariff2,
      slotIds: f.slots2,
      reason: 'Удобнее по времени',
    };
    const moved = await ok<ServiceDetail>(
      as('a1').post(`/api/v1/services/${service.id}/transfer`).send(toGroup2),
    );
    // Повтор того же запроса (двойное нажатие) — без второй версии условий и второго перевода.
    const replay = await ok<ServiceDetail>(
      as('a1').post(`/api/v1/services/${service.id}/transfer`).send(toGroup2),
    );
    expect(replay.transfers).toHaveLength(1);
    expect(replay.conditions).toHaveLength(2);
    expect(await t.prisma.serviceTransfer.count({ where: { serviceId: service.id } })).toBe(1);
    const tr = moved.transfers[0]!;
    expect(tr.split.after).toMatchObject({ from: transferDate, monthlyPrice: '20000.00' });
    expect(tr.split.before).toMatchObject({
      to: addDays(transferDate, -1),
      monthlyPrice: '20000.00',
    });
    // Стоимость не изменилась — финансовое решение не требуется.
    expect(tr.financeDecisionRequired).toBe(false);

    // Перевод в группу с другой стоимостью — нужно решение по правилу Q-E10, начислений нет.
    const child2 = await createChild('Переводова');
    const s2 = await enroll(
      'a1',
      enrollBody(child2.id, { groupId: f.group2, coachId: f.coach2, slotIds: f.slots2 }),
    );
    const priced = await ok<ServiceDetail>(
      as('a1')
        .post(`/api/v1/services/${s2.id}/transfer`)
        .send({ ...body, requestKey: randomUUID() }),
    );
    const tr2 = priced.transfers[0]!;
    expect(tr2.split.before).toMatchObject({ monthlyPrice: '20000.00' });
    expect(tr2.split.after).toMatchObject({ monthlyPrice: '27000.00' });
    expect(tr2.financeDecisionRequired).toBe(true);
    const [next, prev] = priced.conditions;
    expect(prev).toMatchObject({ validTo: addDays(transferDate, -1), finalPrice: '20000.00' });
    expect(next).toMatchObject({
      validFrom: transferDate,
      kind: 'TRANSFER',
      finalPrice: '27000.00',
    });

    // 16. Изменение условий: история версий и событие родителю «ожидает канал» (не доставлено).
    const effectiveFrom = addDays(today, 3);
    const created = await ok<ServiceDetail>(
      as('a1')
        .post(`/api/v1/services/${service.id}/change-requests`)
        .send({
          tariffId: f.tariff2,
          slotIds: f.slots2,
          durationMonths: 3,
          discount: { type: 'NONE' },
          effectiveFrom: addDays(transferDate, 2),
          reason: 'Продление на 3 месяца',
        }),
      201,
    );
    const reqId = created.changeRequests[0]!.id;
    const url = `/api/v1/services/${service.id}/change-requests/${reqId}`;
    await ok(as('org').post(`${url}/check`).send({}));
    await ok(as('org').post(`${url}/approve`).send({}));
    const executed = await ok<ServiceDetail>(as('org').post(`${url}/execute`).send({}));
    expect(executed.conditions.map((c) => c.kind)).toEqual([
      'CONDITIONS_CHANGED',
      'TRANSFER',
      'CREATED',
    ]);
    expect(executed.conditions[2]).toMatchObject({ basePrice: '20000.00', durationMonths: 1 });
    const req = executed.changeRequests.find((r) => r.id === reqId)!;
    expect(req.parentEvent).toMatchObject({ delivery: 'PENDING_CHANNEL' });
    expect(req.parentNotifiedAt).toBeNull();
    const event = await t.prisma.notification.findFirstOrThrow({
      where: { entityType: 'ServiceChangeRequest', entityId: reqId },
    });
    expect(event).toMatchObject({ delivery: 'PENDING_CHANNEL', channel: 'PARENT_EXTERNAL' });
    void effectiveFrom;
  });

  // 17. Ваучер
  it('17: ваучерное финансирование и доплата родителя хранятся отдельно', async () => {
    const child = await createChild();
    const noNumber = await as('a1')
      .post('/api/v1/enrollments')
      .send(enrollBody(child.id, { tariffId: f.tariffVoucher }));
    expect(noNumber.status).toBe(400);
    const service = await enroll(
      'a1',
      enrollBody(child.id, { tariffId: f.tariffVoucher, voucherApplicationNumber: 'ВЗ-2026-001' }),
    );
    expect(service.voucherApplicationNumber).toBe('ВЗ-2026-001');
    expect(service.conditions[0]).toMatchObject({
      basePrice: '5000.00',
      surchargeAmount: '800.00',
      voucherFundingAmount: '5000.00',
      parentAmount: '800.00',
      finalPrice: '5800.00',
    });
  });

  // 18. Архивация не удаляет данные для финансовых остатков
  it('18: архивация после отчисления сохраняет событие отчисления для модуля «Финансы» и историю', async () => {
    const child = await createChild();
    const service = await enroll('a1', enrollBody(child.id));
    const result = await ok<ExpelResult>(
      as('a1')
        .post(`/api/v1/children/${child.id}/expel`)
        .send({ endDate: today, reason: 'Переезд' }),
    );
    expect(result.expulsion.financeStatus).toBe('PENDING_FINANCE_MODULE');
    await ok(
      as('a1')
        .post(`/api/v1/children/${child.id}/archive`)
        .send({ reason: 'Архив после отчисления' }),
    );
    const view = await ok<ChildServicesView>(as('a1').get(`/api/v1/children/${child.id}/services`));
    expect(view.expulsions).toHaveLength(1);
    expect(view.expulsions[0]).toMatchObject({
      id: result.expulsion.id,
      expelledOn: today,
      financeStatus: 'PENDING_FINANCE_MODULE',
      closedServiceIds: [service.id],
    });
    const row = await t.prisma.childService.findUniqueOrThrow({ where: { id: service.id } });
    expect(row.expulsionId).toBe(result.expulsion.id);
    await expect(
      t.prisma.childExpulsion.delete({ where: { id: result.expulsion.id } }),
    ).rejects.toThrow();
    await expect(
      t.prisma.childExpulsion.update({
        where: { id: result.expulsion.id },
        data: { reason: 'иное' },
      }),
    ).rejects.toThrow();
  });

  // 19. Чужой филиал / организация
  it('19: сотрудник другого филиала не видит и не меняет услуги, отчисления и документы через подмену ID', async () => {
    await officialTemplate('EXPULSION_ORDER', 'Приказ на отчисление');
    const child = await createChild();
    const service = await enroll('a1', enrollBody(child.id));
    const s2 = await enroll(
      'a1',
      enrollBody(child.id, { groupId: f.group2, coachId: f.coach2, slotIds: f.slots2 }),
    );
    expect((await as('b1').get(`/api/v1/services/${service.id}`)).status).toBe(404);
    expect(
      (
        await as('b1')
          .post(`/api/v1/services/${service.id}/transfer`)
          .send({
            branchId: f.branchB1,
            groupId: f.group2,
            slotIds: f.slots2,
            transferDate: midMonthFrom(today),
            reason: 'x',
          })
      ).status,
    ).toBe(404);
    expect(
      (
        await as('b1')
          .post(`/api/v1/services/${service.id}/end`)
          .send({ endDate: today, reason: 'x' })
      ).status,
    ).toBe(404);
    expect(
      (
        await as('b1')
          .post(`/api/v1/children/${child.id}/expel`)
          .send({ endDate: today, reason: 'x' })
      ).status,
    ).toBe(404);
    // Перевод своей услуги в чужой филиал — запрещён.
    expect(
      (
        await as('a1')
          .post(`/api/v1/services/${s2.id}/transfer`)
          .send({
            branchId: f.branchB1,
            slotIds: [],
            transferDate: midMonthFrom(today),
            reason: 'x',
          })
      ).status,
    ).toBeGreaterThanOrEqual(403);
    const result = await ok<ExpelResult>(
      as('a1')
        .post(`/api/v1/children/${child.id}/expel`)
        .send({ endDate: today, reason: 'Переезд' }),
    );
    const doc = result.expulsion.documents.find((d) => d.status === 'GENERATED')!;
    expect(
      (
        await as('b1').post(
          `/api/v1/children/${child.id}/expulsions/${result.expulsion.id}/documents`,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await as('b1')
          .post(`/api/v1/children/${child.id}/generated-documents/${doc.generatedDocumentId}/stage`)
          .send({ stage: 'READY_TO_PRINT' })
      ).status,
    ).toBe(404);
    // Администратор без права отчисления не повторяет формирование документов.
    expect(
      (
        await as('adm1').post(
          `/api/v1/children/${child.id}/expulsions/${result.expulsion.id}/documents`,
        )
      ).status,
    ).toBe(403);
    // Справочник категорий тренеров ведётся только на уровне сети.
    expect(
      (await as('a1').post('/api/v1/coach-categories').send({ name: 'Самоназначенная' })).status,
    ).toBe(403);
  });

  // 20. Прежние операции «Дети и родители» работают
  it('20: прежние CRUD-операции детей и родителей продолжают работать', async () => {
    const child = await createChild('Старова');
    const list = await ok<{ items: { id: string }[] }>(
      as('a1').get('/api/v1/children?search=Старова'),
    );
    expect(list.items.map((c) => c.id)).toContain(child.id);
    await ok(as('a1').patch(`/api/v1/children/${child.id}`).send({ notes: 'Заметка' }));
    const detail = await ok<{ id: string; parents: unknown[] }>(
      as('a1').get(`/api/v1/children/${child.id}`),
    );
    expect(detail.parents).toHaveLength(1);
    const parents = await ok<{ items: unknown[] }>(as('a1').get('/api/v1/parents'));
    expect(parents.items.length).toBeGreaterThan(0);
  });
});
