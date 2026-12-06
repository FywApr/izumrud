import { describe, expect, it } from 'vitest';
import { Prisma } from '../../../generated/prisma/client.js';
import {
  RuleViolation,
  addMonths,
  classifySale,
  computePrice,
  groupIncompatibility,
  isFirstOfMonth,
  isMonthEnd,
  plannedEndDate,
  resolveDiscount,
  selectPriceVersion,
  tariffAvailableInBranch,
  transferSplit,
  validateSelectedSlots,
  versionsForCoachCategory,
  type PriceVersionCandidate,
  type TariffShape,
} from './enrollment-rules.js';

const D = (v: string | number) => new Prisma.Decimal(v);

describe('даты', () => {
  it('календарные месяцы с переходом через конец месяца', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2026-11-15', 3)).toBe('2027-02-15');
    expect(plannedEndDate('2026-12-01', 1)).toBe('2026-12-31');
  });
  it('плановое окончание — последний день календарного месяца (Замечания 1.1)', () => {
    expect(plannedEndDate('2026-11-25', 1)).toBe('2026-11-30');
    expect(plannedEndDate('2026-11-25', 2)).toBe('2026-12-31');
    expect(plannedEndDate('2026-12-15', 12)).toBe('2027-11-30');
    expect(plannedEndDate('2027-01-31', 1)).toBe('2027-01-31');
    expect(plannedEndDate('2028-01-10', 2)).toBe('2028-02-29');
    expect(isMonthEnd('2026-11-30')).toBe(true);
    expect(isMonthEnd('2026-11-29')).toBe(false);
    expect(isFirstOfMonth('2026-12-01')).toBe(true);
  });
});

describe('выбор версии цены (ТЗ 2.2.1)', () => {
  const v = (p: Partial<PriceVersionCandidate>): PriceVersionCandidate => ({
    id: 'x',
    amount: D(1000),
    surchargeAmount: null,
    effectiveFrom: '2026-01-01',
    scope: 'NETWORK',
    city: null,
    branchIds: [],
    createdAt: new Date('2026-01-01T00:00:00Z'),
    ...p,
  });
  const branch = { id: 'b1', city: 'Алматы' };

  it('берёт цену, действующую на дату оформления, а не будущую', () => {
    const versions = [
      v({ id: 'old', effectiveFrom: '2026-01-01' }),
      v({ id: 'new', effectiveFrom: '2026-12-01', amount: D(1500) }),
    ];
    expect(selectPriceVersion(versions, branch, '2026-11-20')?.id).toBe('old');
    expect(selectPriceVersion(versions, branch, '2026-12-01')?.id).toBe('new');
    expect(selectPriceVersion(versions, branch, '2025-12-31')).toBeNull();
  });

  it('филиальная цена приоритетнее городской, городская — сетевой', () => {
    const versions = [
      v({ id: 'net', effectiveFrom: '2026-06-01' }),
      v({ id: 'city', scope: 'CITY', city: 'Алматы' }),
      v({ id: 'branch', scope: 'BRANCHES', branchIds: ['b1'] }),
      v({ id: 'other', scope: 'BRANCHES', branchIds: ['b2'], effectiveFrom: '2026-10-01' }),
    ];
    expect(selectPriceVersion(versions, branch, '2026-11-01')?.id).toBe('branch');
    expect(selectPriceVersion(versions, { id: 'b3', city: 'Алматы' }, '2026-11-01')?.id).toBe(
      'city',
    );
    expect(selectPriceVersion(versions, { id: 'b3', city: null }, '2026-11-01')?.id).toBe('net');
  });

  it('территория тарифа', () => {
    expect(
      tariffAvailableInBranch(
        { territory: 'BRANCHES', territoryCity: null, branchIds: ['b2'] },
        branch,
      ),
    ).toBe(false);
    expect(
      tariffAvailableInBranch(
        { territory: 'CITY', territoryCity: 'Алматы', branchIds: [] },
        branch,
      ),
    ).toBe(true);
  });
});

