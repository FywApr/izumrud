import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { hashSecret, parseRefreshToken } from './session.service.js';

describe('refresh token format', () => {
  it('разбирает корректный токен', () => {
    const id = randomUUID();
    const secret = randomBytes(32).toString('base64url');
    expect(parseRefreshToken(`${id}.${secret}`)).toEqual({ sessionId: id, secret });
  });

  it.each([
    '',
    'not-a-token',
    `${randomUUID()}.short`,
    `not-uuid.${randomBytes(32).toString('base64url')}`,
    `${randomUUID()}.${randomBytes(32).toString('base64url')}.extra`,
  ])('отклоняет некорректный токен %#', (token) => {
    expect(parseRefreshToken(token)).toBeNull();
  });

  it('хранит детерминированный SHA-256 хэш, а не секрет', () => {
    const secret = randomBytes(32).toString('base64url');
    const hash = hashSecret(secret);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain(secret);
    expect(hashSecret(secret)).toBe(hash);
  });
});
