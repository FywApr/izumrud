import { expect, test, type Page } from '@playwright/test';
import { openSection } from './sections';

/**
 * E2E ядра франчайзинга (ТЗ 2.5.9, 2.5.13) на изолированном стенде (pnpm e2e:up && pnpm e2e:seed).
 * Данные синтетические. Сценарий: пакет и версия → заявка по 9 шагам с документом → отправка →
 * проверка → подтверждение (отметка «документы проверены») → карточка франчайзи и смена статуса.
 * Права franchise.* назначены только роли system_admin (Q-FR-04), поэтому входит администратор стенда.
 */
const admin = {
  email: process.env.E2E_ADMIN_EMAIL ?? '',
  password: process.env.E2E_ADMIN_PASSWORD ?? '',
};
const LETTERS = 'абвгдеклмнопрстуфхцш';
const suffix = () =>
  Array.from({ length: 5 }, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join('');
/** БИН: 12 цифр, уникален в рамках запуска (дубли среди не архивных франчайзи запрещены). */
const bin = () => `9${String(Date.now()).slice(-8)}${Math.floor(Math.random() * 900 + 100)}`;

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

test.describe('Франчайзинговая сеть', () => {
  test.beforeEach(async ({ page }) => {
    test.skip(!admin.email, 'Задайте E2E_ADMIN_*');
    await login(page);
  });

  test('разделы открываются без горизонтальной прокрутки', async ({ page }) => {
    await page.goto('/franchise');
    await expect(
      page.getByRole('heading', { name: 'Франчайзинговая сеть', level: 1 }),
    ).toBeVisible();
    await expectNoPageOverflow(page);
    await openSection(page, 'Заявки');
    await expect(page.getByRole('link', { name: 'Новая заявка' })).toBeVisible();
    await expectNoPageOverflow(page);
    await openSection(page, 'Пакеты');
    await expect(page.getByTestId('package-create')).toBeVisible();
    await expectNoPageOverflow(page);
    await page.goto('/franchise/applications/new');
    await expect(
      page.getByRole('heading', { name: 'Новая заявка франчайзи', level: 1 }),
    ).toBeVisible();
    await expectNoPageOverflow(page);
  });

  test('регистрация: пакет → 9 шагов → документ → проверка → подтверждение → карточка', async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'Длинный сценарий с диалогами — на desktop; адаптивность проверена выше');
    const code = `e2e-${Date.now()}`;
    const packageName = `Пакет ${suffix()}`;
    const legalName = `ТОО Тест ${suffix()}`;

    // Пакет и версия (функция «Финансы», роялти не начисляется).
    await page.goto('/franchise?tab=packages');
    await page.getByTestId('package-create').click();
    let dialog = page.getByRole('dialog');
    await dialog.getByLabel(/^Код/).fill(code);
    await dialog.getByLabel(/^Название/).fill(packageName);
    await dialog.getByTestId('package-create-submit').click();
    await expect(page.getByRole('row', { name: new RegExp(packageName) })).toBeVisible();
    await page.getByRole('button', { name: `Версии: ${packageName}` }).click();
    await page.getByTestId('version-create').click();
    dialog = page.getByRole('dialog');
    await dialog.getByRole('checkbox', { name: 'Финансы' }).check();
    await dialog.getByTestId('version-submit').click();
    await expect(dialog.getByRole('heading', { name: 'Версия 1' })).toBeVisible();
    await page.keyboard.press('Escape');

    // Шаг 1: реквизиты (валидация → создание черновика).
    await page.goto('/franchise/applications/new');
    await page.getByTestId('registration-save').click();
    await expect(page.getByText('БИН: 12 цифр')).toBeVisible();
    await page.getByRole('combobox', { name: 'Форма организации' }).click();
    await page.getByRole('option', { name: 'ТОО' }).click();
    await page.getByLabel(/^Юридическое название/).fill(legalName);
    await page.getByLabel(/^БИН/).fill(bin());
    await page.getByTestId('registration-next').click();
    await expect(page).toHaveURL(/\/franchise\/applications\/[0-9a-f-]{36}\?step=head/);
    const applicationUrl = page.url().split('?')[0]!;

    // Шаги 2–8.
    await page.getByLabel(/^ФИО/).fill('Тестов Руководитель');
    await page.getByTestId('registration-next').click();
    await page.getByRole('button', { name: 'Добавить контактное лицо' }).click();
    await page.getByLabel(/^ФИО/).fill('Тестова Контакт');
    await page.getByTestId('registration-next').click();
    await page.getByRole('button', { name: 'Добавить филиал' }).click();
    await page.getByLabel(/^Название филиала/).fill(`Филиал ${suffix()}`);
    await page.getByLabel(/^Город/).fill('Астана');
    await page.getByLabel(/^Адрес филиала/).fill('ул. Синтетическая, 1');
    await page.getByTestId('registration-next').click();
    await page.getByLabel('Город').fill('Астана');
    await page.getByTestId('registration-next').click();
    await page.getByLabel(/^Банк/).fill('Тестовый банк');
    await page.getByLabel(/^БИК/).fill('ABCDKZKA');
    await page.getByLabel(/^IBAN/).fill('KZ12345678901234567890');
    await page.getByTestId('registration-next').click();
    await page.getByTestId('registration-next').click(); // лицензии необязательны
    await page.getByRole('combobox', { name: 'Пакет', exact: true }).click();
    await page.getByRole('option', { name: packageName }).click();
    await page.getByRole('combobox', { name: 'Версия пакета' }).click();
    await page.getByRole('option', { name: /Версия пакета 1/ }).click();
    await page.getByTestId('registration-next').click();

    // Шаг 9: документ из памяти (приватное хранилище, скачивание через API).
    await expect(page.getByRole('heading', { name: /Документы/ }).first()).toBeVisible();
    await page.getByLabel('Файл').setInputFiles({
      name: 'ustav.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n'),
    });
    await page.getByRole('button', { name: 'Загрузить' }).click();
    await expect(page.getByText('ustav.pdf')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Скачать: ustav.pdf' })).toBeVisible();

    // Отправка → проверка → подтверждение.
    await expect(page.getByTestId('registration-submit')).toBeEnabled();
    await page.getByTestId('registration-submit').click();
    await expect(page.getByText('Отправлена').first()).toBeVisible();
    await page.getByTestId('registration-start-review').click();
    await expect(page.getByText('На проверке').first()).toBeVisible();
    await page.getByTestId('registration-approve').click();
    dialog = page.getByRole('dialog');
    await dialog.getByTestId('approve-confirm').click();
    await expect(dialog.getByText('Подтвердите проверку документов')).toBeVisible();
    await dialog.getByRole('checkbox', { name: /Документы проверены/ }).check();
    await dialog.getByTestId('approve-confirm').click();
    await expect(page.getByText('Подтверждена').first()).toBeVisible();

    // Карточка созданного франчайзи.
    await page.goto(applicationUrl);
    await page.getByText('Создана организация').locator('..').getByRole('link').click();
    await expect(page.getByTestId('franchise-summary')).toContainText('Активен');
    await expect(page.getByTestId('franchise-summary')).toContainText(packageName);
    await expectNoPageOverflow(page);

    // Смена статуса — причина обязательна; запись появляется в истории.
    await page.getByTestId('status-change').click();
    dialog = page.getByRole('dialog');
    await dialog.getByTestId('status-confirm').click();
    await expect(dialog.getByText('Укажите причину')).toBeVisible();
    await dialog.getByLabel(/^Причина/).fill('Проверка E2E');
    await dialog.getByTestId('status-confirm').click();
    await expect(page.getByTestId('franchise-summary')).toContainText('Приостановлен');
    await openSection(page, 'История');
    await expect(page.getByText('Проверка E2E')).toBeVisible();
  });
});
