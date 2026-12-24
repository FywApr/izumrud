import { describe, expect, it } from 'vitest';
import { Decimal } from '../../finance/domain/money.js';
import {
  attribute,
  resolveChargeShares,
  splitByWeights,
  type AttributionAllocation,
  type AttributionCharge,
  type AttributionReversal,
} from './attribution.js';

const d = (v: string | number) => new Decimal(v);
const T0 = new Date('2027-03-01T08:00:00Z');
const CUT = new Date('2027-03-20T00:00:00Z');
const MON = [1, 3, 5];

function charge(over: Partial<AttributionCharge> & { id: string }): AttributionCharge {
  return {
    childId: 'child-1',
    serviceId: 'svc-1',
    period: '2027-03-01',
    category: 'GROUP',
    amount: d('30000'),
    adjustments: [],
    createdAt: T0,
    isTrial: false,
    trialCoachId: null,
    conditionGroupId: 'grp-1',
    conditionCoachId: 'coach-old',
    serviceCoachId: 'coach-old',
    groupHistory: [],
    calculation: { mode: 'FULL', from: '2027-03-01', to: '2027-03-31', weekdays: MON },
    ...over,
  };
}
function alloc(
  over: Partial<AttributionAllocation> & { id: string; chargeId: string },
): AttributionAllocation {
  return {
    amount: d('10000'),
    source: 'PAYMENT',
    createdAt: new Date('2027-03-05T00:00:00Z'),
    revokedAt: null,
    ...over,
  };
}
const sumD = (xs: Decimal[]) => xs.reduce((a, x) => a.add(x), d(0));

describe('splitByWeights', () => {
  it('сумма частей равна сумме, остаток — наибольшему дробному', () => {
    const parts = splitByWeights(d('100.00'), [d(1), d(1), d(1)]);
    expect(parts.map((p) => p.toFixed(2))).toEqual(['33.34', '33.33', '33.33']);
    expect(sumD(parts).toFixed(2)).toBe('100.00');
  });
  it('отрицательная сумма делится симметрично', () => {
    const parts = splitByWeights(d('-100.00'), [d(1), d(2)]);
    expect(sumD(parts).toFixed(2)).toBe('-100.00');
  });
  it('нулевые веса — всё первой части', () => {
    expect(splitByWeights(d('5'), [d(0), d(0)]).map(String)).toEqual(['5', '0']);
  });
});

describe('resolveChargeShares: приоритеты', () => {
  it('групповая услуга без истории → тренер условий (резерв)', () => {
    const r = resolveChargeShares(charge({ id: 'c' }));
    expect(r).toMatchObject({
      kind: 'SHARES',
      shares: [{ coachId: 'coach-old', basis: 'CONDITION_COACH' }],
    });
  });
  it('история группы важнее устаревшего снимка условий', () => {
    const r = resolveChargeShares(
      charge({ id: 'c', groupHistory: [{ coachId: 'coach-new', from: '2026-01-01', to: null }] }),
    );
    expect(r).toMatchObject({ shares: [{ coachId: 'coach-new', basis: 'GROUP_HISTORY' }] });
  });
  it('сегменты перевода важнее истории', () => {
    const r = resolveChargeShares(
      charge({
        id: 'c',
        groupHistory: [{ coachId: 'coach-h', from: '2026-01-01', to: null }],
        calculation: {
          mode: 'TRANSFER',
          segments: [
            { coachId: 'A', amount: '12000.00' },
            { coachId: 'B', amount: '18000.00' },
          ],
        },
      }),
    );
    expect(r.kind === 'SHARES' && r.shares.map((s) => [s.coachId, s.basis])).toEqual([
      ['A', 'SEGMENT'],
      ['B', 'SEGMENT'],
    ]);
  });
  it('индивидуальная услуга — тренер услуги, история группы не используется', () => {
    const r = resolveChargeShares(
      charge({
        id: 'c',
        category: 'INDIVIDUAL',
        conditionCoachId: null,
        serviceCoachId: 'coach-ind',
        groupHistory: [{ coachId: 'coach-h', from: '2026-01-01', to: null }],
      }),
    );
    expect(r).toMatchObject({ shares: [{ coachId: 'coach-ind', basis: 'SERVICE_COACH' }] });
  });
  it('нет тренера нигде → coachId = null', () => {
    const r = resolveChargeShares(
      charge({ id: 'c', conditionCoachId: null, serviceCoachId: null }),
    );
    expect(r).toMatchObject({ shares: [{ coachId: null }] });
  });
  it('пробное исключено по умолчанию и включается политикой', () => {
    const c = charge({ id: 't', isTrial: true, trialCoachId: 'tc', conditionGroupId: null });
    expect(resolveChargeShares(c)).toEqual({ kind: 'EXCLUDED', reason: 'TRIAL' });
    expect(resolveChargeShares(c, { includeTrials: true })).toMatchObject({
      shares: [{ coachId: 'tc', basis: 'TRIAL_COACH' }],
    });
  });
});

