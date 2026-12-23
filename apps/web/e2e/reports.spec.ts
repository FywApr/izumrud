import { expect, test, type Page } from '@playwright/test';

/**
 * E2E раздела «Отчёты» и конструктора (ТЗ 2.5.1, 2.5.8) на изолированном стенде.
 * Данные не создаются: проверяются маршруты, запуск отчётов, выгрузка Excel и отсутствие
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

test.describe('Отчёты', () => {
  test.beforeEach(async ({ page }) => {
    test.skip(!admin.email, 'Задайте E2E_ADMIN_*');
    await login(page);
  });

  test('список базовых отчётов, запуск, итоги и выгрузка в Excel', async ({ page }) => {
    await page.goto('/reports');
    await expect(page.getByRole('heading', { name: 'Отчёты', level: 1 })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Операционные отчёты' })).toBeVisible();
    await expectNoPageOverflow(page);

    await page.getByRole('link', { name: 'Открыть: Оплаты за период' }).click();
    await expect(page.getByRole('heading', { name: 'Оплаты за период', level: 1 })).toBeVisible();
    // результат: таблица либо пустое состояние — оба допустимы на чистом стенде
    await expect(
      page
        .getByRole('region', { name: 'Оплаты за период' })
        .or(page.getByRole('heading', { name: 'Нет данных за выбранные параметры' })),
    ).toBeVisible();
    await expectNoPageOverflow(page);

    const exportButton = page.getByRole('button', { name: 'Выгрузить в Excel' });
    await expect(exportButton).toBeVisible();
    const [download] = await Promise.all([page.waitForEvent('download'), exportButton.click()]);
    expect(download.suggestedFilename()).toMatch(/\.xlsx$/);
  });

  test('«Мои выгрузки» открываются из раздела', async ({ page }) => {
    await page.goto('/reports?tab=exports');
    await expect(page.getByRole('tab', { name: 'Мои выгрузки' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(
      page
        .getByRole('heading', { name: 'Выгрузок пока нет' })
        .or(page.getByRole('table', { name: 'Мои выгрузки' })),
    ).toBeVisible();
  });

  test('конструктор: набор данных, показатели, построение отчёта и шаблон', async ({
    page,
  }, testInfo) => {
    await page.goto('/reports/builder');
    await expect(
      page.getByRole('heading', { name: 'Конструктор отчётов', level: 1 }),
    ).toBeVisible();

    // на узких экранах параметры свёрнуты в панель
    const toggle = page.getByRole('button', { name: /Показать параметры|Скрыть параметры/ });
    if (await toggle.isVisible()) {
      if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
    }
    await page.getByRole('combobox', { name: 'Набор данных' }).click();
    await page.getByRole('option', { name: 'Оплаты', exact: true }).click();
    await expect(page.getByRole('group', { name: 'Показатели', exact: true })).toBeVisible();

    const run = page.getByRole('button', { name: 'Построить отчёт' });
    await expect(run).toBeEnabled();
    await run.click();
    await expect(
      page
        .getByRole('region')
        .filter({ has: page.locator('table') })
        .first()
        .or(page.getByRole('heading', { name: 'Нет данных за выбранные параметры' })),
    ).toBeVisible();
    await expectNoPageOverflow(page);

    // шаблон: сохранить и увидеть в списке
    const name = `E2E шаблон ${testInfo.project.name} ${Date.now()}`;
    await page.getByRole('button', { name: 'Сохранить как шаблон' }).click();
    await page
      .getByRole('dialog')
      .getByLabel(/Название/)
      .fill(name);
    await page.getByRole('dialog').getByRole('button', { name: 'Сохранить как шаблон' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
    await page.getByRole('tab', { name: 'Мои шаблоны' }).click();
    await expect(page.getByRole('heading', { name })).toBeVisible();

    // архивирование убирает шаблон из списка
    await page.getByRole('button', { name: `Архивировать: ${name}`, exact: true }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Архивировать' }).click();
    await expect(page.getByRole('heading', { name })).toBeHidden();
  });
});