describe('совместимость тарифа, группы и дней (ТЗ 2.1.7, 2.1.19)', () => {
  const tariff: TariffShape = {
    category: 'GROUP',
    directionId: 'dir',
    level: 'BEGINNER',
    lessonsPerWeek: 2,
    lessonDurationMinutes: 60,
  };
  const slots = [
    { id: 's1', dayOfWeek: 1, startMinute: 600, endMinute: 660 },
    { id: 's2', dayOfWeek: 3, startMinute: 600, endMinute: 660 },
    { id: 's3', dayOfWeek: 5, startMinute: 600, endMinute: 690 },
  ];
  const group = { directionId: 'dir', level: 'BEGINNER' as const, slots };

  it('совместимый тариф', () => {
    expect(groupIncompatibility(tariff, group)).toBeNull();
  });
  it('разные направление, уровень, длительность, частота', () => {
    expect(groupIncompatibility({ ...tariff, directionId: 'x' }, group)).toMatch(/Направление/);
    expect(groupIncompatibility({ ...tariff, level: 'SPORT' }, group)).toMatch(/Уровень/);
    // Замечания 1.4: тариф короче занятия допустим, длиннее — нет.
    expect(groupIncompatibility({ ...tariff, lessonDurationMinutes: 45 }, group)).toBeNull();
    expect(groupIncompatibility({ ...tariff, lessonDurationMinutes: 120 }, group)).toMatch(
      /не короче/,
    );
    expect(groupIncompatibility({ ...tariff, lessonsPerWeek: 3 }, group)).toBeNull();
    expect(groupIncompatibility({ ...tariff, lessonsPerWeek: 4 }, group)).toMatch(/4 занят/);
    expect(groupIncompatibility({ ...tariff, category: 'INDIVIDUAL' }, group)).toMatch(
      /без группы/,
    );
  });
  it('дни: только из расписания, число по тарифу, без повторов', () => {
    expect(validateSelectedSlots(tariff, slots, ['s2', 's1']).map((s) => s.id)).toEqual([
      's1',
      's2',
    ]);
    expect(() => validateSelectedSlots(tariff, slots, ['s1'])).toThrow(/ровно столько/);
    expect(() => validateSelectedSlots(tariff, slots, ['s1', 'zz'])).toThrow(/отсутствует/);
    expect(() =>
      validateSelectedSlots({ ...tariff, lessonDurationMinutes: 90 }, slots, ['s1', 's3']),
    ).toThrow(/короче/);
    expect(() => validateSelectedSlots(tariff, slots, ['s1', 's1'])).toThrow(/повторяются/);
  });
});

describe('классификация продажи (ТЗ 2.1.10)', () => {
  it('первая продажа без прошлых платных абонементов; пробное не классифицируется', () => {
    expect(classifySale('GROUP', '2026-11-01', []).saleType).toBe('FIRST_SALE');
    expect(classifySale('TRIAL', '2026-11-01', []).saleType).toBeNull();
    expect(
      classifySale('GROUP', '2026-11-01', [
        { id: 't', category: 'SINGLE', status: 'ENDED', endedOn: '2026-10-01' },
      ]).saleType,
    ).toBe('FIRST_SALE');
  });
  it('разрыв < 3 месяцев — продление, ≥ 3 — возврат клиента', () => {
    const ended = (endedOn: string) => [
      { id: 'p', category: 'GROUP' as const, status: 'ENDED' as const, endedOn },
    ];
    expect(classifySale('GROUP', '2026-11-30', ended('2026-09-01')).saleType).toBe('RENEWAL');
    expect(classifySale('GROUP', '2026-12-01', ended('2026-09-01')).saleType).toBe(
      'RETURNING_CLIENT',
    );
    const renewal = classifySale('GROUP', '2026-11-01', ended('2026-10-15'));
    expect(renewal).toMatchObject({ attribution: 'RENEWAL', previousServiceId: 'p' });
  });
  it('действующий абонемент — продление', () => {
    expect(
      classifySale('INDIVIDUAL', '2026-11-01', [
        { id: 'a', category: 'GROUP', status: 'ACTIVE', endedOn: null },
      ]).saleType,
    ).toBe('RENEWAL');
  });
});

