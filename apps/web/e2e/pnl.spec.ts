import { expect, test, type Page } from '@playwright/test';

/**
 * E2E «ОПиУ» и «Расходы» (ТЗ 2.5.16) на изолированном стенде. Данные не создаются, кроме расхода с файлом
 * из памяти: проверяются маршруты, баннер «Предварительно», недоступная колонка, фиксация месяца,
 * валидация формы расхода (файл обязателен) и отсутствие горизонтальной прокрутки страницы.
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

test.describe('ОПиУ и расходы', () => {
  test.beforeEach(async ({ page }) => {
    test.skip(!admin.email, 'Задайте E2E_ADMIN_*');
    await login(page);
  });

  test('ОПиУ: баннер, недоступная колонка, фиксация и Excel', async ({ page }) => {
    await page.goto('/pnl');
    await expect(page.getByRole('heading', { name: 'ОПиУ', level: 1 })).toBeVisible();
    await expect(
      page.getByRole('heading', {
        name: 'Предварительно: методика на согласовании с заказчиком',
      }),
    ).toBeVisible();
    const statement = page.getByRole('region', { name: /ОПиУ за месяц/ });
    await expect(statement.getByText('Начислено под вопросом')).toBeVisible();
    await expect(
      statement.getByRole('img', { name: 'Методика на согласовании с заказчиком' }).first(),
    ).toBeVisible();
    await expectNoPageOverflow(page);

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      (async () => {
        await page.getByRole('button', { name: 'Выгрузить' }).click();
        await page.getByRole('menuitem', { name: 'Скачать Excel «Отчёт по выручке»' }).click();
      })(),
    ]);
    expect(download.suggestedFilename()).toMatch(/\.xlsx$/);

    await page.getByRole('button', { name: 'Зафиксировать месяц' }).click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog.getByText(/НЕ блокирует работу/)).toBeVisible();
    await dialog.getByRole('button', { name: 'Зафиксировать' }).click();
    await expect(page.getByText(/Зафиксирован: версия \d+/)).toBeVisible();
    await expect(
      page.getByRole('columnheader', { name: 'На дату фиксации' }).first(),
    ).toBeVisible();
    await expect(
      page.getByRole('columnheader', { name: 'Корректировки после фиксации' }).first(),
    ).toBeVisible();
    await expectNoPageOverflow(page);
  });

  test('Расходы: файл-основание обязателен, расход добавляется и сторнируется', async ({
    page,
  }) => {
    await page.goto('/expenses');
    await expect(page.getByRole('heading', { name: 'Расходы', level: 1 })).toBeVisible();
    await expectNoPageOverflow(page);

    await page.getByRole('button', { name: 'Добавить расход' }).click();
    const dialog = page.getByRole('dialog', { name: 'Добавить расход' });
    await dialog.getByRole('button', { name: 'Сохранить расход' }).click();
    await expect(dialog.getByText('Приложите файл-основание')).toBeVisible();

    await dialog.getByRole('combobox', { name: 'Статья' }).click();
    await page.getByRole('option', { name: 'Аренда' }).click();
    await dialog.getByLabel(/Сумма/).fill('1000.50');
    await dialog.getByLabel(/^Основание/).fill('E2E: тестовый расход');
    await dialog.getByLabel(/Файл-основание/).setInputFiles({
      name: 'basis.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n%E2E\n'),
    });
    await dialog.getByRole('button', { name: 'Сохранить расход' }).click();
    await expect(page.getByRole('cell', { name: 'E2E: тестовый расход' }).first()).toBeVisible();

    await page
      .getByRole('button', { name: /Сторнировать расход/ })
      .first()
      .click();
    const storno = page.getByRole('dialog', { name: 'Сторно расхода' });
    await storno.getByRole('button', { name: 'Сторнировать' }).click();
    await expect(storno.getByText('Укажите причину')).toBeVisible();
    await storno.getByLabel(/Причина сторно/).fill('E2E: ошибочный ввод');
    await storno.getByRole('button', { name: 'Сторнировать' }).click();
    await expect(page.getByText('Сторно', { exact: true }).first()).toBeVisible();
    await expectNoPageOverflow(page);
  });
});
