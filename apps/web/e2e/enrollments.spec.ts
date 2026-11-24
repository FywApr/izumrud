import { expect, test } from '@playwright/test';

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
  await page.getByLabel('Дата рождения').fill('2018-03-03');
  await page.getByTestId('child-submit').click();
  await expect(page).toHaveURL(/\/children\/[0-9a-f-]{36}$/);

  // Карточка → вкладка «Услуги» → «Оформить абонемент»
  await page.getByRole('tab', { name: 'Услуги' }).click();
  await expect(page.getByText('Нет действующих услуг')).toBeVisible();
  await page.getByRole('link', { name: 'Оформить абонемент' }).click();
  await expect(page).toHaveURL(/\/enrollments\/new\?childId=/);
  await expect(page.getByText(`${lastName} Алина`)).toBeVisible();

  // Каскад: группа → тариф → дни (ребёнок и филиал уже выбраны из карточки)
  const submit = page.getByTestId('enrollment-submit');
  await expect(submit).toBeDisabled();
  await page.getByRole('combobox', { name: 'Группа' }).click();
  await page.getByRole('option', { name: /Вт\/Чт/ }).click();
  await page.getByRole('radio', { name: /Групповой 2 раза/ }).click();
  const days = page.getByRole('group', { name: 'Дни занятий' }).getByRole('checkbox');
  await days.nth(0).click();
  await days.nth(1).click();

  // Расчёт сервера: тип продажи и итоговая стоимость
  const quote = page.getByRole('region', { name: 'Стоимость' });
  await expect(quote.getByText('Первая продажа')).toBeVisible();
  await expect(quote.getByText(/20\s?000/).first()).toBeVisible();
  await expect(submit).toBeEnabled();
  await submit.click();

  // Услуга в карточке ребёнка
  await expect(page).toHaveURL(/\/children\/[0-9a-f-]{36}\?tab=services/);
  const card = page.getByTestId('service-card').first();
  await expect(card.getByText(/Групповой 2 раза/)).toBeVisible();
  await expect(card.getByText('Первая продажа')).toBeVisible();
  await expect(page.getByText('Действующий клиент').first()).toBeVisible();
});