describe('скидки (ТЗ 2.1.11)', () => {
  const ctx = {
    category: 'GROUP' as const,
    saleType: 'FIRST_SALE' as const,
    durationMonths: 1,
    startDate: '2026-12-01',
    canGrantSpecial: false,
  };
  it('предоплата 3–6: 10%, только первая продажа и длительность 3–6', () => {
    expect(() => resolveDiscount({ type: 'PREPAY_3_6' }, ctx)).toThrow(/3–6/);
    expect(
      resolveDiscount({ type: 'PREPAY_3_6' }, { ...ctx, durationMonths: 3 }).percent.toString(),
    ).toBe('10');
    expect(() =>
      resolveDiscount({ type: 'PREPAY_3_6' }, { ...ctx, durationMonths: 3, saleType: 'RENEWAL' }),
    ).toThrow(/первой продажи/);
  });
  it('предоплата 12: 15% для любого типа продажи', () => {
    expect(
      resolveDiscount(
        { type: 'PREPAY_12' },
        { ...ctx, durationMonths: 12, saleType: 'RETURNING_CLIENT' },
      ).percent.toString(),
    ).toBe('15');
  });
  it('обязательные поля: срок многодетной, родственник, причина «Другое»', () => {
    expect(() => resolveDiscount({ type: 'LARGE_FAMILY', percent: '10' }, ctx)).toThrow(/срок/);
    expect(() => resolveDiscount({ type: 'FAMILY', percent: '5' }, ctx)).toThrow(/родственника/);
    expect(() => resolveDiscount({ type: 'OTHER', percent: '5' }, ctx)).toThrow(/причину/);
  });
  it('акция истекает через месяц автоматически', () => {
    expect(resolveDiscount({ type: 'PROMO', percent: '20' }, ctx).validUntil).toBe('2026-12-31');
  });
  it('спецусловие — только с правом руководства', () => {
    expect(() =>
      resolveDiscount({ type: 'SPECIAL', percent: '30', reason: 'Решение' }, ctx),
    ).toThrow(RuleViolation);
    expect(
      resolveDiscount(
        { type: 'SPECIAL', percent: '30', reason: 'Решение' },
        { ...ctx, canGrantSpecial: true },
      ).percent.toString(),
    ).toBe('30');
  });
});

describe('стоимость (ТЗ 2.1.11, 2.1.13)', () => {
  it('база − скидка, округление до тиына', () => {
    const p = computePrice('GROUP', D('8800.00'), null, D('12.5'));
    expect(p.discountAmount.toFixed(2)).toBe('1100.00');
    expect(p.finalPrice.toFixed(2)).toBe('7700.00');
    expect(p.parentAmount.toFixed(2)).toBe('7700.00');
    expect(computePrice('GROUP', D('999.99'), null, D('15')).discountAmount.toFixed(2)).toBe(
      '150.00',
    );
  });
  it('ваучер с доплатой: потоки раздельно', () => {
    const p = computePrice('VOUCHER_WITH_SURCHARGE', D('5000'), D('800'), D(0));
    expect(p.voucherFundingAmount.toFixed(2)).toBe('5000.00');
    expect(p.parentAmount.toFixed(2)).toBe('800.00');
    expect(p.finalPrice.toFixed(2)).toBe('5800.00');
    expect(() => computePrice('VOUCHER_WITH_SURCHARGE', D('5000'), null, D(0))).toThrow();
  });
});

