import { expect, test } from '@playwright/test';

import { openSection } from './sections';

/**
 * E2E модуля «Зачисление и услуги» (ТЗ 2.1.7–2.1.8). Требует изолированный стенд с
 * pnpm e2e:seed (демо-группы и тарифы). Данные синтетические.
 */
const operator = {
  email: process.env.E2E_BRANCH_USER_EMAIL ?? '',
  password: process.env.E2E_BRANCH_USER_PASSWORD ?? '',
};

const LETTERS = 'абвгдеклмнопрстуфхцш';
const randomName = (prefix: string) =>
  prefix +
  Array.from({ length: 6 }, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join('');

test('Дети → Карточка → Оформить абонемент → Условия → Сохранить → Услуга в карточке', async ({
  page,
}) => {
  test.skip(!operator.email, 'Задайте E2E_BRANCH_USER_*');
  const lastName = randomName('Абонемент');

  await page.goto('/login');
  await page.getByLabel('Email').fill(operator.email);
  await page.getByLabel('Пароль', { exact: false }).first().fill(operator.password);
  await page.getByRole('button', { name: 'Войти' }).click();
  await expect(page.getByRole('heading', { name: /Здравствуйте/ })).toBeVisible();

  // Ребёнок (пробное занятие)
  await page.goto('/children/new');
  await page.getByLabel('Фамилия').first().fill(lastName);
  await page.getByLabel(/^Имя/).first().fill('Алина');
  await page.getByLabel('Дата рождения').fill('03.03.2018');
  await page.getByTestId('child-submit').click();
  await expect(page).toHaveURL(/\/children\/[0-9a-f-]{36}$/);

  // Карточка → вкладка «Услуги» → «Оформить абонемент»
  await openSection(page, 'Услуги');
  await expect(page.getByText('Нет действующих услуг')).toBeVisible();
  await page.getByRole('link', { name: 'Оформить абонемент' }).click();
  await expect(page).toHaveURL(/\/enrollments\/new\?childId=/);
  await expect(page.getByText(`${lastName} Алина`)).toBeVisible();

  // Каскад: группа → дни → тариф (ребёнок и филиал уже выбраны из карточки)
  const submit = page.getByTestId('enrollment-submit');
  await expect(submit).toBeDisabled();
  await page.getByRole('combobox', { name: 'Группа' }).click();
  await page.getByRole('option', { name: /Вт\/Чт/ }).click();
  // Замечания 30.11.2026, 1.3: сначала дни занятий, затем подходящие по дням тарифы
  const days = page.getByRole('group', { name: 'Дни занятий' }).getByRole('checkbox');
  await days.nth(0).click();
  await days.nth(1).click();
  await page.getByRole('radio', { name: /Групповой 2 раза/ }).click();

  // Расчёт сервера: тип продажи и итоговая стоимость
  const quote = page.getByRole('region', { name: 'Стоимость' });
  await expect(quote.getByText('Первая продажа')).toBeVisible();
  await expect(quote.getByText(/20\s?000/).first()).toBeVisible();
  // ТЗ 2.1.28 (ред. 1.1): нет допуска — предупреждение, оформление доступно.
  await expect(
    quote.getByTestId('quote-context').getByText(/Нет действующего допуска/),
  ).toBeVisible();
  await expect(submit).toBeEnabled();
  await submit.click();

  // Шаг «Абонемент оформлен»: к оплате (замечания 30.11.2026, п. 2) → карточка ребёнка
  await expect(page.getByTestId('enrollment-created')).toBeVisible();
  await page.getByRole('button', { name: 'Открыть карточку ребёнка' }).click();

  // Услуга в карточке ребёнка
  await expect(page).toHaveURL(/\/children\/[0-9a-f-]{36}\?tab=services/);
  const card = page.getByTestId('service-card').first();
  await expect(card.getByText(/Групповой 2 раза/)).toBeVisible();
  await expect(card.getByText('Первая продажа')).toBeVisible();
  await expect(page.getByText('Действующий клиент').first()).toBeVisible();
});

test('Отчисление: закрываемые услуги, документы без утверждённого шаблона не создаются', async ({
  page,
  isMobile,
}) => {
  test.skip(!operator.email, 'Задайте E2E_BRANCH_USER_*');
  test.skip(isMobile, 'Сценарий с диалогами проверяется на desktop');
  const lastName = randomName('Отчисл');
  await page.goto('/login');
  await page.getByLabel('Email').fill(operator.email);
  await page.getByLabel('Пароль', { exact: false }).first().fill(operator.password);
  await page.getByRole('button', { name: 'Войти' }).click();
  await expect(page.getByRole('heading', { name: /Здравствуйте/ })).toBeVisible();

  await page.goto('/children/new');
  await page.getByLabel('Фамилия').first().fill(lastName);
  await page.getByLabel(/^Имя/).first().fill('Алина');
  await page.getByLabel('Дата рождения').fill('03.03.2018');
  await page.getByTestId('child-submit').click();
  await expect(page).toHaveURL(/\/children\/[0-9a-f-]{36}$/);
  const childUrl = page.url();

  await page.goto(`${childUrl.replace(/\/children\//, '/enrollments/new?childId=')}`);
  await page.getByRole('combobox', { name: 'Группа' }).click();
  await page.getByRole('option', { name: /Вт\/Чт/ }).click();
  // Замечания 30.11.2026, 1.3: сначала дни занятий, затем подходящие по дням тарифы
  const days = page.getByRole('group', { name: 'Дни занятий' }).getByRole('checkbox');
  await days.nth(0).click();
  await days.nth(1).click();
  await page.getByRole('radio', { name: /Групповой 2 раза/ }).click();
  await page.getByTestId('enrollment-submit').click();
  await expect(page.getByTestId('enrollment-created')).toBeVisible();
  await page.getByRole('button', { name: 'Открыть карточку ребёнка' }).click();
  await expect(page).toHaveURL(/\?tab=services/);

  await page.getByRole('button', { name: 'Отчислить' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('expel-services')).toContainText('Групповой 2 раза');
  await dialog.getByLabel('Причина').fill('Переезд семьи');
  await dialog.getByTestId('expel-submit').click();
  await expect(page.getByText('Ребёнок отчислен')).toBeVisible();
  const expulsion = page.getByTestId('expulsion').first();
  await expect(expulsion.getByText('Требуется утверждённый шаблон').first()).toBeVisible();
  await expect(expulsion.getByText(/модул\S* «Финансы»/)).toBeVisible();
});
