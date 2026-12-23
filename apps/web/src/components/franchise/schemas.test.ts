import { describe, expect, it } from 'vitest';
import { ru } from '@/shared/i18n';
import { createStepSchema, emptyWizardValues } from './registration-schemas';
import { toStepInput } from './registration-mapping';
import { createVersionSchema, emptyVersionValues, toVersionInput } from './version-schema';
import { normalizeDecimal, nullIfEmpty } from './franchise-utils';

describe('схемы шагов мастера', () => {
  const v = emptyWizardValues();

  it('реквизиты: БИН строго 12 цифр', () => {
    const schema = createStepSchema('company', ru);
    const ok = { ...v, company: { legalForm: 'IP', legalName: 'ИП Тест', bin: '123456789012' } };
    expect(schema.safeParse(ok).success).toBe(true);
    expect(schema.safeParse({ ...ok, company: { ...ok.company, bin: '12345' } }).success).toBe(
      false,
    );
    expect(schema.safeParse({ ...ok, company: { ...ok.company, legalForm: '' } }).success).toBe(
      false,
    );
  });

  it('банк: БИК и IBAN по формату сервера', () => {
    const schema = createStepSchema('bank', ru);
    const bank = { bankName: 'Банк', bik: 'ABCDKZKA', iban: 'KZ123456789012345678', kbe: '' };
    expect(schema.safeParse({ ...v, bank }).success).toBe(true);
    expect(schema.safeParse({ ...v, bank: { ...bank, iban: 'kz12' } }).success).toBe(false);
    expect(schema.safeParse({ ...v, bank: { ...bank, bik: 'abc' } }).success).toBe(false);
  });

  it('филиалы: дубли названий без учёта регистра запрещены', () => {
    const schema = createStepSchema('branches', ru);
    const b = (name: string) => ({
      name,
      city: 'Алматы',
      address: 'ул. 1',
      phone: '',
      timeZone: 'Asia/Almaty',
    });
    expect(schema.safeParse({ ...v, branches: [b('Центр'), b('Север')] }).success).toBe(true);
    expect(schema.safeParse({ ...v, branches: [b('Центр'), b('центр')] }).success).toBe(false);
  });

  it('лицензия: дата окончания не раньше даты выдачи', () => {
    const schema = createStepSchema('licenses', ru);
    const l = (issuedAt: string, validUntil: string) => ({
      name: 'Л',
      number: '',
      issuedAt,
      validUntil,
    });
    expect(schema.safeParse({ ...v, licenses: [l('2026-01-01', '2027-01-01')] }).success).toBe(
      true,
    );
    expect(schema.safeParse({ ...v, licenses: [l('2026-01-01', '2025-01-01')] }).success).toBe(
      false,
    );
  });

  it('пустые необязательные поля уходят как null, раздел адресов — только заполненные', () => {
    const values = { ...v, head: { fullName: ' Тестов ', position: '', phone: '', email: '' } };
    expect(toStepInput('head', values)).toEqual({
      head: { fullName: 'Тестов', position: null, phone: null, email: null },
    });
    expect(
      toStepInput('address', { ...v, address: { city: 'Астана', address: '', phone: '' } }),
    ).toEqual({
      company: { city: 'Астана' },
    });
  });
});

describe('схема версии пакета', () => {
  const schema = createVersionSchema(ru);

  it('NONE: ставки не нужны и не отправляются', () => {
    const values = { ...emptyVersionValues(), fixedAmount: '100', percent: '5' };
    expect(schema.safeParse(values).success).toBe(true);
    expect(toVersionInput(values)).toEqual({ features: [], royaltyModel: 'NONE' });
  });

  it('FIXED требует положительную сумму с ≤2 знаками', () => {
    const base = { ...emptyVersionValues(), royaltyModel: 'FIXED' as const };
    expect(schema.safeParse(base).success).toBe(false);
    expect(schema.safeParse({ ...base, fixedAmount: '0' }).success).toBe(false);
    expect(schema.safeParse({ ...base, fixedAmount: '10.123' }).success).toBe(false);
    const ok = { ...base, fixedAmount: '1500,5' };
    expect(schema.safeParse(ok).success).toBe(true);
    expect(toVersionInput(ok).fixedAmount).toBe('1500.5');
  });

  it('процент: 0 < p ≤ 100, до 4 знаков', () => {
    const base = { ...emptyVersionValues(), royaltyModel: 'PERCENT_OF_PAID_MAIN_REVENUE' as const };
    expect(schema.safeParse({ ...base, percent: '100' }).success).toBe(true);
    expect(schema.safeParse({ ...base, percent: '100.0001' }).success).toBe(false);
    expect(schema.safeParse({ ...base, percent: '0' }).success).toBe(false);
    expect(schema.safeParse({ ...base, percent: '7.12345' }).success).toBe(false);
  });
});

describe('утилиты', () => {
  it('normalizeDecimal и nullIfEmpty', () => {
    expect(normalizeDecimal(' 7,5 ')).toBe('7.5');
    expect(nullIfEmpty('  ')).toBeNull();
    expect(nullIfEmpty(' a ')).toBe('a');
  });
});
