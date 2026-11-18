import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import { config as loadEnv } from 'dotenv';

loadEnv({ path: path.resolve(import.meta.dirname, '../../.env'), quiet: true });

const baseURL = process.env.E2E_BASE_URL ?? 'http://localhost:5273';
// Защита: E2E создают детей и родителей, поэтому не запускаются против dev-стенда разработчика
// (WEB_PORT, по умолчанию 5173). Используйте изолированный стенд: pnpm e2e:up && pnpm e2e:seed.
const devPort = process.env.WEB_PORT ?? '5173';
if (new URL(baseURL).port === devPort && process.env.E2E_ALLOW_DEV_STACK !== '1') {
  throw new Error(
    `E2E_BASE_URL=${baseURL} указывает на dev-стенд: тесты засорят рабочую БД. ` +
      'Запустите изолированный стенд (pnpm e2e:up && pnpm e2e:seed) или явно задайте E2E_ALLOW_DEV_STACK=1.',
  );
}

/**
 * E2E выполняются против изолированного стенда (docker compose profile `e2e`, БД <POSTGRES_DB>_e2e).
 * Учётные данные — из переменных E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD (не реальные персональные данные).
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: {
    baseURL,
    locale: 'ru-KZ',
    timezoneId: 'Asia/Almaty',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop-chromium', use: { ...devices['Desktop Chrome'] } },
    // Мобильный сценарий обязателен: тренеры работают с телефона (ТЗ, раздел 3).
    { name: 'mobile-chromium', use: { ...devices['Pixel 7'] } },
  ],
});
