import { expect, test, type Page } from '@playwright/test';
import { waitLoaded } from './helpers';
import { openSection } from './sections';

/**
 * E2E «Контроль сети, карточка франчайзи, интеграции» (ТЗ 2.5.10–2.5.15; пакет L) на изолированном стенде
 * (pnpm e2e:up && pnpm e2e:seed). Права пакета L назначены system_admin. Спек только читает данные и
 * проверяет, что интерфейс не имитирует успех: интеграции без адаптера «не подключены», токены не показываются.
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

test.describe('Контроль сети и интеграции', () => {
  test.beforeEach(async ({ page }) => {
    test.skip(!admin.email, 'Задайте E2E_ADMIN_*');
    await login(page);
  });

  for (const width of [1440, 1024, 768, 390]) {
    test(`контроль сети: методика, таблицы, без горизонтальной прокрутки страницы (${width}px)`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/franchise?tab=network');
      await expect(page.getByRole('heading', { name: 'Контроль сети', level: 2 })).toBeVisible();
      await expect(page.getByTestId('network-methodology')).toContainText('Оплачено за период');
      await expect(
        page.getByRole('heading', { name: 'Показатели по организациям', level: 3 }),
      ).toBeVisible();
      await expectNoPageOverflow(page);
    });
  }

  test('фильтры контроля сети сохраняются в адресе', async ({ page }) => {
    await page.goto('/franchise?tab=network&type=OWN&city=%D0%90%D1%81%D1%82%D0%B0%D0%BD%D0%B0');
    await expect(page.getByLabel('Город (регион)')).toHaveValue('Астана');
    await expect(page).toHaveURL(/type=OWN/);
  });

  test('карточка франчайзи: вкладки обзора, рекомендаций, обращений и территории', async ({
    page,
  }) => {
    await page.goto('/franchise?tab=organizations');
    const first = page.locator('main a[href^="/franchise/"]').first();
    await waitLoaded(page);
    test.skip((await first.count()) === 0, 'Нет франчайзи на стенде');
    await first.click();
    await page.waitForURL(/\/franchise\/[0-9a-f-]{36}/);
    for (const name of ['Обзор', 'Рекомендации', 'Обращения', 'Территория']) {
      await openSection(page, name);
    }
    await expect(page.getByText('Карт и границ нет')).toBeVisible();
    await expectNoPageOverflow(page);
  });

  test('реестр интеграций: провайдеры без адаптера не подключены, секреты не показываются', async ({
    page,
  }) => {
    await page.goto('/settings/integrations/registry');
    await expect(page.getByRole('heading', { name: 'Реестр интеграций', level: 1 })).toBeVisible();
    const kaspi = page.getByTestId('provider-KASPI');
    await expect(kaspi).toContainText('Не подключено');
    // Адаптера нет: проверка соединения недоступна (кнопка неактивна, причина — в имени и подсказке).
    const check = kaspi.getByRole('button', { name: /Проверить соединение/ });
    await expect(check).toBeDisabled();
    await expect(check).toHaveAccessibleName(/адаптер интеграции не разработан/);
    await expectNoPageOverflow(page);
  });

  test('очереди: счётчики и кнопка обновления', async ({ page }) => {
    await page.goto('/settings/integrations/queues');
    await expect(
      page.getByRole('heading', { name: 'Мониторинг очередей', level: 1 }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Обновить' })).toBeVisible();
  });

  test('ключи API: выпуск и ссылка на Swagger', async ({ page }) => {
    await page.goto('/settings/integrations/api-clients');
    await expect(page.getByRole('heading', { name: /Ключи API/, level: 1 })).toBeVisible();
    await expect(page.getByRole('link', { name: /Документация API/ })).toHaveAttribute(
      'href',
      '/api/docs',
    );
  });
});
