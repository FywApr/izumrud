import { expect, test, type Page } from '@playwright/test';

/**
 * E2E модуля «Филиалы» (ТЗ 2.1.14–2.1.17) на изолированном стенде (pnpm e2e:up && pnpm e2e:seed).
 * Данные синтетические; демо-филиалы «Центральный» и «Северный» создаёт seed.
 */
const admin = {
  email: process.env.E2E_ADMIN_EMAIL ?? '',
  password: process.env.E2E_ADMIN_PASSWORD ?? '',
};
const operator = {
  email: process.env.E2E_BRANCH_USER_EMAIL ?? '',
  password: process.env.E2E_BRANCH_USER_PASSWORD ?? '',
};
const LETTERS = 'абвгдеклмнопрстуфхцш';
const suffix = () =>
  Array.from({ length: 5 }, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join('');

async function login(page: Page, who: { email: string; password: string }) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(who.email);
  await page.getByLabel('Пароль', { exact: false }).first().fill(who.password);
  await page.getByRole('button', { name: 'Войти' }).click();
  await expect(page.getByRole('heading', { name: /Здравствуйте/ })).toBeVisible();
}

test('Филиал: создание → анкета (2 зала, площадь) → мощность → оснащение и перемещение', async ({
  page,
  isMobile,
}) => {
  test.skip(!admin.email, 'Задайте E2E_ADMIN_*');
  test.skip(isMobile, 'Сценарий с диалогами — на desktop; адаптивность — визуальной проверкой');
  const name = `Филиал ${suffix()}`;
  await login(page, admin);

  // Создание собственного филиала.
  await page.goto('/branches');
  await expect(page.getByRole('heading', { name: 'Филиалы' })).toBeVisible();
  await page.getByTestId('branch-create').click();
  const form = page.getByRole('dialog');
  await form.getByLabel('Название').fill(name);
  await form.getByLabel('Город').fill('Алматы');
  await form.getByLabel('Адрес').fill('ул. Синтетическая, 1');
  await form.getByTestId('branch-submit').click();
  await expect(page).toHaveURL(/\/branches\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId('branch-summary')).toContainText('Собственный');
  const branchUrl = page.url();

  // Анкета: раздел 1 → черновик → раздел 2, зал с двумя интервалами доступности.
  await page.getByRole('tab', { name: 'Характеристика' }).click();
  const wizard = page.getByTestId('profile-wizard');
  await expect(page.getByTestId('profile-step')).toContainText('Раздел 1 из 6');
  await wizard.getByLabel(/Общая площадь/).fill('300');
  await wizard.getByTestId('profile-next').click();
  await expect(page.getByTestId('profile-step')).toContainText('Раздел 2 из 6');
  await wizard.getByRole('button', { name: 'Добавить зал' }).click();
  let hall = page.getByRole('dialog');
  await hall.getByLabel('Название зала').fill('Большой зал');
  await hall.getByLabel(/Площадь, м²/).fill('180');
  await hall.getByLabel('Часы доступности зала').first().check();
  await hall.getByRole('checkbox', { name: 'Пн', exact: true }).first().click();
  await hall.getByLabel('Пн до').fill('12:00');
  await hall.getByRole('button', { name: 'Интервал' }).click();
  await expect(hall.getByLabel('Пн с')).toHaveCount(2);
  await hall.getByTestId('hall-submit').click();
  await expect(page.getByTestId('profile-hall')).toHaveCount(1);

  // Черновик не теряется: раздел 3 → назад к 1.
  await wizard.getByTestId('profile-next').click();
  await wizard.getByLabel('Состояние ковров / помоста').fill('Хорошее');
  for (let i = 0; i < 3; i++) await wizard.getByTestId('profile-next').click();
  await expect(page.getByTestId('profile-step')).toContainText('Раздел 6 из 6');
  await wizard.getByTestId('profile-complete').click();
  await expect(wizard.getByText('Заполнена').first()).toBeVisible();

  // После завершения: второй зал (аренда) и увеличение общей площади с историей.
  await wizard.getByRole('button', { name: /Раздел 2 из 6/ }).click();
  await wizard.getByRole('button', { name: 'Добавить зал' }).click();
  hall = page.getByRole('dialog');
  await hall.getByLabel('Название зала').fill('Арендованный зал');
  await hall.getByLabel(/Площадь, м²/).fill('120');
  await hall.getByTestId('hall-submit').click();
  await expect(page.getByTestId('profile-hall')).toHaveCount(2);
  await expect(wizard.getByText(/300 м²/).first()).toBeVisible(); // сумма залов; общая не изменилась
  await wizard.getByRole('button', { name: /Раздел 1 из 6/ }).click();
  await expect(page.getByTestId('total-area')).toHaveText('300 м²');
  await wizard.getByRole('button', { name: 'Изменить общую площадь' }).click();
  const area = page.getByRole('dialog');
  await area.getByLabel(/Новое значение/).fill('420');
  await area.getByLabel('Причина изменения').fill('Аренда второго зала');
  await area.getByRole('button', { name: 'Сохранить' }).click();
  await expect(page.getByTestId('total-area')).toHaveText('420 м²');
  const history = page.getByTestId('area-history');
  await expect(history).toContainText('300 → 420 м²');
  await expect(history).toContainText('Аренда второго зала');
  await expect(history).toContainText('Зал «Арендованный зал»');

  // Производственная мощность: зал без графика — «График не задан», часы не выдумываются.
  await page.getByRole('tab', { name: 'Производственная мощность' }).click();
  await expect(page.getByTestId('capacity-totals')).toBeVisible();
  await expect(page.getByTestId('capacity-hall')).toHaveCount(2);
  await expect(
    page
      .getByTestId('capacity-hall')
      .filter({ hasText: 'Арендованный зал' })
      .getByText('График не задан'),
  ).toBeVisible();

  // Оснащение: партия → перемещение части в другой филиал → история.
  await page.goto(`${branchUrl}?tab=equipment`);
  await page.getByTestId('equipment-add').click();
  const eq = page.getByRole('dialog');
  await eq.getByRole('combobox', { name: 'Категория' }).click();
  await page.getByRole('option').first().click();
  await eq.getByLabel('Название').fill('Мат гимнастический');
  await eq.getByLabel('Количество').fill('10');
  await eq.getByTestId('equipment-submit').click();
  await expect(page.getByText('10 шт.')).toBeVisible();
  await page.getByRole('button', { name: 'Переместить: Мат гимнастический' }).click();
  const mv = page.getByRole('dialog');
  await mv.getByRole('combobox', { name: 'Филиал-получатель' }).click();
  await page.getByRole('option', { name: 'Демо-филиал Центральный' }).click();
  await mv.getByLabel('Количество').fill('4');
  await mv.getByLabel('Основание').fill('Открытие нового зала');
  await mv.getByTestId('move-submit').click();
  await expect(page.getByText('6 шт.')).toBeVisible();
  await page.getByRole('button', { name: 'История: Мат гимнастический' }).click();
  await expect(page.getByTestId('movement-history')).toContainText('Демо-филиал Центральный');
  await expect(page.getByTestId('movement-history')).toContainText('4 шт.');
});

test('Оператор филиала видит только свой филиал; чужой по URL недоступен', async ({
  browser,
  isMobile,
}) => {
  test.skip(!admin.email || !operator.email, 'Задайте E2E_ADMIN_* и E2E_BRANCH_USER_*');
  test.skip(isMobile, 'Проверка доступа — на desktop');
  const adminPage = await browser.newPage();
  await login(adminPage, admin);
  await adminPage.goto('/branches?search=Северный');
  const href = await adminPage
    .getByRole('link', { name: 'Демо-филиал Северный', exact: true })
    .getAttribute('href');
  await adminPage.close();
  expect(href).toMatch(/^\/branches\/[0-9a-f-]{36}$/);

  const page = await browser.newPage();
  await login(page, operator);
  await page.goto('/branches');
  await expect(
    page.getByRole('link', { name: 'Демо-филиал Центральный', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'Демо-филиал Северный', exact: true })).toHaveCount(
    0,
  );
  await expect(page.getByTestId('branch-create')).toHaveCount(0);
  await page.goto(href as string);
  await expect(page.getByText('Филиал не найден')).toBeVisible();
  await page.close();
});