describe('ред. 1.1: смешанные уровни группы (ТЗ 2.1.19)', () => {
  const slots = [1, 3].map((d) => ({
    id: `s${d}`,
    dayOfWeek: d,
    startMinute: 1020,
    endMinute: 1080,
  }));
  const sport: TariffShape = {
    category: 'GROUP',
    directionId: 'dir',
    level: 'SPORT',
    lessonsPerWeek: 2,
    lessonDurationMinutes: 60,
  };
  it('без согласованного исключения тариф другого уровня несовместим', () => {
    expect(groupIncompatibility(sport, { directionId: 'dir', level: 'BEGINNER', slots })).toMatch(
      /Уровень/,
    );
  });
  it('дополнительный уровень группы допускает тариф без второй физической группы', () => {
    expect(
      groupIncompatibility(sport, {
        directionId: 'dir',
        level: 'BEGINNER',
        additionalLevels: ['SPORT'],
        slots,
      }),
    ).toBeNull();
  });
  it('исключение по уровню не снимает проверки направления, длительности и частоты', () => {
    const group = {
      directionId: 'dir',
      level: 'BEGINNER' as const,
      additionalLevels: ['SPORT' as const],
      slots,
    };
    expect(groupIncompatibility({ ...sport, directionId: 'other' }, group)).toMatch(/Направление/);
    expect(groupIncompatibility({ ...sport, lessonDurationMinutes: 120 }, group)).toMatch(
      /не короче/,
    );
    expect(groupIncompatibility({ ...sport, lessonsPerWeek: 3 }, group)).toMatch(/3 занят/);
  });
});

describe('ред. 1.1: цена по категории тренера (ТЗ 2.2.3)', () => {
  const v = (
    id: string,
    coachCategoryId: string | null,
    amount: number,
  ): PriceVersionCandidate => ({
    id,
    amount: D(amount),
    surchargeAmount: null,
    effectiveFrom: '2026-01-01',
    scope: 'NETWORK',
    city: null,
    branchIds: [],
    createdAt: new Date('2026-01-01T00:00:00Z'),
    coachCategoryId,
  });
  const versions = [v('base', null, 2000), v('high', 'cat-high', 5000), v('first', 'cat-1', 3500)];
  const branch = { id: 'b1', city: null };
  it('применяется версия категории тренера внутри одного тарифа', () => {
    const pick = (cat: string) =>
      selectPriceVersion(versionsForCoachCategory(versions, true, cat), branch, '2026-11-25')?.id;
    expect(pick('cat-high')).toBe('high');
    expect(pick('cat-1')).toBe('first');
  });
  it('без категории у тренера цена не подставляется', () => {
    expect(() => versionsForCoachCategory(versions, true, null)).toThrow(RuleViolation);
    expect(
      selectPriceVersion(
        versionsForCoachCategory(versions, true, 'cat-unknown'),
        branch,
        '2026-11-25',
      ),
    ).toBeNull();
  });
  it('обычный тариф игнорирует версии категорий', () => {
    expect(
      selectPriceVersion(
        versionsForCoachCategory(versions, false, 'cat-high'),
        branch,
        '2026-11-25',
      )?.id,
    ).toBe('base');
  });
});

describe('ред. 1.1: две части месяца при переводе (ТЗ 2.1.13)', () => {
  const side = (price: number, perWeek = 2, validFrom = '2026-10-01') => ({
    validFrom,
    monthlyPrice: D(price),
    tariffName: `t${perWeek}`,
    lessonsPerWeek: perWeek,
    lessonsPerMonth: perWeek * 4,
  });
  it('середина месяца: до даты перевода — прежние условия, с даты — новые', () => {
    const split = transferSplit('2026-12-15', side(20000), side(27000, 3, '2026-12-15'));
    expect(split.month).toBe('2026-12');
    expect(split.before).toMatchObject({ from: '2026-12-01', to: '2026-12-14', tariff: 't2' });
    expect(split.after).toMatchObject({ from: '2026-12-15', to: '2026-12-31', tariff: 't3' });
    expect(split.before!.monthlyPrice.toFixed(2)).toBe('20000.00');
    // Стоимость различается, правило лимита не утверждено — нужно финансовое решение.
    expect(split.financeDecisionRequired).toBe(true);
  });
  it('та же стоимость и частота — решение не требуется', () => {
    expect(transferSplit('2026-12-15', side(20000), side(20000)).financeDecisionRequired).toBe(
      false,
    );
  });
  it('перевод с первого числа — месяц не делится', () => {
    const split = transferSplit('2027-01-01', side(20000), side(27000, 3));
    expect(split.before).toBeNull();
    expect(split.financeDecisionRequired).toBe(false);
  });
  it('условия начались в том же месяце — первая часть с даты начала', () => {
    const split = transferSplit('2026-12-20', side(20000, 2, '2026-12-10'), side(27000, 3));
    expect(split.before).toMatchObject({ from: '2026-12-10', to: '2026-12-19' });
  });
});

