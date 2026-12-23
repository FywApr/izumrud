import { expect, test, type Page } from '@playwright/test';
import { openSection } from './sections';

/**
 * E2E «Библиотека, Академия и учёт времени» (ТЗ 2.5.6, 2.5.12; пакет K) на изолированном стенде
 * (pnpm e2e:up && pnpm e2e:seed). Права library.*, academy.* и timesheet.* назначены system_admin.
 * Спек создаёт собственные материал и курс с уникальным названием, существующие данные не трогает.
 * Файлы не загружаются: материал создаётся с внешней https-ссылкой.
 */
const admin = {
  email: process.env.E2E_ADMIN_EMAIL ?? '',
  password: process.env.E2E_ADMIN_PASSWORD ?? '',
};
const stamp = Date.now().toString(36);
const MATERIAL = `E2E материал ${stamp}`;
const COURSE = `E2E курс ${stamp}`;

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

test.describe('Библиотека, Академия, учёт времени', () => {
  test.beforeEach(async ({ page }) => {
    test.skip(!admin.email, 'Задайте E2E_ADMIN_*');
    await login(page);
  });

  test('библиотека: материал со ссылкой https, внешняя ссылка с noopener', async ({ page }) => {
    await page.goto('/library');
    await expect(page.getByRole('heading', { name: 'Библиотека', level: 1 })).toBeVisible();
    await page.getByTestId('material-create').click();
    const form = page.getByTestId('material-form');
    await form.getByLabel('Название', { exact: false }).first().fill(MATERIAL);
    await form.getByRole('radio', { name: 'Ссылка https' }).click();
    await form
      .getByLabel('Ссылка на материал', { exact: false })
      .fill('http://insecure.example.com/a');
    await form.getByTestId('material-submit').click();
    await expect(form.getByText(/должна начинаться с https/)).toBeVisible();
    await form
      .getByLabel('Ссылка на материал', { exact: false })
      .fill('https://video.example.com/lesson');
    await form.getByTestId('material-submit').click();
    await expect(page.getByRole('heading', { name: MATERIAL, level: 1 })).toBeVisible();
    const link = page.getByRole('link', { name: /Открыть ссылку/ });
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', /noopener/);
    await expectNoPageOverflow(page);
  });

  test('библиотека: поиск находит созданный материал', async ({ page }) => {
    await page.goto('/library');
    await page.getByRole('searchbox').fill(MATERIAL);
    const card = page.getByTestId('material-card').filter({ hasText: MATERIAL });
    // Поиск с задержкой: ждём результат вместо немедленной проверки количества. Материал создан предыдущим
    // тестом этого же файла (serial), его отсутствие — реальный сбой, а не повод пропустить.
    await expect(card.first()).toBeVisible();
    await expectNoPageOverflow(page);
  });

  test('академия: черновик курса, материал из библиотеки, публикация и копия', async ({ page }) => {
    await page.goto('/academy');
    await expect(page.getByRole('heading', { name: 'Академия', level: 1 })).toBeVisible();
    await openSection(page, 'Курсы');
    await page.getByTestId('course-create').click();
    const dialog = page.getByTestId('course-create-form');
    await dialog.getByLabel('Название курса', { exact: false }).fill(COURSE);
    await dialog.getByRole('button', { name: 'Создать черновик' }).click();
    await expect(page.getByRole('heading', { name: COURSE, level: 1 })).toBeVisible();
    await expect(page.getByTestId('course-editor')).toBeVisible();

    await page.getByRole('button', { name: 'Добавить материал из библиотеки' }).click();
    const picker = page.getByRole('dialog');
    await picker.getByRole('searchbox').fill(MATERIAL);
    const add = picker.getByRole('button', { name: new RegExp(MATERIAL) });
    await expect(add.first()).toBeVisible();
    await add.first().click();
    await picker.getByRole('button', { name: 'Закрыть' }).first().click();
    await page.getByTestId('course-save').click();
    await expect(page.getByTestId('course-materials')).toContainText(MATERIAL);

    await page.getByTestId('course-publish').click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Подтвердить' }).click();
    await expect(page.getByTestId('course-readonly')).toBeVisible();
    await expect(page.getByTestId('course-editor')).toHaveCount(0);
    await page.getByTestId('course-copy').click();
    await expect(page.getByTestId('course-editor')).toBeVisible();
    await expectNoPageOverflow(page);
  });

  test('академия: «Моё обучение», назначения и аттестация открываются', async ({ page }) => {
    await page.goto('/academy');
    for (const name of ['Моё обучение', 'Курсы', 'Назначения', 'Аттестация']) {
      await openSection(page, name);
    }
    await expectNoPageOverflow(page);
  });

  test('учёт времени: «Моё время» и табель без горизонтальной прокрутки', async ({ page }) => {
    await page.goto('/timesheet');
    await expect(
      page.getByRole('heading', { name: 'Учёт рабочего времени', level: 1 }),
    ).toBeVisible();
    await openSection(page, 'Моё время');
    // Администратор может быть не связан с карточкой сотрудника: тогда показывается пояснение, а не виджет.
    await expect(
      page
        .getByTestId('check-widget')
        .or(page.getByText('Учётная запись не связана с сотрудником')),
    ).toBeVisible();
    await expectNoPageOverflow(page);
    await openSection(page, 'Табель');
    await expect(page.getByRole('heading', { name: 'Записи времени' })).toBeVisible();
    await expect(page.getByTestId('manual-open')).toBeVisible();
    await expectNoPageOverflow(page);
  });
});
