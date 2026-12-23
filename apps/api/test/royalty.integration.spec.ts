import {
  PERMISSIONS,
  type PermissionCode,
  type RoyaltyBatchResult,
  type RoyaltyCalculateResult,
  type RoyaltyDetailView,
  type RoyaltyPreviewResult,
  type RoyaltyRowView,
  type RoyaltySummaryView,
} from '@izumrud/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, monthEnd, prevMonth } from '../src/modules/finance/domain/billing.js';
import { currentMonth } from '../src/modules/finance/finance-core.js';
import {
  FakeStorage,
  createFranchiseOrganization,
  createTestApp,
  createUser,
  login,
  resetDatabase,
  seedCatalog,
  type TestApp,
} from './support/test-app.js';

/**
 * Реестр роялти (ТЗ 2.5.9, 2.5.12; ADR-065, пакет G) на реальной PostgreSQL (`*_test`). Данные синтетические.
 * Расчётный месяц M0 — предыдущий (закрытый), M1 — предыдущий для M0.
 */
const P = PERMISSIONS;
const api = '/api/v1';
const M = currentMonth();
const M0 = prevMonth(M);
const M1 = prevMonth(M0);
const at = (month: string, day = 15) =>
  new Date(`${month.slice(0, 8)}${String(day).padStart(2, '0')}T12:00:00+05:00`);

const FR_USER: PermissionCode[] = [
  P.ROYALTY_READ,
  P.ROYALTY_CALCULATE,
  P.ROYALTY_PAYMENTS_MANAGE,
  P.ROYALTY_ADJUST,
];

interface Terms {
  model: 'NONE' | 'FIXED' | 'PERCENT_OF_PAID_MAIN_REVENUE' | 'FIXED_PLUS_PERCENT';
  fixedAmount?: string;
  percent?: string;
  royaltyStartDate?: string;
  paymentTermDays?: number;
}