describe('время ребёнка внутри занятия (Замечания 1.4)', () => {
  const tariff: TariffShape = {
    category: 'GROUP',
    directionId: null,
    level: null,
    lessonsPerWeek: 1,
    lessonDurationMinutes: 60,
  };
  const slot = { id: 's1', dayOfWeek: 1, startMinute: 1020, endMinute: 1140 };
  it('шаг 15 минут, в пределах занятия', () => {
    for (const start of [1020, 1035, 1050, 1080]) {
      const [r] = validateSelectedSlots(
        tariff,
        [slot],
        ['s1'],
        [{ slotId: 's1', childStartMinute: start }],
      );
      expect(r).toMatchObject({ childStartMinute: start, childEndMinute: start + 60 });
    }
    expect(() =>
      validateSelectedSlots(tariff, [slot], ['s1'], [{ slotId: 's1', childStartMinute: 1030 }]),
    ).toThrow(/шагом 15/);
    expect(() =>
      validateSelectedSlots(tariff, [slot], ['s1'], [{ slotId: 's1', childStartMinute: 1095 }]),
    ).toThrow(/за пределы/);
    expect(() =>
      validateSelectedSlots(tariff, [slot], ['s1'], [{ slotId: 's1', childStartMinute: 1000 }]),
    ).toThrow(/внутри занятия/);
  });
  it('время не хранится, если ребёнок занимается всё занятие', () => {
    const whole = { ...slot, endMinute: 1080 };
    const [r] = validateSelectedSlots(tariff, [whole], ['s1']);
    expect(r!.childStartMinute).toBeNull();
    expect(r!.childEndMinute).toBeNull();
  });
});

describe('типы оплаты — ваучер (Замечания 1.6)', () => {
  it('ваучер: родитель 0, финансирование = цена, скидка не применяется', () => {
    const p = computePrice('GROUP', D('20000'), null, D('10'), {
      type: 'VOUCHER',
      surchargeAmount: null,
    });
    expect(p.parentAmount.toFixed(2)).toBe('0.00');
    expect(p.voucherFundingAmount.toFixed(2)).toBe('20000.00');
    expect(p.finalPrice.toFixed(2)).toBe('20000.00');
    expect(p.discountAmount.toFixed(2)).toBe('0.00');
  });
  it('ваучер с доплатой: родитель = доплата из справочника, остальное — финансирование', () => {
    const p = computePrice('GROUP', D('20000'), null, D('0'), {
      type: 'VOUCHER_WITH_SURCHARGE',
      surchargeAmount: D('5000'),
    });
    expect(p.parentAmount.toFixed(2)).toBe('5000.00');
    expect(p.voucherFundingAmount.toFixed(2)).toBe('15000.00');
    expect(p.finalPrice.toFixed(2)).toBe('20000.00');
    expect(p.surchargeAmount.toFixed(2)).toBe('0.00');
    expect(() =>
      computePrice('GROUP', D('3000'), null, D('0'), {
        type: 'VOUCHER_WITH_SURCHARGE',
        surchargeAmount: D('5000'),
      }),
    ).toThrow(/превышать/);
    expect(() =>
      computePrice('GROUP', D('3000'), null, D('0'), {
        type: 'VOUCHER_WITH_SURCHARGE',
        surchargeAmount: null,
      }),
    ).toThrow(/справочника/);
  });
  it('обычная оплата не меняется', () => {
    const p = computePrice('GROUP', D('20000'), null, D('10'));
    expect(p.finalPrice.toFixed(2)).toBe('18000.00');
    expect(p.parentAmount.toFixed(2)).toBe('18000.00');
  });
});