describe('смена тренера группы в середине периода', () => {
  // Март 2027: пн/ср/пт. До 14-го — coach-old, с 15-го — coach-new.
  const history = [
    { coachId: 'coach-old', from: '2026-01-01', to: '2027-03-14' },
    { coachId: 'coach-new', from: '2027-03-15', to: null },
  ];
  it('вес — занятия ребёнка в каждом интервале', () => {
    const c = charge({ id: 'c', groupHistory: history });
    const r = resolveChargeShares(c);
    // пн/ср/пт 1..14 марта 2027 (1 марта — понедельник): 1,3,5,8,10,12 = 6; с 15-го по 31-е: 17 − 6 = 11 из 17? проверяем суммой
    expect(r.kind).toBe('SHARES');
    if (r.kind !== 'SHARES') return;
    const w = Object.fromEntries(r.shares.map((s) => [s.coachId, s.weight.toNumber()]));
    expect(w['coach-old']).toBe(6);
    expect(w['coach-new']! + w['coach-old']!).toBe(14);
  });
  it('оплата делится пропорционально, сумма сохраняется', () => {
    const c = charge({ id: 'c', groupHistory: history });
    const res = attribute({
      charges: [c],
      allocations: [alloc({ id: 'a1', chargeId: 'c', amount: d('14000.00') })],
      cutoff: CUT,
    });
    expect(res.actualByCoach.get('coach-old')!.toFixed(2)).toBe('6000.00');
    expect(res.actualByCoach.get('coach-new')!.toFixed(2)).toBe('8000.00');
    expect(res.totals.attributed.toFixed(2)).toBe('14000.00');
  });
  it('часть окна без истории уходит резервному тренеру', () => {
    const c = charge({
      id: 'c',
      groupHistory: [{ coachId: 'coach-new', from: '2027-03-15', to: null }],
    });
    const r = resolveChargeShares(c);
    if (r.kind !== 'SHARES') throw new Error();
    expect(r.shares.map((s) => s.coachId).sort()).toEqual(['coach-new', 'coach-old']);
  });
});

describe('перевод внутри месяца (сегменты)', () => {
  it('оплата и ожидание делятся по суммам сегментов', () => {
    const c = charge({
      id: 'c',
      amount: d('30000.00'),
      calculation: {
        mode: 'TRANSFER',
        segments: [
          { coachId: 'A', amount: '10000.01' },
          { coachId: 'B', amount: '19999.99' },
        ],
      },
    });
    const res = attribute({
      charges: [c],
      allocations: [alloc({ id: 'a1', chargeId: 'c', amount: d('15000.00') })],
      cutoff: CUT,
    });
    expect(res.expectedByCoach.get('A')!.toFixed(2)).toBe('10000.01');
    expect(res.expectedByCoach.get('B')!.toFixed(2)).toBe('19999.99');
    expect(sumD([...res.actualByCoach.values()]).toFixed(2)).toBe('15000.00');
    const b = res.breakdown.find((x) => x.coachId === 'A')!;
    expect(b.debt.toFixed(2)).toBe(b.expected.sub(b.paid).toFixed(2));
  });
});

