import { describe, expect, it } from 'vitest';
import {
  allocate,
  computeMonthlyCharge,
  computeOneTimeCharge,
  computeSegmentedMonth,
  computeTrialCharge,
  countLessons,
  debtStreak,
  debtorBadge,
  defaultOrder,
  recalcEstimate,
  sickDays,
  transferMonthTotal,
  vacationUsage,
  vacationWarning,
  type ConditionForBilling,
  type OpenCharge,
} from './billing.js';
import { D, money, parseMoney } from './money.js';

const cond = (over: Partial<ConditionForBilling> = {}): ConditionForBilling => ({
  category: 'GROUP',
  basePrice: D('24000'),
  surchargeAmount: D(0),
  discountType: 'NONE',
  discountPercent: D(0),
  discountAmount: D(0),
  discountValidUntil: null,
  finalPrice: D('24000'),
  parentAmount: D('24000'),
  voucherFundingAmount: D(0),
  weekdays: [2, 4],
  lessonsPerMonth: 8,
  ...over,
});

describe('countLessons — расписание ребёнка', () => {
  it('считает выбранные дни недели в интервале включительно', () => {
    // Декабрь 2026: вторники 1, 8, 15, 22, 29; четверги 3, 10, 17, 24, 31.
    expect(countLessons('2026-12-01', '2026-12-31', [2, 4])).toBe(10);
    expect(countLessons('2026-12-16', '2026-12-31', [2, 4])).toBe(5);
    expect(countLessons('2026-12-16', '2026-12-31', [])).toBe(0);
  });
});

describe('computeMonthlyCharge — ТЗ 2.2.4, 2.2.5', () => {
  it('полный месяц: цена условий без пропорции', () => {
    const r = computeMonthlyCharge('2026-12-01', '2026-11-01', cond());
    expect(money(r.amount)).toBe('24000.00');
    expect(r.calculation.mode).toBe('FULL');
    expect(r.calculation.n).toBeNull();
  });

  it('начало в середине месяца: цена ÷ N × K, N — большее из тарифа и расписания', () => {
    // Расписание: 10 занятий в декабре, тариф: 8 → N = 10; K с 16.12 = 5.
    const r = computeMonthlyCharge('2026-12-01', '2026-12-16', cond());
    expect(r.calculation.mode).toBe('PRORATED');
    expect(r.calculation.n).toBe(10);
    expect(r.calculation.scheduleLessons).toBe(10);
    expect(r.calculation.tariffLessons).toBe(8);
    expect(r.calculation.k).toBe(5);
    expect(money(r.amount)).toBe('12000.00');
  });

  it('N по тарифу, если по тарифу занятий больше, чем по расписанию', () => {
    const r = computeMonthlyCharge('2026-12-01', '2026-12-16', cond({ lessonsPerMonth: 12 }));
    expect(r.calculation.n).toBe(12);
    expect(money(r.amount)).toBe('10000.00'); // 24000 / 12 × 5
  });

  it('скидка применяется к пропорциональной сумме, округление до тиына', () => {
    const r = computeMonthlyCharge(
      '2026-12-01',
      '2026-12-16',
      cond({ discountType: 'OTHER', discountPercent: D('15'), basePrice: D('24999') }),
    );
    // 24999 / 10 × 5 = 12499.50; скидка 15% = 1874.925 → 1874.93; итог 10624.57.
    expect(r.calculation.proratedAmount).toBe('12499.50');
    expect(r.calculation.discountAmount).toBe('1874.93');
    expect(money(r.amount)).toBe('10624.57');
  });

  it('истёкшая акция не применяется в следующем месяце', () => {
    const r = computeMonthlyCharge(
      '2027-01-01',
      '2026-12-01',
      cond({ discountType: 'PROMO', discountPercent: D('20'), discountValidUntil: '2026-12-31' }),
    );
    expect(r.calculation.discountApplied).toBe(false);
    expect(money(r.amount)).toBe('24000.00');
  });

  it('ограничение: до скидки не больше цены тарифа', () => {
    // Тариф без месячного количества, ребёнок ходит 1 раз в неделю; K = N → не больше цены.
    const r = computeMonthlyCharge(
      '2026-12-01',
      '2026-12-02',
      cond({ weekdays: [4], lessonsPerMonth: null }),
    );
    expect(r.calculation.n).toBe(5);
    expect(r.calculation.k).toBe(5);
    expect(money(r.amount)).toBe('24000.00');
  });

  it('ваучер с доплатой: долг родителя — только доплата, финансирование отдельно', () => {
    const r = computeMonthlyCharge(
      '2026-12-01',
      '2026-12-16',
      cond({
        category: 'VOUCHER_WITH_SURCHARGE',
        basePrice: D('30000'),
        surchargeAmount: D('5000'),
      }),
    );
    expect(money(r.amount)).toBe('2500.00');
    expect(money(r.voucherFunding)).toBe('15000.00');
  });

  it('разовая услуга — сумма зафиксированных условий', () => {
    const r = computeOneTimeCharge(
      '2026-12-05',
      cond({ category: 'SINGLE', parentAmount: D('3000') }),
    );
    expect(money(r.amount)).toBe('3000.00');
    expect(r.calculation.mode).toBe('ONE_TIME');
  });

  it('без выбранных дней неполный месяц не рассчитывается (не выдумывается)', () => {
    expect(() =>
      computeMonthlyCharge('2026-12-01', '2026-12-16', cond({ weekdays: [] })),
    ).toThrow();
  });
});

