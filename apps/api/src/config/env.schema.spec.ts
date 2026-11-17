import { describe, expect, it } from 'vitest';
import { validateEnv } from './env.schema.js';

const base = {
  NODE_ENV: 'development',
  WEB_ORIGIN: 'http://localhost:5173',
  CORS_ORIGINS: 'http://localhost:5173, http://127.0.0.1:5173',
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  REDIS_URL: 'redis://localhost:6379/0',
  S3_ENDPOINT: 'http://localhost:9000',
  S3_PUBLIC_ENDPOINT: 'http://localhost:9000',
  S3_ACCESS_KEY: 'key',
  S3_SECRET_KEY: 'secret-key',
  S3_BUCKET: 'izumrud-private',
  JWT_ACCESS_SECRET: 'a'.repeat(48),
  PII_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
  PII_HMAC_KEY: Buffer.alloc(32, 2).toString('base64'),
};

describe('validateEnv', () => {
  it('принимает корректную конфигурацию и применяет значения по умолчанию', () => {
    const env = validateEnv(base);
    expect(env.CORS_ORIGINS).toEqual(['http://localhost:5173', 'http://127.0.0.1:5173']);
    expect(env.JWT_ACCESS_TTL_SECONDS).toBe(900);
    expect(env.AUTH_COOKIE_SECURE).toBe(true);
    expect(env.SWAGGER_ENABLED).toBe(false);
  });

  it('требует длинный JWT-секрет и не раскрывает значения в ошибке', () => {
    expect(() => validateEnv({ ...base, JWT_ACCESS_SECRET: 'short-secret' })).toThrow(
      /JWT_ACCESS_SECRET/,
    );
    try {
      validateEnv({ ...base, JWT_ACCESS_SECRET: 'short-secret' });
    } catch (error) {
      expect(String(error)).not.toContain('short-secret');
    }
  });

  it('требует ключ шифрования ПДн ровно 32 байта', () => {
    expect(() =>
      validateEnv({ ...base, PII_ENCRYPTION_KEY: Buffer.alloc(16).toString('base64') }),
    ).toThrow(/PII_ENCRYPTION_KEY/);
    expect(() => validateEnv({ ...base, PII_HMAC_KEY: undefined })).toThrow(/PII_HMAC_KEY/);
  });

  it('в production запрещает небезопасные cookie и Swagger без пароля', () => {
    expect(() =>
      validateEnv({ ...base, NODE_ENV: 'production', AUTH_COOKIE_SECURE: 'false' }),
    ).toThrow(/AUTH_COOKIE_SECURE/);
    expect(() => validateEnv({ ...base, NODE_ENV: 'production', SWAGGER_ENABLED: 'true' })).toThrow(
      /SWAGGER_ENABLED/,
    );
    expect(
      validateEnv({
        ...base,
        NODE_ENV: 'production',
        SWAGGER_ENABLED: 'true',
        SWAGGER_USER: 'docs',
        SWAGGER_PASSWORD: 'long-enough-password',
      }).SWAGGER_ENABLED,
    ).toBe(true);
  });
});
