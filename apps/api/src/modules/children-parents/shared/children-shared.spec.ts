import { describe, expect, it } from 'vitest';
import type { AppConfig } from '../../../config/app-config.service.js';
import { medicalSummary } from '../children/children.mapper.js';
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

describe('медицинский статус', () => {
  const d = (v: string) => parseDateOnly(v);
  it('различает отсутствие, просрочку и действующую справку', () => {
    expect(medicalSummary([], '2026-11-16')).toEqual({ status: 'MISSING', validUntil: null });
    expect(medicalSummary([{ expiresAt: d('2026-01-01') }], '2026-11-16')).toEqual({
      status: 'EXPIRED',
      validUntil: '2026-01-01',
    });
    expect(
      medicalSummary(
        [{ expiresAt: d('2026-01-01') }, { expiresAt: d('2027-01-01') }],
        '2026-11-16',
      ),
    ).toEqual({
      status: 'VALID',
      validUntil: '2027-01-01',
    });
    expect(medicalSummary([{ expiresAt: null }], '2026-11-16')).toEqual({
      status: 'VALID',
      validUntil: null,
    });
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
