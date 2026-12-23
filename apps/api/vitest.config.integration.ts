import path from 'node:path';
import { config as loadEnv } from 'dotenv';
import { defineConfig } from 'vitest/config';
import { resolveTestDatabaseUrl } from './test/support/test-database.js';

loadEnv({
  path: [
    path.resolve(import.meta.dirname, '.env'),
    path.resolve(import.meta.dirname, '../../.env'),
  ],
  quiet: true,
});

const databaseUrl = resolveTestDatabaseUrl(process.env);

// Интеграционные тесты: реальная PostgreSQL (отдельная БД *_test) и Redis.
export default defineConfig({
  test: {
    include: ['test/**/*.integration.spec.ts'],
    environment: 'node',
    globalSetup: ['test/support/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    env: {
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_URL: databaseUrl,
      DATABASE_URL_TEST: databaseUrl,
      REDIS_URL: process.env.REDIS_URL ?? 'redis://localhost:6379/0',
      // Отдельный префикс очередей: dev-API на том же Redis не должен забирать задачи тестов.
      QUEUE_PREFIX: 'izumrud-test',
      WEB_ORIGIN: 'http://localhost:5173',
      CORS_ORIGINS: 'http://localhost:5173',
      S3_ENDPOINT: process.env.S3_ENDPOINT ?? 'http://localhost:9000',
      S3_PUBLIC_ENDPOINT: process.env.S3_PUBLIC_ENDPOINT ?? 'http://localhost:9000',
      S3_ACCESS_KEY: process.env.S3_ACCESS_KEY ?? 'test-access-key',
      S3_SECRET_KEY: process.env.S3_SECRET_KEY ?? 'test-secret-key',
      S3_BUCKET: 'izumrud-test',
      S3_AUTO_CREATE_BUCKET: 'false',
      JWT_ACCESS_SECRET: 'integration-tests-only-secret-0123456789abcdef',
      AUTH_COOKIE_SECURE: 'true',
      // Тестовые ключи (только для тестовой БД).
      PII_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
      PII_HMAC_KEY: Buffer.alloc(32, 9).toString('base64'),
      INTEGRATION_SECRET_KEY: Buffer.alloc(32, 11).toString('base64'),
      AUTH_RATE_LIMIT_PER_MINUTE: '1000',
      SWAGGER_ENABLED: 'false',
      JOBS_ENABLED: 'false',
    },
  },
});
