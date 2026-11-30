import { expect, test, type Page } from '@playwright/test';

const email = process.env.E2E_ADMIN_EMAIL ?? '';
const password = process.env.E2E_ADMIN_PASSWORD ?? '';

test.beforeAll(() => {
  if (!email || !password) {
    throw new Error(
      'Задайте E2E_ADMIN_EMAIL и E2E_ADMIN_PASSWORD (см. .env.example) и выполните pnpm db:seed',
    );
  }
});

async function signIn(page: Page) {
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Пароль', { exact: false }).first().fill(password);
  await page.getByRole('button', { name: 'Войти' }).click();
}

test('открытие приложения → вход → профиль → выход', async ({ page }) => {
  // 1. Защищённый маршрут без сессии ведёт на экран входа.
  await page.goto('/settings');
  await expect(page).toHaveURL(/\/login\?returnTo=%2Fsettings$/);
  await expect(page.getByRole('heading', { name: 'Вход в систему' })).toBeVisible();

  // 2. Неверный пароль — понятная ошибка без раскрытия деталей.
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Пароль', { exact: false }).first().fill('definitely-wrong-password');
  await page.getByRole('button', { name: 'Войти' }).click();
  await expect(page.getByTestId('login-error')).toHaveText('Неверный email или пароль');

  // 3. Успешный вход возвращает на запрошенную страницу и загружает профиль (/auth/me).
  const meResponse = page.waitForResponse(
    (r) => r.url().endsWith('/api/v1/auth/me') && r.status() === 200,
  );
  await signIn(page);
  await meResponse;
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByRole('heading', { name: 'Настройки' })).toBeVisible();
  await expect(page.getByText(email).first()).toBeVisible();

  // Access token не сохраняется в Web Storage.
  const storage = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
  expect(storage).not.toMatch(/eyJ/);

  // 4. Сессия переживает перезагрузку (refresh по HttpOnly cookie).
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Настройки' })).toBeVisible();

  // 5. Навигация по разделам.
  await page.goto('/groups');
  await expect(page.getByRole('heading', { name: 'Группы и залы' })).toBeVisible();
  await page.goto('/branches');
  await expect(page.getByRole('heading', { name: 'Филиалы' })).toBeVisible();

  // 6. Выход.
  await page.getByTestId('user-menu-trigger').click();
  await page.getByTestId('logout-button').click();
  await expect(page).toHaveURL(/\/login$/);

  // После выхода защищённые страницы снова недоступны, в т.ч. после перезагрузки.
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Вход в систему' })).toBeVisible();
});

test('каркас приложения адаптивен: нет горизонтальной прокрутки страницы', async ({ page }) => {
  await page.goto('/login');
  await signIn(page);
  await expect(page.getByRole('heading', { name: /Здравствуйте/ })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);

  const viewport = page.viewportSize();
  if (viewport && viewport.width < 1024) {
    // На мобильных навигация открывается через кнопку меню.
    await page.getByRole('button', { name: 'Открыть меню' }).click();
    await page.getByRole('dialog').getByRole('link', { name: 'Группы и залы' }).click();
    await expect(page.getByRole('heading', { name: 'Группы и залы' })).toBeVisible();
  } else {
    await page
      .getByRole('navigation', { name: 'Разделы' })
      .getByRole('link', { name: 'Группы и залы' })
      .click();
    await expect(page.getByRole('heading', { name: 'Группы и залы' })).toBeVisible();
  }

  await page.getByTestId('user-menu-trigger').click();
  await page.getByTestId('logout-button').click();
  await expect(page).toHaveURL(/\/login$/);
});
