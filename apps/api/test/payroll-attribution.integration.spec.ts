import {
  PERMISSIONS,
  type AttributionCoachReport,
  type AttributionListResponse,
  type AttributionReconciliation,
} from '@izumrud/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { countLessons, monthEnd } from '../src/modules/finance/domain/billing.js';
import { backfillGroupCoachHistory } from '../src/modules/payroll/group-coach-backfill.js';
import { AuditService } from '../src/modules/audit/audit.service.js';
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
 * Атрибуция оплат тренеру (ТЗ 2.3.10, B6) на реальной PostgreSQL (*_test). Данные синтетические.
 * Финансовые записи готовятся напрямую в тестовой БД (журнальные таблицы), группы/тренеры — через API.
 */
const P = PERMISSIONS;
const MONTH = new Date().toISOString().slice(0, 7);
const M01 = `${MONTH}-01`;
const M15 = `${MONTH}-15`;
const M16 = `${MONTH}-16`;
const MEND = monthEnd(M01);
const WD = [1, 3, 5];
const base = '/api/v1/payroll/attribution';

describe('Атрибуция оплат тренеру (integration)', () => {
  let t: TestApp;
  const tokens: Record<string, string> = {};
  const f: Record<string, string> = {};
  let seq = 0;
  const http = () => request(t.app.getHttpServer());
  const get = (who: string, url: string) =>
    http().get(url).set('Authorization', `Bearer ${tokens[who]}`);
  async function ok<T>(p: PromiseLike<request.Response>, status = 200): Promise<T> {
    const res = await p;
    if (res.status !== status)
      throw new Error(`expected ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body as T;
  }
  const status = async (p: PromiseLike<request.Response>) => (await p).status;

  async function mkChild(organizationId: string, last: string) {
    return t.prisma.child.create({
      data: {
        organizationId,
        lastName: last,
        firstName: 'Тест',
        searchName: `${last} тест`.toLowerCase(),
        birthDate: new Date('2018-05-05T00:00:00Z'),
        status: 'ACTIVE',
      },
    });
  }

  async function mkCharge(p: {
    org: string;
    branch: string;
    last: string;
    amount: string;
    category?: 'GROUP' | 'INDIVIDUAL' | 'VOUCHER';
    groupId?: string | null;
    conditionCoach?: string | null;
    serviceCoach?: string | null;
    funding?: string;
    calc?: object;
  }) {
    const child = await mkChild(p.org, p.last);
    const category = p.category ?? 'GROUP';
    const service = await t.prisma.childService.create({
      data: {
        organizationId: p.org,
        childId: child.id,
        branchId: p.branch,
        groupId: p.groupId ?? null,
        coachId: p.serviceCoach ?? null,
        tariffId: f.tariff!,
        category,
        startDate: new Date(`${M01}T00:00:00Z`),
      },
    });
    const condition = await t.prisma.childServiceCondition.create({
      data: {
        serviceId: service.id,
        version: 1,
        kind: 'CREATED',
        validFrom: new Date(`${M01}T00:00:00Z`),
        branchId: p.branch,
        groupId: p.groupId ?? null,
        coachId: p.conditionCoach ?? null,
        tariffId: f.tariff!,
        priceVersionId: f.pv!,
        tariffSnapshot: {},
        durationMonths: 1,
        basePrice: p.amount,
        finalPrice: p.amount,
        parentAmount: p.amount,
      },
    });
    const charge = await t.prisma.charge.create({
      data: {
        organizationId: p.org,
        branchId: p.branch,
        childId: child.id,
        serviceId: service.id,
        conditionId: condition.id,
        tariffId: f.tariff!,
        priceVersionId: f.pv!,
        category,
        kind: 'MONTHLY',
        period: new Date(`${M01}T00:00:00Z`),
        accrualDate: new Date(`${M01}T00:00:00Z`),
        amount: p.amount,
        voucherFundingAmount: p.funding ?? '0',
        calculation: p.calc ?? {
          mode: 'FULL',
          from: M01,
          to: MEND,
          weekdays: WD,
          segments: undefined,
        },
        sourceKey: `test:${++seq}`,
      },
    });
    return { child, service, condition, charge };
  }

  async function pay(
    org: string,
    branch: string,
    childId: string,
    chargeId: string,
    amount: string,
    extra: { source?: 'PAYMENT' | 'BALANCE'; revokedAt?: Date } = {},
  ) {
    const source = extra.source ?? 'PAYMENT';
    const payment =
      source === 'PAYMENT'
        ? await t.prisma.payment.create({
            data: {
              organizationId: org,
              branchId: branch,
              childId,
              methodId: f.method!,
              amount,
              paidOn: new Date(`${M01}T00:00:00Z`),
            },
          })
        : null;
    return t.prisma.paymentAllocation.create({
      data: {
        organizationId: org,
        childId,
        chargeId,
        paymentId: payment?.id ?? null,
        source,
        amount,
        operationId: crypto.randomUUID(),
        ...(extra.revokedAt
          ? {
              revokedAt: extra.revokedAt,
              revokeReason: 'тест',
              revokeOperationId: crypto.randomUUID(),
            }
          : {}),
      },
    });
  }

  /** История тренеров группы с фиксированной датой смены (триггер неизменяемости — только в тестовой БД). */
  async function setHistory(groupId: string, org: string, rows: [string, string, string | null][]) {
    await t.prisma.$executeRawUnsafe(
      'ALTER TABLE group_coach_assignments DISABLE TRIGGER group_coach_assignments_guard_trg',
    );
    try {
      await t.prisma.groupCoachAssignment.deleteMany({ where: { groupId } });
      for (const [coachId, from, to] of rows)
        await t.prisma.groupCoachAssignment.create({
          data: {
            organizationId: org,
            groupId,
            coachId,
            validFrom: new Date(`${from}T00:00:00Z`),
            validTo: to ? new Date(`${to}T00:00:00Z`) : null,
            source: 'CHANGED',
          },
        });
    } finally {
      await t.prisma.$executeRawUnsafe(
        'ALTER TABLE group_coach_assignments ENABLE TRIGGER group_coach_assignments_guard_trg',
      );
    }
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
      administrator: [P.PAYROLL_ATTRIBUTION_READ],
      branch_manager: [P.PAYROLL_ATTRIBUTION_READ],
      coach: [P.PAYROLL_ATTRIBUTION_READ_OWN],
    });
    const orgA = await t.prisma.organization.create({ data: { name: 'Сеть A', type: 'OWN' } });
    const orgB = await createFranchiseOrganization(t.prisma, {
      data: { name: 'Франчайзи B', type: 'FRANCHISE' },
    });
    const mk = (organizationId: string, name: string) =>
      t.prisma.branch.create({
        data: { organizationId, name, city: 'Алматы', timeZone: 'Asia/Almaty' },
      });
    const a1 = await mk(orgA.id, 'Центральный');
    const a2 = await mk(orgA.id, 'Второй');
    const b1 = await mk(orgB.id, 'Франчайзи');
    const hall = await t.prisma.hall.create({
      data: { organizationId: orgA.id, branchId: a1.id, name: 'Большой' },
    });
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
        'mgrB',
        {
          email: 'mgrb@test.local',
          role: 'branch_manager',
          scopeType: 'ORGANIZATION',
          organizationId: orgB.id,
        },
      ],
      [
        'coachOld',
        {
          email: 'old@test.local',
          role: 'coach',
          scopeType: 'BRANCH',
          organizationId: orgA.id,
          branchId: a1.id,
        },
      ],
      [
        'coachNew',
        {
          email: 'new@test.local',
          role: 'coach',
          scopeType: 'BRANCH',
          organizationId: orgA.id,
          branchId: a1.id,
        },
      ],
      ['nobody', { email: 'nobody@test.local' }],
    ];
    const uid: Record<string, string> = {};
    for (const [k, params] of users) {
      uid[k] = (await createUser(t.prisma, params)).id;
      tokens[k] = (await login(t.app, params.email)).accessToken;
    }
    const post = <T>(url: string, body: object) =>
      ok<T>(http().post(url).set('Authorization', `Bearer ${tokens.admin}`).send(body), 201);
    const direction = await post<{ id: string }>('/api/v1/directions', { name: 'Гимнастика' });
    const coach = (name: string, branchId: string, userId?: string) =>
      post<{ id: string }>('/api/v1/coaches', {
        fullName: name,
        branchIds: [branchId],
        ...(userId ? { userId } : {}),
      });
    const cOld = await coach('Тренер Старый', a1.id);
    const cNew = await coach('Тренер Новый', a1.id);
    const cOther = await coach('Тренер Второй', a2.id);
    const cB = await coach('Тренер B', b1.id);
    await t.prisma.coach.update({ where: { id: cOld.id }, data: { userId: uid.coachOld! } });
    await t.prisma.coach.update({ where: { id: cNew.id }, data: { userId: uid.coachNew! } });
    const g = await post<{ id: string }>('/api/v1/groups', {
      name: 'Начинающие',
      directionId: direction.id,
      level: 'BEGINNER',
      branchId: a1.id,
      hallId: hall.id,
      coachId: cOld.id,
      slots: [1, 3, 5].map((d) => ({ dayOfWeek: d, startTime: '16:00', endTime: '17:30' })),
    });
    const tariff = await t.prisma.tariff.create({
      data: { name: 'Групповой (тест)', category: 'GROUP' },
    });
    const pv = await t.prisma.tariffPriceVersion.create({
      data: {
        tariffId: tariff.id,
        amount: '30000',
        effectiveFrom: new Date('2026-01-01T00:00:00Z'),
        scope: 'NETWORK',
      },
    });
    const method = await t.prisma.paymentMethod.create({
      data: { organizationId: orgA.id, name: 'Наличные' },
    });
    const methodB = await t.prisma.paymentMethod.create({
      data: { organizationId: orgB.id, name: 'Наличные B' },
    });
    Object.assign(f, {
      orgA: orgA.id,
      orgB: orgB.id,
      a1: a1.id,
      a2: a2.id,
      b1: b1.id,
      cOld: cOld.id,
      cNew: cNew.id,
      cOther: cOther.id,
      cB: cB.id,
      group: g.id,
      tariff: tariff.id,
      pv: pv.id,
      method: method.id,
      methodB: methodB.id,
    });
  });

  // ----------------------------------------------------------------- M6: история тренеров
  describe('история тренеров группы (M6)', () => {
    it('создание группы и смена тренера пишут историю в той же транзакции', async () => {
      const rows = await t.prisma.groupCoachAssignment.findMany({ where: { groupId: f.group! } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ coachId: f.cOld, source: 'CREATED', validTo: null });
      // Смена в тот же день: интервал нулевой длины не создаётся.
      await ok(
        http()
          .patch(`/api/v1/groups/${f.group}`)
          .set('Authorization', `Bearer ${tokens.admin}`)
          .send({ coachId: f.cNew }),
      );
      const same = await t.prisma.groupCoachAssignment.findMany({ where: { groupId: f.group! } });
      expect(same).toHaveLength(1);
      expect(same[0]).toMatchObject({ coachId: f.cNew, source: 'CHANGED' });
      // Интервал начался раньше: закрывается вчера, новый открывается сегодня.
      await setHistory(f.group!, f.orgA!, [[f.cNew!, '2026-01-01', null]]);
      await ok(
        http()
          .patch(`/api/v1/groups/${f.group}`)
          .set('Authorization', `Bearer ${tokens.admin}`)
          .send({ coachId: f.cOld }),
      );
      const hist = await t.prisma.groupCoachAssignment.findMany({
        where: { groupId: f.group! },
        orderBy: { validFrom: 'asc' },
      });
      expect(hist.map((h) => [h.coachId, h.validTo === null])).toEqual([
        [f.cNew, false],
        [f.cOld, true],
      ]);
      const today = new Date().toISOString().slice(0, 10);
      expect(hist[1]!.validFrom.toISOString().slice(0, 10)).toBe(today);
      expect(hist[0]!.validTo!.getTime()).toBe(hist[1]!.validFrom.getTime() - 86_400_000);
    });

    it('БД: пересечение интервалов, второй открытый интервал и DELETE запрещены', async () => {
      const dup = t.prisma.groupCoachAssignment.create({
        data: {
          organizationId: f.orgA!,
          groupId: f.group!,
          coachId: f.cNew!,
          validFrom: new Date('2020-01-01T00:00:00Z'),
          validTo: new Date('2099-01-01T00:00:00Z'),
          source: 'CHANGED',
        },
      });
      await expect(dup).rejects.toThrow();
      await expect(
        t.prisma.groupCoachAssignment.deleteMany({ where: { groupId: f.group! } }),
      ).rejects.toThrow();
    });

    it('backfill: dry-run ничего не пишет, apply идемпотентен, группа без истории получает интервал', async () => {
      await t.prisma.$executeRawUnsafe(
        'ALTER TABLE group_coach_assignments DISABLE TRIGGER group_coach_assignments_guard_trg',
      );
      await t.prisma.$executeRawUnsafe('DELETE FROM group_coach_assignments');
      await t.prisma.$executeRawUnsafe(
        'ALTER TABLE group_coach_assignments ENABLE TRIGGER group_coach_assignments_guard_trg',
      );
      const audit = new AuditService(t.prisma);
      const dry = await backfillGroupCoachHistory(t.prisma, audit, { apply: false });
      expect(dry).toMatchObject({ groups: 1, created: 1, skipped: 0 });
      expect(await t.prisma.groupCoachAssignment.count()).toBe(0);
      const run = await backfillGroupCoachHistory(t.prisma, audit, { apply: true });
      expect(run.created).toBe(1);
      const rows = await t.prisma.groupCoachAssignment.findMany();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        coachId: f.cOld,
        source: 'BACKFILL_CURRENT',
        uncertain: false,
      });
      const again = await backfillGroupCoachHistory(t.prisma, audit, { apply: true });
      expect(again).toMatchObject({ created: 0, skipped: 1 });
      expect(await t.prisma.groupCoachAssignment.count()).toBe(1);
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'payroll.group_coach_history_backfilled' },
        }),
      ).toBe(1);
    });
  });

  // ------------------------------------------------------------ атрибуция и доступ
  describe('отчёты', () => {
    const w1 = countLessons(M01, M15, WD);
    const w2 = countLessons(M16, MEND, WD);
    let ch1: Awaited<ReturnType<typeof mkCharge>>;
    let ch2: Awaited<ReturnType<typeof mkCharge>>;

    beforeEach(async () => {
      // Смена тренера группы 16-го: до — cOld, с 16-го — cNew; снимок условий — устаревший cOld.
      await setHistory(f.group!, f.orgA!, [
        [f.cOld!, '2026-01-01', M15],
        [f.cNew!, M16, null],
      ]);
      // Ребёнок 1: групповая услуга 30000, оплачено 12000 (частично).
      ch1 = await mkCharge({
        org: f.orgA!,
        branch: f.a1!,
        last: 'Первова',
        amount: '30000',
        groupId: f.group!,
        conditionCoach: f.cOld!,
      });
      await pay(f.orgA!, f.a1!, ch1.child.id, ch1.charge.id, '12000');
      // Ребёнок 2: индивидуальная 20000 у cNew: отозванное распределение, зачёт остатка 3000.
      ch2 = await mkCharge({
        org: f.orgA!,
        branch: f.a1!,
        last: 'Второва',
        amount: '20000',
        category: 'INDIVIDUAL',
        conditionCoach: f.cNew!,
        serviceCoach: f.cNew!,
      });
      await pay(f.orgA!, f.a1!, ch2.child.id, ch2.charge.id, '5000', {
        revokedAt: new Date('2020-01-01T00:00:00Z'),
      });
      await pay(f.orgA!, f.a1!, ch2.child.id, ch2.charge.id, '3000', { source: 'BALANCE' });
      // Ваучер: родитель 5000 оплачен, финансирование 15000 в базу не входит.
      const v = await mkCharge({
        org: f.orgA!,
        branch: f.a1!,
        last: 'Ваучерова',
        amount: '5000',
        funding: '15000',
        category: 'VOUCHER',
        conditionCoach: f.cNew!,
        serviceCoach: f.cNew!,
      });
      await pay(f.orgA!, f.a1!, v.child.id, v.charge.id, '5000');
      // Другая организация: свой тренер, полностью оплачено.
      const other = await mkCharge({
        org: f.orgB!,
        branch: f.b1!,
        last: 'Чужова',
        amount: '10000',
        category: 'INDIVIDUAL',
        conditionCoach: f.cB!,
        serviceCoach: f.cB!,
      });
      await pay(f.orgB!, f.b1!, other.child.id, other.charge.id, '10000');
    });

    it('смена тренера группы в месяце: ожидаемо/факт делятся по занятиям, устаревший снимок условий не используется', async () => {
      const old = await ok<AttributionCoachReport>(
        get('admin', `${base}/coaches/${f.cOld}?month=${MONTH}`),
      );
      const neu = await ok<AttributionCoachReport>(
        get('admin', `${base}/coaches/${f.cNew}?month=${MONTH}`),
      );
      const cents = (s: string) => Math.round(Number(s) * 100);
      expect(cents(old.summary.expected) + cents(neu.summary.expected)).toBe(5500000);
      // cNew: доля группового начисления + индивидуальное 20000 + ваучерное 5000.
      const expOld = Math.round((3000000 * w1) / (w1 + w2));
      expect(Math.abs(cents(old.summary.expected) - expOld)).toBeLessThanOrEqual(1);
      expect(cents(old.summary.actual)).toBe(Math.round((1200000 * w1) / (w1 + w2)) || 0);
      expect(old.summary.actual).not.toBe('0.00');
      // cNew факт: доля 12000 + 3000 (BALANCE) + 5000 (ваучер, только доплата родителя).
      expect(cents(neu.summary.actual) + cents(old.summary.actual)).toBe(1200000 + 300000 + 500000);
      expect(neu.summary.actualFromBalance).toBe('3000.00');
      expect(neu.summary.difference).toBe(
        ((cents(neu.summary.expected) - cents(neu.summary.actual)) / 100).toFixed(2),
      );
      // Расшифровка: неоплатившие дети; отозванное распределение не считается оплатой.
      const second = neu.children.find((c) => c.childId === ch2.child.id)!;
      expect(second).toMatchObject({ charged: '20000.00', paid: '3000.00', debt: '17000.00' });
      expect(neu.children.every((c) => c.debt !== '0.00')).toBe(true);
      expect(neu.children.find((c) => c.childName.startsWith('Ваучерова'))).toBeUndefined();
      expect(old.children.map((c) => c.childId)).toEqual([ch1.child.id]);
    });

    it('cutoff в прошлом: оплаты, поступившие позже, не входят', async () => {
      const r = await ok<AttributionCoachReport>(
        get('admin', `${base}/coaches/${f.cOld}?month=${MONTH}&cutoff=2020-01-01T00:00:00Z`),
      );
      expect(r.summary.actual).toBe('0.00');
    });

    it('сверка: сумма распределений = атрибутировано; неатрибутируемое и исключённое перечислено', async () => {
      const orphan = await mkCharge({
        org: f.orgA!,
        branch: f.a1!,
        last: 'Безтренерова',
        amount: '1000',
        category: 'INDIVIDUAL',
      });
      await pay(f.orgA!, f.a1!, orphan.child.id, orphan.charge.id, '700');
      const rec = await ok<AttributionReconciliation>(
        get('admin', `${base}/reconciliation?month=${MONTH}&organizationId=${f.orgA}`),
      );
      expect(rec.allocationsDelta).toBe('0.00');
      expect(rec.allocationsTotal).toBe('20700.00');
      expect(rec.attributed).toBe('20000.00');
      expect(rec.unattributable).toBe('700.00');
      expect(rec.unattributedItems).toHaveLength(1);
      expect(rec.unattributedItems[0]).toMatchObject({ reason: 'NO_COACH', amount: '700.00' });
      expect(rec.attributedFromBalance).toBe('3000.00');
      expect(rec.uncertainHistoryGroupIds).toEqual([]);
    });

    it('возврат (из нераспределённого остатка) атрибуцию не меняет, показывается справочно', async () => {
      const before = await ok<AttributionListResponse>(
        get('admin', `${base}?month=${MONTH}&organizationId=${f.orgA}`),
      );
      // Переплата 1000 лежит на лицевом счёте нераспределённой: только из неё возможен возврат.
      const pm = await t.prisma.payment.create({
        data: {
          organizationId: f.orgA!,
          branchId: f.a1!,
          childId: ch1.child.id,
          methodId: f.method!,
          amount: '1000',
          paidOn: new Date(`${M01}T00:00:00Z`),
        },
      });
      await t.prisma.refund.create({
        data: {
          organizationId: f.orgA!,
          branchId: f.a1!,
          childId: ch1.child.id,
          amount: '1000',
          basis: 'OTHER',
          reason: 'тест',
          status: 'DONE',
          completedAt: new Date(),
          sourcePaymentId: pm.id,
        },
      });
      const after = await ok<AttributionListResponse>(
        get('admin', `${base}?month=${MONTH}&organizationId=${f.orgA}`),
      );
      expect(after.coaches).toEqual(before.coaches);
      const rec = await ok<AttributionReconciliation>(
        get('admin', `${base}/reconciliation?month=${MONTH}&organizationId=${f.orgA}`),
      );
      expect(rec.refundsDoneInfo).toBe('1000.00');
    });

    it('доступ: тренер видит только себя; чужой id и «чужая» организация → 404; без права → 403', async () => {
      const me = await ok<AttributionCoachReport>(get('coachOld', `${base}/me?month=${MONTH}`));
      expect(me.summary.coachId).toBe(f.cOld);
      const own = await ok<AttributionCoachReport>(
        get('coachOld', `${base}/coaches/${f.cOld}?month=${MONTH}`),
      );
      expect(own.summary.expected).toBe(me.summary.expected);
      expect(await status(get('coachOld', `${base}/coaches/${f.cNew}?month=${MONTH}`))).toBe(404);
      expect(await status(get('coachOld', `${base}/coaches/${f.cB}?month=${MONTH}`))).toBe(404);
      expect(
        await status(get('coachOld', `${base}/coaches/00000000-0000-4000-8000-000000000000`)),
      ).toBe(404);
      expect(await status(get('coachOld', `${base}?month=${MONTH}`))).toBe(403);
      expect(await status(get('coachOld', `${base}/reconciliation?month=${MONTH}`))).toBe(403);
      expect(await status(get('nobody', `${base}/me?month=${MONTH}`))).toBe(403);
      expect(await status(get('nobody', `${base}?month=${MONTH}`))).toBe(403);
      expect(await status(http().get(`${base}?month=${MONTH}`))).toBe(401);
    });

    it('доступ: администратор филиала — только свой филиал/организация; чужая организация → 404', async () => {
      const list = await ok<AttributionListResponse>(get('adm', `${base}?month=${MONTH}`));
      expect(list.coaches.map((c) => c.coachId).sort()).toEqual([f.cOld, f.cNew].sort());
      expect(await status(get('adm', `${base}/coaches/${f.cNew}?month=${MONTH}`))).toBe(200);
      expect(await status(get('adm', `${base}/coaches/${f.cOther}?month=${MONTH}`))).toBe(404);
      expect(await status(get('adm', `${base}/coaches/${f.cB}?month=${MONTH}`))).toBe(404);
      expect(await status(get('adm', `${base}?month=${MONTH}&organizationId=${f.orgB}`))).toBe(404);
      expect(await status(get('adm', `${base}?month=${MONTH}&branchId=${f.a2}`))).toBe(404);
      expect((await get('adm', `${base}/reconciliation?month=${MONTH}`)).status).toBe(200);
      // Руководитель другой организации не видит данных организации A.
      expect(await status(get('mgrB', `${base}/coaches/${f.cOld}?month=${MONTH}`))).toBe(404);
      const b = await ok<AttributionListResponse>(get('mgrB', `${base}?month=${MONTH}`));
      expect(b.coaches.map((c) => c.coachId)).toEqual([f.cB]);
    });

    it('валидация: неверный месяц/cutoff → 400; чтение не создаёт записей', async () => {
      expect(await status(get('admin', `${base}?month=2027-13`))).toBe(400);
      expect(await status(get('admin', `${base}?month=${MONTH}&cutoff=вчера`))).toBe(400);
      expect(await status(get('admin', `${base}/coaches/not-a-uuid`))).toBe(400);
      const counts = async () => [
        await t.prisma.paymentAllocation.count(),
        await t.prisma.payment.count(),
        await t.prisma.auditLog.count(),
        await t.prisma.groupCoachAssignment.count(),
      ];
      const before = await counts();
      await get('admin', `${base}?month=${MONTH}&organizationId=${f.orgA}`);
      await get('admin', `${base}/reconciliation?month=${MONTH}&organizationId=${f.orgA}`);
      expect(await counts()).toEqual(before);
    });
  });
});