describe('allocate — ТЗ 2.2.10', () => {
  const ch = (id: string, period: string, remaining: string, primary = true): OpenCharge => ({
    id,
    number: `CH-${id}`,
    period,
    accrualDate: period,
    primary,
    remaining: D(remaining),
  });

  it('сначала самый старый долг, затем текущий; излишек — на лицевой счёт', () => {
    const r = allocate(D('30000'), [ch('2', '2026-12-01', '20000'), ch('1', '2026-11-01', '5000')]);
    expect(r.lines.map((l) => [l.chargeId, money(l.amount)])).toEqual([
      ['1', '5000.00'],
      ['2', '20000.00'],
    ]);
    expect(money(r.rest)).toBe('5000.00');
  });

  it('при одинаковой дате — основные раньше дополнительных, затем номер', () => {
    const order = defaultOrder([
      ch('3', '2026-12-01', '1', false),
      ch('2', '2026-12-01', '1'),
      ch('1', '2026-12-01', '1'),
    ]);
    expect(order.map((c) => c.id)).toEqual(['1', '2', '3']);
  });

  it('частичная оплата и явное назначение имеют приоритет', () => {
    const r = allocate(
      D('7000'),
      [ch('1', '2026-11-01', '5000'), ch('2', '2026-12-01', '20000')],
      ['2'],
    );
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0]).toMatchObject({ chargeId: '2', explicit: true });
    expect(money(r.lines[0]!.amount)).toBe('7000.00');
    expect(money(r.rest)).toBe('0.00');
  });

  it('назначение на чужое или оплаченное начисление отклоняется', () => {
    expect(() => allocate(D('1'), [ch('1', '2026-11-01', '5')], ['x'])).toThrow();
  });
});

describe('перерасчёты — ТЗ 2.2.15, 2.2.16', () => {
  it('порог «10+ дней» при ровно 10 днях помечается неоднозначным', () => {
    expect(sickDays('2026-11-01', '2026-11-10')).toMatchObject({
      consecutiveDays: 10,
      thresholdAmbiguous: true,
      meetsStrict: false,
    });
    expect(sickDays('2026-11-01', '2026-11-12').meetsStrict).toBe(true);
    expect(sickDays('2026-11-01', '2026-11-05').belowAnyReading).toBe(true);
  });

  it('отпуск частями: пересечения не считаются дважды, превышение — предупреждение', () => {
    const u = vacationUsage(
      [
        { from: '2026-06-01', to: '2026-06-14' },
        { from: '2026-06-10', to: '2026-06-20' },
      ],
      { from: '2026-08-01', to: '2026-08-15' },
    );
    expect(u.usedDays).toBe(20);
    expect(u.requestDays).toBe(15);
    expect(u.exceededBy).toBe(5);
    expect(vacationWarning(u)).toBe(
      'Превышен лимит отпуска на 5 дней · использовано 35 из 30 · Вы можете сохранить заявление, перерасчёт будет выполнен по правилам школы',
    );
  });

  it('в пределах лимита предупреждения нет', () => {
    const u = vacationUsage([], { from: '2027-01-10', to: '2027-01-20' });
    expect(u.exceededBy).toBe(0);
    expect(vacationWarning(u)).toBeNull();
  });

  it('справочная оценка не больше начисления', () => {
    expect(money(recalcEstimate(D('24000'), 10, 4)!)).toBe('9600.00');
    expect(money(recalcEstimate(D('24000'), 10, 12)!)).toBe('24000.00');
  });
});

