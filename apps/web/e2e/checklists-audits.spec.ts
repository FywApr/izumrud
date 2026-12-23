import { expect, test, type Page } from '@playwright/test';
import { waitLoaded } from './helpers';
import { openSection } from './sections';

/**
 * E2E «Чек-листы, стандарты и аудиты» (ТЗ 2.5.8, 2.5.11, 2.5.12; пакет J) на изолированном стенде
 * (pnpm e2e:up && pnpm e2e:seed). Права checklists.*, standards.* и audits.* назначены system_admin.
 * Спек создаёт собственные шаблон и стандарт с уникальным названием и не трогает существующие данные;
 * шаги, которым нужен филиал или назначение, пропускаются, если на стенде нет подходящих данных.
 */
const admin = {
  email: process.env.E2E_ADMIN_EMAIL ?? '',
  password: process.env.E2E_ADMIN_PASSWORD ?? '',
};
const stamp = Date.now().toString(36);
const TEMPLATE = `E2E чек-лист ${stamp}`;
const STANDARD_CODE = `E2E-${stamp}`.slice(0, 40);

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

test.describe('Чек-листы, стандарты и аудиты', () => {
  test.beforeEach(async ({ page }) => {
    test.skip(!admin.email, 'Задайте E2E_ADMIN_*');
    await login(page);
  });

  test('раздел «Чек-листы и аудиты»: вкладки по правам, без горизонтальной прокрутки', async ({
    page,
  }) => {
    await page.goto('/checklists');
    await expect(page.getByRole('heading', { name: 'Чек-листы и аудиты', level: 1 })).toBeVisible();
    for (const name of ['Шаблоны', 'Прохождения', 'Стандарты', 'Аудиты', 'Нарушения']) {
      await openSection(page, name);
    }
    await expectNoPageOverflow(page);
  });

  test('шаблон: создание, разделы и пункты, порядок кнопками, сохранение и публикация', async ({
    page,
  }) => {
    await page.goto('/checklists?tab=templates');
    await page.getByTestId('template-create').click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Название', { exact: false }).first().fill(TEMPLATE);
    await dialog.getByTestId('template-create-submit').click();
    await expect(page).toHaveURL(/\/checklists\/templates\//);

    await page.getByTestId('editor-add-section').click();
    await page.getByLabel('Название раздела 1').fill('Перед занятиями');
    // Новый раздел уже содержит пункт 1.1; добавляем второй.
    await page.getByLabel('Название пункта 1.1').fill('Проверить маты');
    await page.getByRole('button', { name: 'Добавить пункт' }).click();
    await page.getByLabel('Название пункта 1.2').fill('Сфотографировать зал');

    // порядок: клавиатурой «ниже» для первого пункта
    await page.getByRole('button', { name: 'Переместить пункт ниже 1.1' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByLabel('Название пункта 1.1')).toHaveValue('Сфотографировать зал');

    await page.getByTestId('editor-save').click();
    await expect(page.getByText('Черновик сохранён')).toBeVisible();

    await page.getByTestId('editor-publish').click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Опубликовать' }).click();
    await expect(page.getByTestId('published-note')).toBeVisible();
    // опубликованная версия неизменяема; «Редактировать» создаёт черновик следующей версии
    await expect(page.getByTestId('template-editor')).toBeHidden();
    await page.getByTestId('template-edit').click();
    await expect(page.getByTestId('draft-note')).toBeVisible();
  });

  test('шаблон: валидация редактора (пустые названия) не отправляет запрос', async ({ page }) => {
    await page.goto('/checklists?tab=templates');
    await page
      .getByRole('link', { name: TEMPLATE })
      .first()
      .click()
      .catch(() => undefined);
    const editor = page.getByTestId('template-editor');
    const edit = page.getByTestId('template-edit');
    await waitLoaded(page);
    await expect(editor.or(edit))
      .toBeVisible({ timeout: 10_000 })
      .catch(() => undefined);
    // Нужен черновик: если шаблон опубликован, «Редактировать» создаёт черновик следующей версии.
    if (await edit.isVisible()) await edit.click();
    test.skip(!(await editor.isVisible()), 'Нет шаблона этого прогона на стенде');
    await page.getByRole('button', { name: 'Добавить пункт' }).first().click();
    await page.getByTestId('editor-publish').click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Опубликовать' }).click();
    await expect(page.getByText('Введите название пункта').first()).toBeVisible();
  });

  test('стандарты: создание и новая версия не затирают прежнюю', async ({ page }) => {
    await page.goto('/checklists?tab=standards');
    await page.getByTestId('standard-create').click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Код', { exact: false }).fill(STANDARD_CODE);
    // Обязательное поле подписано «Название *» (маркер обязательности), поэтому точное совпадение не подходит.
    await dialog.getByLabel(/^Название\s*\*?$/).fill(`Стандарт ${stamp}`);
    await dialog.getByLabel('Текст стандарта', { exact: false }).fill('Первая редакция');
    await dialog.getByTestId('standard-create-submit').click();
    await expect(dialog).toBeHidden();
    // Реестр постраничный и отсортирован по коду: на накопленном стенде новый стандарт ищем поиском.
    await page.getByLabel('Поиск по коду и названию').fill(STANDARD_CODE);
    await page
      .getByRole('button', { name: `Стандарт ${stamp}` })
      .first()
      .click();
    const detail = page.getByRole('dialog');
    await detail.getByTestId('standard-add-version').click();
    await detail.getByLabel('Текст новой версии').fill('Вторая редакция');
    await detail.getByRole('button', { name: 'Опубликовать версию' }).click();
    await detail.getByRole('button', { name: 'v1' }).click();
    await expect(detail.getByText('Первая редакция')).toBeVisible();
  });

  test('прохождение на 390px: подпись — не ЭЦП, пункты доступны без горизонтальной прокрутки', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/checklists?tab=runs');
    const link = page.getByRole('table').getByRole('link').first();
    await waitLoaded(page);
    test.skip((await link.count()) === 0, 'Нет прохождений на стенде');
    await link.click();
    await expect(page.getByTestId('signature-notice')).toContainText(
      'Не является электронной цифровой подписью',
    );
    await expectNoPageOverflow(page);
    const complete = page.getByTestId('run-complete');
    if (await complete.isVisible()) {
      await complete.click();
      await page
        .getByRole('alertdialog')
        .getByRole('button', { name: /Завершить/ })
        .click();
      // обязательные пункты без ответа — сервер перечисляет их, либо прохождение завершается
      await expect(
        page.getByTestId('complete-errors').or(page.getByText(/ответы доступны только для чтения/)),
      ).toBeVisible();
    }
  });

  test('аудиты: сводка без числовой оценки, рейтинг не показывается числом', async ({ page }) => {
    await page.goto('/checklists?tab=audits');
    await expect(page.getByTestId('audit-summary')).toBeVisible();
    await expect(page.getByTestId('rating-note')).toHaveText(
      /Методика не утверждена|считается по каждому аудиту/,
    );
    await expectNoPageOverflow(page);
  });

  test('нарушения: фильтр критических открытых из адреса', async ({ page }) => {
    await page.goto('/checklists?tab=findings&severity=CRITICAL&fstatus=OPEN');
    await expect(page.getByRole('search', { name: 'Фильтры' })).toBeVisible();
    await expect(page.getByText('Нарушений нет').or(page.getByRole('table')).first()).toBeVisible();
    await expectNoPageOverflow(page);
  });

  test('карточка франчайзи: вкладки «Стандарты» и «Аудиты»', async ({ page }) => {
    await page.goto('/franchise');
    const link = page.getByRole('table').getByRole('link').first();
    await waitLoaded(page);
    test.skip((await link.count()) === 0, 'Нет франчайзи на стенде');
    await link.click();
    await page.waitForURL(/\/franchise\/[0-9a-f-]{36}/);
    await openSection(page, 'Стандарты');
    await expect(
      page.getByTestId('standards-readonly').or(page.getByTestId('standard-create')),
    ).toBeVisible();
    await openSection(page, 'Аудиты');
    await expect(page.getByTestId('audit-summary')).toBeVisible();
    await expectNoPageOverflow(page);
  });
});
