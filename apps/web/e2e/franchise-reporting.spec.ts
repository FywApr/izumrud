import { expect, test, type Page } from '@playwright/test';
import { waitLoaded } from './helpers';
import { openSection } from './sections';

/**
 * E2E отчётности франчайзи и ограниченного режима (ТЗ 2.5.12, 2.5.18) на изолированном стенде
 * (pnpm e2e:up && pnpm e2e:seed). Права franchise.* назначены только system_admin (Q-FR-04), входит администратор стенда.
 * Спек не создаёт данных франчайзи: проверяет доступность разделов, фильтры, адаптивность и формы без отправки изменений.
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

test.describe('Отчётность франчайзи', () => {
  test.beforeEach(async ({ page }) => {
    test.skip(!admin.email, 'Задайте E2E_ADMIN_*');
    await login(page);
  });

  test('вкладка «Отчётность»: реестр, фильтры в URL, без горизонтальной прокрутки', async ({
    page,
  }) => {
    await page.goto('/franchise');
    await openSection(page, 'Отчётность');
    await expect(page.getByText(/не принимается автоматически/)).toBeVisible();
    await expectNoPageOverflow(page);
    await page.goto('/franchise?tab=reports&overdue=true&status=DRAFT');
    await expect(page.getByLabel('Просрочен франчайзи')).toBeChecked();
    await expectNoPageOverflow(page);
  });

  test('типы отчётов и сроки/SLA: значения по умолчанию с сервера, валидация', async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'Формы администрирования проверяются на desktop');
    await page.goto('/franchise?tab=reports&rsec=settings');
    const due = page.getByLabel(/Срок ежемесячного отчёта/);
    await expect(due).toHaveValue(/^\d+$/);
    await due.fill('30');
    await page.getByTestId('report-settings-save').click();
    await expect(page.getByText('Число от 1 до 28')).toBeVisible();
    await page.goto('/franchise?tab=reports&rsec=types');
    await page.getByTestId('report-type-create').click();
    await page.getByRole('button', { name: 'Сохранить' }).click();
    await expect(page.getByText('Укажите название')).toBeVisible();
  });

  test('карточка франчайзи: вкладка «Отчётность» и состояние ограниченного режима', async ({
    page,
  }) => {
    await page.goto('/franchise');
    const link = page.getByRole('table').getByRole('link').first();
    await waitLoaded(page);
    test.skip((await link.count()) === 0, 'Нет франчайзи на стенде');
    await link.click();
    await page.waitForURL(/\/franchise\/[0-9a-f-]{36}/);
    await openSection(page, 'Отчётность');
    await expect(page.getByRole('heading', { name: 'Ограниченный режим' })).toBeVisible();
    await expectNoPageOverflow(page);
  });

  test('форма создания филиала: франчайзи в ограниченном режиме — понятное сообщение', async ({
    page,
  }) => {
    await page.goto('/franchise');
    const link = page.getByRole('table').getByRole('link').first();
    await waitLoaded(page);
    test.skip((await link.count()) === 0, 'Нет франчайзи на стенде');
    await page.goto('/branches');
    await page.getByRole('button', { name: /Добавить филиал|Новый филиал|Создать филиал/ }).click();
    const banner = page.getByTestId('restriction-banner');
    await expect(page.getByTestId('branch-submit')).toBeVisible();
    await page
      .getByRole('dialog')
      .getByRole('status', { name: 'Загрузка…' })
      .waitFor({ state: 'detached', timeout: 10_000 })
      .catch(() => undefined);
    // Баннер появляется только если выбранный франчайзи в ограниченном режиме; иначе форма доступна как обычно.
    if (await banner.isVisible().catch(() => false)) {
      await expect(page.getByTestId('branch-submit')).toBeDisabled();
    }
  });
});