describe('частичные оплаты, несколько услуг, отзыв, остаток счёта', () => {
  const c1 = charge({ id: 'c1', amount: d('30000'), serviceId: 's1', childId: 'k1' });
  const c2 = charge({
    id: 'c2',
    amount: d('20000'),
    serviceId: 's2',
    childId: 'k2',
    conditionCoachId: 'coach-2',
    serviceCoachId: 'coach-2',
    conditionGroupId: null,
    category: 'INDIVIDUAL',
  });
  it('частичная оплата: ожидаемо vs факт, разница по детям', () => {
    const res = attribute({
      charges: [c1, c2],
      allocations: [
        alloc({ id: 'a1', chargeId: 'c1', amount: d('10000') }),
        alloc({ id: 'a2', chargeId: 'c2', amount: d('20000') }),
      ],
      cutoff: CUT,
    });
    expect(res.expectedByCoach.get('coach-old')!.toFixed(2)).toBe('30000.00');
    expect(res.actualByCoach.get('coach-old')!.toFixed(2)).toBe('10000.00');
    expect(res.actualByCoach.get('coach-2')!.toFixed(2)).toBe('20000.00');
    const debt = res.breakdown.filter((b) => b.debt.gt(0));
    expect(debt).toHaveLength(1);
    expect(debt[0]).toMatchObject({ childId: 'k1', chargeId: 'c1' });
    expect(debt[0]!.debt.toFixed(2)).toBe('20000.00');
  });
  it('распределение, отозванное до cutoff, не входит; отозванное после cutoff — входит', () => {
    const res = attribute({
      charges: [c1],
      allocations: [
        alloc({ id: 'a1', chargeId: 'c1', revokedAt: new Date('2027-03-10T00:00:00Z') }),
        alloc({
          id: 'a2',
          chargeId: 'c1',
          amount: d('5000'),
          revokedAt: new Date('2027-03-25T00:00:00Z'),
        }),
      ],
      cutoff: CUT,
    });
    expect(res.totals.activeAllocations.toFixed(2)).toBe('5000.00');
    expect(res.totals.attributed.toFixed(2)).toBe('5000.00');
  });
  it('распределение, созданное после cutoff, не входит', () => {
    const res = attribute({
      charges: [c1],
      allocations: [
        alloc({ id: 'a1', chargeId: 'c1', createdAt: new Date('2027-03-21T00:00:00Z') }),
      ],
      cutoff: CUT,
    });
    expect(res.totals.attributed.toFixed(2)).toBe('0.00');
  });
  it('зачёт остатка (BALANCE) входит в факт и помечается источником', () => {
    const res = attribute({
      charges: [c1],
      allocations: [
        alloc({ id: 'a1', chargeId: 'c1', amount: d('7000') }),
        alloc({ id: 'a2', chargeId: 'c1', amount: d('3000'), source: 'BALANCE' }),
      ],
      cutoff: CUT,
    });
    expect(res.totals.attributed.toFixed(2)).toBe('10000.00');
    expect(res.totals.attributedFromBalance.toFixed(2)).toBe('3000.00');
  });
  it('переплата (нераспределённый остаток) в базу не входит — только распределения', () => {
    // Оплата 50000 на счёт, распределено 30000 на начисление; остаток 20000 — не распределение.
    const res = attribute({
      charges: [c1],
      allocations: [alloc({ id: 'a1', chargeId: 'c1', amount: d('30000') })],
      cutoff: CUT,
    });
    expect(res.totals.attributed.toFixed(2)).toBe('30000.00');
    expect(res.breakdown[0]!.debt.toFixed(2)).toBe('0.00');
  });
  it('корректировка уменьшает ожидаемое; корректировка после cutoff не учитывается', () => {
    const adj = charge({
      id: 'c1',
      adjustments: [
        { amount: d('-5000'), createdAt: new Date('2027-03-10T00:00:00Z') },
        { amount: d('-1000'), createdAt: new Date('2027-03-25T00:00:00Z') },
      ],
    });
    const res = attribute({ charges: [adj], allocations: [], cutoff: CUT });
    expect(res.totals.expectedNet.toFixed(2)).toBe('25000.00');
  });
  it('нет тренера → неатрибутируемо; сумма сходится', () => {
    const orphan = charge({ id: 'o', conditionCoachId: null, serviceCoachId: null });
    const res = attribute({
      charges: [orphan],
      allocations: [alloc({ id: 'a1', chargeId: 'o', amount: d('1234.56') })],
      cutoff: CUT,
    });
    expect(res.unattributable).toHaveLength(1);
    expect(res.totals.unattributable.toFixed(2)).toBe('1234.56');
    expect(res.totals.attributed.toFixed(2)).toBe('0.00');
  });
  it('пробное по умолчанию исключено и отражено отдельной суммой', () => {
    const trial = charge({
      id: 't',
      isTrial: true,
      trialCoachId: 'tc',
      conditionGroupId: null,
      amount: d('3000'),
    });
    const res = attribute({
      charges: [trial],
      allocations: [alloc({ id: 'a1', chargeId: 't', amount: d('3000') })],
      cutoff: CUT,
    });
    expect(res.totals.excludedTrial.toFixed(2)).toBe('3000.00');
    expect(res.totals.attributed.toFixed(2)).toBe('0.00');
    expect(res.totals.expectedExcludedTrial.toFixed(2)).toBe('3000.00');
  });
});

