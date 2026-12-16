import type { Page } from '@playwright/test';

/**
 * Открывает раздел карточки: от md — вкладка, до md — выпадающий список разделов (ResponsiveTabsList).
 */
export async function openSection(page: Page, name: string): Promise<void> {
  const tab = page.getByRole('tab', { name, exact: true, includeHidden: true }).first();
  await tab.waitFor({ state: 'attached' });
  if (await tab.isVisible()) {
    await tab.click();
    return;
  }
  const list = page.locator('[role="tablist"]').filter({ has: tab }).first();
  const label = await list.getAttribute('aria-label');
  if (!label) throw new Error(`Не найден список разделов для «${name}»`);
  await page.getByRole('combobox', { name: label }).click();
  await page.getByRole('option', { name, exact: true }).click();
}
