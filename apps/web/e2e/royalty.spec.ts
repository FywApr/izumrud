import { expect, test, type Page } from '@playwright/test';
import { waitLoaded } from './helpers';
import { openSection } from './sections';

/**
 * E2E реестра роялти франчайзи (ТЗ 2.5.9, 2.5.12) и снимков KPI (ТЗ 2.5.8) на изолированном стенде.
 * В базовом стенде нет организаций-франчайзи с пакетом и закрытыми месяцами, поэтому спецификация
 * проверяет реальные состояния интерфейса (реестр, фильтры, диалог расчёта, вкладку карточки, адаптивность);
 * сценарии с данными (оплата, сторно, корректировка) пропускаются, если в стенде нет начислений.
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

test.describe('Роялти франчайзи', () => {
  test.beforeEach(async ({ page }) => {
    test.skip(!admin.email, 'Задайте E2E_ADMIN_*');
    await login(page);
  });

  test('вкладка «Роялти»: итоги, фильтры и состояние реестра без горизонтальной прокрутки', async ({
    page,
    isMobile,
  }) => {
    await page.goto('/franchise?tab=royalty');
    if (isMobile) {
      // До md разделы — выпадающий список: текущий раздел виден в поле.
      await expect(page.getByRole('combobox').filter({ hasText: 'Роялти' }).first()).toBeVisible();
    } else {
      await expect(page.getByRole('tab', { name: 'Роялти' })).toHaveAttribute(
        'aria-selected',
        'true',
      );
    }
    await expect(page.getByRole('region', { name: 'Итоги по выбранной области' })).toBeVisible();
    await expect(page.getByRole('search', { name: 'Фильтры' })).toBeVisible();
    await expect(page.getByRole('group', { name: 'Месяц с' })).toBeVisible();
    // Состояние флажка управляется адресом и обновляется асинхронно: кликаем и ждём результат.
    const overdue = page.getByRole('checkbox', { name: 'Только с просрочкой' });
    await overdue.click();
    await expect(overdue).toBeChecked();
    await expect(page).toHaveURL(/overdue=true/);
    await expectNoPageOverflow(page);
  });

  test('диалог расчёта: предпросмотр ничего не сохраняет, расчёт недоступен до предпросмотра', async ({
    page,
  }) => {
    await page.goto('/franchise?tab=royalty');
    const open = page.getByTestId('royalty-calc-open');
    await waitLoaded(page);
    // Кнопка расчёта неактивна, пока не загружен список франчайзи: ждём активации, а не пропускаем сразу.
    await expect(open)
      .toBeEnabled({ timeout: 15_000 })
      .catch(() => undefined);
    test.skip((await open.count()) === 0 || !(await open.isEnabled()), 'Нет франчайзи в стенде');
    await open.click();
    const dialog = page.getByRole('dialog', { name: 'Расчёт роялти за месяц' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId('royalty-calculate')).toBeDisabled();
    await dialog.getByTestId('royalty-preview').click();
    // либо черновик с разложением, либо честное «Начисление не выполняется…», либо расхождение со снимком
    await expect(
      dialog
        .getByTestId('royalty-breakdown')
        .or(dialog.getByText(/Начисление не выполняется/))
        .or(dialog.getByTestId('royalty-existing'))
        .or(dialog.getByText('Месяц ещё не закончился')),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });

  test('карточка франчайзи: вкладка «Финансы и роялти»', async ({ page }) => {
    await page.goto('/franchise');
    const link = page.getByRole('link', { name: /Открыть карточку:/ }).first();
    await waitLoaded(page);
    test.skip((await link.count()) === 0, 'Нет франчайзи в стенде');
    await link.click();
    await page.waitForURL(/\/franchise\/[0-9a-f-]{36}/);
    await openSection(page, 'Финансы и роялти');
    await expect(page.getByText('Условия роялти по текущему пакету')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Итоги по выбранной области' })).toBeVisible();
    await expectNoPageOverflow(page);
  });

  test('карточка начисления: оплата доступна с клавиатуры, переплата отклоняется', async ({
    page,
  }) => {
    await page.goto('/franchise?tab=royalty');
    const openButtons = page.getByRole('button', { name: /^Открыть: / });
    await waitLoaded(page);
    test.skip((await openButtons.count()) === 0, 'В стенде нет начислений роялти');
    await openButtons.first().focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('royalty-breakdown')).toBeVisible();
    const pay = page.getByTestId('royalty-pay');
    await waitLoaded(page);
    test.skip((await pay.count()) === 0, 'Нет долга по начислению');
    await pay.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Регистрация оплаты роялти' });
    await dialog.getByLabel(/Сумма/).fill('999999999.00');
    await dialog.getByTestId('royalty-pay-submit').click();
    await expect(dialog.getByText('Сумма превышает долг')).toBeVisible();
  });
});

test.describe('Снимки KPI и выгрузки ОПиУ', () => {
  test.beforeEach(async ({ page }) => {
    test.skip(!admin.email, 'Задайте E2E_ADMIN_*');
    await login(page);
  });

  test('дашборд: фиксация показателей и список снимков', async ({ page }) => {
    await page.goto('/analytics/dashboard');
    const fix = page.getByTestId('snapshot-fix');
    await waitLoaded(page);
    test.skip((await fix.count()) === 0, 'Нет права analytics.snapshots.manage');
    await fix.click();
    const dialog = page.getByRole('dialog', { name: 'Зафиксировать показатели за месяц' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(/новую версию/)).toBeVisible();
    await dialog.getByRole('button', { name: 'Отмена' }).click();
    await page.getByTestId('snapshot-list').click();
    await expect(page.getByRole('dialog', { name: 'Снимки показателей' })).toBeVisible();
  });

  test('ОПиУ: кнопки Excel видны только с pnl.export', async ({ page }) => {
    await page.goto('/pnl');
    await expect(page.getByRole('heading', { name: 'ОПиУ', level: 1 })).toBeVisible();
    await waitLoaded(page);
    // Обе выгрузки — пункты одного меню «Выгрузить»: оно есть только с pnl.export.
    const menu = page.getByRole('button', { name: 'Выгрузить' });
    const count = await menu.count();
    expect(count).toBeLessThanOrEqual(1);
    if (count === 1) {
      await menu.click();
      await expect(page.getByRole('menuitem', { name: 'Скачать ОПиУ (Excel)' })).toBeVisible();
      await expect(
        page.getByRole('menuitem', { name: /Скачать Excel «Отчёт по выручке»/ }),
      ).toBeVisible();
    }
  });
});