describe('возвраты как отрицательные строки', () => {
  it('возврат после cutoff не учитывается; до cutoff — отрицательная строка тому же тренеру', () => {
    const c = charge({ id: 'c' });
    const reversals: AttributionReversal[] = [
      { id: 'r1', chargeId: 'c', amount: d('2000'), at: new Date('2027-03-15T00:00:00Z') },
      { id: 'r2', chargeId: 'c', amount: d('900'), at: new Date('2027-03-25T00:00:00Z') },
    ];
    const res = attribute({
      charges: [c],
      allocations: [alloc({ id: 'a1', chargeId: 'c', amount: d('10000') })],
      reversals,
      cutoff: CUT,
    });
    expect(res.actualByCoach.get('coach-old')!.toFixed(2)).toBe('8000.00');
    expect(res.totals.reversals.toFixed(2)).toBe('2000.00');
    expect(res.lines.filter((l) => l.kind === 'REFUND_REVERSAL')).toHaveLength(1);
  });
});

// --------------------------------------------------------------------------- свойства
function lcg(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

describe('инвариант: Σ атрибутированного + неатрибутируемого + исключённого = Σ активных распределений', () => {
  it('случайные наборы (детерминированный генератор), Decimal без потерь', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const rnd = lcg(seed);
      const pick = <T>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)]!;
      const cents = (max: number) =>
        d(Math.floor(rnd() * max))
          .div(100)
          .add(d('0.01'));
      const charges: AttributionCharge[] = [];
      for (let i = 0; i < 1 + Math.floor(rnd() * 6); i++) {
        const kind = pick(['seg', 'hist', 'direct', 'none', 'trial'] as const);
        const base = charge({
          id: `c${i}`,
          childId: `k${i % 3}`,
          amount: cents(5_000_000),
        });
        if (kind === 'seg') {
          base.calculation = {
            mode: 'TRANSFER',
            segments: [
              { coachId: 'A', amount: cents(100000).toFixed(2) },
              { coachId: pick(['B', null]), amount: cents(100000).toFixed(2) },
              { coachId: 'C', amount: cents(100000).toFixed(2) },
            ],
          };
        } else if (kind === 'hist') {
          base.groupHistory = [
            {
              coachId: 'A',
              from: '2027-01-01',
              to: `2027-03-${String(1 + Math.floor(rnd() * 28)).padStart(2, '0')}`,
            },
            { coachId: 'B', from: '2027-03-29', to: null },
          ];
        } else if (kind === 'direct') {
          base.category = 'INDIVIDUAL';
          base.conditionCoachId = pick(['A', 'B']);
        } else if (kind === 'none') {
          base.conditionCoachId = null;
          base.serviceCoachId = null;
        } else {
          base.isTrial = true;
          base.trialCoachId = 'A';
        }
        charges.push(base);
      }
      const allocations: AttributionAllocation[] = [];
      for (let i = 0; i < Math.floor(rnd() * 14); i++) {
        allocations.push(
          alloc({
            id: `a${String(i).padStart(3, '0')}`,
            chargeId: pick(charges).id,
            amount: cents(2_000_000),
            source: pick(['PAYMENT', 'BALANCE'] as const),
            createdAt: new Date(Date.UTC(2027, 2, 1 + Math.floor(rnd() * 28))),
            revokedAt:
              rnd() < 0.25 ? new Date(Date.UTC(2027, 2, 1 + Math.floor(rnd() * 28))) : null,
          }),
        );
      }
      const res = attribute({ charges, allocations, cutoff: new Date('2027-03-15T00:00:00Z') });
      const lhs = res.totals.attributed
        .add(res.totals.unattributable)
        .add(res.totals.excludedTrial);
      expect(lhs.toFixed(2), `seed ${seed}`).toBe(res.totals.activeAllocations.toFixed(2));
      expect(sumD([...res.actualByCoach.values()]).toFixed(2)).toBe(
        res.totals.attributed.toFixed(2),
      );
      expect(sumD(res.lines.map((l) => l.amount)).toFixed(2)).toBe(
        res.totals.attributed.toFixed(2),
      );
      // Ожидаемое тоже сходится.
      const exp = res.totals.expectedAttributed
        .add(res.totals.expectedUnattributable)
        .add(res.totals.expectedExcludedTrial);
      expect(exp.toFixed(2), `seed ${seed}`).toBe(res.totals.expectedNet.toFixed(2));
      // Повторный вызов даёт тот же результат (идемпотентность).
      const again = attribute({ charges, allocations, cutoff: new Date('2027-03-15T00:00:00Z') });
      expect(again.totals.attributed.toFixed(2)).toBe(res.totals.attributed.toFixed(2));
    }
  });
});

