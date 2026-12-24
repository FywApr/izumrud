import { expect, test, type Page } from '@playwright/test';

import { fillNewParent, finishChildCreation } from './helpers';
import { openSection } from './sections';

/**
 * E2E модуля «Дети и родители». Требует: pnpm db:seed и pnpm db:seed:demo (синтетические данные).
 * Имена генерируются случайно, чтобы прогоны не создавали «возможных дублей».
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
function randomName(prefix: string): string {
  let suffix = '';
  for (let i = 0; i < 6; i += 1) suffix += LETTERS[Math.floor(Math.random() * LETTERS.length)];
  return `${prefix}${suffix}`;
}
function randomPhone(): string {
  // Код +7701 не используют другие спецификации (они берут +7700), поэтому номер не совпадёт
  // с родителями, накопленными на стенде, и не вызовет окно «Возможный дубликат».
  return `+7701${String(Math.floor(Math.random() * 10_000_000)).padStart(7, '0')}`;
}

async function signIn(page: Page, user: { email: string; password: string }) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(user.email);
  await page.getByLabel('Пароль', { exact: false }).first().fill(user.password);
  await page.getByRole('button', { name: 'Войти' }).click();
  await expect(page.getByRole('heading', { name: /Здравствуйте/ })).toBeVisible();
}

test.beforeAll(() => {
  if (!admin.email || !operator.email)
    throw new Error('Задайте E2E_ADMIN_* и E2E_BRANCH_USER_* и выполните seed + seed:demo');
});

test('Вход → Дети → Добавить ребёнка с новым родителем → Сохранить → Карточка', async ({
  page,
}) => {
  const lastName = randomName('Тест');
  await signIn(page, operator);
  await page.goto('/children');
  await expect(page.getByRole('heading', { name: 'Дети', exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Добавить ребёнка' }).click();

  const submit = page.getByTestId('child-submit');
  await expect(submit).toBeDisabled();
  await page.getByLabel('Фамилия').first().fill(lastName);
  await page.getByLabel(/^Имя/).first().fill('Арман');
  await page.getByLabel('Дата рождения').fill('15.06.2018');
  await page.getByText('Создать нового').click();
  await page.getByLabel('Фамилия').nth(1).fill(lastName);
  await page.getByLabel(/^Имя/).nth(1).fill('Алия');
  await page.getByLabel('Телефон').fill(randomPhone());
  await expect(submit).toBeEnabled();
  await submit.click();

  await finishChildCreation(page);
  await expect(page.getByRole('heading', { name: `${lastName} Арман` })).toBeVisible();
  await expect(page.getByText('Пробное занятие').first()).toBeVisible();
  // Все модули подключены: «Нет данных» не показывается, пустые значения — реальные состояния
  // («Ближайших занятий нет»), задолженность — реальная из «Финансов».
  await expect(page.getByTestId('next-lesson').first()).toHaveText('Ближайших занятий нет');
  await expect(page.getByText('Нет данных')).toHaveCount(0);
  await expect(page.getByText(/0\s?₸/).first()).toBeVisible();
  await openSection(page, 'Родители');
  await expect(page.getByRole('link', { name: `${lastName} Алия`, exact: true })).toBeVisible();
  await openSection(page, 'История');
  await expect(page.getByText('Карточка создана')).toBeVisible();
});

test('Вход → Родители → Добавить родителя → Привязать ребёнка', async ({ page }) => {
  const childName = randomName('Связь');
  const parentName = randomName('Родит');
  await signIn(page, operator);

  // Ребёнок для привязки
  await page.goto('/children/new');
  await page.getByLabel('Фамилия').first().fill(childName);
  await page.getByLabel(/^Имя/).first().fill('Данияр');
  await page.getByLabel('Дата рождения').fill('02.02.2017');
  await fillNewParent(page, childName);
  await page.getByTestId('child-submit').click();
  await finishChildCreation(page);

  await page.goto('/parents');
  await page.getByRole('link', { name: 'Добавить родителя' }).click();
  await page.getByLabel('Фамилия').fill(parentName);
  await page.getByLabel(/^Имя/).fill('Жанна');
  await page.getByLabel('Телефон').fill(randomPhone());
  await page.getByTestId('parent-submit').click();
  await expect(page).toHaveURL(/\/parents\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { name: `${parentName} Жанна` })).toBeVisible();

  await page.getByRole('button', { name: 'Привязать ребёнка' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('searchbox').fill(childName);
  await dialog.getByRole('option', { name: new RegExp(childName) }).click();
  await dialog.getByTestId('link-child-submit').click();
  await page.getByRole('tab', { name: 'Дети' }).click();
  await expect(
    page
      .getByTestId('parent-children')
      .getByRole('link', { name: `${childName} Данияр`, exact: true }),
  ).toBeVisible();
});

test('Поиск и фильтры синхронизируются с URL', async ({ page }) => {
  const lastName = randomName('Поиск');
  await signIn(page, operator);
  await page.goto('/children/new');
  await page.getByLabel('Фамилия').first().fill(lastName);
  await page.getByLabel(/^Имя/).first().fill('Ерлан');
  await page.getByLabel('Дата рождения').fill('09.09.2016');
  await fillNewParent(page, lastName);
  await page.getByTestId('child-submit').click();
  await finishChildCreation(page);

  await page.goto('/children');
  await page.getByRole('searchbox').fill(lastName);
  await expect(page).toHaveURL(new RegExp(`q=${encodeURIComponent(lastName)}`));
  await expect(page.getByRole('link', { name: `${lastName} Ерлан`, exact: true })).toBeVisible();

  // На узких экранах фильтры свёрнуты за кнопкой «Фильтры».
  const filtersToggle = page.getByRole('button', { name: /^Фильтры/ });
  if (await filtersToggle.isVisible()) await filtersToggle.click();
  await page.getByRole('combobox', { name: 'Статус', exact: true }).click();
  await page.getByRole('option', { name: 'Холодная база' }).click();
  await expect(page).toHaveURL(/status=COLD/);
  await expect(page.getByText('Дети не найдены')).toBeVisible();

  await page.getByRole('combobox', { name: 'Статус', exact: true }).click();
  await page.getByRole('option', { name: 'Пробное занятие' }).click();
  await expect(page.getByRole('link', { name: `${lastName} Ерлан`, exact: true })).toBeVisible();

  // Состояние восстанавливается из URL после перезагрузки
  await page.reload();
  await expect(page.getByRole('link', { name: `${lastName} Ерлан`, exact: true })).toBeVisible();
});

test('Запрет доступа к персональным данным другого филиала', async ({ page }) => {
  // Администратор сети находит демо-ребёнка второго филиала
  await signIn(page, admin);
  const foreignId = await page.evaluate(async () => {
    const tokenResponse = await fetch('/api/v1/auth/refresh', {
      method: 'POST',
      headers: {
        'x-csrf-token': decodeURIComponent(
          document.cookie.split('izumrud_csrf=')[1]?.split(';')[0] ?? '',
        ),
      },
    });
    const { accessToken } = (await tokenResponse.json()) as { accessToken: string };
    const response = await fetch('/api/v1/children?search=' + encodeURIComponent('Демо-Северный'), {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const body = (await response.json()) as { items: { id: string }[] };
    return body.items[0]?.id ?? '';
  });
  expect(foreignId).toMatch(/^[0-9a-f-]{36}$/);
  await page.getByTestId('user-menu-trigger').click();
  await page.getByTestId('logout-button').click();
  await expect(page).toHaveURL(/\/login$/);

  // Оператор филиала «Центральный» не видит ребёнка филиала «Северный» ни в списке, ни по прямой ссылке
  await signIn(page, operator);
  await page.goto('/children?q=' + encodeURIComponent('Демо-Северный'));
  await expect(page.getByText('Дети не найдены')).toBeVisible();
  await page.goto(`/children/${foreignId}`);
  await expect(page.getByText('Ребёнок не найден или недоступен в вашей области.')).toBeVisible();
  await expect(page.getByText('Демо-Северный')).toHaveCount(0);
});
