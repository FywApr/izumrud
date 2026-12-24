import { expect, test } from '@playwright/test';

import { fillNewParent, finishChildCreation } from './helpers';

/**
 * E2E доработки «Дети и родители» (ТЗ 2.1.28–2.1.30): меддопуск, запрос в отдел учёта,
 * документ по шаблону. Изолированный стенд с pnpm e2e:seed; данные синтетические.
 */
const admin = {
  email: process.env.E2E_ADMIN_EMAIL ?? '',
  password: process.env.E2E_ADMIN_PASSWORD ?? '',
};
const LETTERS = 'абвгдеклмнопрстуфхцш';
const randomName = (prefix: string) =>
  prefix +
  Array.from({ length: 6 }, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join('');
// Поля дат вводятся в формате ДД.ММ.ГГГГ.
const inDays = (n: number) => {
  const [y, m, d] = new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10).split('-');
  return `${d}.${m}.${y}`;
};

test('Меддопуск → проверка → запрос в отдел учёта → документ по шаблону', async ({
  page,
  isMobile,
}) => {
  test.skip(!admin.email, 'Задайте E2E_ADMIN_*');
  test.skip(
    isMobile,
    'Сценарий с диалогами проверяется на desktop; мобильная вёрстка — в auth.spec',
  );
  const lastName = randomName('Допуск');

  await page.goto('/login');
  await page.getByLabel('Email').fill(admin.email);
  await page.getByLabel('Пароль', { exact: false }).first().fill(admin.password);
  await page.getByRole('button', { name: 'Войти' }).click();
  await expect(page.getByRole('heading', { name: /Здравствуйте/ })).toBeVisible();

  await page.goto('/children/new');
  await page.getByLabel('Фамилия').first().fill(lastName);
  await page.getByLabel(/^Имя/).first().fill('Алина');
  await page.getByLabel('Дата рождения').fill('03.03.2018');
  await page
    .getByRole('combobox', { name: /Филиал/ })
    .first()
    .click();
  await page.getByRole('option', { name: 'Демо-филиал Центральный' }).click();
  await fillNewParent(page, lastName);
  await page.getByTestId('child-submit').click();
  const childUrl = await finishChildCreation(page);

  // Меддопуск на 10 дней → «Истекает» (предупреждение, ничего не блокирует).
  await page.goto(`${childUrl}?tab=documents`);
  await expect(page.getByTestId('medical-panel').getByText('Нет допуска')).toBeVisible();
  await page.getByRole('button', { name: 'Загрузить документ' }).first().click();
  const upload = page.getByRole('dialog');
  await upload.getByRole('combobox', { name: 'Тип документа' }).click();
  await page.getByRole('option', { name: 'Медицинский допуск к занятиям' }).click();
  await upload.getByLabel('Действует до').fill(inDays(10));
  await upload.locator('input[type=file]').setInputFiles({
    name: 'spravka.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4\n% e2e\n%%EOF\n'),
  });
  await upload.getByRole('button', { name: 'Загрузить документ' }).click();
  await expect(page.getByTestId('medical-panel').getByText('Истекает')).toBeVisible();
  await expect(page.getByText('Ожидает проверки')).toBeVisible();

  await page.getByRole('button', { name: /^Проверить:/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Проверен' }).click();
  await expect(page.getByText('Проверен', { exact: true })).toBeVisible();

  // Документ по шаблону (технический образец из seed) — в журнале карточки.
  await page.getByRole('button', { name: 'Сформировать документ' }).first().click();
  const gen = page.getByRole('dialog');
  await gen.getByRole('combobox', { name: 'Шаблон' }).click();
  await page.getByRole('option', { name: /Заявление/ }).click();
  await gen.getByRole('button', { name: 'Предпросмотр' }).click();
  await expect(gen.getByTestId('document-preview')).toContainText(lastName);
  await gen.getByRole('button', { name: 'Сформировать документ' }).click();
  await expect(page.getByTestId('generated-document').first()).toBeVisible();

  // Запрос в отдел учёта: отправить → взять в работу; выполнение — только со ссылкой на
  // проведённую операцию модуля «Финансы» (модуль подключён).
  await page.goto(`${childUrl}?tab=tasks`);
  await page.getByRole('button', { name: 'Создать запрос' }).click();
  const dlg = page.getByRole('dialog');
  await dlg.getByRole('combobox', { name: 'Ответственный' }).click();
  await page.getByRole('option').first().click();
  await dlg.getByLabel('Основание').fill('Болела, справка приложена');
  await dlg.getByLabel('С', { exact: true }).fill(inDays(-10));
  await dlg.getByLabel('По', { exact: true }).fill(inDays(-3));
  await dlg.getByRole('button', { name: 'Отправить' }).click();
  await expect(page).toHaveURL(/\/tasks\/[0-9a-f-]{36}$/);
  await expect(page.getByText('Отправлен').first()).toBeVisible();
  await page.getByTestId('task-actions').getByRole('button', { name: 'Взять в работу' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Взять в работу' }).click();
  await expect(page.getByText('В работе').first()).toBeVisible();
  await expect(page.getByText(/ещё не подключён/)).toHaveCount(0);
  await expect(page.getByTestId('task-events')).toContainText('Взято в работу');
});
