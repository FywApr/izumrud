import type {
  ApiClientIssued,
  ExternalChange,
  ExternalChild,
  ExternalContact,
  ExternalPage,
  ExternalPayment,
  ExternalRefund,
  ExternalTrial,
} from '@izumrud/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { instantOf, todayIn } from '../src/modules/schedule/schedule-time.js';
import {
  createFranchiseOrganization,
  createTestApp,
  createUser,
  login,
  resetDatabase,
  seedCatalog,
  type TestApp,
} from './support/test-app.js';

/**
 * Внешний API для CRM (ТЗ 2.5.10), дополнение (B10): запрос по id, фильтр branchId, возвраты, схемы Swagger.
 * Реальная PostgreSQL *_test, данные синтетические.
 */
const api = '/api/v1';
const SCOPES = ['children.read', 'contacts.read', 'trials.read', 'payments.read', 'changes.read'];

describe('Внешний API для CRM: по id, по филиалу, возвраты (integration)', () => {
  let t: TestApp;
  const f: Record<string, string> = {};
  const http = () => request(t.app.getHttpServer());
  const ext = (token: string, url: string) =>
    http().get(`${api}/external${url}`).set('Authorization', `Bearer ${token}`);

  async function seedOrg(key: string, branches: number) {
    const org = await createFranchiseOrganization(t.prisma, {
      data: { name: `Франчайзи ${key}`, type: 'FRANCHISE' },
    });
    f[`org${key}`] = org.id;
    const method = await t.prisma.paymentMethod.create({
      data: { organizationId: org.id, name: 'Нал' },
    });
    const today = todayIn('Asia/Almaty');
    for (let b = 1; b <= branches; b++) {
      const branch = await t.prisma.branch.create({
        data: { organizationId: org.id, name: `Ф ${key}${b}` },
      });
      f[`br${key}${b}`] = branch.id;
      const child = await t.prisma.child.create({
        data: {
          organizationId: org.id,
          lastName: `Фам${key}${b}`,
          firstName: 'Тест',
          searchName: `фам${key}${b} тест`,
          birthDate: new Date('2018-05-05T00:00:00Z'),
          status: 'ACTIVE',
        },
      });
      await t.prisma.childBranch.create({
        data: { childId: child.id, branchId: branch.id, organizationId: org.id },
      });
      f[`child${key}${b}`] = child.id;
      const parent = await t.prisma.parent.create({
        data: {
          organizationId: org.id,
          lastName: `Род${key}${b}`,
          firstName: 'Тест',
          searchName: `род${key}${b} тест`,
          phone: `+770100${key === 'A' ? '1' : '2'}00${b}`,
        },
      });
      await t.prisma.childParentRelation.create({
        data: {
          childId: child.id,
          parentId: parent.id,
          organizationId: org.id,
          relationshipType: 'MOTHER',
          isPrimaryContact: true,
        },
      });
      f[`parent${key}${b}`] = parent.id;
      const pay = await t.prisma.payment.create({
        data: {
          organizationId: org.id,
          branchId: branch.id,
          childId: child.id,
          methodId: method.id,
          amount: `${b}000.50`,
          paidOn: new Date('2026-12-01T00:00:00Z'),
          comment: 'SECRET-COMMENT',
        },
      });
      f[`pay${key}${b}`] = pay.id;
      const refund = await t.prisma.refund.create({
        data: {
          organizationId: org.id,
          branchId: branch.id,
          childId: child.id,
          amount: `${b}00.00`,
          basis: 'OTHER',
          reason: 'SECRET-REASON',
          status: 'DONE',
          sourcePaymentId: pay.id,
          completedAt: new Date(),
        },
      });
      f[`refund${key}${b}`] = refund.id;
      // не выполненный возврат в ленту и API не попадает
      await t.prisma.refund.create({
        data: {
          organizationId: org.id,
          branchId: branch.id,
          childId: child.id,
          amount: '1.00',
          basis: 'OTHER',
          reason: 'pending',
          status: 'PENDING',
          sourcePaymentId: pay.id,
        },
      });
      const coach = await t.prisma.coach.create({
        data: { organizationId: org.id, fullName: `Тренер ${key}${b}` },
      });
      const hall = await t.prisma.hall.create({
        data: { organizationId: org.id, branchId: branch.id, name: 'Зал' },
      });
      const lesson = await t.prisma.lesson.create({
        data: {
          organizationId: org.id,
          branchId: branch.id,
          hallId: hall.id,
          coachId: coach.id,
          kind: 'TRIAL',
          date: new Date(`${today}T00:00:00Z`),
          startMinute: 0,
          endMinute: 60,
          startsAt: instantOf(today, 0, 'Asia/Almaty'),
          endsAt: instantOf(today, 60, 'Asia/Almaty'),
        },
      });
      const trial = await t.prisma.trialBooking.create({
        data: {
          organizationId: org.id,
          branchId: branch.id,
          childId: child.id,
          lessonId: lesson.id,
          coachId: coach.id,
        },
      });
      f[`trial${key}${b}`] = trial.id;
    }
  }

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    await seedCatalog(t.prisma, {});
    await seedOrg('A', 2);
    await seedOrg('B', 1);
    await createUser(t.prisma, { email: 'sys@api.test', role: 'system_admin' });
    const sys = (await login(t.app, 'sys@api.test')).accessToken;
    for (const k of ['A', 'B']) {
      const res = await http()
        .post(`${api}/integrations/api-clients`)
        .set('Authorization', `Bearer ${sys}`)
        .send({ organizationId: f[`org${k}`], name: `CRM ${k}`, scopes: SCOPES })
        .expect(201);
      f[`token${k}`] = (res.body as ApiClientIssued).token;
    }
    const narrow = await http()
      .post(`${api}/integrations/api-clients`)
      .set('Authorization', `Bearer ${sys}`)
      .send({ organizationId: f.orgA, name: 'узкий', scopes: ['children.read'] })
      .expect(201);
    f.tokenNarrow = (narrow.body as ApiClientIssued).token;
  });
  afterAll(async () => {
    await t?.close();
  });

  it('запрос по id: своя запись — 200, чужая организация и несуществующая — одинаковый 404', async () => {
    const A = f.tokenA!;
    expect(
      (await ext(A, `/children/${f.childA1}`).expect(200)).body as ExternalChild,
    ).toMatchObject({
      id: f.childA1,
      branchIds: [f.brA1],
    });
    expect(
      ((await ext(A, `/contacts/${f.parentA1}`).expect(200)).body as ExternalContact).children,
    ).toHaveLength(1);
    expect(
      ((await ext(A, `/trials/${f.trialA1}`).expect(200)).body as ExternalTrial).branchId,
    ).toBe(f.brA1);
    expect(
      ((await ext(A, `/payments/${f.payA1}`).expect(200)).body as ExternalPayment).amount,
    ).toBe('1000.50');
    const refund = (await ext(A, `/refunds/${f.refundA1}`).expect(200)).body as ExternalRefund;
    expect(refund).toMatchObject({ amount: '100.00', paymentId: f.payA1 });
    expect(JSON.stringify(refund)).not.toContain('SECRET');
    for (const [kind, id] of [
      ['children', f.childB1],
      ['contacts', f.parentB1],
      ['trials', f.trialB1],
      ['payments', f.payB1],
      ['refunds', f.refundB1],
      ['children', '00000000-0000-7000-8000-000000000000'],
    ] as const)
      expect((await ext(A, `/${kind}/${id}`)).status, `${kind}/${id}`).toBe(404);
    expect((await ext(A, '/children/not-a-uuid')).status).toBe(400);
    // ключ с областью только children.read не читает оплаты по id
    expect((await ext(f.tokenNarrow!, `/payments/${f.payA1}`)).status).toBe(403);
    expect((await ext(f.tokenNarrow!, `/children/${f.childA1}`)).status).toBe(200);
    expect((await http().get(`${api}/external/children/${f.childA1}`)).status).toBe(401);
  });

  it('фильтр branchId: только записи филиала организации ключа; чужой филиал — пусто', async () => {
    const A = f.tokenA!;
    const only = async <T extends { id: string }>(kind: string, branch: string) =>
      ((await ext(A, `/${kind}?branchId=${branch}`).expect(200)).body as ExternalPage<T>).items.map(
        (i) => i.id,
      );
    expect(await only('children', f.brA1!)).toEqual([f.childA1]);
    expect(await only('children', f.brA2!)).toEqual([f.childA2]);
    expect(await only('contacts', f.brA2!)).toEqual([f.parentA2]);
    expect(await only('trials', f.brA1!)).toEqual([f.trialA1]);
    expect(await only('payments', f.brA2!)).toEqual([f.payA2]);
    expect(await only('refunds', f.brA2!)).toEqual([f.refundA2]);
    // филиал чужой организации раскрывает пустой список, а не данные
    for (const kind of ['children', 'contacts', 'trials', 'payments', 'refunds'])
      expect(await only(kind, f.brB1!)).toEqual([]);
    expect((await ext(A, '/children?branchId=bad')).status).toBe(400);
    const all = (await ext(A, '/children').expect(200)).body as ExternalPage<ExternalChild>;
    expect(all.items).toHaveLength(2);
  });

  it('возвраты: список только выполненных, в ленту изменений попадают только выполненные', async () => {
    const A = f.tokenA!;
    const list = (await ext(A, '/refunds').expect(200)).body as ExternalPage<ExternalRefund>;
    expect(list.items.map((r) => r.id).sort()).toEqual([f.refundA1, f.refundA2].sort());
    const feed = (await ext(A, '/changes?limit=200').expect(200))
      .body as ExternalPage<ExternalChange>;
    const refunds = feed.items.filter((c) => c.entityType === 'refund').map((c) => c.entityId);
    expect(refunds.sort()).toEqual([f.refundA1, f.refundA2].sort());
    expect(feed.items.some((c) => c.entityId === f.refundB1)).toBe(false);
    // курсор: повторный запрос после последнего ничего не возвращает
    const next = (feed as unknown as { nextCursor: string }).nextCursor;
    const empty = (await ext(A, `/changes?after=${encodeURIComponent(next)}`).expect(200))
      .body as ExternalPage<ExternalChange>;
    expect(empty.items).toEqual([]);
  });

  it('Swagger: ответы внешнего API описаны схемами', async () => {
    const { SwaggerModule, DocumentBuilder } = await import('@nestjs/swagger');
    const doc = SwaggerModule.createDocument(t.app, new DocumentBuilder().setTitle('t').build());
    const schemaOf = (path: string) =>
      (
        doc.paths[path]?.get?.responses?.['200'] as
          { content?: Record<string, { schema?: unknown }> } | undefined
      )?.content?.['application/json']?.schema;
    for (const path of [
      '/api/v1/external/children',
      '/api/v1/external/children/{id}',
      '/api/v1/external/contacts',
      '/api/v1/external/contacts/{id}',
      '/api/v1/external/trials',
      '/api/v1/external/trials/{id}',
      '/api/v1/external/payments',
      '/api/v1/external/payments/{id}',
      '/api/v1/external/refunds',
      '/api/v1/external/changes',
    ])
      expect(schemaOf(path), path).toBeDefined();
  });
});
