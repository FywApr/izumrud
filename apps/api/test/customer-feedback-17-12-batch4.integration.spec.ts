import { randomUUID } from 'node:crypto';
import {
  ACCOUNTING_ROLE_PERMISSIONS,
  PERMISSIONS,
  type DiscountBasisHistory,
  type DiscountBasisList,
  type DiscountBasisView,
  type PermissionCode,
  type QuoteResult,
  type ServiceDetail,
} from '@izumrud/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { todayIso } from '../src/modules/children-parents/shared/normalize.js';
import { addDays } from '../src/modules/enrollments-services/domain/enrollment-rules.js';
import {
  firstOfNextMonth,
  monthLabel,
} from '../src/modules/enrollments-services/discounts/discount-bases.rules.js';
import { DiscountRemindersService } from '../src/modules/enrollments-services/discounts/discount-reminders.service.js';
import { FamilyDiscountService } from '../src/modules/enrollments-services/discounts/family-discount.service.js';
import { giveIin } from './support/iin.js';
import {
  createTestApp,
  createUser,
  login,
  resetDatabase,
  seedCatalog,
  type TestApp,
  createFranchiseOrganization,
} from './support/test-app.js';

/**
 * Доработки 17.12.2026, пакет 4 (backend): С1–С5 — основания скидок в профиле, предложения при оформлении,
 * «Семейная» с заявкой и задачей при отчислении брата/сестры, «Многодетная» с удостоверением, напоминание о сроке.
 * Реальная PostgreSQL (*_test); данные синтетические.
 */
const P = PERMISSIONS;
const BRANCH_STAFF: PermissionCode[] = [
  P.CHILDREN_READ,
  P.CHILDREN_CREATE,
  P.CHILDREN_UPDATE,
  P.PARENTS_READ,
  P.PARENTS_CREATE,
  P.GROUPS_READ,
  P.TARIFFS_READ,
  P.SERVICES_READ,
  P.SERVICES_ENROLL,
  P.SERVICES_CHANGE,
  P.SERVICES_END,
  P.SERVICES_EXPEL,
  P.DOCUMENTS_READ,
  P.DOCUMENTS_UPLOAD,
  P.TASKS_READ,
];
const MANAGEMENT: PermissionCode[] = [
  ...BRANCH_STAFF,
  P.SERVICES_CHANGE_APPROVE,
  P.SERVICES_DISCOUNT_SPECIAL,
];