describe('Реестр роялти франчайзи (integration, PostgreSQL)', () => {
  let t: TestApp;
  const tokens: Record<string, string> = {};
  const f: Record<string, string> = {};
  const http = () => request(t.app.getHttpServer());
  const get = (who: string, url: string) =>
    http().get(`${api}${url}`).set('Authorization', `Bearer ${tokens[who]}`);
  const post = (who: string, url: string, body: object = {}) =>
    http().post(`${api}${url}`).set('Authorization', `Bearer ${tokens[who]}`).send(body);
  async function ok<T>(p: PromiseLike<request.Response>, status = 200): Promise<T> {
    const res = await p;
    if (res.status !== status)
      throw new Error(`expected ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body as T;
  }
  const status = async (p: PromiseLike<request.Response>) => (await p).status;
  let key = 0;
  const rk = () => `rk-${Date.now()}-${++key}-${Math.random().toString(16).slice(2, 8)}`;

  /** Назначить организации версию пакета «с начала времён» (закрывает пакет из фикстуры). */
  async function setPackage(orgKey: string, terms: Terms, features: string[] = []) {
    const organizationId = f[`org${orgKey}`]!;
    await t.prisma.franchisePackageAssignment.updateMany({
      where: { organizationId, validTo: null },
      data: { validTo: new Date() },
    });
    const pkg = await t.prisma.franchisePackage.create({
      data: { code: `r-${Math.random().toString(36).slice(2, 10)}`, name: `Пакет ${orgKey}` },
    });
    const version = await t.prisma.franchisePackageVersion.create({
      data: {
        packageId: pkg.id,
        version: 1,
        features,
        royaltyModel: terms.model,
        fixedAmount: terms.fixedAmount ?? null,
        percent: terms.percent ?? null,
        royaltyStartDate: terms.royaltyStartDate
          ? new Date(`${terms.royaltyStartDate}T00:00:00Z`)
          : null,
        paymentTermDays: terms.paymentTermDays ?? null,
      },
    });
    await t.prisma.franchisePackageAssignment.create({
      data: {
        organizationId,
        packageVersionId: version.id,
        validFrom: new Date('2020-01-01T00:00:00Z'),
      },
    });
    f[`ver${orgKey}`] = version.id;
  }

  async function addFranchise(k: string, terms: Terms | null) {
    const org = await createFranchiseOrganization(t.prisma, {
      data: { name: `Франчайзи ${k}`, type: 'FRANCHISE' },
    });
    f[`org${k}`] = org.id;
    const branch = await t.prisma.branch.create({
      data: {
        organizationId: org.id,
        name: `Филиал ${k}`,
        city: 'Алматы',
        timeZone: 'Asia/Almaty',
      },
    });
    f[`br${k}`] = branch.id;
    const hall = await t.prisma.hall.create({
      data: { organizationId: org.id, branchId: branch.id, name: `Зал ${k}` },
    });
    const coach = await t.prisma.coach.create({
      data: { organizationId: org.id, fullName: `Тренер ${k}` },
    });
    const group = await t.prisma.group.create({
      data: {
        organizationId: org.id,
        branchId: branch.id,
        name: `Группа ${k}`,
        directionId: f.dir!,
        level: 'BEGINNER',
        coachId: coach.id,
        hallId: hall.id,
      },
    });
    f[`coach${k}`] = coach.id;
    f[`group${k}`] = group.id;
    f[`method${k}`] = (
      await t.prisma.paymentMethod.create({
        data: { organizationId: org.id, name: `Наличные ${k}` },
      })
    ).id;
    const child = await t.prisma.child.create({
      data: {
        organizationId: org.id,
        lastName: `Тестов${k}`,
        firstName: 'Ребёнок',
        birthDate: new Date('2018-01-01T00:00:00Z'),
        status: 'ACTIVE',
        searchName: `тестов${k.toLowerCase()} ребенок`,
      },
    });
    await t.prisma.childBranch.create({
      data: { childId: child.id, branchId: branch.id, organizationId: org.id },
    });
    f[`child${k}`] = child.id;
    const service = await t.prisma.childService.create({
      data: {
        organizationId: org.id,
        childId: child.id,
        branchId: branch.id,
        groupId: group.id,
        coachId: coach.id,
        tariffId: f.tariff!,
        category: 'GROUP',
        startDate: new Date(`${M1}T00:00:00Z`),
      },
    });
    const condition = await t.prisma.childServiceCondition.create({
      data: {
        serviceId: service.id,
        version: 1,
        kind: 'CREATED',
        validFrom: new Date(`${M1}T00:00:00Z`),
        branchId: branch.id,
        tariffId: f.tariff!,
        priceVersionId: f.pv!,
        tariffSnapshot: {},
        durationMonths: 1,
        basePrice: '1',
        finalPrice: '1',
        parentAmount: '1',
      },
    });
    f[`service${k}`] = service.id;
    f[`cond${k}`] = condition.id;
    if (terms) await setPackage(k, terms);
  }

  async function charge(k: string, category: 'GROUP' | 'INDIVIDUAL', amount: string, period = M0) {
    return t.prisma.charge.create({
      data: {
        organizationId: f[`org${k}`]!,
        branchId: f[`br${k}`]!,
        childId: f[`child${k}`]!,
        serviceId: f[`service${k}`]!,
        conditionId: f[`cond${k}`]!,
        tariffId: f.tariff!,
        priceVersionId: f.pv!,
        category,
        kind: 'MONTHLY',
        period: new Date(`${period}T00:00:00Z`),
        accrualDate: new Date(`${period}T00:00:00Z`),
        amount,
        calculation: {},
        sourceKey: `rt-${k}-${Math.random().toString(16).slice(2, 10)}`,
      },
    });
  }
  async function allocate(
    k: string,
    chargeId: string,
    amount: string,
    over: { source?: 'PAYMENT' | 'BALANCE'; createdAt: Date; revokedAt?: Date; paymentId?: string },
  ) {
    const source = over.source ?? 'PAYMENT';
    // Распределение оплаты требует платёж (CHECK payment_allocations_source_chk); остаток — без платежа.
    const paymentId =
      over.paymentId ??
      (source === 'PAYMENT'
        ? (
            await t.prisma.payment.create({
              data: {
                organizationId: f[`org${k}`]!,
                branchId: f[`br${k}`]!,
                childId: f[`child${k}`]!,
                methodId: f[`method${k}`]!,
                amount,
                paidOn: new Date(`${over.createdAt.toISOString().slice(0, 10)}T00:00:00Z`),
              },
            })
          ).id
        : null);
    return t.prisma.paymentAllocation.create({
      data: {
        organizationId: f[`org${k}`]!,
        childId: f[`child${k}`]!,
        chargeId,
        paymentId,
        source,
        amount,
        operationId: crypto.randomUUID(),
        createdAt: over.createdAt,
        ...(over.revokedAt
          ? {
              revokedAt: over.revokedAt,
              revokeReason: 'тест',
              revokeOperationId: crypto.randomUUID(),
            }
          : {}),
      },
    });
  }
  const calc = (who: string, k: string, month = M0) =>
    ok<RoyaltyCalculateResult>(
      post(who, '/franchise/royalty/accruals/calculate', { organizationId: f[`org${k}`], month }),
    );
  async function accrue(k: string, month = M0): Promise<RoyaltyDetailView> {
    const r = await calc('hq', k, month);
    if (r.outcome === 'NOT_ACCRUED') throw new Error(`not accrued: ${r.reason}`);
    return r.accrual;
  }
  const pay = (who: string, id: string, amount: string, requestKey = rk(), paidOn?: string) =>
    post(who, `/franchise/royalty/accruals/${id}/payments`, {
      amount,
      paidOn: paidOn ?? new Date().toISOString().slice(0, 10),
      requestKey,
    });

  beforeAll(async () => {
    t = await createTestApp({ storage: new FakeStorage() });
  });
  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    for (const k of Object.keys(f)) delete f[k];
    await resetDatabase(t.prisma);
    await seedCatalog(t.prisma, { branch_manager: FR_USER, coach: [] });
    f.hq = (await createUser(t.prisma, { email: 'hq@test.local', role: 'system_admin' })).id;
    tokens.hq = (await login(t.app, 'hq@test.local')).accessToken;
    const direction = await t.prisma.direction.create({ data: { name: 'Гимнастика' } });
    f.dir = direction.id;
    const tariff = await t.prisma.tariff.create({
      data: { name: 'Групповой (тест)', category: 'GROUP', directionId: direction.id },
    });
    f.tariff = tariff.id;
    f.pv = (
      await t.prisma.tariffPriceVersion.create({
        data: {
          tariffId: tariff.id,
          amount: '30000',
          effectiveFrom: new Date('2026-01-01T00:00:00Z'),
          scope: 'NETWORK',
        },
      })
    ).id;
  });

  async function addUser(k: string, org: string, role: 'branch_manager' | 'coach') {
    await createUser(t.prisma, {
      email: `${k}@test.local`,
      role,
      scopeType: 'ORGANIZATION',
      organizationId: f[`org${org}`]!,
    });
    tokens[k] = (await login(t.app, `${k}@test.local`)).accessToken;
  }

  // ------------------------------------------------------------------------------- расчёт

  it('FIXED: начисляется фиксированная сумма, срок оплаты из версии, аудит в той же транзакции', async () => {
    await addFranchise('F1', { model: 'FIXED', fixedAmount: '120000.00', paymentTermDays: 45 });
    const r = await calc('hq', 'F1');
    expect(r.outcome).toBe('CREATED');
    const a = (r as { accrual: RoyaltyDetailView }).accrual;
    expect(a).toMatchObject({
      status: 'ACCRUED',
      model: 'FIXED',
      fixedPart: '120000.00',
      percentPart: '0.00',
      baseAmount: null,
      accrued: '120000.00',
      total: '120000.00',
      paid: '0.00',
      debt: '120000.00',
      overdue: false,
      adjusted: false,
    });
    expect(a.month).toBe(M0);
    expect(a.dueDate).toBe(addDays(monthEnd(M0), 45));
    expect(a.calculation.methodologyVersion).toBe('royalty-base-v1');
    expect(a.calculation.base).toBeNull();
    const audit = await t.prisma.auditLog.findMany({
      where: { action: 'royalty.accrual.calculated' },
    });
    expect(audit).toHaveLength(1);
    expect(audit[0]?.entityId).toBe(a.id);
  });

  it('PERCENT: база — зачтённые оплаты основных услуг минус отзывы; неоплаченное, остаток и неосновные не входят', async () => {
    await addFranchise('F1', {
      model: 'PERCENT_OF_PAID_MAIN_REVENUE',
      percent: '5.0000',
    });
    const main = await charge('F1', 'GROUP', '200000');
    const other = await charge('F1', 'INDIVIDUAL', '50000');
    const old = await charge('F1', 'GROUP', '90000', M1);
    await charge('F1', 'GROUP', '300000'); // неоплаченное начисление
    // положительный остаток: платёж без распределения
    await t.prisma.payment.create({
      data: {
        organizationId: f.orgF1!,
        branchId: f.brF1!,
        childId: f.childF1!,
        methodId: f.methodF1!,
        amount: '70000',
        paidOn: new Date(at(M0)),
      },
    });
    await allocate('F1', main.id, '100000.00', { createdAt: at(M0, 5) }); // +100000
    await allocate('F1', main.id, '20000.00', { source: 'BALANCE', createdAt: at(M0, 6) }); // +20000 (зачёт остатка, один раз)
    await allocate('F1', other.id, '50000.00', { createdAt: at(M0, 7) }); // неосновная услуга — не входит
    // отзыв и повторное распределение тех же денег в одном месяце гасят друг друга
    await allocate('F1', main.id, '30000.00', { createdAt: at(M0, 8), revokedAt: at(M0, 9) }); // +30000 −30000
    // оплата прошлого месяца отозвана в M0 и возвращена плательщику (выполненный возврат M0)
    await allocate('F1', old.id, '40000.00', { createdAt: at(M1, 10), revokedAt: at(M0, 11) }); // −40000 (в M0)
    await t.prisma.refund.create({
      data: {
        organizationId: f.orgF1!,
        childId: f.childF1!,
        branchId: f.brF1!,
        sourceChargeId: old.id,
        amount: '40000',
        basis: 'OTHER',
        reason: 'Тестовый возврат',
        status: 'DONE',
        completedAt: at(M0, 12),
      },
    });
    // событие следующего месяца в расчёт M0 не входит
    await allocate('F1', main.id, '10000.00', { createdAt: new Date() });

    const a = await accrue('F1');
    expect(a.calculation.base).toMatchObject({
      appliedToMain: '150000.00',
      releasedFromMain: '70000.00',
      net: '80000.00',
      refundsDoneInfo: '40000.00',
    });
    expect(a).toMatchObject({ baseAmount: '80000.00', percentPart: '4000.00', accrued: '4000.00' });
    expect(a.percent).toBe('5');
  });

  it('FIXED_PLUS_PERCENT: фикс + процент; база не уходит ниже нуля', async () => {
    await addFranchise('F1', {
      model: 'FIXED_PLUS_PERCENT',
      fixedAmount: '50000.00',
      percent: '10.0000',
    });
    const main = await charge('F1', 'GROUP', '100000');
    await allocate('F1', main.id, '25000.50', { createdAt: at(M0, 3) });
    const a = await accrue('F1');
    expect(a).toMatchObject({
      fixedPart: '50000.00',
      baseAmount: '25000.50',
      percentPart: '2500.05',
      accrued: '52500.05',
    });
    // другая организация: возвратов больше поступлений
    await addFranchise('F2', {
      model: 'PERCENT_OF_PAID_MAIN_REVENUE',
      percent: '10',
    });
    const old = await charge('F2', 'GROUP', '60000', M1);
    await allocate('F2', old.id, '60000.00', { createdAt: at(M1, 3), revokedAt: at(M0, 4) });
    const b = await accrue('F2');
    expect(b.calculation.base?.net).toBe('-60000.00');
    expect(b).toMatchObject({ baseAmount: '0.00', accrued: '0.00', status: 'PAID' });
  });

  it('нет начисления без модели, ставок, пакета, до даты начала и за незакрытый месяц', async () => {
    await addFranchise('N', { model: 'NONE' });
    expect(await calc('hq', 'N')).toMatchObject({ outcome: 'NOT_ACCRUED', reason: 'MODEL_NONE' });
    await addFranchise('NP', null);
    await t.prisma.franchisePackageAssignment.updateMany({
      where: { organizationId: f.orgNP! },
      data: { validTo: new Date() },
    });
    expect(await calc('hq', 'NP')).toMatchObject({ outcome: 'NOT_ACCRUED', reason: 'NO_PACKAGE' });
    await addFranchise('S', { model: 'FIXED', fixedAmount: '1000', royaltyStartDate: M });
    expect(await calc('hq', 'S')).toMatchObject({ outcome: 'NOT_ACCRUED', reason: 'BEFORE_START' });
    await addFranchise('O', { model: 'FIXED', fixedAmount: '1000' });
    expect(await calc('hq', 'O', M)).toMatchObject({
      outcome: 'NOT_ACCRUED',
      reason: 'MONTH_NOT_CLOSED',
    });
    const own = await t.prisma.organization.create({ data: { name: 'Своя', type: 'OWN' } });
    expect(
      await ok<RoyaltyCalculateResult>(
        post('hq', '/franchise/royalty/accruals/calculate', { organizationId: own.id, month: M0 }),
      ),
    ).toMatchObject({ outcome: 'NOT_ACCRUED', reason: 'NOT_FRANCHISE' });
    expect(await t.prisma.royaltyAccrual.count()).toBe(0);
    // предварительный расчёт открытого месяца допускается (DRAFT) и ничего не пишет
    const pv = await ok<RoyaltyPreviewResult>(
      get('hq', `/franchise/royalty/preview?organizationId=${f.orgO}&month=${M}`),
    );
    expect(pv.draft).toMatchObject({ status: 'DRAFT', id: null, accrued: '1000.00' });
    expect(await t.prisma.royaltyAccrual.count()).toBe(0);
    expect(
      await status(
        post('hq', '/franchise/royalty/accruals/calculate', {
          organizationId: f.orgO,
          month: '2026-11-15',
        }),
      ),
    ).toBe(400);
  });

  it('повторный и параллельный расчёт создают одну запись; снимок неизменяем', async () => {
    await addFranchise('F1', { model: 'FIXED', fixedAmount: '1000.00' });
    const results = await Promise.all(Array.from({ length: 6 }, () => calc('hq', 'F1')));
    expect(results.filter((r) => r.outcome === 'CREATED')).toHaveLength(1);
    expect(results.filter((r) => r.outcome === 'EXISTS')).toHaveLength(5);
    expect(await t.prisma.royaltyAccrual.count()).toBe(1);
    expect(await t.prisma.auditLog.count({ where: { action: 'royalty.accrual.calculated' } })).toBe(
      1,
    );
    const row = await t.prisma.royaltyAccrual.findFirstOrThrow();
    await expect(
      t.prisma.royaltyAccrual.update({ where: { id: row.id }, data: { amount: '1' } }),
    ).rejects.toThrow();
    await expect(t.prisma.royaltyAccrual.delete({ where: { id: row.id } })).rejects.toThrow();
    // изменение пакета после фиксации снимок не меняет
    await t.prisma.royaltyAccrual.findFirstOrThrow();
    const again = await calc('hq', 'F1');
    expect(again).toMatchObject({ outcome: 'EXISTS', accrual: { accrued: '1000.00' } });
  });

  it('роялти не затрагивает долги и оплаты детей', async () => {
    await addFranchise('F1', { model: 'FIXED', fixedAmount: '1000.00' });
    await charge('F1', 'GROUP', '5000');
    const before = [
      await t.prisma.charge.count(),
      await t.prisma.payment.count(),
      await t.prisma.paymentAllocation.count(),
    ];
    const a = await accrue('F1');
    expect((await pay('hq', a.id!, '300.00')).status).toBe(201);
    expect([
      await t.prisma.charge.count(),
      await t.prisma.payment.count(),
      await t.prisma.paymentAllocation.count(),
    ]).toEqual(before);
  });

  // ------------------------------------------------------------------------------- оплаты

  it('частичная оплата, переплата отклоняется, полная оплата закрывает долг', async () => {
    await addFranchise('F1', { model: 'FIXED', fixedAmount: '100000.00', paymentTermDays: 0 });
    const a = await accrue('F1');
    expect(a.overdue).toBe(true);
    const p1 = await ok<RoyaltyDetailView>(pay('hq', a.id!, '40000.00'), 201);
    expect(p1).toMatchObject({
      status: 'PARTIALLY_PAID',
      paid: '40000.00',
      debt: '60000.00',
      overdue: true,
    });
    expect(await status(pay('hq', a.id!, '60000.01'))).toBe(409);
    const p2 = await ok<RoyaltyDetailView>(pay('hq', a.id!, '60000.00'), 201);
    expect(p2).toMatchObject({ status: 'PAID', debt: '0.00', overdue: false });
    expect(await status(pay('hq', a.id!, '0.01'))).toBe(409);
    expect(p2.payments).toHaveLength(2);
    // будущая дата и нулевая сумма — ошибка валидации
    expect(await status(pay('hq', a.id!, '10.00', rk(), '2999-01-01'))).toBe(400);
    expect(await status(pay('hq', a.id!, '0.00'))).toBe(400);
    expect(await t.prisma.auditLog.count({ where: { action: 'royalty.payment.registered' } })).toBe(
      2,
    );
  });

  it('двойная отправка формы с тем же ключом даёт одну оплату; тот же ключ для другой суммы — 409', async () => {
    await addFranchise('F1', { model: 'FIXED', fixedAmount: '100000.00' });
    const a = await accrue('F1');
    const k = rk();
    await ok(pay('hq', a.id!, '25000.00', k), 201);
    const replay = await ok<RoyaltyDetailView>(pay('hq', a.id!, '25000.00', k), 201);
    expect(replay.paid).toBe('25000.00');
    expect(await t.prisma.royaltyPayment.count()).toBe(1);
    expect(await status(pay('hq', a.id!, '26000.00', k))).toBe(409);
    expect(await t.prisma.auditLog.count({ where: { action: 'royalty.payment.registered' } })).toBe(
      1,
    );
  });

  it('параллельные оплаты: сумма никогда не превышает долг; одинаковый ключ — одна запись', async () => {
    await addFranchise('F1', { model: 'FIXED', fixedAmount: '100000.00' });
    const a = await accrue('F1');
    const res = await Promise.all(Array.from({ length: 6 }, () => pay('hq', a.id!, '30000.00')));
    const codes = res.map((r) => r.status).sort();
    expect(codes.filter((c) => c === 201)).toHaveLength(3);
    expect(codes.filter((c) => c === 409)).toHaveLength(3);
    const agg = await t.prisma.royaltyPayment.aggregate({ _sum: { amount: true } });
    expect(agg._sum.amount?.toFixed(2)).toBe('90000.00');
    // одинаковый ключ из 6 параллельных запросов
    const k = rk();
    const same = await Promise.all(
      Array.from({ length: 6 }, () => pay('hq', a.id!, '10000.00', k)),
    );
    expect(same.map((r) => r.status).every((s) => s === 201)).toBe(true);
    expect(await t.prisma.royaltyPayment.count()).toBe(4);
    const fin = await ok<RoyaltyDetailView>(get('hq', `/franchise/royalty/accruals/${a.id}`));
    expect(fin).toMatchObject({ paid: '100000.00', debt: '0.00', status: 'PAID' });
  });

  it('сторно оплаты возвращает долг; повторное сторно и сторно сторно запрещены; записи не удаляются', async () => {
    await addFranchise('F1', { model: 'FIXED', fixedAmount: '100000.00' });
    const a = await accrue('F1');
    const paid = await ok<RoyaltyDetailView>(pay('hq', a.id!, '100000.00'), 201);
    const pid = paid.payments[0]!.id;
    expect(
      await status(
        post('hq', `/franchise/royalty/payments/${pid}/reverse`, { reason: '', requestKey: rk() }),
      ),
    ).toBe(400);
    const key = rk();
    const rev = await ok<RoyaltyDetailView>(
      post('hq', `/franchise/royalty/payments/${pid}/reverse`, {
        reason: 'Ошибочная регистрация',
        requestKey: key,
      }),
      201,
    );
    expect(rev).toMatchObject({ paid: '0.00', debt: '100000.00', status: 'ACCRUED' });
    expect(rev.payments.find((p) => p.id === pid)?.reversed).toBe(true);
    // повтор с тем же ключом — идемпотентно; с новым ключом — конфликт
    await ok(
      post('hq', `/franchise/royalty/payments/${pid}/reverse`, {
        reason: 'Ошибочная регистрация',
        requestKey: key,
      }),
      201,
    );
    expect(
      await status(
        post('hq', `/franchise/royalty/payments/${pid}/reverse`, {
          reason: 'Ещё раз',
          requestKey: rk(),
        }),
      ),
    ).toBe(409);
    const reversalId = rev.payments.find((p) => p.reversesId === pid)!.id;
    expect(
      await status(
        post('hq', `/franchise/royalty/payments/${reversalId}/reverse`, {
          reason: 'Сторно сторно',
          requestKey: rk(),
        }),
      ),
    ).toBe(400);
    expect(await t.prisma.royaltyPayment.count()).toBe(2);
    await expect(t.prisma.royaltyPayment.deleteMany()).rejects.toThrow();
  });

  // ------------------------------------------------------------------------------- корректировки

  it('корректировка: причина обязательна, история и итог, снимок не меняется, не ниже оплаченного', async () => {
    await addFranchise('F1', { model: 'FIXED', fixedAmount: '100000.00' });
    const a = await accrue('F1');
    const url = `/franchise/royalty/accruals/${a.id}/adjustments`;
    expect(
      await status(post('hq', url, { amount: '-5000.00', reason: '', requestKey: rk() })),
    ).toBe(400);
    expect(await status(post('hq', url, { amount: '0', reason: 'нуль', requestKey: rk() }))).toBe(
      400,
    );
    const k = rk();
    const adj = await ok<RoyaltyDetailView>(
      post('hq', url, { amount: '-5000.00', reason: 'Скидка по договору', requestKey: k }),
      201,
    );
    expect(adj).toMatchObject({
      accrued: '100000.00',
      adjustments: '-5000.00',
      total: '95000.00',
      adjusted: true,
      debt: '95000.00',
    });
    expect(adj.adjustmentsHistory).toHaveLength(1);
    expect(adj.adjustmentsHistory[0]?.reason).toBe('Скидка по договору');
    // идемпотентность
    await ok(
      post('hq', url, { amount: '-5000.00', reason: 'Скидка по договору', requestKey: k }),
      201,
    );
    expect(await t.prisma.royaltyAdjustment.count()).toBe(1);
    await ok(pay('hq', a.id!, '90000.00'), 201);
    expect(
      await status(
        post('hq', url, { amount: '-6000.00', reason: 'слишком много', requestKey: rk() }),
      ),
    ).toBe(409);
    const up = await ok<RoyaltyDetailView>(
      post('hq', url, { amount: '2000.00', reason: 'Доплата', requestKey: rk() }),
      201,
    );
    expect(up).toMatchObject({ total: '97000.00', debt: '7000.00', status: 'PARTIALLY_PAID' });
    const snapshot = await t.prisma.royaltyAccrual.findUniqueOrThrow({ where: { id: a.id! } });
    expect(snapshot.amount.toFixed(2)).toBe('100000.00');
    expect(await t.prisma.auditLog.count({ where: { action: 'royalty.adjustment.created' } })).toBe(
      2,
    );
    await expect(
      t.prisma.royaltyAdjustment.updateMany({ data: { reason: 'x' } }),
    ).rejects.toThrow();
  });

  it('предпросмотр месяца со снимком показывает расхождение с ним', async () => {
    await addFranchise('F1', { model: 'PERCENT_OF_PAID_MAIN_REVENUE', percent: '10' });
    const main = await charge('F1', 'GROUP', '100000');
    await allocate('F1', main.id, '10000.00', { createdAt: at(M0, 2) });
    const a = await accrue('F1');
    expect(a.accrued).toBe('1000.00');
    await allocate('F1', main.id, '5000.00', { createdAt: at(M0, 20) }); // «опоздавшая» запись в закрытый месяц
    const pv = await ok<RoyaltyPreviewResult>(
      get('hq', `/franchise/royalty/preview?organizationId=${f.orgF1}&month=${M0}`),
    );
    expect(pv.existing).toMatchObject({ id: a.id, accrued: '1000.00', difference: '500.00' });
    expect(
      (await ok<RoyaltyDetailView>(get('hq', `/franchise/royalty/accruals/${a.id}`))).accrued,
    ).toBe('1000.00');
  });

  // ------------------------------------------------------------------------------- доступ

  it('изоляция организаций и серверная проверка прав', async () => {
    await addFranchise('F1', { model: 'FIXED', fixedAmount: '1000.00' });
    await addFranchise('F2', { model: 'FIXED', fixedAmount: '2000.00' });
    const a1 = await accrue('F1');
    const a2 = await accrue('F2');
    await addUser('u1', 'F1', 'branch_manager');
    await addUser('nobody', 'F1', 'coach');
    // франчайзи F1: только своё чтение, пакет без функций (ядро роялти остаётся доступным)
    const list = await ok<{ items: RoyaltyRowView[] }>(get('u1', '/franchise/royalty/accruals'));
    expect(list.items.map((r) => r.id)).toEqual([a1.id]);
    expect(await status(get('u1', `/franchise/royalty/accruals/${a1.id}`))).toBe(200);
    expect(await status(get('u1', `/franchise/royalty/accruals/${a2.id}`))).toBe(404);
    const other = await ok<{ items: RoyaltyRowView[] }>(
      get('u1', `/franchise/royalty/accruals?organizationId=${f.orgF2}`),
    );
    expect(other.items).toEqual([]);
    const sum = await ok<RoyaltySummaryView>(get('u1', '/franchise/royalty/summary'));
    expect(sum).toMatchObject({ accrued: '1000.00', debt: '1000.00', rows: 1 });
    const hqSum = await ok<RoyaltySummaryView>(get('hq', '/franchise/royalty/summary'));
    expect(hqSum).toMatchObject({ accrued: '3000.00', rows: 2 });
    // изменяющие операции — только область «Сеть», даже при наличии разрешения у организации
    expect(await status(pay('u1', a1.id!, '100.00'))).toBe(403);
    expect(await status(pay('u1', a2.id!, '100.00'))).toBe(403);
    expect(
      await status(
        post('u1', `/franchise/royalty/accruals/${a1.id}/adjustments`, {
          amount: '1',
          reason: 'тест',
          requestKey: rk(),
        }),
      ),
    ).toBe(403);
    expect(
      await status(
        post('u1', '/franchise/royalty/accruals/calculate', { organizationId: f.orgF1, month: M0 }),
      ),
    ).toBe(403);
    expect(
      await status(get('u1', `/franchise/royalty/preview?organizationId=${f.orgF1}&month=${M0}`)),
    ).toBe(403);
    // без права royalty.read — 403
    expect(await status(get('nobody', '/franchise/royalty/accruals'))).toBe(403);
    expect(await t.prisma.royaltyPayment.count()).toBe(0);
    // фильтры реестра: статус и просрочка
    await ok(pay('hq', a2.id!, '2000.00'), 201);
    const paid = await ok<{ items: RoyaltyRowView[] }>(
      get('hq', '/franchise/royalty/accruals?status=PAID'),
    );
    expect(paid.items.map((r) => r.id)).toEqual([a2.id]);
    const accrued = await ok<{ items: RoyaltyRowView[] }>(
      get('hq', '/franchise/royalty/accruals?status=ACCRUED'),
    );
    expect(accrued.items.map((r) => r.id)).toEqual([a1.id]);
    const overdue = await ok<{ items: RoyaltyRowView[] }>(
      get('hq', '/franchise/royalty/accruals?overdue=true'),
    );
    expect(overdue.items).toEqual([]); // срок оплаты не задан в версии — просрочки нет
  });

  // ------------------------------------------------------------------------------- пакетный расчёт и формула ТЗ

  it('пакетный расчёт «все франчайзи за закрытый месяц»: результат по каждой организации, повтор идемпотентен, причины пропуска', async () => {
    await addFranchise('F1', { model: 'FIXED', fixedAmount: '100000.00' });
    await addFranchise('F2', { model: 'PERCENT_OF_PAID_MAIN_REVENUE' }); // ставка не задана
    await addFranchise('F3', { model: 'NONE' });
    // организация без назначенного пакета
    f.orgF4 = (
      await t.prisma.organization.create({ data: { name: 'Франчайзи F4', type: 'FRANCHISE' } })
    ).id;
    await addUser('fr1', 'F1', 'branch_manager');
    const all = (
      await post('hq', '/franchise/royalty/accruals/calculate-all', { month: M0 }).expect(200)
    ).body as RoyaltyBatchResult;
    expect(all.totals).toEqual({
      organizations: 4,
      created: 1,
      existing: 0,
      notAccrued: 3,
      errors: 0,
    });
    const row = (k: string) => all.rows.find((r) => r.organizationId === f[`org${k}`])!;
    expect(row('F1')).toMatchObject({ outcome: 'CREATED', reason: null });
    expect(row('F2')).toMatchObject({ outcome: 'NOT_ACCRUED', reason: 'RATES_MISSING' });
    expect(row('F3')).toMatchObject({ outcome: 'NOT_ACCRUED', reason: 'MODEL_NONE' });
    expect(row('F4')).toMatchObject({ outcome: 'NOT_ACCRUED', reason: 'NO_PACKAGE' });

    const again = (
      await post('hq', '/franchise/royalty/accruals/calculate-all', { month: M0 }).expect(200)
    ).body as RoyaltyBatchResult;
    expect(again.totals).toMatchObject({ created: 0, existing: 1, notAccrued: 3 });
    expect(again.rows.find((r) => r.outcome === 'EXISTS')?.accrualId).toBe(row('F1').accrualId);
    expect(await t.prisma.royaltyAccrual.count()).toBe(1);
    expect(await t.prisma.auditLog.count({ where: { action: 'royalty.accrual.calculated' } })).toBe(
      1,
    );

    // параллельный запуск также не создаёт дублей
    await Promise.all([
      post('hq', '/franchise/royalty/accruals/calculate-all', { month: M1 }),
      post('hq', '/franchise/royalty/accruals/calculate-all', { month: M1 }),
    ]);
    expect(await t.prisma.royaltyAccrual.count()).toBe(2);

    // незакрытый месяц — по каждой организации причина MONTH_NOT_CLOSED
    const open = (
      await post('hq', '/franchise/royalty/accruals/calculate-all', { month: M }).expect(200)
    ).body as RoyaltyBatchResult;
    expect(open.totals.created).toBe(0);
    expect(open.rows.filter((r) => r.reason === 'MONTH_NOT_CLOSED').length).toBeGreaterThan(0);

    expect(
      await status(post('fr1', '/franchise/royalty/accruals/calculate-all', { month: M0 })),
    ).toBe(403);
    expect(
      await status(
        post('hq', '/franchise/royalty/accruals/calculate-all', { month: '2026-11-15' }),
      ),
    ).toBe(400);
  });

  it('формула ТЗ: считаются оплаченные суммы, не начисления; отзыв+повторное распределение и возврат не дают двойного учёта', async () => {
    await addFranchise('F1', {
      model: 'PERCENT_OF_PAID_MAIN_REVENUE',
      percent: '10.0000',
    });
    const c1 = await charge('F1', 'GROUP', '20000.00');
    const c2 = await charge('F1', 'GROUP', '8000.00');
    await charge('F1', 'GROUP', '30000.00'); // неоплаченное начисление не входит
    const a1 = await allocate('F1', c1.id, '20000.00', { createdAt: at(M0, 5) });
    // 5000 перераспределено: отзыв из c1 и зачёт того же остатка в c2 — нетто 0
    await t.prisma.paymentAllocation.update({
      where: { id: a1.id },
      data: {
        revokedAt: at(M0, 10),
        revokeReason: 'перераспределение',
        revokeOperationId: crypto.randomUUID(),
      },
    });
    await allocate('F1', c1.id, '15000.00', { createdAt: at(M0, 10), paymentId: a1.paymentId! });
    await allocate('F1', c2.id, '5000.00', { source: 'BALANCE', createdAt: at(M0, 10) });
    // выполненный возврат возможен только из нераспределённого остатка: эти деньги в базу не входили
    // и повторно из неё не вычитаются
    const spare = await t.prisma.payment.create({
      data: {
        organizationId: f.orgF1!,
        branchId: f.brF1!,
        childId: f.childF1!,
        methodId: f.methodF1!,
        amount: '3000.00',
        paidOn: new Date(`${M0.slice(0, 8)}11T00:00:00Z`),
      },
    });
    await t.prisma.refund.create({
      data: {
        organizationId: f.orgF1!,
        branchId: f.brF1!,
        childId: f.childF1!,
        amount: '3000.00',
        basis: 'OTHER',
        reason: 'тест',
        status: 'DONE',
        sourcePaymentId: spare.id,
        completedAt: at(M0, 12),
      },
    });
    const a = await accrue('F1');
    expect(a.baseAmount).toBe('20000.00');
    expect(a.percentPart).toBe('2000.00');
    expect(a.accrued).toBe('2000.00');
  });
});
