import {
  PERMISSIONS,
  type CoachRateView,
  type EffectiveRateView,
  type MotivationPreview,
  type MotivationTemplateView,
  type PayTermView,
  type PayrollItemTypeView,
  type TaxRuleView,
} from '@izumrud/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createTestApp,
  createUser,
  login,
  resetDatabase,
  seedCatalog,
  type TestApp,
  createFranchiseOrganization,
} from './support/test-app.js';

/** Настройки зарплаты (ТЗ 2.3.10–2.3.15, B5): реальная PostgreSQL *_test. Значения — тестовые. */
const P = PERMISSIONS;

describe('Настройки зарплаты (integration)', () => {
  let t: TestApp;
  const tokens: Record<string, string> = {};
  const ids: Record<string, string> = {};
  let orgA: string;
  let orgB: string;
  let branchA1: string;
  let empA: string;
  let empA2: string;
  let empB: string;
  let positionA: string;
  const http = () => request(t.app.getHttpServer());
  const as = (who: string) => ({
    get: (url: string) => http().get(url).set('Authorization', `Bearer ${tokens[who]}`),
    post: (url: string) => http().post(url).set('Authorization', `Bearer ${tokens[who]}`),
    patch: (url: string) => http().patch(url).set('Authorization', `Bearer ${tokens[who]}`),
    put: (url: string) => http().put(url).set('Authorization', `Bearer ${tokens[who]}`),
  });
  const r = (path: string) => `/api/v1/payroll/${path}`;

  async function ok<T>(promise: PromiseLike<request.Response>, status = 200): Promise<T> {
    const res = await promise;
    if (res.status !== status)
      throw new Error(`expected ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body as T;
  }
  const status = async (promise: PromiseLike<request.Response>) => (await promise).status;

  const kpiFull = [
    { kpi: 'RETENTION', enabled: true, plan: '95', weightPercent: '30', fund: '50000' },
    { kpi: 'RENEWAL', enabled: true, plan: '80', weightPercent: '30', fund: '50000' },
    { kpi: 'TIMELY_PAYMENT', enabled: true, plan: '100', weightPercent: '40', fund: '50000' },
  ];

  const mkTemplate = (name = 'Администратор (тест)', extra: object = {}) =>
    as('admin')
      .post(r('motivation-templates'))
      .send({
        organizationId: orgA,
        name,
        validFrom: '2027-01',
        baseSalary: '150000',
        kpi: kpiFull,
        ...extra,
      });

  const mkEmployee = (organizationId: string, last: string) =>
    t.prisma.employee
      .create({
        data: {
          organizationId,
          lastName: last,
          firstName: 'Тест',
          searchName: `${last} тест`.toLowerCase(),
          hiredOn: new Date('2026-01-01T00:00:00Z'),
        },
      })
      .then((e) => e.id);

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await resetDatabase(t.prisma);
    await seedCatalog(t.prisma, {
      branch_manager: [P.PAYROLL_SETTINGS_READ, P.PAYROLL_SETTINGS_MANAGE],
      administrator: [P.PAYROLL_SETTINGS_READ],
    });
    orgA = (await t.prisma.organization.create({ data: { name: 'Школа A', type: 'OWN' } })).id;
    orgB = (
      await createFranchiseOrganization(t.prisma, {
        data: { name: 'Франчайзи B', type: 'FRANCHISE' },
      })
    ).id;
    branchA1 = (
      await t.prisma.branch.create({
        data: {
          organizationId: orgA,
          name: 'Центральный',
          city: 'Алматы',
          address: 'ул. Тестовая, 1',
        },
      })
    ).id;
    const users: [string, Parameters<typeof createUser>[1]][] = [
      ['admin', { email: 'admin@test.local', role: 'system_admin' }],
      [
        'manager',
        {
          email: 'manager@test.local',
          role: 'branch_manager',
          scopeType: 'ORGANIZATION',
          organizationId: orgA,
        },
      ],
      [
        'managerB',
        {
          email: 'managerb@test.local',
          role: 'branch_manager',
          scopeType: 'ORGANIZATION',
          organizationId: orgB,
        },
      ],
      [
        'branchManager',
        {
          email: 'bm@test.local',
          role: 'branch_manager',
          scopeType: 'BRANCH',
          organizationId: orgA,
          branchId: branchA1,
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
      [
        'nobody',
        {
          email: 'nobody@test.local',
          role: 'coach',
          scopeType: 'BRANCH',
          organizationId: orgA,
          branchId: branchA1,
        },
      ],
    ];
    for (const [key, params] of users) {
      ids[key] = (await createUser(t.prisma, params)).id;
      tokens[key] = (await login(t.app, params.email)).accessToken;
    }
    positionA = (
      await t.prisma.position.create({ data: { organizationId: orgA, name: 'Тренер (тест)' } })
    ).id;
    empA = await mkEmployee(orgA, 'Первов');
    empA2 = await mkEmployee(orgA, 'Второв');
    empB = await mkEmployee(orgB, 'Чужов');
    await t.prisma.employeeAssignment.create({
      data: {
        organizationId: orgA,
        employeeId: empA,
        branchId: branchA1,
        positionId: positionA,
        validFrom: new Date('2026-01-01T00:00:00Z'),
      },
    });
  });

  // ------------------------------------------------------------- условия оплаты

  describe('условия оплаты (2.3.12)', () => {
    const fixed = (extra: object = {}) => ({
      payType: 'FIXED',
      baseSalary: '200000',
      validFrom: '2027-01',
      ...extra,
    });

    it('создаёт версию, закрывает предыдущую; версии только вперёд', async () => {
      const v1 = await ok<PayTermView>(
        as('manager')
          .post(r(`pay-terms/${empA}`))
          .send(fixed()),
        201,
      );
      expect(v1).toMatchObject({
        payType: 'FIXED',
        baseSalary: '200000.00',
        validFrom: '2027-01-01',
        validTo: null,
      });
      const v2 = await ok<PayTermView>(
        as('manager')
          .post(r(`pay-terms/${empA}`))
          .send(fixed({ baseSalary: '250000.50', validFrom: '2027-03' })),
        201,
      );
      expect(v2.baseSalary).toBe('250000.50');
      const history = await ok<PayTermView[]>(as('manager').get(r(`pay-terms/${empA}`)));
      expect(history.map((h) => [h.validFrom, h.validTo])).toEqual([
        ['2027-03-01', null],
        ['2027-01-01', '2027-02-28'],
      ]);
      // не вставляется «в середину» и не дублирует месяц
      expect(
        await status(
          as('manager')
            .post(r(`pay-terms/${empA}`))
            .send(fixed({ validFrom: '2027-02' })),
        ),
      ).toBe(409);
      expect(
        await status(
          as('manager')
            .post(r(`pay-terms/${empA}`))
            .send(fixed({ validFrom: '2027-03' })),
        ),
      ).toBe(409);
    });

    it('валидация: оклад обязателен, суммы только строкой, месяц ГГГГ-ММ, мотивация только для KPI', async () => {
      const post = (body: object) =>
        as('manager')
          .post(r(`pay-terms/${empA}`))
          .send(body);
      expect(await status(post({ payType: 'FIXED', validFrom: '2027-01' }))).toBe(400);
      expect(await status(post(fixed({ baseSalary: 200000 })))).toBe(400); // number — не допускается
      expect(await status(post(fixed({ baseSalary: '10.123' })))).toBe(400);
      expect(await status(post(fixed({ baseSalary: '-5' })))).toBe(400);
      expect(await status(post(fixed({ validFrom: '2027-01-15' })))).toBe(400);
      expect(await status(post(fixed({ percentBonusRate: '5' })))).toBe(400);
      expect(await status(post({ payType: 'PIECE_KPI', validFrom: '2027-01' }))).toBe(400); // нет шаблона
      expect(await status(post({ payType: 'PERCENT_OF_PAYMENTS', validFrom: '2027-01' }))).toBe(
        201,
      ); // оклад необязателен
    });

    it('«оклад к вычету»: хранится по режиму, без формулы налога', async () => {
      const post = (body: object) =>
        as('manager')
          .post(r(`pay-terms/${empA}`))
          .send(body);
      expect(await status(post(fixed({ salaryForTaxMode: 'FIXED' })))).toBe(400);
      expect(
        await status(post(fixed({ salaryForTaxMode: 'PERCENT', salaryForTaxValue: '100.5' }))),
      ).toBe(400);
      expect(await status(post(fixed({ salaryForTaxMode: 'NONE', salaryForTaxValue: '1' })))).toBe(
        400,
      );
      const v = await ok<PayTermView>(
        post(fixed({ salaryForTaxMode: 'FIXED', salaryForTaxValue: '100000' })),
        201,
      );
      expect(v).toMatchObject({ salaryForTaxMode: 'FIXED', salaryForTaxValue: '100000.00' });
    });

    it('PIECE_KPI: шаблон из своей организации; веса с переопределениями = 100 %', async () => {
      const tpl = await ok<MotivationTemplateView>(mkTemplate(), 201);
      const post = (body: object) =>
        as('manager')
          .post(r(`pay-terms/${empA}`))
          .send({
            payType: 'PIECE_KPI',
            validFrom: '2027-02',
            motivationTemplateId: tpl.id,
            ...body,
          });
      // отключаем один KPI из трёх включённых — сумма весов 70 ≠ 100
      expect(await status(post({ kpiOverrides: { RETENTION: { enabled: false } } }))).toBe(400);
      // перераспределяем веса индивидуально
      const ok1 = await ok<PayTermView>(
        post({
          baseSalary: '180000',
          kpiOverrides: { RETENTION: { enabled: false }, RENEWAL: { weightPercent: '60' } },
        }),
        201,
      );
      expect(ok1.baseSalary).toBe('180000.00');
      expect(ok1.motivationTemplateId).toBe(tpl.id);
      expect(
        await status(post({ kpiOverrides: { BOGUS: { enabled: true } }, validFrom: '2027-05' })),
      ).toBe(400);
      // чужой шаблон
      const tplB = await ok<MotivationTemplateView>(
        as('admin')
          .post(r('motivation-templates'))
          .send({ organizationId: orgB, name: 'B', validFrom: '2027-01' }),
        201,
      );
      expect(
        await status(
          as('manager')
            .post(r(`pay-terms/${empA}`))
            .send({ payType: 'PIECE_KPI', validFrom: '2027-06', motivationTemplateId: tplB.id }),
        ),
      ).toBe(400);
    });

    it('список с фильтрами: тип оплаты, должность, поиск; изоляция организаций', async () => {
      await ok(
        as('manager')
          .post(r(`pay-terms/${empA}`))
          .send(fixed({ validFrom: '2026-12' })),
        201,
      );
      await ok(
        as('admin')
          .post(r(`pay-terms/${empA2}`))
          .send({ payType: 'PERCENT_OF_PAYMENTS', validFrom: '2026-12' }),
        201,
      );
      type Page = {
        items: { employeeId: string; current: PayTermView | null; positionName: string | null }[];
        meta: { total: number };
      };
      const q = (query: string, who = 'manager') =>
        ok<Page>(as(who).get(r(`pay-terms?organizationId=${orgA}&month=2027-01&${query}`)));
      expect((await q('')).meta.total).toBe(2);
      expect((await q('payType=FIXED')).items.map((i) => i.employeeId)).toEqual([empA]);
      expect((await q('payType=PERCENT_OF_PAYMENTS')).items.map((i) => i.employeeId)).toEqual([
        empA2,
      ]);
      expect((await q(`positionId=${positionA}`)).items[0]?.positionName).toBe('Тренер (тест)');
      expect((await q('search=Второв')).items.map((i) => i.employeeId)).toEqual([empA2]);
      expect((await q('', 'reader')).meta.total).toBe(2); // read-право
      expect(await status(as('managerB').get(r(`pay-terms?organizationId=${orgA}`)))).toBe(403);
    });

    it('авторизация и изоляция: чужая организация/филиальная область/без права/читатель', async () => {
      const body = fixed();
      expect(
        await status(
          as('managerB')
            .post(r(`pay-terms/${empA}`))
            .send(body),
        ),
      ).toBe(404);
      expect(await status(as('managerB').get(r(`pay-terms/${empA}`)))).toBe(404);
      expect(
        await status(
          as('manager')
            .post(r(`pay-terms/${empB}`))
            .send(body),
        ),
      ).toBe(404);
      expect(await status(as('branchManager').get(r(`pay-terms/${empA}`)))).toBe(404);
      expect(
        await status(
          as('branchManager')
            .post(r(`pay-terms/${empA}`))
            .send(body),
        ),
      ).toBe(404);
      expect(await status(as('nobody').get(r(`pay-terms/${empA}`)))).toBe(404);
      expect(
        await status(
          as('reader')
            .post(r(`pay-terms/${empA}`))
            .send(body),
        ),
      ).toBe(403);
      expect(await status(as('reader').get(r(`pay-terms/${empA}`)))).toBe(200);
      expect(await status(http().get(r(`pay-terms/${empA}`)))).toBe(401);
    });

    it('аудит в той же транзакции; откат при ошибке не оставляет записей', async () => {
      await ok(
        as('manager')
          .post(r(`pay-terms/${empA}`))
          .send(fixed()),
        201,
      );
      const logs = await t.prisma.auditLog.findMany({
        where: { action: 'payroll.pay_term_created' },
      });
      expect(logs).toHaveLength(1);
      expect(logs[0]).toMatchObject({ actorUserId: ids.manager, organizationId: orgA });
      // неуспешная версия (409) не пишет ни строку, ни аудит
      await as('manager')
        .post(r(`pay-terms/${empA}`))
        .send(fixed());
      expect(await t.prisma.payrollPayTerm.count({ where: { employeeId: empA } })).toBe(1);
      expect(await t.prisma.auditLog.count({ where: { action: 'payroll.pay_term_created' } })).toBe(
        1,
      );
    });

    it('конкурентные версии одного месяца: ровно одна создаётся', async () => {
      const results = await Promise.all(
        [1, 2, 3, 4].map((i) =>
          as('manager')
            .post(r(`pay-terms/${empA}`))
            .send(fixed({ baseSalary: `${100000 + i}` })),
        ),
      );
      const codes = results.map((x) => x.status).sort();
      expect(codes.filter((c) => c === 201)).toHaveLength(1);
      expect(codes.filter((c) => c === 409)).toHaveLength(3);
      expect(await t.prisma.payrollPayTerm.count({ where: { employeeId: empA } })).toBe(1);
    });
  });

  // -------------------------------------------------------------------- ставки

  describe('ставки по видам занятий (2.3.11)', () => {
    const rate = (extra: object = {}) => ({
      organizationId: orgA,
      employeeId: empA,
      lessonKind: 'MAIN_GROUPS',
      rateMode: 'PERCENT',
      value: '12.5',
      validFrom: '2027-01',
      ...extra,
    });

    it('нет ставки — «не задана» (rate=null), без значений по умолчанию', async () => {
      const eff = await ok<EffectiveRateView[]>(
        as('manager').get(r(`coach-rates/effective?employeeId=${empA}&month=2027-01`)),
      );
      expect(eff).toHaveLength(9);
      expect(eff.every((e) => e.rate === null && e.source === null)).toBe(true);
    });

    it('персональная приоритетнее ставки по должности; версии с месяца', async () => {
      await ok(
        as('manager')
          .post(r('coach-rates'))
          .send(rate({ employeeId: undefined, positionId: positionA, value: '10' })),
        201,
      );
      await ok(
        as('manager')
          .post(r('coach-rates'))
          .send(
            rate({
              lessonKind: 'INDIVIDUAL',
              employeeId: undefined,
              positionId: positionA,
              rateMode: 'FIXED_AMOUNT',
              value: '3500.50',
            }),
          ),
        201,
      );
      await ok(
        as('manager')
          .post(r('coach-rates'))
          .send(rate({ value: '15' })),
        201,
      );
      const pick = async (month: string) =>
        Object.fromEntries(
          (
            await ok<EffectiveRateView[]>(
              as('manager').get(r(`coach-rates/effective?employeeId=${empA}&month=${month}`)),
            )
          )
            .filter((e) => e.rate)
            .map((e) => [e.lessonKind, [e.source, e.rate!.percentValue, e.rate!.amountValue]]),
        );
      expect(await pick('2027-01')).toEqual({
        MAIN_GROUPS: ['PERSONAL', '15.0000', null],
        INDIVIDUAL: ['POSITION', null, '3500.50'],
      });
      // новая версия личной ставки с марта: январь/февраль не меняются
      await ok(
        as('manager')
          .post(r('coach-rates'))
          .send(rate({ value: '20', validFrom: '2027-03' })),
        201,
      );
      expect((await pick('2027-02')).MAIN_GROUPS).toEqual(['PERSONAL', '15.0000', null]);
      expect((await pick('2027-03')).MAIN_GROUPS).toEqual(['PERSONAL', '20.0000', null]);
      expect((await pick('2026-12')).MAIN_GROUPS).toBeUndefined();
      const list = await ok<CoachRateView[]>(
        as('reader').get(r(`coach-rates?organizationId=${orgA}&employeeId=${empA}`)),
      );
      expect(list.map((x) => [x.validFrom, x.validTo])).toEqual([
        ['2027-03-01', null],
        ['2027-01-01', '2027-02-28'],
      ]);
    });

    it('валидация и ограничения', async () => {
      const post = (b: object) => as('manager').post(r('coach-rates')).send(b);
      expect(await status(post(rate({ value: '100.0001' })))).toBe(400);
      expect(await status(post(rate({ value: 12.5 })))).toBe(400);
      expect(await status(post(rate({ rateMode: 'FIXED_AMOUNT', value: '10.001' })))).toBe(400);
      expect(await status(post(rate({ positionId: positionA })))).toBe(400); // и сотрудник, и должность
      expect(await status(post(rate({ employeeId: undefined })))).toBe(400); // ни того ни другого
      expect(await status(post(rate({ lessonKind: 'UNKNOWN' })))).toBe(400);
      expect(await status(post(rate({ employeeId: empB })))).toBe(404); // сотрудник другой организации
      expect(await status(post(rate()))).toBe(201);
      expect(await status(post(rate({ value: '13' })))).toBe(409); // тот же месяц
      expect(await status(post(rate({ validFrom: '2026-12', value: '9' })))).toBe(409); // назад
      expect(
        await status(
          as('reader')
            .post(r('coach-rates'))
            .send(rate({ lessonKind: 'STAGING' })),
        ),
      ).toBe(403);
      expect(
        await status(
          as('managerB')
            .post(r('coach-rates'))
            .send(rate({ lessonKind: 'STAGING' })),
        ),
      ).toBe(403);
      expect(await status(as('managerB').get(r(`coach-rates?organizationId=${orgA}`)))).toBe(403);
    });
  });

  // ---------------------------------------------------- бонусы/удержания/налоги

  describe('справочники и утверждение (Q-PAY-06)', () => {
    it('статьи создаются «не утверждено»; утверждение — отдельное право; правка значения сбрасывает', async () => {
      const item = await ok<PayrollItemTypeView>(
        as('manager').post(r('item-types')).send({
          organizationId: orgA,
          kind: 'DEDUCTION',
          name: 'Штраф (тест)',
          valueMode: 'PERCENT',
          value: '5',
          baseRef: 'SALARY',
        }),
        201,
      );
      expect(item).toMatchObject({ approved: false, percentValue: '5.0000', amountValue: null });
      expect(await status(as('manager').post(r(`item-types/${item.id}/approve`)))).toBe(403);
      const approved = await ok<PayrollItemTypeView>(
        as('admin').post(r(`item-types/${item.id}/approve`)),
      );
      expect(approved.approved).toBe(true);
      expect(approved.approvedById).toBe(ids.admin);
      // переименование не сбрасывает, изменение значения — сбрасывает
      expect(
        (
          await ok<PayrollItemTypeView>(
            as('manager')
              .patch(r(`item-types/${item.id}`))
              .send({ name: 'Штраф 2' }),
          )
        ).approved,
      ).toBe(true);
      const changed = await ok<PayrollItemTypeView>(
        as('manager')
          .patch(r(`item-types/${item.id}`))
          .send({ value: '7' }),
      );
      expect(changed).toMatchObject({ approved: false, percentValue: '7.0000' });
      expect(
        await status(
          as('manager').post(r('item-types')).send({
            organizationId: orgA,
            kind: 'DEDUCTION',
            name: 'Штраф 2',
            valueMode: 'FIXED',
            value: '100',
          }),
        ),
      ).toBe(409); // дубль имени
      expect(
        await status(
          as('manager').post(r('item-types')).send({
            organizationId: orgA,
            kind: 'BONUS',
            name: 'Бонус',
            valueMode: 'FIXED',
            value: '1.234',
          }),
        ),
      ).toBe(400);
      expect(await status(as('admin').post(r(`item-types/${item.id}/revoke-approval`)))).toBe(200);
      expect(
        await t.prisma.auditLog.count({ where: { action: 'payroll.item_type_approval_changed' } }),
      ).toBe(1);
      // чужая организация — как несуществующая
      expect(await status(as('managerB').post(r(`item-types/${item.id}/approve`)))).toBe(403);
      expect(
        await status(
          as('managerB')
            .patch(r(`item-types/${item.id}`))
            .send({ name: 'x' }),
        ),
      ).toBe(404);
    });

    it('налог: версии с месяца, не утверждены; утверждает только taxes.approve', async () => {
      const rule = await ok<TaxRuleView>(
        as('manager').post(r('tax-rules')).send({
          organizationId: orgA,
          name: 'Налог (тест)',
          baseRef: 'SALARY_FOR_TAX',
          valueMode: 'PERCENT',
          value: '10',
          payer: 'EMPLOYEE',
          validFrom: '2027-01',
        }),
        201,
      );
      expect(rule.versions).toHaveLength(1);
      expect(rule.versions[0]).toMatchObject({
        approved: false,
        percentValue: '10.0000',
        payer: 'EMPLOYEE',
      });
      const v1 = rule.versions[0]!.id;
      expect(
        await status(as('manager').post(r(`tax-rules/${rule.id}/versions/${v1}/approve`))),
      ).toBe(403);
      expect(
        (
          await ok<{ approved: boolean }>(
            as('admin').post(r(`tax-rules/${rule.id}/versions/${v1}/approve`)),
          )
        ).approved,
      ).toBe(true);
      const after = await ok<TaxRuleView>(
        as('manager')
          .post(r(`tax-rules/${rule.id}/versions`))
          .send({
            baseRef: 'TOTAL_ACCRUED',
            valueMode: 'FIXED',
            value: '500.25',
            payer: 'EMPLOYER',
            validFrom: '2027-04',
          }),
        201,
      );
      expect(after.versions.map((v) => [v.validFrom, v.validTo, v.approved])).toEqual([
        ['2027-04-01', null, false],
        ['2027-01-01', '2027-03-31', true],
      ]);
      expect(
        await status(
          as('manager')
            .post(r(`tax-rules/${rule.id}/versions`))
            .send({
              baseRef: 'SALARY',
              valueMode: 'PERCENT',
              value: '101',
              payer: 'EMPLOYEE',
              validFrom: '2027-06',
            }),
        ),
      ).toBe(400);
      expect(await status(as('managerB').get(r(`tax-rules?organizationId=${orgA}`)))).toBe(403);
      expect(
        await status(
          as('managerB')
            .patch(r(`tax-rules/${rule.id}`))
            .send({ name: 'x' }),
        ),
      ).toBe(404);
      const list = await ok<TaxRuleView[]>(as('reader').get(r(`tax-rules?organizationId=${orgA}`)));
      expect(list).toHaveLength(1);
    });
  });

  // ---------------------------------------------------------- шаблоны мотивации

  describe('шаблоны мотивации (2.3.13, 2.3.15)', () => {
    it('по умолчанию переменные части выключены и равны 0', async () => {
      const tpl = await ok<MotivationTemplateView>(
        as('manager')
          .post(r('motivation-templates'))
          .send({ organizationId: orgA, name: 'Минимальный', validFrom: '2027-01' }),
        201,
      );
      const v = tpl.versions[0]!;
      expect(v).toMatchObject({
        baseSalary: '0.00',
        percentBonusRate: '0.0000',
        voucherChildBonus: '0.00',
        versionNo: 1,
      });
      expect(v.kpi).toHaveLength(5);
      expect(
        v.kpi.every((k) => !k.enabled && k.weightPercent === '0.00' && k.fund === '0.00'),
      ).toBe(true);
    });

    it('Σ весов включённых KPI = 100 %: 400 при нарушении, допускается 33.33+33.33+33.34', async () => {
      const bad = (weights: string[]) =>
        mkTemplate('Тест ' + weights.join('/'), {
          kpi: weights.map((w, i) => ({
            kpi: ['RETENTION', 'RENEWAL', 'TASKS'][i],
            enabled: true,
            plan: '1',
            weightPercent: w,
            fund: '1000',
          })),
        });
      expect((await bad(['50', '49.99'])).status).toBe(400);
      expect((await bad(['60', '50'])).status).toBe(400);
      expect((await bad(['100.01'])).status).toBe(400);
      expect((await bad(['33.33', '33.33', '33.34'])).status).toBe(201);
      expect((await bad(['100'])).status).toBe(201);
      // дубль KPI и неизвестный код
      expect(
        (await mkTemplate('Дубль', { kpi: [{ kpi: 'TASKS' }, { kpi: 'TASKS' }] })).status,
      ).toBe(400);
      expect((await mkTemplate('Код', { kpi: [{ kpi: 'SALES' }] })).status).toBe(400);
      // отключённые KPI вес не учитывают
      expect(
        (await mkTemplate('Выкл', { kpi: [{ kpi: 'TASKS', enabled: false, weightPercent: '70' }] }))
          .status,
      ).toBe(201);
    });

    it('новые версии: история сохраняется, закрытая версия не меняется; параметры с месяца', async () => {
      const tpl = await ok<MotivationTemplateView>(mkTemplate(), 201);
      const v2 = await ok<MotivationTemplateView>(
        as('manager')
          .post(r(`motivation-templates/${tpl.id}/versions`))
          .send({
            validFrom: '2027-04',
            baseSalary: '170000',
            percentBonusRate: '1.5',
            voucherChildBonus: '500',
            reason: 'Новое положение (тест)',
          }),
        201,
      );
      expect(
        v2.versions.map((v) => [
          v.versionNo,
          v.validFrom,
          v.validTo,
          v.baseSalary,
          v.percentBonusRate,
        ]),
      ).toEqual([
        [2, '2027-04-01', null, '170000.00', '1.5000'],
        [1, '2027-01-01', '2027-03-31', '150000.00', '0.0000'],
      ]);
      expect(v2.versions[0]!.kpi.every((k) => !k.enabled)).toBe(true); // новая версия — без унаследованных переменных частей
      expect(
        await status(
          as('manager')
            .post(r(`motivation-templates/${tpl.id}/versions`))
            .send({ validFrom: '2027-04' }),
        ),
      ).toBe(409);
      expect(
        await status(
          as('manager')
            .post(r(`motivation-templates/${tpl.id}/versions`))
            .send({ validFrom: '2027-02' }),
        ),
      ).toBe(409);
      expect(
        await status(
          as('manager')
            .post(r(`motivation-templates/${tpl.id}/versions`))
            .send({ validFrom: '2027-06', percentBonusRate: '100.5' }),
        ),
      ).toBe(400);
      const logs = await t.prisma.auditLog.findMany({
        where: { action: 'payroll.motivation_template_version_created' },
        orderBy: { createdAt: 'asc' },
      });
      expect(logs).toHaveLength(2);
      expect(await status(as('managerB').get(r(`motivation-templates/${tpl.id}`)))).toBe(404);
      expect(
        await status(
          as('reader')
            .post(r(`motivation-templates/${tpl.id}/versions`))
            .send({ validFrom: '2027-08' }),
        ),
      ).toBe(403);
      expect(
        await status(
          as('managerB')
            .post(r(`motivation-templates/${tpl.id}/versions`))
            .send({ validFrom: '2027-08' }),
        ),
      ).toBe(404);
    });

    it('конкурентное создание версий шаблона: одна побеждает', async () => {
      const tpl = await ok<MotivationTemplateView>(mkTemplate(), 201);
      const res = await Promise.all(
        [1, 2, 3].map(() =>
          as('manager')
            .post(r(`motivation-templates/${tpl.id}/versions`))
            .send({ validFrom: '2027-05' }),
        ),
      );
      expect(res.filter((x) => x.status === 201)).toHaveLength(1);
      expect(res.filter((x) => x.status === 409)).toHaveLength(2);
    });
  });

  // --------------------------------------------------------- планы KPI и расчёт

  describe('планы KPI и предварительный расчёт', () => {
    async function pieceKpiEmployee(extraTerm: object = {}) {
      const tpl = await ok<MotivationTemplateView>(
        mkTemplate('Админ', { percentBonusRate: '2', voucherChildBonus: '1000' }),
        201,
      );
      await ok(
        as('manager')
          .post(r(`pay-terms/${empA}`))
          .send({
            payType: 'PIECE_KPI',
            validFrom: '2027-01',
            motivationTemplateId: tpl.id,
            ...extraTerm,
          }),
        201,
      );
      return tpl;
    }

    it('план KPI: upsert с аудитом старого/нового значения', async () => {
      const put = (plan: string, who = 'manager') =>
        as(who)
          .put(r('kpi-plans'))
          .send({ employeeId: empA, month: '2027-02', kpi: 'RETENTION', plan });
      expect((await ok<{ plan: string }>(put('90'))).plan).toBe('90.0000');
      expect((await ok<{ plan: string }>(put('92.5'))).plan).toBe('92.5000');
      expect(await t.prisma.payrollKpiPlan.count()).toBe(1);
      expect(await t.prisma.auditLog.count({ where: { action: 'payroll.kpi_plan_set' } })).toBe(2);
      expect(await status(put('1', 'reader'))).toBe(403);
      expect(
        await status(
          as('managerB')
            .put(r('kpi-plans'))
            .send({ employeeId: empA, month: '2027-02', kpi: 'TASKS', plan: '1' }),
        ),
      ).toBe(404);
      expect(await status(put('-1'))).toBe(400);
      const list = await ok<{ plan: string }[]>(
        as('reader').get(r(`kpi-plans?employeeId=${empA}&month=2027-02`)),
      );
      expect(list).toHaveLength(1);
    });

    it('предпросмотр по сотруднику: оклад, KPI, процентная премия, бонус за ваучерных; план периода приоритетнее', async () => {
      await pieceKpiEmployee({ baseSalary: '160000' });
      await ok(
        as('manager')
          .put(r('kpi-plans'))
          .send({ employeeId: empA, month: '2027-02', kpi: 'RETENTION', plan: '100' }),
        200,
      );
      const p = await ok<MotivationPreview>(
        as('manager')
          .post(r('motivation-templates/preview'))
          .send({
            employeeId: empA,
            month: '2027-02',
            kpiFacts: {
              RETENTION: { fact: '90' },
              RENEWAL: { fact: '100' },
              TIMELY_PAYMENT: { fact: '50', plan: '100' },
            },
            mainServicePayments: '1000000',
            refunds: '100000',
            voucherChildren: 2,
          }),
      );
      expect(p.salary).toBe('160000.00'); // индивидуальный оклад
      const by = Object.fromEntries(p.kpi.map((k) => [k.kpi, k]));
      // RETENTION: план периода 100, 50000 × 0.30 × 0.9 = 13500
      expect(by.RETENTION).toMatchObject({
        status: 'INCLUDED',
        plan: '100.0000',
        bonus: '13500.00',
      });
      expect(by.RENEWAL!.bonus).toBe('15000.00'); // перевыполнение ограничено 1
      expect(by.TIMELY_PAYMENT!.bonus).toBe('10000.00'); // 50000 × 0.4 × 0.5
      expect(by.TASKS!.status).toBe('EXCLUDED_DISABLED');
      expect(p.kpiBonusTotal).toBe('38500.00');
      expect(p.percentBonus).toEqual({ rate: '2.0000', base: '900000.00', bonus: '18000.00' });
      expect(p.voucherBonus).toMatchObject({ perChild: '1000.00', children: 2, bonus: '2000.00' });
      expect(p.subtotal).toBe((160000 + 38500 + 18000 + 2000).toFixed(2));
      expect(p.notes.length).toBeGreaterThan(0);
      // ничего не записано
      expect(await t.prisma.payrollKpiPlan.count()).toBe(1);
    });

    it('предпросмотр: нулевой план исключает KPI; без фактов — 0; шаблон по id; ошибки', async () => {
      const tpl = await pieceKpiEmployee();
      const prev = (body: object, who = 'manager') =>
        as(who)
          .post(r('motivation-templates/preview'))
          .send({ month: '2027-02', ...body });
      const zero = await ok<MotivationPreview>(
        prev({ employeeId: empA, kpiFacts: { RETENTION: { fact: '10', plan: '0' } } }),
      );
      expect(zero.kpi.find((k) => k.kpi === 'RETENTION')).toMatchObject({
        status: 'EXCLUDED_ZERO_PLAN',
        bonus: '0.00',
        achievement: null,
      });
      const empty = await ok<MotivationPreview>(prev({ templateId: tpl.id, organizationId: orgA }));
      expect(empty.kpiBonusTotal).toBe('0.00');
      expect(empty.salary).toBe('150000.00');
      expect(empty.subtotal).toBe('150000.00');
      expect(
        await status(prev({ employeeId: empA, kpiFacts: { RETENTION: { fact: '-1' } } })),
      ).toBe(400);
      expect(await status(prev({ employeeId: empA, kpiFacts: { RETENTION: { fact: 5 } } }))).toBe(
        400,
      );
      expect(await status(prev({ employeeId: empA, kpiFacts: { BOGUS: { fact: '1' } } }))).toBe(
        400,
      );
      expect(await status(prev({ employeeId: empA, templateId: tpl.id }))).toBe(400);
      expect(await status(prev({}))).toBe(400);
      expect(await status(prev({ templateId: tpl.id }))).toBe(400);
      expect(await status(prev({ employeeId: empA2 }))).toBe(409); // нет условий PIECE_KPI
      expect(await status(prev({ employeeId: empA, month: '2026-11' }))).toBe(409); // до начала действия
      expect(await status(prev({ employeeId: empA }, 'managerB'))).toBe(404);
      expect(await status(prev({ templateId: tpl.id, organizationId: orgA }, 'managerB'))).toBe(
        403,
      );
      expect(await status(prev({ employeeId: empA }, 'nobody'))).toBe(404);
      expect(await status(prev({ employeeId: empA }, 'reader'))).toBe(200);
    });
  });

  // ---------------------------------------------------- защита на уровне БД

  describe('ограничения БД (глубокая защита)', () => {
    const rejects = async (promise: Promise<unknown>, pattern: RegExp) => {
      await expect(promise).rejects.toThrow(pattern);
    };

    it('версии неизменяемы: UPDATE значений и DELETE запрещены, закрытие valid_to разрешено', async () => {
      const v = await ok<PayTermView>(
        as('manager')
          .post(r(`pay-terms/${empA}`))
          .send({ payType: 'FIXED', baseSalary: '100', validFrom: '2027-01' }),
        201,
      );
      await rejects(
        t.prisma
          .$executeRaw`UPDATE payroll_pay_terms SET base_salary = 999 WHERE id = ${v.id}::uuid`,
        /неизменяем|23514|check/i,
      );
      await rejects(
        t.prisma.$executeRaw`DELETE FROM payroll_pay_terms WHERE id = ${v.id}::uuid`,
        /не удаляются|23514|check/i,
      );
      await t.prisma
        .$executeRaw`UPDATE payroll_pay_terms SET valid_to = '2027-12-31' WHERE id = ${v.id}::uuid`;
      await rejects(
        t.prisma
          .$executeRaw`UPDATE payroll_pay_terms SET valid_to = '2027-11-30' WHERE id = ${v.id}::uuid`,
        /Закрытая|23514|check/i,
      );
    });

    it('CHECK/EXCLUDE: пересечения периодов, 1-е число, значения', async () => {
      await ok(
        as('manager')
          .post(r(`pay-terms/${empA}`))
          .send({ payType: 'FIXED', baseSalary: '100', validFrom: '2027-01' }),
        201,
      );
      await rejects(
        t.prisma
          .$executeRaw`INSERT INTO payroll_pay_terms (id, organization_id, employee_id, pay_type, base_salary, valid_from)
          VALUES (gen_random_uuid(), ${orgA}::uuid, ${empA}::uuid, 'FIXED', 5, '2027-06-01')`,
        /no_overlap|exclusion|23P01/i,
      );
      await rejects(
        t.prisma
          .$executeRaw`INSERT INTO payroll_pay_terms (id, organization_id, employee_id, pay_type, base_salary, valid_from)
          VALUES (gen_random_uuid(), ${orgA}::uuid, ${empA2}::uuid, 'FIXED', 5, '2027-06-15')`,
        /month_chk|check/i,
      );
      await rejects(
        t.prisma
          .$executeRaw`INSERT INTO payroll_pay_terms (id, organization_id, employee_id, pay_type, base_salary, valid_from)
          VALUES (gen_random_uuid(), ${orgA}::uuid, ${empA2}::uuid, 'FIXED', -5, '2027-06-01')`,
        /amounts_chk|check/i,
      );
      await rejects(
        t.prisma
          .$executeRaw`INSERT INTO payroll_pay_terms (id, organization_id, employee_id, pay_type, valid_from)
          VALUES (gen_random_uuid(), ${orgA}::uuid, ${empA2}::uuid, 'FIXED', '2027-06-01')`,
        /type_chk|check/i,
      );
      await rejects(
        t.prisma
          .$executeRaw`INSERT INTO payroll_rate_versions (id, organization_id, employee_id, position_id, lesson_kind, rate_mode, percent_value, valid_from)
          VALUES (gen_random_uuid(), ${orgA}::uuid, ${empA}::uuid, ${positionA}::uuid, 'MAIN_GROUPS', 'PERCENT', 10, '2027-01-01')`,
        /target_chk|check/i,
      );
    });

    it('Σ весов включённых KPI проверяется триггером при коммите (в обход сервиса)', async () => {
      const tpl = await ok<MotivationTemplateView>(mkTemplate('Для триггера'), 201);
      const versionId = tpl.versions[0]!.id;
      const bare = await t.prisma.payrollMotivationTemplate.create({
        data: { organizationId: orgA, name: 'Без версий' },
      });
      await rejects(
        t.prisma.$transaction(async (tx) => {
          const v = await tx.payrollMotivationTemplateVersion.create({
            data: {
              organizationId: orgA,
              templateId: bare.id,
              versionNo: 9,
              validFrom: new Date('2030-01-01T00:00:00Z'),
            },
          });
          await tx.payrollMotivationKpiSetting.create({
            data: {
              versionId: v.id,
              kpi: 'TASKS',
              enabled: true,
              weightPercent: 60,
              plan: 1,
              fund: 1,
            },
          });
        }),
        /100|23514/,
      );
      expect(
        await t.prisma.payrollMotivationTemplateVersion.count({ where: { templateId: tpl.id } }),
      ).toBe(1);
      // KPI-настройки существующей версии неизменяемы
      await rejects(
        t.prisma
          .$executeRaw`UPDATE payroll_motivation_kpi_settings SET weight_percent = 1 WHERE version_id = ${versionId}::uuid`,
        /неизменяемы|23514/,
      );
    });

    it('защита закрытых периодов: утверждённый период блокирует версии и KPI-планы (B8)', async () => {
      // Реальный утверждённый период 2027-03 (запуск → на утверждении → утверждён).
      const period = await t.prisma.payrollPeriod.create({
        data: { organizationId: orgA, month: new Date('2027-03-01T00:00:00Z') },
      });
      const run = await t.prisma.payrollRun.create({
        data: {
          organizationId: orgA,
          periodId: period.id,
          month: period.month,
          cutoffAt: new Date(),
          requestKey: 'b5-guard-run',
          startedById: crypto.randomUUID(),
        },
      });
      await t.prisma.payrollRun.update({ where: { id: run.id }, data: { status: 'DONE' } });
      await t.prisma.payrollPeriod.update({
        where: { id: period.id },
        data: { currentRunId: run.id },
      });
      await t.prisma.payrollPeriod.update({
        where: { id: period.id },
        data: { status: 'ON_APPROVAL' },
      });
      await t.prisma.payrollPeriod.update({
        where: { id: period.id },
        data: { status: 'APPROVED' },
      });
      // БД: версия «с месяца» в закрытом периоде отклоняется триггером даже в обход сервиса.
      await rejects(
        t.prisma.payrollRateVersion.create({
          data: {
            organizationId: orgA,
            employeeId: empA,
            lessonKind: 'INDIVIDUAL',
            rateMode: 'PERCENT',
            percentValue: '5',
            validFrom: new Date('2027-03-01T00:00:00Z'),
          },
        }),
        /утверждён|23514/,
      );
      {
        const closed = await as('manager')
          .post(r(`pay-terms/${empA}`))
          .send({ payType: 'FIXED', baseSalary: '100', validFrom: '2027-03' });
        expect(closed.status).toBe(409);
        expect(await t.prisma.payrollPayTerm.count()).toBe(0);
        expect(
          await status(
            as('manager').post(r('coach-rates')).send({
              organizationId: orgA,
              employeeId: empA,
              lessonKind: 'STAGING',
              rateMode: 'PERCENT',
              value: '5',
              validFrom: '2027-02',
            }),
          ),
        ).toBe(409);
        expect(
          await status(
            as('manager')
              .put(r('kpi-plans'))
              .send({ employeeId: empA, month: '2027-03', kpi: 'TASKS', plan: '5' }),
          ),
        ).toBe(409);
        expect(
          await status(
            as('manager')
              .post(r(`pay-terms/${empA}`))
              .send({ payType: 'FIXED', baseSalary: '100', validFrom: '2027-04' }),
          ),
        ).toBe(201);
      }
    });
  });
});