describe('Доработки 17.12.2026, пакет 4: скидки С1–С5 (integration, PostgreSQL)', () => {
  let t: TestApp;
  const tokens: Record<string, string> = {};
  const uid: Record<string, string> = {};
  const http = () => request(t.app.getHttpServer());
  const as = (who: string) => ({
    get: (url: string) => http().get(url).set('Authorization', `Bearer ${tokens[who]}`),
    post: (url: string) => http().post(url).set('Authorization', `Bearer ${tokens[who]}`),
    patch: (url: string) => http().patch(url).set('Authorization', `Bearer ${tokens[who]}`),
  });
  const today = todayIso();
  const PDF = Buffer.from('%PDF-1.4\n% synthetic test document\n');

  let f: {
    orgA: string;
    a1: string;
    a2: string;
    b1: string;
    coach1: string;
    coach2: string;
    g1: string;
    g2: string;
    slots1: string[];
    slots2: string[];
    tariff: string;
  };

  async function ok<T>(promise: PromiseLike<request.Response>, status = 200): Promise<T> {
    const res = await promise;
    if (res.status !== status)
      throw new Error(`expected ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body as T;
  }
  const status = async (promise: PromiseLike<request.Response>) => (await promise).status;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await resetDatabase(t.prisma);
    await seedCatalog(t.prisma, {
      branch_manager: BRANCH_STAFF,
      network_manager: MANAGEMENT,
      coach: [P.CHILDREN_READ, P.GROUPS_READ],
      accounting: [...ACCOUNTING_ROLE_PERMISSIONS] as PermissionCode[],
    });
    const orgA = await t.prisma.organization.create({ data: { name: 'Сеть A', type: 'OWN' } });
    const orgB = await createFranchiseOrganization(t.prisma, {
      data: { name: 'Франчайзи B', type: 'FRANCHISE' },
    });
    const a1 = await t.prisma.branch.create({
      data: { organizationId: orgA.id, name: 'Филиал A1', city: 'Алматы' },
    });
    const a2 = await t.prisma.branch.create({
      data: { organizationId: orgA.id, name: 'Филиал A2', city: 'Алматы' },
    });
    const b1 = await t.prisma.branch.create({
      data: { organizationId: orgB.id, name: 'Филиал B1' },
    });
    const users: [string, Parameters<typeof createUser>[1]][] = [
      ['admin', { email: 'admin@example.test', role: 'system_admin' }],
      [
        'org',
        {
          email: 'org@example.test',
          role: 'network_manager',
          scopeType: 'ORGANIZATION',
          organizationId: orgA.id,
        },
      ],
      [
        'a1',
        {
          email: 'a1@example.test',
          role: 'branch_manager',
          scopeType: 'BRANCH',
          organizationId: orgA.id,
          branchId: a1.id,
        },
      ],
      [
        'a2',
        {
          email: 'a2@example.test',
          role: 'branch_manager',
          scopeType: 'BRANCH',
          organizationId: orgA.id,
          branchId: a2.id,
        },
      ],
      [
        'b1',
        {
          email: 'b1@example.test',
          role: 'branch_manager',
          scopeType: 'BRANCH',
          organizationId: orgB.id,
          branchId: b1.id,
        },
      ],
      [
        'coach',
        {
          email: 'coach@example.test',
          role: 'coach',
          scopeType: 'BRANCH',
          organizationId: orgA.id,
          branchId: a1.id,
        },
      ],
      [
        'acc',
        {
          email: 'acc@example.test',
          role: 'accounting',
          scopeType: 'BRANCH',
          organizationId: orgA.id,
          branchId: a1.id,
        },
      ],
    ];
    for (const [who, params] of users) {
      uid[who] = (await createUser(t.prisma, params)).id;
      tokens[who] = (await login(t.app, params.email)).accessToken;
    }
    const direction = await ok<{ id: string }>(
      as('admin').post('/api/v1/directions').send({ name: 'Гимнастика' }),
      201,
    );
    const coach = (name: string) =>
      ok<{ id: string }>(
        as('admin')
          .post('/api/v1/coaches')
          .send({ fullName: name, branchIds: [a1.id] }),
        201,
      );
    const c1 = await coach('Тренерова Анна');
    const c2 = await coach('Тренерова Белла');
    const hall = await ok<{ id: string }>(
      as('admin').post('/api/v1/halls').send({ branchId: a1.id, name: 'Зал' }),
      201,
    );
    const group = (name: string, coachId: string, days: number[]) =>
      ok<{ id: string; slots: { id: string }[] }>(
        as('admin')
          .post('/api/v1/groups')
          .send({
            directionId: direction.id,
            level: 'BEGINNER',
            branchId: a1.id,
            name,
            coachId,
            hallId: hall.id,
            slots: days.map((d) => ({ dayOfWeek: d, startTime: '17:00', endTime: '18:00' })),
          }),
        201,
      );
    const g1 = await group('Группа 1', c1.id, [1, 3, 5]);
    const g2 = await group('Группа 2', c2.id, [2, 4]);
    const tariff = await ok<{ id: string }>(
      as('admin')
        .post('/api/v1/tariffs')
        .send({
          category: 'GROUP',
          directionId: direction.id,
          level: 'BEGINNER',
          lessonDurationMinutes: 60,
          name: 'Групповой 2 раза',
          lessonsPerWeek: 2,
          lessonsPerMonth: 8,
          price: { amount: '20000', effectiveFrom: '2026-01-01', scope: 'NETWORK' },
        }),
      201,
    );
    f = {
      orgA: orgA.id,
      a1: a1.id,
      a2: a2.id,
      b1: b1.id,
      coach1: c1.id,
      coach2: c2.id,
      g1: g1.id,
      g2: g2.id,
      slots1: g1.slots.map((s) => s.id),
      slots2: g2.slots.map((s) => s.id),
      tariff: tariff.id,
    };
  });

  // --- помощники -------------------------------------------------------------------------------
  async function mkChild(last: string, parentId?: string, branchId = f.a1!) {
    const child = await t.prisma.child.create({
      data: {
        organizationId: f.orgA!,
        lastName: last,
        firstName: 'Тест',
        searchName: `${last} тест`.toLowerCase(),
        birthDate: new Date('2018-05-05T00:00:00Z'),
        status: 'ACTIVE',
      },
    });
    await t.prisma.childBranch.create({
      data: { childId: child.id, branchId, organizationId: f.orgA! },
    });
    const parent = parentId
      ? { id: parentId }
      : await t.prisma.parent.create({
          data: {
            organizationId: f.orgA!,
            lastName: last,
            firstName: 'Родитель',
            searchName: `${last} родитель`.toLowerCase(),
            homeBranchId: branchId,
            phone: `+7700${String(Math.floor(Math.random() * 9_000_000) + 1_000_000)}`,
          },
        });
    await t.prisma.childParentRelation.create({
      data: {
        childId: child.id,
        parentId: parent.id,
        organizationId: f.orgA!,
        relationshipType: 'MOTHER',
      },
    });
    await giveIin(t, child.id);
    return { ...child, parentId: parent.id };
  }

  async function mkCert(
    childId: string,
    expiresAt: string | null,
    status: 'ACTIVE' | 'ARCHIVED' = 'ACTIVE',
  ) {
    const file = await t.prisma.storedFile.create({
      data: {
        organizationId: f.orgA!,
        storageKey: `k/${randomUUID()}`,
        originalName: 'cert.pdf',
        contentType: 'application/pdf',
        sizeBytes: 10,
        checksumSha256: 'a'.repeat(64),
        category: 'child-document',
      },
    });
    return t.prisma.childDocument.create({
      data: {
        childId,
        documentType: 'LARGE_FAMILY_CERTIFICATE',
        fileId: file.id,
        expiresAt: expiresAt ? new Date(`${expiresAt}T00:00:00Z`) : null,
        status,
      },
    });
  }

  const enrollBody = (childId: string, over: Record<string, unknown> = {}) => ({
    childId,
    branchId: f.a1,
    coachId: f.coach1,
    groupId: f.g1,
    tariffId: f.tariff,
    slotIds: f.slots1!.slice(0, 2),
    startDate: today,
    durationMonths: 1,
    discount: { type: 'NONE' },
    ...over,
  });
  const quote = (who: string, body: Record<string, unknown>) =>
    as(who).post('/api/v1/enrollments/quote').send(body);
  const enroll = (who: string, body: Record<string, unknown>) =>
    ok<ServiceDetail>(as(who).post('/api/v1/enrollments').send(body), 201);
  const bases = (childId: string) => `/api/v1/children/${childId}/discount-bases`;
  const mkBasis = (who: string, childId: string, body: Record<string, unknown>) =>
    ok<DiscountBasisView>(as(who).post(bases(childId)).send(body), 201);
  const inDays = (n: number) => addDays(today, n);

  // =============================================================================================
  // С1: профиль — CRUD и история
  // =============================================================================================
  it('С1: основание — создание, правка новой версией, история, архив; аудит без комментариев; версии неизменяемы', async () => {
    const child = await mkChild('Профилева');
    const cert = await mkCert(child.id, inDays(200));
    const v1 = await mkBasis('a1', child.id, {
      type: 'LARGE_FAMILY',
      percent: '12.5',
      validFrom: today,
      documentId: cert.id,
      comment: 'Секретный комментарий',
    });
    expect(v1).toMatchObject({
      version: 1,
      rootId: v1.id,
      type: 'LARGE_FAMILY',
      percent: '12.50',
      status: 'ACTIVE',
      effectiveUntil: inDays(200),
      documentId: cert.id,
      document: { id: cert.id, active: true },
    });

    const v2 = await ok<DiscountBasisView>(
      as('a1')
        .patch(`${bases(child.id)}/${v1.rootId}`)
        .send({ percent: '15', changeReason: 'Уточнили ставку' }),
    );
    expect(v2).toMatchObject({ version: 2, rootId: v1.rootId, percent: '15.00' });
    expect(v2.comment).toBe('Секретный комментарий');

    const list = await ok<DiscountBasisList>(as('a1').get(bases(child.id)));
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ version: 2, percent: '15.00' });
    expect(list.abilities.manage).toBe(true);

    const history = await ok<DiscountBasisHistory>(
      as('a1').get(`${bases(child.id)}/${v1.rootId}/history`),
    );
    expect(history.versions.map((v) => [v.version, v.percent])).toEqual([
      [2, '15.00'],
      [1, '12.50'],
    ]);
    expect(history.versions[0]!.changeReason).toBe('Уточнили ставку');

    // Версии неизменяемы на уровне БД.
    await expect(
      t.prisma.childDiscountBasis.updateMany({
        where: { rootId: v1.rootId },
        data: { percent: '1' },
      }),
    ).rejects.toThrow();
    await expect(
      t.prisma.childDiscountBasis.deleteMany({ where: { rootId: v1.rootId } }),
    ).rejects.toThrow();

    const archived = await ok<DiscountBasisView>(
      as('a1')
        .post(`${bases(child.id)}/${v1.rootId}/archive`)
        .send({ changeReason: 'Не нужна' }),
    );
    expect(archived).toMatchObject({ version: 3, status: 'ARCHIVED' });
    expect((await ok<DiscountBasisList>(as('a1').get(bases(child.id)))).items).toHaveLength(0);
    expect(
      (await ok<DiscountBasisList>(as('a1').get(`${bases(child.id)}?includeArchived=true`))).items,
    ).toHaveLength(1);
    expect(
      await status(
        as('a1')
          .patch(`${bases(child.id)}/${v1.rootId}`)
          .send({ percent: '20' }),
      ),
    ).toBe(409);

    const audits = await t.prisma.auditLog.findMany({
      where: { action: { startsWith: 'child.discount_basis.' } },
    });
    expect(audits.map((a) => a.action).sort()).toEqual([
      'child.discount_basis.archived',
      'child.discount_basis.created',
      'child.discount_basis.updated',
    ]);
    expect(audits.every((a) => a.diff !== null)).toBe(true);
    expect(JSON.stringify(audits.map((a) => a.diff))).not.toContain('Секретный');
    expect((audits[0]!.diff as { percent: string | null }).percent).toBeDefined();
  });

  it('С1: валидация основания — поля, документ, спецусловие, «Семейная» не хранится', async () => {
    const child = await mkChild('Валидова');
    const other = await mkChild('Чужая');
    const foreignCert = await mkCert(other.id, inDays(100));
    const med = await t.prisma.childDocument.create({
      data: {
        childId: child.id,
        documentType: 'MEDICAL_CERTIFICATE',
        fileId: (
          await t.prisma.storedFile.create({
            data: {
              organizationId: f.orgA!,
              storageKey: `k/${randomUUID()}`,
              originalName: 'm.pdf',
              contentType: 'application/pdf',
              sizeBytes: 1,
              checksumSha256: 'b'.repeat(64),
              category: 'child-document',
            },
          })
        ).id,
      },
    });
    const post = (body: Record<string, unknown>, who = 'a1') =>
      as(who)
        .post(bases(child.id))
        .send({ validFrom: today, ...body });
    expect(await status(post({ type: 'FAMILY', percent: '5' }))).toBe(400);
    expect(await status(post({ type: 'NONE' }))).toBe(400);
    const noReason = await post({ type: 'OTHER', percent: '5' });
    expect(noReason.status).toBe(400);
    expect(noReason.body.details).toEqual([
      { field: 'reason', messages: ['Укажите причину скидки'] },
    ]);
    expect((await post({ type: 'LARGE_FAMILY', percent: '0' })).body.details[0].field).toBe(
      'percent',
    );
    expect(
      (await post({ type: 'LARGE_FAMILY', validUntil: addDays(today, -5) })).body.details[0].field,
    ).toBe('validUntil');
    // Документ другого ребёнка и медицинский документ не привязываются.
    expect(
      (await post({ type: 'LARGE_FAMILY', documentId: foreignCert.id })).body.details[0].field,
    ).toBe('documentId');
    expect(
      (await post({ type: 'OTHER', reason: 'x', documentId: med.id })).body.details[0].field,
    ).toBe('documentId');
    // Спецусловие — только с services.discount.special.
    expect(await status(post({ type: 'SPECIAL', reason: 'Решение' }))).toBe(403);
    expect(await status(post({ type: 'SPECIAL', reason: 'Решение' }, 'org'))).toBe(201);
    // Процент не обязателен: ставки не утверждены — вводит сотрудник.
    const noPercent = await mkBasis('a1', child.id, { type: 'LARGE_FAMILY', validFrom: today });
    expect(noPercent.percent).toBeNull();
    expect(noPercent.status).toBe('DOCUMENT_MISSING');
  });

  it('Безопасность M1: изменение и архив SPECIAL-основания требуют services.discount.special (текущий тип, не только следующий)', async () => {
    const child = await mkChild('Особова');
    // Руководство создаёт спецусловие; администратор филиала (без special) его не меняет и не архивирует.
    const special = await mkBasis('org', child.id, {
      type: 'SPECIAL',
      percent: '30',
      validFrom: today,
      reason: 'Решение руководства',
    });
    const url = `${bases(child.id)}/${special.rootId}`;
    expect(await status(as('a1').patch(url).send({ percent: '1' }))).toBe(403);
    expect(await status(as('a1').patch(url).send({ type: 'OTHER', reason: 'x' }))).toBe(403);
    expect(await status(as('a1').post(`${url}/archive`).send({}))).toBe(403);
    // Ничего не изменилось: одна версия, не в архиве.
    const rows = await t.prisma.childDiscountBasis.findMany({ where: { rootId: special.rootId } });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.archivedAt).toBeNull();
    // Руководство — может.
    expect(
      (await ok<DiscountBasisView>(as('org').patch(url).send({ percent: '25' }))).version,
    ).toBe(2);
    expect((await ok<DiscountBasisView>(as('org').post(`${url}/archive`).send({}))).status).toBe(
      'ARCHIVED',
    );
    // Переход в SPECIAL без права — по-прежнему 403.
    const other = await mkBasis('a1', child.id, { type: 'OTHER', reason: 'x', validFrom: today });
    expect(
      await status(
        as('a1')
          .patch(`${bases(child.id)}/${other.rootId}`)
          .send({ type: 'SPECIAL' }),
      ),
    ).toBe(403);
  });

  it('Безопасность L7: documentId скрыт без documents.read; напоминание нейтрально и не называет категорию', async () => {
    const child = await mkChild('Скрытова');
    await enroll('a1', enrollBody(child.id));
    const cert = await mkCert(child.id, inDays(20));
    await mkBasis('a1', child.id, {
      type: 'LARGE_FAMILY',
      percent: '10',
      validFrom: today,
      documentId: cert.id,
    });
    const asAcc = await ok<DiscountBasisList>(as('acc').get(bases(child.id)));
    expect(asAcc.items[0]!.document).toBeNull();
    expect(asAcc.items[0]!.documentId).toBeNull();
    const asMgr = await ok<DiscountBasisList>(as('a1').get(bases(child.id)));
    expect(asMgr.items[0]!.documentId).toBe(cert.id);
    await t.app.get(DiscountRemindersService).run(today);
    const note = await t.prisma.notification.findFirstOrThrow({
      where: { kind: 'discount.basis_expiring' },
    });
    expect(note.title).toMatch(/^Истекает срок документа-основания скидки/);
    expect(`${note.title} ${note.body}`).not.toMatch(/многодет/i);
  });

  it('С1: область — чужой филиал/организация видят 404, без services.read — 403, запись требует services.enroll', async () => {
    const child = await mkChild('Областева');
    const basis = await mkBasis('a1', child.id, {
      type: 'OTHER',
      reason: 'Акция',
      percent: '5',
      validFrom: today,
    });
    for (const who of ['a2', 'b1']) {
      expect(await status(as(who).get(bases(child.id)))).toBe(404);
      expect(
        await status(
          as(who).post(bases(child.id)).send({ type: 'OTHER', reason: 'x', validFrom: today }),
        ),
      ).toBe(404);
      expect(await status(as(who).get(`${bases(child.id)}/${basis.rootId}/history`))).toBe(404);
      expect(
        await status(
          as(who)
            .patch(`${bases(child.id)}/${basis.rootId}`)
            .send({ percent: '9' }),
        ),
      ).toBe(404);
    }
    // Тренер: видит ребёнка (children.read), но не услуги/скидки.
    expect(await status(as('coach').get(bases(child.id)))).toBe(403);
    expect(await status(as('acc').get(bases(child.id)))).toBe(200);
    expect(
      await status(
        as('acc').post(bases(child.id)).send({ type: 'OTHER', reason: 'x', validFrom: today }),
      ),
    ).toBe(403);
    // Основание другого ребёнка нельзя указать как basisId при оформлении.
    const other = await mkChild('Другая');
    const res = await as('a1')
      .post('/api/v1/enrollments/quote')
      .send(
        enrollBody(other.id, {
          discount: { type: 'OTHER', percent: '5', reason: 'Акция', basisId: basis.rootId },
        }),
      );
    expect(res.status).toBe(400);
    expect(res.body.details[0].field).toBe('discount.basisId');
  });

  // =============================================================================================
  // С1/С3: предложения при оформлении, снимок в условиях
  // =============================================================================================
  it('С1/С3: предложение на дату начала, снимок в условиях не меняется после правки профиля; срок — из удостоверения', async () => {
    const child = await mkChild('Многодетова');
    const cert = await mkCert(child.id, inDays(120));
    const basis = await mkBasis('a1', child.id, {
      type: 'LARGE_FAMILY',
      percent: '10',
      validFrom: today,
      documentId: cert.id,
    });

    const q = await ok<QuoteResult>(quote('a1', enrollBody(child.id)));
    expect(q.suggestedDiscounts).toEqual([
      {
        source: 'PROFILE_BASIS',
        basisId: basis.rootId,
        type: 'LARGE_FAMILY',
        percent: '10.00',
        validUntil: inDays(120),
        relativeChild: null,
        reason: null,
        document: { id: cert.id, expiresAt: inDays(120) },
        missingFields: [],
      },
    ]);
    expect(q.discountType).toBe('NONE');

    const service = await enroll(
      'a1',
      enrollBody(child.id, {
        discount: {
          type: 'LARGE_FAMILY',
          percent: '10',
          validUntil: inDays(120),
          basisId: basis.rootId,
        },
      }),
    );
    expect(service.conditions[0]).toMatchObject({
      discountType: 'LARGE_FAMILY',
      discountPercent: '10.00',
      discountValidUntil: inDays(120),
      basePrice: '20000.00',
      finalPrice: '18000.00',
    });
    const audit = await t.prisma.auditLog.findFirstOrThrow({
      where: { action: 'service.enrolled', entityId: service.id },
    });
    expect(
      (audit.diff as { discountBasisId: string; discountPercent: string }).discountBasisId,
    ).toBe(basis.rootId);
    expect((audit.diff as { discountPercent: string }).discountPercent).toBe('10.00');

    // Правка профиля и архивирование не меняют условия услуги и начисления.
    await ok(
      as('a1')
        .patch(`${bases(child.id)}/${basis.rootId}`)
        .send({ percent: '30' }),
    );
    await ok(
      as('a1')
        .post(`${bases(child.id)}/${basis.rootId}/archive`)
        .send({}),
    );
    const after = await ok<ServiceDetail>(as('a1').get(`/api/v1/services/${service.id}`));
    expect(after.conditions).toHaveLength(1);
    expect(after.conditions[0]).toMatchObject({
      discountPercent: '10.00',
      finalPrice: '18000.00',
      validTo: null,
    });
    expect(await t.prisma.childServiceCondition.count({ where: { serviceId: service.id } })).toBe(
      1,
    );
    // Архивное основание больше не предлагается.
    expect((await ok<QuoteResult>(quote('a1', enrollBody(child.id)))).suggestedDiscounts).toEqual(
      [],
    );
  });

  it('С3: без удостоверения не предлагается и отклоняется (400); просрочено — то же; действующее — принимается; существующие услуги не меняются', async () => {
    const child = await mkChild('Безбумаги');
    await mkBasis('a1', child.id, { type: 'LARGE_FAMILY', percent: '10', validFrom: today });
    const lf = { type: 'LARGE_FAMILY', percent: '10', validUntil: inDays(60) };

    let q = await ok<QuoteResult>(quote('a1', enrollBody(child.id)));
    expect(q.suggestedDiscounts).toEqual([]);
    expect(q.unavailableDiscounts).toMatchObject([
      { type: 'LARGE_FAMILY', code: 'DOCUMENT_MISSING' },
    ]);

    const missing = await quote('a1', enrollBody(child.id, { discount: lf }));
    expect(missing.status).toBe(400);
    expect(missing.body.message).toMatch(/удостоверени/);
    expect(missing.body.details[0].field).toBe('discount.type');
    expect(
      await status(
        as('a1')
          .post('/api/v1/enrollments')
          .send(enrollBody(child.id, { discount: lf })),
      ),
    ).toBe(400);

    // Просроченное удостоверение.
    const old = await mkCert(child.id, inDays(-3));
    q = await ok<QuoteResult>(quote('a1', enrollBody(child.id)));
    expect(q.suggestedDiscounts).toEqual([]);
    expect(q.unavailableDiscounts).toMatchObject([{ code: 'DOCUMENT_EXPIRED' }]);
    expect((await quote('a1', enrollBody(child.id, { discount: lf }))).status).toBe(400);
    // Архивное удостоверение не считается.
    await t.prisma.childDocument.update({
      where: { id: old.id },
      data: { expiresAt: new Date(`${inDays(90)}T00:00:00Z`), status: 'ARCHIVED' },
    });
    expect((await quote('a1', enrollBody(child.id, { discount: lf }))).status).toBe(400);

    // Действующее (новое) удостоверение — принимается; срок скидки позже срока удостоверения — только предупреждение.
    await mkCert(child.id, inDays(40));
    const okQuote = await ok<QuoteResult>(quote('a1', enrollBody(child.id, { discount: lf })));
    expect(okQuote.discountType).toBe('LARGE_FAMILY');
    expect(okQuote.notes.join(' ')).toMatch(/Срок скидки позже срока удостоверения/);
    const service = await enroll('a1', enrollBody(child.id, { discount: lf }));

    // Удостоверение просрочилось — существующая услуга и её изменение условий не пересматриваются.
    await t.prisma.childDocument.updateMany({
      where: { childId: child.id, documentType: 'LARGE_FAMILY_CERTIFICATE', status: 'ACTIVE' },
      data: { expiresAt: new Date(`${inDays(-1)}T00:00:00Z`) },
    });
    const change = await as('a1')
      .post(`/api/v1/services/${service.id}/change-requests`)
      .send({
        tariffId: f.tariff,
        slotIds: f.slots1!.slice(0, 2),
        durationMonths: 2,
        discount: lf,
        effectiveFrom: inDays(2),
        reason: 'Продление срока',
      });
    expect(change.status).toBe(201);
    const stillThere = await t.prisma.childServiceCondition.findFirstOrThrow({
      where: { serviceId: service.id, validTo: null },
    });
    expect(stillThere.discountType).toBe('LARGE_FAMILY');
  });

  it('С3: загрузка удостоверения требует срок действия; тип доступен в «Документах»', async () => {
    const child = await mkChild('Загрузкова');
    const noDate = await as('a1')
      .post(`/api/v1/children/${child.id}/documents`)
      .field('documentType', 'LARGE_FAMILY_CERTIFICATE')
      .attach('file', PDF, { filename: 'cert.pdf', contentType: 'application/pdf' });
    expect(noDate.status).toBe(400);
    expect(noDate.body.details).toEqual([
      { field: 'expiresAt', messages: ['Укажите срок действия удостоверения многодетной семьи'] },
    ]);
  });

  // =============================================================================================
  // С5: ошибки формы скидки — 400 с details по полям
  // =============================================================================================
  it('С5: неполная скидка — 400 VALIDATION_ERROR с полем (percent, validUntil, relativeChildId, reason)', async () => {
    const child = await mkChild('Формова');
    const fieldOf = async (discount: Record<string, unknown>) => {
      const res = await quote('org', enrollBody(child.id, { discount }));
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_ERROR');
      return res.body.details as { field: string; messages: string[] }[];
    };
    expect((await fieldOf({ type: 'OTHER', reason: 'х' }))[0]).toMatchObject({
      field: 'discount.percent',
    });
    expect((await fieldOf({ type: 'OTHER', percent: '5' }))[0]).toMatchObject({
      field: 'discount.reason',
    });
    expect((await fieldOf({ type: 'FAMILY', percent: '5' }))[0]).toMatchObject({
      field: 'discount.relativeChildId',
    });
    expect((await fieldOf({ type: 'LARGE_FAMILY', percent: '5' }))[0]).toMatchObject({
      field: 'discount.validUntil',
    });
    expect((await fieldOf({ type: 'OTHER', percent: '150', reason: 'х' }))[0]).toMatchObject({
      field: 'discount.percent',
    });
  });

  // =============================================================================================
  // С2: «Семейная» — предложение и снятие при отчислении брата/сестры
  // =============================================================================================
  it('С2: предложение «Семейной» с подстановкой родственника; видимость брата/сестры по области', async () => {
    const elder = await mkChild('Семейнов');
    const younger = await mkChild('Семейнов-мл', elder.parentId);
    // Брат без действующей услуги — предложения нет.
    expect((await ok<QuoteResult>(quote('a1', enrollBody(younger.id)))).suggestedDiscounts).toEqual(
      [],
    );
    await enroll('a1', enrollBody(elder.id));
    const q = await ok<QuoteResult>(quote('a1', enrollBody(younger.id)));
    expect(q.suggestedDiscounts).toEqual([
      {
        source: 'FAMILY_AUTO',
        basisId: null,
        type: 'FAMILY',
        percent: null,
        validUntil: null,
        relativeChild: { id: elder.id, fullName: expect.stringContaining('Семейнов') },
        relativeCandidates: [{ id: elder.id, fullName: expect.any(String) }],
        reason: null,
        document: null,
        missingFields: ['percent'],
      },
    ]);
    // Оформление с подставленным родственником: процент вводит сотрудник.
    const s = await enroll(
      'a1',
      enrollBody(younger.id, {
        groupId: f.g2,
        coachId: f.coach2,
        slotIds: f.slots2,
        discount: { type: 'FAMILY', percent: '7', relativeChildId: elder.id },
      }),
    );
    expect(s.conditions[0]).toMatchObject({ discountType: 'FAMILY', discountPercent: '7.00' });

    // Брат/сестра в филиале вне области сотрудника не раскрывается.
    const other = await mkChild('Дальний', elder.parentId, f.a2);
    expect(other.id).toBeTruthy();
    const hidden = await mkChild('Скрытый');
    const hiddenSibling = await mkChild('Скрытый-мл', hidden.parentId, f.a2);
    await t.prisma.childService.create({
      data: {
        organizationId: f.orgA!,
        childId: hiddenSibling.id,
        branchId: f.a2!,
        tariffId: f.tariff!,
        category: 'GROUP',
        startDate: new Date(`${today}T00:00:00Z`),
      },
    });
    expect((await ok<QuoteResult>(quote('a1', enrollBody(hidden.id)))).suggestedDiscounts).toEqual(
      [],
    );
    expect(
      (await ok<QuoteResult>(quote('org', enrollBody(hidden.id)))).suggestedDiscounts?.[0]
        ?.relativeChild?.id,
    ).toBe(hiddenSibling.id);
  });

  async function familyPair() {
    const elder = await mkChild('Семейная-ст');
    const younger = await mkChild('Семейная-мл', elder.parentId);
    const elderService = await enroll('a1', enrollBody(elder.id));
    const youngerService = await enroll(
      'a1',
      enrollBody(younger.id, {
        groupId: f.g2,
        coachId: f.coach2,
        slotIds: f.slots2,
        discount: { type: 'FAMILY', percent: '7', relativeChildId: elder.id },
      }),
    );
    return { elder, younger, elderService, youngerService };
  }
  const expelBody = { endDate: today, reason: 'Переезд' };
  const lostTasks = () =>
    t.prisma.task.findMany({ where: { sourceKey: { startsWith: 'family-discount-lost:' } } });

  it('С2: отчисление брата → одна задача учётнику + заявка на снятие с 1-го числа следующего месяца; повтор идемпотентен; одобрение создаёт версию условий', async () => {
    const { elder, younger, youngerService } = await familyPair();
    // Закрепление учётника за тренером ребёнка (У1/batch 3).
    await t.prisma.accountingCoachAssignment.create({
      data: { organizationId: f.orgA!, coachId: f.coach2!, userId: uid.acc! },
    });
    const effective = firstOfNextMonth(today);

    await ok(as('a1').post(`/api/v1/children/${elder.id}/expel`).send(expelBody));
    const tasks = await lostTasks();
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({
      assigneeId: uid.acc,
      branchId: f.a1,
      childId: younger.id,
      serviceId: youngerService.id,
      kind: 'GENERAL',
      title: `Второй ребёнок отчислен, семейная скидка снята с ${monthLabel(effective)}`,
    });
    expect(tasks[0]!.description).toMatch(/согласование не обходится/);

    const requests = await t.prisma.serviceChangeRequest.findMany({
      where: { serviceId: youngerService.id },
    });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ status: 'CREATED', createdById: null });
    expect(requests[0]!.effectiveFrom.toISOString().slice(0, 10)).toBe(effective);
    expect((requests[0]!.proposed as { discount: { type: string } }).discount.type).toBe('NONE');
    // Действующие условия и прошлые суммы не тронуты.
    const cond = await t.prisma.childServiceCondition.findMany({
      where: { serviceId: youngerService.id },
    });
    expect(cond).toHaveLength(1);
    expect(cond[0]).toMatchObject({ discountType: 'FAMILY', validTo: null });
    expect(cond[0]!.finalPrice.toFixed(2)).toBe('18600.00');

    // Повторная обработка события / фоновый проход — ни второй задачи, ни второй заявки.
    const family = t.app.get(FamilyDiscountService);
    for (let i = 0; i < 3; i++) {
      expect(await family.process({ relativeChildId: elder.id })).toMatchObject({ created: 0 });
      await family.process();
    }
    expect(await lostTasks()).toHaveLength(1);
    expect(
      await t.prisma.serviceChangeRequest.count({ where: { serviceId: youngerService.id } }),
    ).toBe(1);
    expect(
      await t.prisma.auditLog.count({ where: { action: 'service.family_discount.lost' } }),
    ).toBe(1);

    // Согласование не обходится: проверка → согласование → выполнение (право services.change.approve).
    const rid = requests[0]!.id;
    const url = `/api/v1/services/${youngerService.id}/change-requests/${rid}`;
    // Автор без права согласования не может выполнить заявку; без согласования выполнить нельзя.
    expect(await status(as('a1').post(`${url}/execute`).send({}))).toBe(403);
    expect(await status(as('org').post(`${url}/execute`).send({}))).toBe(409);
    await ok(as('org').post(`${url}/check`).send({}));
    await ok(as('org').post(`${url}/approve`).send({}));
    await ok(as('org').post(`${url}/execute`).send({}));
    const after = await t.prisma.childServiceCondition.findMany({
      where: { serviceId: youngerService.id },
      orderBy: { version: 'asc' },
    });
    expect(after).toHaveLength(2);
    expect(after[0]!.validTo?.toISOString().slice(0, 10)).toBe(addDays(effective, -1));
    expect(after[0]!.discountType).toBe('FAMILY');
    expect(after[1]).toMatchObject({ discountType: 'NONE', kind: 'CONDITIONS_CHANGED' });
    expect(after[1]!.validFrom.toISOString().slice(0, 10)).toBe(effective);
    expect(after[1]!.basePrice.toFixed(2)).toBe('20000.00');
    // После выполнения новых задач не появляется.
    await family.process();
    expect(await lostTasks()).toHaveLength(1);
  });

  it('С2: без закрепления учётника — задача без исполнителя в филиале; незавершённая заявка — не дублируется; другая действующая услуга брата — снятия нет', async () => {
    const { elder, younger, youngerService } = await familyPair();
    // У брата две действующие услуги: завершение одной «Семейную» не снимает.
    const second = await enroll(
      'a1',
      enrollBody(elder.id, { groupId: f.g2, coachId: f.coach2, slotIds: f.slots2 }),
    );
    await ok(as('a1').post(`/api/v1/services/${second.id}/end`).send(expelBody));
    const family = t.app.get(FamilyDiscountService);
    await family.process();
    expect(await lostTasks()).toHaveLength(0);

    // Уже есть открытая заявка по услуге: автоматическая не создаётся, задача фиксирует это.
    await ok(
      as('a1')
        .post(`/api/v1/services/${youngerService.id}/change-requests`)
        .send({
          tariffId: f.tariff,
          slotIds: f.slots2,
          durationMonths: 1,
          discount: { type: 'FAMILY', percent: '9', relativeChildId: elder.id },
          effectiveFrom: inDays(1),
          reason: 'Правка процента',
        }),
      201,
    );
    await ok(as('a1').post(`/api/v1/children/${elder.id}/expel`).send(expelBody));
    const tasks = await lostTasks();
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ assigneeId: null, branchId: f.a1, childId: younger.id });
    expect(tasks[0]!.description).toMatch(/уже есть незавершённая заявка/);
    expect(
      await t.prisma.serviceChangeRequest.count({ where: { serviceId: youngerService.id } }),
    ).toBe(1);
  });

  // =============================================================================================
  // Суммирование (Q-FB17-21): текущее поведение — одна скидка на версию условий
  // =============================================================================================
  it('Q-FB17-21: несколько оснований — все предлагаются, ничего не суммируется и не выбирается; тело оформления принимает одну скидку', async () => {
    const child = await mkChild('Многоосновная');
    const sibling = await mkChild('Многоосновная-2', child.parentId);
    await enroll(
      'a1',
      enrollBody(sibling.id, { groupId: f.g2, coachId: f.coach2, slotIds: f.slots2 }),
    );
    const cert = await mkCert(child.id, inDays(90));
    await mkBasis('a1', child.id, {
      type: 'LARGE_FAMILY',
      percent: '10',
      validFrom: today,
      documentId: cert.id,
    });
    await mkBasis('a1', child.id, {
      type: 'OTHER',
      percent: '5',
      reason: 'Акция партнёра',
      validFrom: today,
    });
    const q = await ok<QuoteResult>(quote('a1', enrollBody(child.id)));
    expect(q.suggestedDiscounts!.map((s) => s.type).sort()).toEqual([
      'FAMILY',
      'LARGE_FAMILY',
      'OTHER',
    ]);
    // Ответ расчёта не содержит применённой скидки: пока сотрудник не выберет, действует «Без скидки».
    expect(q).toMatchObject({
      discountType: 'NONE',
      discountPercent: '0.00',
      finalPrice: '20000.00',
    });
    // Модель допускает ровно одну скидку: массив/две скидки в теле отклоняются валидацией.
    const arr = await as('a1')
      .post('/api/v1/enrollments/quote')
      .send(enrollBody(child.id, { discount: [{ type: 'OTHER' }, { type: 'LARGE_FAMILY' }] }));
    expect(arr.status).toBe(400);
    // Выбранная одна — применяется как есть (процент не «берётся большим»).
    const chosen = await ok<QuoteResult>(
      quote(
        'a1',
        enrollBody(child.id, {
          discount: { type: 'OTHER', percent: '5', reason: 'Акция партнёра' },
        }),
      ),
    );
    expect(chosen).toMatchObject({ discountPercent: '5.00', finalPrice: '19000.00' });
  });

  it('ваучерная оплата: предложений скидок нет (скидки к ваучерам не применяются)', async () => {
    const child = await mkChild('Ваучерова');
    await mkBasis('a1', child.id, {
      type: 'OTHER',
      percent: '5',
      reason: 'Акция',
      validFrom: today,
    });
    expect(
      (await ok<QuoteResult>(quote('a1', enrollBody(child.id)))).suggestedDiscounts,
    ).toHaveLength(1);
    const voucher = await quote('a1', enrollBody(child.id, { paymentType: 'VOUCHER' }));
    expect(voucher.status).toBe(200);
    expect(voucher.body.suggestedDiscounts).toEqual([]);
  });

  // =============================================================================================
  // С4: напоминания о сроке
  // =============================================================================================
  it('С4: за 30 дней — уведомление учётнику (по закреплению) и администраторам филиала; идемпотентно; после срока и при продлении — нет', async () => {
    const child = await mkChild('Напомнина');
    await t.prisma.accountingCoachAssignment.create({
      data: { organizationId: f.orgA!, coachId: f.coach1!, userId: uid.acc! },
    });
    await enroll('a1', enrollBody(child.id));
    const cert = await mkCert(child.id, inDays(20));
    await mkBasis('a1', child.id, {
      type: 'LARGE_FAMILY',
      percent: '10',
      validFrom: today,
      documentId: cert.id,
    });
    const reminders = t.app.get(DiscountRemindersService);

    const first = await reminders.run(today);
    expect(first.checked).toBe(1);
    // Получатели: учётник по закреплению + администратор филиала (services.enroll на филиале): a1.
    const notes = await t.prisma.notification.findMany({
      where: { kind: 'discount.basis_expiring' },
    });
    expect(notes.map((n) => n.recipientUserId).sort()).toEqual([uid.acc, uid.a1].sort());
    expect(notes[0]!.body).toMatch(/20 дн/);
    expect(notes.some((n) => n.recipientUserId === uid.a2 || n.recipientUserId === uid.b1)).toBe(
      false,
    );

    // Повторный запуск в тот же и следующие дни — без дублей.
    expect((await reminders.run(today)).notified).toBe(0);
    expect((await reminders.run(addDays(today, 5))).notified).toBe(0);
    expect(await t.prisma.notification.count({ where: { kind: 'discount.basis_expiring' } })).toBe(
      2,
    );

    // Продление (новое удостоверение с дальним сроком) — напоминание не нужно.
    await mkCert(child.id, inDays(400));
    expect((await reminders.run(today)).checked).toBe(0);
    // После окончания основание не предлагается, напоминаний нет.
    await t.prisma.childDocument.updateMany({
      where: { childId: child.id },
      data: { expiresAt: new Date(`${inDays(-2)}T00:00:00Z`) },
    });
    expect((await reminders.run(today)).checked).toBe(0);
    const q = await ok<QuoteResult>(
      quote('a1', enrollBody(child.id, { groupId: f.g2, coachId: f.coach2, slotIds: f.slots2 })),
    );
    expect(q.suggestedDiscounts).toEqual([]);
  });

  it('С4: основание дальше 30 дней, без срока и у ребёнка без действующих услуг — не напоминается', async () => {
    const far = await mkChild('Дальняя');
    await enroll('a1', enrollBody(far.id));
    await mkBasis('a1', far.id, {
      type: 'OTHER',
      reason: 'Акция',
      percent: '5',
      validFrom: today,
      validUntil: inDays(31),
    });
    const open = await mkChild('Бессрочная');
    await enroll(
      'a1',
      enrollBody(open.id, { groupId: f.g2, coachId: f.coach2, slotIds: f.slots2 }),
    );
    await mkBasis('a1', open.id, {
      type: 'OTHER',
      reason: 'Акция',
      percent: '5',
      validFrom: today,
    });
    const idle = await mkChild('Без услуг');
    await mkBasis('a1', idle.id, {
      type: 'OTHER',
      reason: 'Акция',
      percent: '5',
      validFrom: today,
      validUntil: inDays(10),
    });
    const res = await t.app.get(DiscountRemindersService).run(today);
    expect(res).toEqual({ checked: 0, notified: 0 });
  });
});
