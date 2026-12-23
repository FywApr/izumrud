import { expect, type Page } from '@playwright/test';
import { waitLoaded } from './helpers';

/**
 * Открывает раздел карточки: от md — вкладка, до md — выпадающий список разделов (ResponsiveTabsList).
 * Действие повторяется целиком, пока страница перестраивается (переход со списка на карточку, догрузка данных),
 * чтобы не выбрать вкладку предыдущей страницы.
 */
/** Раздел карточки франчайзи, в котором лежит вкладка (двухуровневая навигация). */
const FRANCHISE_CARD_SECTION: Record<string, string> = {
  Обзор: 'Профиль',
  'Юридические данные': 'Профиль',
  Филиалы: 'Профиль',
  Территория: 'Профиль',
  История: 'Профиль',
  'Договор и пакет': 'Договор и деньги',
  'Финансы и роялти': 'Договор и деньги',
  Запуск: 'Договор и деньги',
  'Исполнение пакета': 'Договор и деньги',
  Отчётность: 'Контроль',
  Стандарты: 'Контроль',
  Аудиты: 'Контроль',
  Академия: 'Люди и обучение',
  Рекомендации: 'Люди и обучение',
  Обращения: 'Люди и обучение',
};

async function openOneLevel(page: Page, name: string): Promise<void> {
  await expect(async () => {
    const tab = page.getByRole('tab', { name, exact: true, includeHidden: true }).first();
    await tab.waitFor({ state: 'attached', timeout: 3_000 });
    if (await tab.isVisible()) {
      await tab.click({ timeout: 3_000 });
      return;
    }
    const list = page.locator('[role="tablist"]').filter({ has: tab }).first();
    const label = await list.getAttribute('aria-label', { timeout: 3_000 });
    if (!label) throw new Error(`Не найден список разделов для «${name}»`);
    await page.getByRole('combobox', { name: label }).click({ timeout: 3_000 });
    await page.getByRole('option', { name, exact: true }).click({ timeout: 3_000 });
  }).toPass({ timeout: 20_000 });
}

export async function openSection(page: Page, name: string): Promise<void> {
  await waitLoaded(page);
  const group = FRANCHISE_CARD_SECTION[name];
  // Карточка могла ещё не отрисоваться (на странице списка франчайзи есть одноимённые вкладки).
  if (group && /\/franchise\/[0-9a-f-]{36}/.test(page.url())) {
    await page.getByTestId('franchise-nav').waitFor({ state: 'attached', timeout: 15_000 });
  }
  if (group && (await page.getByTestId('franchise-nav').count()) > 0) {
    // Двухуровневая навигация карточки: сначала раздел, затем (если в нём несколько) вкладка.
    await openOneLevel(page, group);
    if (group === name) return;
    const sub = page.getByRole('tab', { name, exact: true, includeHidden: true });
    const appeared = await sub
      .first()
      .waitFor({ state: 'attached', timeout: 2_000 })
      .then(() => true)
      .catch(() => false);
    if (!appeared) return; // единственная вкладка раздела открыта сразу
  }
  await expect(async () => {
    const tab = page.getByRole('tab', { name, exact: true, includeHidden: true }).first();
    await tab.waitFor({ state: 'attached', timeout: 3_000 });
    if (await tab.isVisible()) {
      await tab.click({ timeout: 3_000 });
      return;
    }
    const list = page.locator('[role="tablist"]').filter({ has: tab }).first();
    const label = await list.getAttribute('aria-label', { timeout: 3_000 });
    if (!label) throw new Error(`Не найден список разделов для «${name}»`);
    await page.getByRole('combobox', { name: label }).click({ timeout: 3_000 });
    await page.getByRole('option', { name, exact: true }).click({ timeout: 3_000 });
  }).toPass({ timeout: 20_000 });
}
