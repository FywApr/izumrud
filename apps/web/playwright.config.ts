import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import { config as loadEnv } from 'dotenv';

loadEnv({ path: path.resolve(import.meta.dirname, '../../.env'), quiet: true });

/**
 * E2E выполняются против запущенного стенда (docker compose up или pnpm dev) с выполненным seed.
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
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5173',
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