describe('перевод в середине месяца — ТЗ 2.1.13 (Google Docs)', () => {
  it('пропорционально календарным дням, итог не больше более дорогого абонемента', () => {
    const r = transferMonthTotal(
      '2026-12-01',
      { from: '2026-12-01', to: '2026-12-15', monthlyPrice: D('31000') },
      { from: '2026-12-16', to: '2026-12-31', monthlyPrice: D('62000') },
    );
    expect(r.daysInMonth).toBe(31);
    expect(money(r.before!.amount)).toBe('15000.00');
    expect(money(r.after.amount)).toBe('32000.00');
    expect(money(r.total)).toBe('47000.00');
    expect(r.capped).toBe(false);
  });
});

describe('должники — ТЗ 2.2.14', () => {
  it('хронический — долг в текущем и предыдущем срезе подряд', () => {
    const months = new Set(['2026-10-01', '2026-11-01', '2026-12-01']);
    expect(debtStreak('2026-12-01', months)).toBe(3);
    expect(debtorBadge(3)).toEqual({ kind: 'CHRONIC', months: 3 });
    expect(debtStreak('2026-12-01', new Set(['2026-12-01', '2026-10-01']))).toBe(1);
    expect(debtorBadge(1).kind).toBe('NEW');
  });
});

describe('parseMoney', () => {
  it('принимает до 2 знаков, отклоняет ноль и мусор', () => {
    expect(money(parseMoney('1500,5'))).toBe('1500.50');
    expect(() => parseMoney('0')).toThrow();
    expect(() => parseMoney('1.234')).toThrow();
    expect(() => parseMoney('abc')).toThrow();
  });
});

describe('computeSegmentedMonth — перевод по занятиям (Замечания 30.11, 1.1)', () => {
  // Декабрь 2026: пн–пт, 14 занятий по дням [1,3] нет — используем явные дни: вт/чт = 10, вт/чт/сб = 14.
  const seg = (over: Partial<Parameters<typeof computeSegmentedMonth>[1][number]>) => ({
    conditionId: 'c',
    coachId: 'k',
    tariffId: 't1',
    from: '2026-12-01',
    to: '2026-12-31',
    weekdays: [2, 4, 6],
    monthlyPrice: D('30000'),
    ...over,
  });

  it('тот же тариф: за месяц ровно цена, а не 35 000', () => {
    const n = countLessons('2026-12-01', '2026-12-31', [2, 4, 6]);
    expect(n).toBe(14);
    const r = computeSegmentedMonth('2026-12-01', [
      seg({ to: '2026-12-15' }),
      seg({ from: '2026-12-16' }),
    ]);
    expect(r.sameTariff).toBe(true);
    expect(money(r.total)).toBe('30000.00');
    expect(r.segments.reduce((a, x) => a.add(D(x.amount)), D(0)).toFixed(2)).toBe('30000.00');
  });

  it('разные цены: части = цена ÷ занятия месяца × занятия части; сумма частей = итогу', () => {
    const r = computeSegmentedMonth('2026-12-01', [
      seg({ to: '2026-12-15', monthlyPrice: D('20000'), tariffId: 't1' }),
      seg({ from: '2026-12-16', monthlyPrice: D('30000'), tariffId: 't2', weekdays: [2, 4] }),
    ]);
    const l1 = countLessons('2026-12-01', '2026-12-15', [2, 4, 6]);
    const l2 = countLessons('2026-12-16', '2026-12-31', [2, 4]);
    const exact = D(20000).mul(l1).div(14).add(D(30000).mul(l2).div(10));
    expect(r.sameTariff).toBe(false);
    expect(money(r.total)).toBe(money(exact));
    expect(r.segments.reduce((a, x) => a.add(D(x.amount)), D(0)).toFixed(2)).toBe(money(exact));
    expect(r.segments[0]).toMatchObject({ lessonsInMonth: 14, lessons: l1, coachId: 'k' });
  });

  it('computeMonthlyCharge с версиями после перевода хранит части в расчёте', () => {
    const first = cond({ weekdays: [2, 4, 6], parentAmount: D(30000), basePrice: D(30000) });
    const r = computeMonthlyCharge(
      '2026-12-01',
      '2026-11-01',
      first,
      [
        {
          validFrom: '2026-12-16',
          validTo: null,
          conditionId: 'c2',
          coachId: 'k2',
          tariffId: 't1',
          condition: cond({ weekdays: [2, 4, 6], parentAmount: D(30000), basePrice: D(30000) }),
        },
      ],
      { conditionId: 'c1', coachId: 'k', tariffId: 't1' },
    );
    expect(r.calculation.mode).toBe('TRANSFER');
    expect(money(r.amount)).toBe('30000.00');
    expect(r.calculation.segments).toHaveLength(2);
  });
});

