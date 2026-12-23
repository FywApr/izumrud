import { expect, test, type Page } from '@playwright/test';
import { waitLoaded } from './helpers';
import { openSection } from './sections';

/**
 * E2E пути запуска франчайзи и исполнения пакета (ТЗ 2.5.17) на изолированном стенде
 * (pnpm e2e:up && pnpm e2e:seed). Права franchise.launch.* и franchise.fulfillment.* назначены только system_admin.
 * Спек не создаёт организаций: проверяет разделы, состояния, диалоги и адаптивность; изменяющие действия
 * (начало пути, передачи) выполняются только если на стенде есть подходящие данные.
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

async function openFirstFranchisee(page: Page) {
  await page.goto('/franchise');
  const link = page.getByRole('table').getByRole('link').first();
  await waitLoaded(page);
  test.skip((await link.count()) === 0, 'Нет франчайзи на стенде');
  await link.click();
  await page.waitForURL(/\/franchise\/[0-9a-f-]{36}/);
}

test.describe('Запуск франчайзи и исполнение пакета', () => {
  test.beforeEach(async ({ page }) => {
    test.skip(!admin.email, 'Задайте E2E_ADMIN_*');
    await login(page);
  });

  test('вкладка «Запуск франчайзи»: список без горизонтальной прокрутки', async ({ page }) => {
    await page.goto('/franchise');
    await openSection(page, 'Запуск франчайзи');
    await expect(page.getByText(/Семь этапов запуска/)).toBeVisible();
    await expectNoPageOverflow(page);
  });

  test('карточка: вкладка «Запуск» — этапы или кнопка начала пути', async ({ page }) => {
    await openFirstFranchisee(page);
    await openSection(page, 'Запуск');
    const start = page.getByTestId('launch-start');
    // Вкладка грузится асинхронно: ждём любое из двух состояний, а не проверяем видимость мгновенно.
    await expect(start.or(page.getByRole('list', { name: 'Этапы запуска' }))).toBeVisible();
    if (await start.isVisible()) {
      await expect(page.getByText('Путь запуска не начат')).toBeVisible();
    } else {
      await expect(page.getByRole('list', { name: 'Этапы запуска' })).toBeVisible();
      await expect(page.getByTestId('stage-LAUNCH')).toBeVisible();
    }
    await expectNoPageOverflow(page);
  });

  test('этап открывается диалогом с задачами, файлами и историей; Esc закрывает', async ({
    page,
  }) => {
    await openFirstFranchisee(page);
    await openSection(page, 'Запуск');
    const open = page.getByTestId('stage-open-CONTRACT_PACKAGE');
    const start = page.getByTestId('launch-start');
    await expect(start.or(open)).toBeVisible();
    // Данные нужны сценарию: если путь запуска у франчайзи не начат — начинаем его через интерфейс.
    if (await start.isVisible()) {
      await start.click();
      const started = await open
        .waitFor({ state: 'visible', timeout: 8_000 })
        .then(() => true)
        .catch(() => false);
      test.skip(
        !started,
        'Запуск пути заблокирован (ограниченный режим или нет пакета у франчайзи)',
      );
    }
    await open.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'История решений' })).toBeVisible();
    await expect(dialog.getByRole('heading', { name: 'Файлы' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });

  test('карточка: вкладка «Исполнение пакета» и примечание о форме акта', async ({ page }) => {
    await openFirstFranchisee(page);
    await openSection(page, 'Исполнение пакета');
    await expect(
      page
        .getByRole('heading', { name: 'Положено / передано / получено / остаток' })
        .or(page.getByText('Пакет не назначен')),
    ).toBeVisible();
    await expectNoPageOverflow(page);
  });

  test('форма передачи: пустая отправка показывает ошибки валидации', async ({ page }) => {
    await openFirstFranchisee(page);
    await openSection(page, 'Исполнение пакета');
    const register = page.getByTestId('delivery-register');
    await waitLoaded(page);
    test.skip(!(await register.isVisible()), 'Нет позиций пакета на стенде');
    await register.click();
    await page.getByTestId('delivery-submit').click();
    await expect(page.getByText('Обязательное поле').first()).toBeVisible();
  });

  test('версия пакета: форма позиций добавляет и удаляет строки', async ({ page }) => {
    await page.goto('/franchise?tab=packages');
    const versions = page.getByRole('button', { name: /Версии/ }).first();
    await waitLoaded(page);
    test.skip((await versions.count()) === 0, 'Нет пакетов на стенде');
    await versions.click();
    const create = page.getByTestId('version-create');
    await waitLoaded(page);
    test.skip(!(await create.isVisible()), 'Пакет в архиве');
    await create.click();
    await page.getByTestId('package-item-add').click();
    await expect(page.getByRole('listitem', { name: 'Позиция 1' })).toBeVisible();
    await page.getByRole('button', { name: 'Удалить позицию: 1' }).click();
    await expect(page.getByRole('listitem', { name: 'Позиция 1' })).toBeHidden();
  });
});
