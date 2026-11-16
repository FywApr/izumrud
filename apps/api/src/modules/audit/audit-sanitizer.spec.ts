import { describe, expect, it } from 'vitest';
import { REDACTED, buildAuditDiff, isSensitiveKey, sanitizeForAudit } from './audit-sanitizer.js';

describe('audit sanitizer', () => {
  it('маскирует пароли, токены, ИИН и медицинские данные', () => {
    const result = sanitizeForAudit({
      fullName: 'Тестовый Ребёнок',
      password: 'secret-value',
      passwordHash: '$argon2id$...',
      refreshToken: 'abc',
      iin: '000000000000',
      parentIin: '000000000000',
      medicalNote: 'diagnosis',
      nested: { accessToken: 'x', status: 'ACTIVE' },
    });
    expect(result).toEqual({
      fullName: 'Тестовый Ребёнок',
      password: REDACTED,
      passwordHash: REDACTED,
      refreshToken: REDACTED,
      iin: REDACTED,
      parentIin: REDACTED,
      medicalNote: REDACTED,
      nested: { accessToken: REDACTED, status: 'ACTIVE' },
    });
  });

  it('не считает чувствительными обычные поля', () => {
    expect(isSensitiveKey('status')).toBe(false);
    expect(isSensitiveKey('beginning')).toBe(false);
    expect(isSensitiveKey('organizationId')).toBe(false);
    expect(isSensitiveKey('skiingLevel')).toBe(false);
    expect(isSensitiveKey('child_iin')).toBe(true);
    expect(isSensitiveKey('IIN')).toBe(true);
    expect(isSensitiveKey('iinMasked')).toBe(true);
  });

  it('diff содержит только изменённые поля и не раскрывает значения чувствительных', () => {
    const diff = buildAuditDiff(
      {
        status: 'ACTIVE',
        name: 'A',
        passwordHash: 'old',
        updatedAt: new Date('2026-01-01T00:00:00Z'),
      },
      {
        status: 'BLOCKED',
        name: 'A',
        passwordHash: 'new',
        updatedAt: new Date('2026-01-02T00:00:00Z'),
      },
    );
    expect(diff).toEqual({
      status: { from: 'ACTIVE', to: 'BLOCKED' },
      passwordHash: { from: REDACTED, to: REDACTED },
      updatedAt: { from: '2026-01-01T00:00:00.000Z', to: '2026-01-02T00:00:00.000Z' },
    });
  });

  it('ограничивает глубину и длину данных', () => {
    const long = 'x'.repeat(5_000);
    expect((sanitizeForAudit(long) as string).length).toBeLessThan(1_100);
    let deep: Record<string, unknown> = { leaf: true };
    for (let i = 0; i < 10; i += 1) deep = { child: deep };
    expect(JSON.stringify(sanitizeForAudit(deep))).toContain('[TRUNCATED]');
  });
});