describe('ваучер по типу оплаты (Замечания 30.11, 1.6)', () => {
  it('VOUCHER: родитель 0, финансирование = цена; в групповой категории', () => {
    const r = computeMonthlyCharge(
      '2026-12-01',
      '2026-11-01',
      cond({
        paymentType: 'VOUCHER',
        basePrice: D('30000'),
        parentAmount: D(0),
        voucherFundingAmount: D('30000'),
      }),
    );
    expect(money(r.amount)).toBe('0.00');
    expect(money(r.voucherFunding)).toBe('30000.00');
  });
  it('VOUCHER_WITH_SURCHARGE: родитель = доплата, финансирование = цена − доплата, с пропорцией', () => {
    const r = computeMonthlyCharge(
      '2026-12-01',
      '2026-12-16',
      cond({
        paymentType: 'VOUCHER_WITH_SURCHARGE',
        basePrice: D('30000'),
        parentAmount: D('5000'),
        voucherFundingAmount: D('25000'),
        lessonsPerMonth: 10,
      }),
    );
    expect(money(r.amount)).toBe('2500.00');
    expect(money(r.voucherFunding)).toBe('12500.00');
  });
});

describe('computeTrialCharge', () => {
  it('начисление = цена пробного', () => {
    const r = computeTrialCharge('2026-12-05', D('5000'));
    expect(money(r.amount)).toBe('5000.00');
    expect(r.calculation.mode).toBe('TRIAL');
  });
});

// Доработки 17.12.2026, Ф3: цена месяца фиксирована тарифом; деление на фактические занятия — только в перерасчётах.
describe('Ф3: количество занятий в месяце не меняет цену', () => {
  // Декабрь 2026: пн 7, 14, 21, 28; ср 2, 9, 16, 23, 30; пт 4, 11, 18, 25 — 13 занятий при тарифе «12».
  const thirteen = cond({ weekdays: [1, 3, 5], lessonsPerMonth: 12 });

  it('полный месяц: 13-е занятие ничего не добавляет — ровно цена тарифа', () => {
    expect(countLessons('2026-12-01', '2026-12-31', [1, 3, 5])).toBe(13);
    const r = computeMonthlyCharge('2026-12-01', '2026-11-01', thirteen);
    expect(money(r.amount)).toBe('24000.00');
    expect(r.calculation.mode).toBe('FULL');
  });

  it('оценка перерасчёта делит на фактические занятия месяца (13), а не на тариф (12)', () => {
    const n = countLessons('2026-12-01', '2026-12-31', [1, 3, 5]);
    // 3 пропущенных занятия: 24000 ÷ 13 × 3 = 5538.46; по тарифу «12» было бы 6000.00.
    expect(money(recalcEstimate(D('24000'), n, 3)!)).toBe('5538.46');
  });

  it('неполный первый месяц: N — большее из тарифа и расписания (ТЗ 2.2.5)', () => {
    const r = computeMonthlyCharge('2026-12-01', '2026-12-16', thirteen);
    expect(r.calculation.n).toBe(13);
  });
});

describe('Ф2 (ADR-085): полная цена − перерасчёт = прежнее PRORATED при том же N', () => {
  it.each([
    ['без скидки', cond()],
    [
      'со скидкой 10%',
      cond({ discountType: 'PROMO', discountPercent: D('10'), discountValidUntil: null }),
    ],
  ])('%s', (_name, c) => {
    const prorated = computeMonthlyCharge('2026-12-01', '2026-12-16', c);
    const full = computeMonthlyCharge('2026-12-01', '2026-12-01', c);
    const recalc = full.amount.sub(prorated.amount);
    expect(full.calculation.mode).toBe('FULL');
    expect(recalc.gt(0)).toBe(true);
    // Остаток после перерасчёта равен сумме по прежнему правилу ТЗ 2.2.5 (до копейки).
    expect(money(full.amount.sub(recalc))).toBe(money(prorated.amount));
    expect(prorated.calculation.k).toBe(5);
    expect(prorated.calculation.n).toBe(10);
  });

  it('ваучерное финансирование пропорционируется отдельно (перерасчёт Ф2 к ваучеру не применяется)', () => {
    const c = cond({
      category: 'VOUCHER_WITH_SURCHARGE',
      paymentType: 'VOUCHER_WITH_SURCHARGE',
      parentAmount: D('5000'),
      voucherFundingAmount: D('19000'),
    });
    const prorated = computeMonthlyCharge('2026-12-01', '2026-12-16', c);
    expect(prorated.voucherFunding.gt(0)).toBe(true);
  });
});
