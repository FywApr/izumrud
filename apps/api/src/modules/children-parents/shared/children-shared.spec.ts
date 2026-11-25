import { describe, expect, it } from 'vitest';
import type { AppConfig } from '../../../config/app-config.service.js';
import { detectMime, sanitizeFileName } from './file-validation.js';
import { iinCheckDigit, isValidIin } from './iin.js';
import {
  ageOn,
  birthDateRangeForAge,
  buildSearchName,
  normalizePhone,
  parseDateOnly,
  phoneSearchDigits,
} from './normalize.js';
import { computeMedicalStatus, type ClearanceDoc } from './medical.js';
import { PiiCryptoService } from './pii-crypto.service.js';

/** Синтетический ИИН с корректной контрольной цифрой (не принадлежит реальному лицу намеренно). */
export function syntheticIin(prefix11: string): string {
  const digits = prefix11.split('').map(Number);
  const control = iinCheckDigit(digits);
  if (control === null) throw new Error('Префикс не даёт допустимый ИИН');
  return `${prefix11}${control}`;
}

describe('ИИН', () => {
  it('принимает ИИН с корректной контрольной цифрой и отклоняет искажённый', () => {
    const iin = syntheticIin('15010150000');
    expect(isValidIin(iin)).toBe(true);
    const broken = `${iin.slice(0, 11)}${(Number(iin[11]) + 1) % 10}`;
    expect(isValidIin(broken)).toBe(false);
  });

  it('отклоняет неверный формат и некорректную дату', () => {
    expect(isValidIin('12345')).toBe(false);
    expect(isValidIin('abcdefghijkl')).toBe(false);
    expect(isValidIin(syntheticIin('15130150000'))).toBe(false); // 13-й месяц
  });
});

describe('нормализация', () => {
  it('телефоны Казахстана приводятся к +7XXXXXXXXXX', () => {
    expect(normalizePhone('8 (701) 000-00-01')).toBe('+77010000001');
    expect(normalizePhone('+7 701 000 00 01')).toBe('+77010000001');
    expect(normalizePhone('7010000001')).toBe('+77010000001');
    expect(normalizePhone('123')).toBeNull();
    expect(phoneSearchDigits('87010000001')).toBe('77010000001');
    expect(phoneSearchDigits('12')).toBeNull();
  });

  it('строка поиска: нижний регистр и ё→е', () => {
    expect(buildSearchName('Тестовёва', 'Алёна', null)).toBe('тестовева алена');
  });

  it('возраст считается по полным годам', () => {
    expect(ageOn('2015-06-10', '2026-06-09')).toBe(10);
    expect(ageOn('2015-06-10', '2026-06-10')).toBe(11);
  });

  it('диапазон дат рождения для возраста включает границы', () => {
    const range = birthDateRangeForAge('2026-11-16', 7, 8);
    // 7 полных лет: родился не позже 2019-11-16; не старше 8: родился не раньше 2017-11-17
    expect(range.lte).toEqual(parseDateOnly('2019-11-16'));
    expect(range.gte).toEqual(parseDateOnly('2017-11-17'));
  });
});

