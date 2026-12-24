import { expect, test, type Page } from '@playwright/test';
import { waitLoaded } from './helpers';

/**
 * E2E: рабочий календарь организации (настройки) и «Обзор» карточки франчайзи (ТЗ 2.5.12, 2.5.18).
 * Спек только читает данные. Скриншоты — при заданном E2E_SHOT_DIR.
 */
const admin = {
  email: process.env.E2E_ADMIN_EMAIL ?? '',
  password: process.env.E2E_ADMIN_PASSWORD ?? '',
};
const shotDir = process.env.E2E_SHOT_DIR;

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

test.describe('Рабочий календарь и обзор франчайзи', () => {
  test.beforeEach(async ({ page }) => {
    test.skip(!admin.email, 'Задайте E2E_ADMIN_*');
    await login(page);
  });

  for (const width of [1440, 1024, 768, 390]) {
    test(`рабочий календарь: подсказка про сроки, форма с валидацией (${width}px)`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/settings/work-calendar');
      await expect(
        page.getByRole('heading', { name: 'Рабочий календарь организации' }),
      ).toBeVisible();
      await waitLoaded(page);
      await expect(page.getByTestId('wc-deadline-hint')).toContainText(
        /5-е число следующего месяца.*рабочий день/,
      );
      await expect(page.getByTestId('wc-week-days')).toContainText('Пятница: Рабочий');
      await page.getByRole('button', { name: 'Сохранить' }).click();
      await expect(page.getByText('Укажите корректную дату')).toBeVisible();
      await expectNoPageOverflow(page);
      if (shotDir)
        await page.screenshot({ path: `${shotDir}/calendar-${width}.png`, fullPage: true });
    });

    test(`обзор франчайзи: доступ и видимость, без перегрузки страницы (${width}px)`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/franchise');
      const link = page.getByRole('table').getByRole('link').first();
      await waitLoaded(page);
      test.skip((await link.count()) === 0, 'Нет франчайзи на стенде');
      await link.click();
      await page.waitForURL(/\/franchise\/[0-9a-f-]{36}/);
      await expect(page.getByTestId('overview-access')).toBeVisible();
      await expect(page.getByTestId('overview-chart-note')).toBeVisible();
      const send = page.getByTestId('overview-send-report');
      await expect(send).toHaveAttribute('href', /\?tab=reports$/);
      await expectNoPageOverflow(page);
      if (shotDir)
        await page.screenshot({ path: `${shotDir}/overview-${width}.png`, fullPage: true });
      if (width === 1440) {
        await send.click();
        await expect(page).toHaveURL(/\?tab=reports$/);
      }
    });
  }
});
