import { expect, test, type Page } from '@playwright/test';

/**
 * QA smoke: экраны модуля «Сотрудники, зарплата и качество» (ТЗ 2.3) и «Рабочее место администратора» (ТЗ 2.4)
 * на изолированном стенде (pnpm e2e:up && pnpm e2e:seed). Проверяется, что страница открывается без ошибки
 * маршрута/API, заголовок виден, а на мобильной ширине нет горизонтальной прокрутки страницы.
 */
const admin = {
  email: process.env.E2E_ADMIN_EMAIL ?? '',
  password: process.env.E2E_ADMIN_PASSWORD ?? '',
};

async function login(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(admin.email);
  await page.getByLabel('Пароль', { exact: false }).first().fill(admin.password);
  await page.getByRole('button', { name: 'Войти' }).click();
  await expect(page.getByRole('heading', { name: /Здравствуйте/ })).toBeVisible();
}

const SCREENS: [string, string][] = [
  ['/employees', 'Сотрудники'],
  ['/payroll', 'Зарплата'],
  ['/my-base', 'Моя база'],
  ['/schedule/substitutions', 'Замены тренеров'],
  ['/ranks', 'Разряды'],
  ['/settings/integrations', 'Интеграция с CRM'],
  ['/me/payslips', 'Мой расчётный лист'],
  ['/analytics/client-work', 'Аналитика клиентской работы'],
  ['/coaches/analytics', 'Аналитика тренеров'],
];

test('QA: экраны сотрудников, зарплаты и рабочего места администратора открываются без ошибок', async ({
  page,
  isMobile,
}) => {
  test.skip(!admin.email, 'Задайте E2E_ADMIN_*');
  const serverErrors: string[] = [];
  page.on('response', (r) => {
    if (r.url().includes('/api/') && r.status() >= 500)
      serverErrors.push(`${r.status()} ${r.url()}`);
  });
  if (isMobile) await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  for (const [path, title] of SCREENS) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1, name: title }), path).toBeVisible();
    await page.waitForLoadState('networkidle');
    if (isMobile) {
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `горизонтальная прокрутка на ${path}`).toBeLessThanOrEqual(1);
    }
  }
  expect(serverErrors).toEqual([]);
});
