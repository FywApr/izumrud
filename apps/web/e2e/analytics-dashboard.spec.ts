import { expect, test, type Page } from '@playwright/test';
import { waitLoaded } from './helpers';

/**
 * E2E управленческого дашборда и аналитики (ТЗ 2.5.2–2.5.7) на изолированном стенде.
 * Данные не создаются: проверяются маршруты, состояния карточек, переходы и отсутствие
 * горизонтальной прокрутки страницы на всех ширинах проектов Playwright.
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

async function expectNoPageOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

test.describe('Управленческая аналитика', () => {
  test.beforeEach(async ({ page }) => {
    test.skip(!admin.email, 'Задайте E2E_ADMIN_*');
    await login(page);
  });

  test('дашборд: карточки с источником и методикой, таблица филиалов', async ({ page }) => {
    await page.goto('/analytics/dashboard');
    await expect(
      page.getByRole('heading', { name: 'Управленческий дашборд', level: 1 }),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Ключевые показатели' })).toBeVisible();
    const card = page.getByRole('region', { name: 'Действующие дети' }).first();
    await expect(card).toBeVisible();
    await card.getByRole('button', { name: /Методика показателя/ }).click();
    await expect(page.getByText('Методика:', { exact: false }).first()).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('heading', { name: 'Финансы' })).toBeVisible();
    await expect(page.getByText('Обязательства школы, не выручка')).toBeVisible();
    await expectNoPageOverflow(page);
  });

  test('переход из таблицы филиалов в аналитику филиала', async ({ page }) => {
    await page.goto('/analytics/dashboard');
    const link = page.getByRole('link', { name: /Аналитика филиала:/ }).first();
    await waitLoaded(page);
    test.skip((await link.count()) === 0, 'В стенде нет филиалов');
    await link.click();
    await expect(page.getByRole('heading', { name: /Аналитика филиала/, level: 1 })).toBeVisible();
    await expectNoPageOverflow(page);
  });

  test('мощность филиалов, сотрудники, пробные и продажи открываются', async ({ page }) => {
    for (const [path, title] of [
      ['/analytics/capacity', 'Мощность филиалов'],
      ['/analytics/employees', 'Сотрудники (аналитика)'],
      ['/analytics/trials', 'Пробные и продажи'],
    ] as const) {
      await page.goto(path);
      await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible();
      await expectNoPageOverflow(page);
    }
  });
});