describe('З3: перевод внутри месяца при уже сформированном начислении', () => {
  const dec = (over: Partial<AttributionCharge> = {}) =>
    charge({
      id: 'dec',
      period: '2026-12-01',
      createdAt: new Date('2026-12-01T03:00:00Z'),
      calculation: { mode: 'FULL', from: '2026-12-01', to: '2026-12-31', weekdays: MON },
      transferChain: [
        {
          validFrom: null,
          groupId: 'grp-old',
          coachId: 'coach-old',
          weekdays: MON,
          monthlyPrice: d('30000'),
          history: [],
        },
        {
          validFrom: '2026-12-28',
          groupId: 'grp-new',
          coachId: 'coach-new',
          weekdays: MON,
          monthlyPrice: d('30000'),
          history: [],
        },
      ],
      ...over,
    });
  const a = alloc({
    id: 'p1',
    chargeId: 'dec',
    amount: d('30000'),
    createdAt: new Date('2026-12-05T00:00:00Z'),
  });

  it('база делится по занятиям до/с даты перевода (11 и 2 из 13)', () => {
    const r = resolveChargeShares(dec());
    expect(r.kind).toBe('SHARES');
    const res = attribute({
      charges: [dec()],
      allocations: [a],
      cutoff: new Date('2026-12-31T00:00:00Z'),
    });
    expect(res.actualByCoach.get('coach-old')!.toFixed(2)).toBe('25384.62');
    expect(res.actualByCoach.get('coach-new')!.toFixed(2)).toBe('4615.38');
    expect(sumD([...res.actualByCoach.values()]).toFixed(2)).toBe('30000.00');
  });

  it('без перевода в окне — прежнее поведение (один тренер)', () => {
    const { transferChain: _omit, ...plain } = dec();
    const res = attribute({
      charges: [plain],
      allocations: [a],
      cutoff: new Date('2026-12-31T00:00:00Z'),
    });
    expect([...res.actualByCoach.keys()]).toEqual(['coach-old']);
  });

  it('сегменты начисления (перевод до начисления) имеют приоритет над цепочкой', () => {
    const c = dec({
      calculation: {
        mode: 'TRANSFER',
        from: '2026-12-01',
        to: '2026-12-31',
        weekdays: MON,
        segments: [
          { coachId: 'coach-x', amount: '10000' },
          { coachId: 'coach-y', amount: '20000' },
        ],
      },
    });
    const res = attribute({
      charges: [c],
      allocations: [a],
      cutoff: new Date('2026-12-31T00:00:00Z'),
    });
    expect(res.actualByCoach.get('coach-y')!.toFixed(2)).toBe('20000.00');
  });

  it('разные цены частей учитываются весом', () => {
    const c = dec();
    c.transferChain![1]!.monthlyPrice = d('60000');
    const res = attribute({
      charges: [c],
      allocations: [a],
      cutoff: new Date('2026-12-31T00:00:00Z'),
    });
    // 11/13*30000 : 2/13*60000 = 330000 : 120000
    expect(res.actualByCoach.get('coach-new')!.toFixed(2)).toBe('8000.00');
  });

  it('при смене тренера группы внутри части — деление по истории', () => {
    const c = dec();
    c.transferChain![0]!.history = [
      { coachId: 'coach-h1', from: '2020-01-01', to: '2026-12-14' },
      { coachId: 'coach-h2', from: '2026-12-15', to: null },
    ];
    const res = attribute({
      charges: [c],
      allocations: [a],
      cutoff: new Date('2026-12-31T00:00:00Z'),
    });
    expect(res.actualByCoach.has('coach-old')).toBe(false);
    expect(sumD([...res.actualByCoach.values()]).toFixed(2)).toBe('30000.00');
    expect(Number(res.actualByCoach.get('coach-new')!.toFixed(2))).toBeCloseTo(4615.38, 1);
  });
});