describe('медицинский допуск (ТЗ 2.1.28)', () => {
  const d = (v: string) => parseDateOnly(v);
  const doc = (expiresAt: string | null, extra: Partial<ClearanceDoc> = {}): ClearanceDoc => ({
    validFrom: null,
    expiresAt: expiresAt ? d(expiresAt) : null,
    verificationStatus: 'PENDING',
    ...extra,
  });
  const today = '2026-11-16';
  it('нет документов или все истекли — «Нет действующего допуска»', () => {
    expect(computeMedicalStatus([], [], today)).toEqual({ status: 'NONE', validUntil: null });
    expect(computeMedicalStatus([doc('2026-01-01')], [], today).status).toBe('NONE');
  });
  it('действующий более 14 дней — «Допущен», бессрочный — тоже', () => {
    expect(computeMedicalStatus([doc('2026-01-01'), doc('2027-01-01')], [], today)).toEqual({
      status: 'CLEARED',
      validUntil: '2027-01-01',
    });
    expect(computeMedicalStatus([doc(null)], [], today)).toEqual({
      status: 'CLEARED',
      validUntil: null,
    });
  });
  it('заканчивается в ближайшие 14 дней — «Истекает»; день окончания включается', () => {
    expect(computeMedicalStatus([doc('2026-11-30')], [], today).status).toBe('EXPIRING');
    expect(computeMedicalStatus([doc('2026-12-01')], [], today).status).toBe('CLEARED');
    expect(computeMedicalStatus([doc('2026-11-16')], [], today).status).toBe('EXPIRING');
    expect(computeMedicalStatus([doc('2026-11-15')], [], today).status).toBe('NONE');
  });
  it('отклонённый проверкой и ещё не начавший действовать документ не дают допуска', () => {
    expect(
      computeMedicalStatus([doc('2027-01-01', { verificationStatus: 'REJECTED' })], [], today)
        .status,
    ).toBe('NONE');
    expect(
      computeMedicalStatus([doc('2027-01-01', { validFrom: d('2026-12-01') })], [], today).status,
    ).toBe('NONE');
  });
  it('ручное отстранение — «Временно отстранён» поверх действующего допуска', () => {
    const suspension = { startsOn: d('2026-11-10'), endsOn: d('2026-11-20'), liftedAt: null };
    expect(computeMedicalStatus([doc('2027-01-01')], [suspension], today)).toEqual({
      status: 'SUSPENDED',
      validUntil: '2027-01-01',
      suspendedUntil: '2026-11-20',
    });
    expect(
      computeMedicalStatus([doc('2027-01-01')], [{ ...suspension, liftedAt: new Date() }], today)
        .status,
    ).toBe('CLEARED');
  });
});

describe('файлы', () => {
  it('тип определяется по сигнатуре, а не по расширению', () => {
    expect(detectMime(Buffer.from('%PDF-1.7 test'))).toBe('application/pdf');
    expect(detectMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(detectMime(Buffer.from('<html>evil</html>'))).toBeNull();
  });

  it('имя файла очищается от путей и управляющих символов', () => {
    expect(sanitizeFileName('../../etc/passwd', 'x')).toBe('passwd');
    expect(sanitizeFileName('справка "2026".pdf', 'x')).toBe('справка 2026.pdf');
    expect(sanitizeFileName('', 'fallback')).toBe('fallback');
  });
});

describe('PiiCryptoService', () => {
  const config = {
    get: (key: string) =>
      key === 'PII_ENCRYPTION_KEY'
        ? Buffer.alloc(32, 3).toString('base64')
        : Buffer.alloc(32, 4).toString('base64'),
  } as unknown as AppConfig;
  const crypto = new PiiCryptoService(config);

  it('шифрует ИИН недетерминированно и расшифровывает обратно', () => {
    const iin = syntheticIin('15010150000');
    const a = crypto.encryptIin(iin);
    const b = crypto.encryptIin(iin);
    expect(a.ciphertext).not.toBe(b.ciphertext);
    expect(a.ciphertext).not.toContain(iin);
    expect(crypto.decryptIin(a.ciphertext, a.keyVersion)).toBe(iin);
  });

  it('HMAC детерминирован и не содержит ИИН', () => {
    const iin = syntheticIin('15010150000');
    expect(crypto.hashIin(iin)).toBe(crypto.hashIin(iin));
    expect(crypto.hashIin(iin)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('повреждённый шифротекст не расшифровывается', () => {
    const { ciphertext, keyVersion } = crypto.encryptIin(syntheticIin('15010150000'));
    const [iv, tag, data] = ciphertext.split('.');
    const bytes = Buffer.from(data as string, 'base64');
    bytes[0] = (bytes[0] ?? 0) ^ 0xff;
    const tampered = [iv, tag, bytes.toString('base64')].join('.');
    expect(() => crypto.decryptIin(tampered, keyVersion)).toThrow();
  });
});

describe('заявки родителя (ТЗ 2.1.6)', () => {
  it('только связанные дети, несколько детей в одной заявке', async () => {
    const { invalidApplicationChildren, PARENT_APPLICATION_TRANSITIONS } =
      await import('./parent-applications.js');
    expect(invalidApplicationChildren(['a', 'b'], ['a', 'b'])).toEqual([]);
    expect(invalidApplicationChildren(['a'], ['a', 'x'])).toEqual(['x']);
    expect(invalidApplicationChildren(['a'], [])).toHaveLength(1);
    expect(PARENT_APPLICATION_TRANSITIONS.CANCELLED).toEqual([]);
  });
});
