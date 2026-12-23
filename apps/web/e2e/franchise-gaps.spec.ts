import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { waitLoaded } from './helpers';

/**
 * E2E доработок франчайзинга (редактор ролей, юридические данные и документы, шаблон акта, настройки пути запуска,
 * пакетный роялти, назначения проверок, методика рейтинга). Работает на изолированном стенде
 * (pnpm e2e:up && pnpm e2e:seed); пользователи ГО/владельца создаются seed-e2e-franchise.ts при заданном
 * E2E_FRANCHISE_PASSWORD. Без этого пароля сценарии честно пропускаются (SKIP), а не считаются пройденными.
 */
const admin = {
  email: process.env.E2E_ADMIN_EMAIL ?? '',
  password: process.env.E2E_ADMIN_PASSWORD ?? '',
};
const fpass = process.env.E2E_FRANCHISE_PASSWORD ?? '';
const MANAGER = 'franchise-manager-test@e2e.test';
const MANAGER2 = 'franchise-manager2-test@e2e.test';
const OWNER = 'franchise-owner-test@e2e.test';
const ORG = 'E2E-франчайзи (тестовые данные)';
const stamp = Date.now().toString(36);

async function login(page: Page, email: string, password: string) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Пароль', { exact: false }).first().fill(password);
  await page.getByRole('button', { name: 'Войти' }).click();
  await expect(page).not.toHaveURL(/\/login/);
  await page.locator('main').waitFor();
}

async function expectNoPageOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

/** Идентификатор тестового франчайзи: ищем по названию в реестре. */
async function openOrgCard(page: Page, tab: string) {
  await page.goto('/franchise');
  await waitLoaded(page);
  const link = page.getByRole('link', { name: ORG }).first();
  await expect(link).toBeVisible();
  const href = await link.getAttribute('href');
  await page.goto(`${href}?tab=${tab}`);
  await waitLoaded(page);
}

async function apiToken(request: APIRequestContext, email: string, password: string) {
  const res = await request.post('/api/v1/auth/login', { data: { email, password } });
  expect(res.ok()).toBeTruthy();
  return ((await res.json()) as { accessToken: string }).accessToken;
}

test.describe('Франчайзинг: доработки', () => {
  test.describe.configure({ mode: 'serial' });

  test('редактор ролей: создание роли и сохранение матрицы разрешений', async ({ page }) => {
    test.skip(!admin.email, 'Задайте E2E_ADMIN_*');
    await login(page, admin.email, admin.password);
    await page.goto('/settings/roles');
    await waitLoaded(page);
    const code = `e2e_role_${stamp}`.slice(0, 40);
    await page.getByTestId('role-create').click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Код роли', { exact: false }).fill('Bad Code');
    await dialog.getByLabel('Название', { exact: false }).fill(`E2E роль ${stamp}`);
    await dialog.getByTestId('role-create-submit').click();
    await expect(dialog.getByText(/Код: строчные латинские/)).toBeVisible();
    await dialog.getByLabel('Код роли', { exact: false }).fill(code);
    await dialog.getByTestId('role-create-submit').click();
    await expect(page.getByRole('heading', { name: `E2E роль ${stamp}` })).toBeVisible();
    await expect(page.getByTestId('role-effect-warning')).toBeVisible();

    await page.getByLabel('Поиск разрешения').fill('franchise.read');
    const groupBox = page.getByRole('checkbox', { name: /Выбрать все разрешения модуля/ }).first();
    await groupBox.click();
    await page.getByTestId('role-save-permissions').click();
    await expect(page.getByText('Разрешения роли сохранены').first()).toBeVisible();
    await page.reload();
    await waitLoaded(page);
    // на узких экранах список ролей — выпадающий список, на широких — кнопки
    const roleSelect = page.locator('#role-select');
    if (await roleSelect.isVisible()) {
      await roleSelect.selectOption({ label: `E2E роль ${stamp} (${code})` });
    } else {
      await page.getByRole('button', { name: new RegExp(`E2E роль ${stamp}`) }).click();
    }
    // модули свёрнуты по умолчанию: поиск раскрывает совпавшие
    await page.getByLabel('Поиск разрешения').fill('franchise.read');
    await expect(page.getByRole('checkbox', { name: /franchise\.read/ })).toBeChecked();
    await expectNoPageOverflow(page);

    // уборка: роль без назначений удаляется
    await page.getByTestId('role-delete').click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Удалить роль' }).click();
    await expect(page.getByText('Роль удалена').first()).toBeVisible();
  });

  test('юридические данные: ГО редактирует банк, лицензии, руководителя и контакты', async ({
    page,
  }) => {
    test.skip(!fpass, 'Задайте E2E_FRANCHISE_PASSWORD (пользователи франчайзинга)');
    await login(page, MANAGER, fpass);
    await openOrgCard(page, 'legal');
    await page.getByTestId('legal-details-edit').click();
    const dialog = page.getByRole('dialog');
    // идемпотентность: данные прошлых прогонов убираем, затем вводим заново
    for (const label of ['Удалить лицензию 1', 'Удалить контакт 1']) {
      while ((await dialog.getByRole('button', { name: label }).count()) > 0)
        await dialog.getByRole('button', { name: label }).click();
    }
    await dialog.getByLabel('Банк', { exact: true }).fill('Тестовый банк');
    await dialog.getByLabel('БИК').fill('TESTKZKA');
    await dialog.getByLabel('IBAN').fill('KZ00TEST000000000000');
    await dialog.getByRole('button', { name: 'Добавить лицензию' }).click();
    await dialog.getByLabel('Наименование лицензии').fill('Тестовая лицензия');
    await dialog.getByLabel('ФИО руководителя').fill('Тестов Руководитель');
    await dialog.getByRole('button', { name: 'Добавить контакт' }).click();
    await dialog.getByRole('textbox', { name: /^ФИО\s*\*?$/ }).fill('Тестова Контакт');
    await dialog.getByTestId('legal-details-save').click();
    await expect(page.getByText('Юридические данные сохранены').first()).toBeVisible();
    const panel = page.getByTestId('legal-details');
    await expect(panel).toContainText('Тестовый банк');
    await expect(panel).toContainText('KZ00TEST000000000000');
    await expect(panel).toContainText('Тестовая лицензия');
    await expect(panel).toContainText('Тестов Руководитель');
    await expect(panel).toContainText('Тестова Контакт');
    await expectNoPageOverflow(page);
  });

  test('документы организации: загрузка, скачивание, удаление', async ({ page }) => {
    test.skip(!fpass, 'Задайте E2E_FRANCHISE_PASSWORD (пользователи франчайзинга)');
    await login(page, MANAGER, fpass);
    await openOrgCard(page, 'legal');
    const name = `e2e-doc-${stamp}.pdf`;
    const docs = page.getByTestId('org-documents');
    await docs.locator('input[type="file"]').setInputFiles({
      name,
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n'),
    });
    await docs.getByTestId('org-document-upload').click();
    await expect(page.getByText('Документ загружен').first()).toBeVisible();
    await expect(docs.getByTestId('org-documents-list')).toContainText(name);
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      docs.getByRole('button', { name: `Скачать ${name}` }).click(),
    ]);
    expect(download.suggestedFilename()).toBe(name);
    await docs.getByRole('button', { name: `Удалить ${name}` }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Удалить' }).click();
    await expect(page.getByText('Документ удалён').first()).toBeVisible();
    await expect(docs.getByText(name)).toHaveCount(0);
  });

  test('владелец франчайзи: видит только свою организацию, сетевые поля отключены', async ({
    page,
  }) => {
    test.skip(!fpass, 'Задайте E2E_FRANCHISE_PASSWORD (пользователи франчайзинга)');
    await login(page, OWNER, fpass);
    await page.goto('/franchise');
    await waitLoaded(page);
    await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(1);
    await expect(page.getByRole('table').locator('tbody tr')).toContainText(ORG);
    await openOrgCard(page, 'legal');
    await expect(page.getByTestId('legal-details')).toBeVisible();
    await page.getByTestId('legal-edit').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByLabel('БИН', { exact: false })).toBeDisabled();
    await expect(dialog.getByLabel('Территория', { exact: false })).toBeDisabled();
    await expect(dialog.getByRole('checkbox', { name: 'Эксклюзивная зона' })).toBeDisabled();
    await expect(dialog.getByText('Поле меняет только головной офис').first()).toBeVisible();
    await page.keyboard.press('Escape');
    // кнопка редактирования договора для организации скрыта
    await page.goto(`${new URL(page.url()).pathname}?tab=contract`);
    await waitLoaded(page);
    await expect(page.getByTestId('contract-edit')).toHaveCount(0);
  });

  test('шаблон акта: редактирование создаёт версию, пометка «примерная форма», утверждение с подтверждением', async ({
    page,
  }) => {
    test.skip(!fpass, 'Задайте E2E_FRANCHISE_PASSWORD (пользователи франчайзинга)');
    await login(page, MANAGER, fpass);
    await page.goto('/settings/act-template');
    await waitLoaded(page);
    await expect(page.getByTestId('act-sample-banner')).toContainText(
      'Примерная форма, не утверждена заказчиком',
    );
    const content = page.getByLabel('Текст акта');
    await content.fill(`${await content.inputValue()}\nE2E ${stamp}`);
    await page.getByLabel('Комментарий к версии').fill(`e2e ${stamp}`);
    await page.getByTestId('act-template-save').click();
    await expect(page.getByText(/Новая версия шаблона сохранена/).first()).toBeVisible();
    await expect(page.getByTestId('act-versions')).toContainText(`e2e ${stamp}`);
    await page.getByTestId('act-approval-toggle').click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Отметить утверждённой заказчиком' })
      .click();
    await expect(page.getByTestId('act-sample-banner')).toContainText(
      'Форма утверждена заказчиком',
    );
    // возвращаем в «примерную», чтобы стенд остался в исходном состоянии
    await page.getByTestId('act-approval-toggle').click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Вернуть в статус «примерная форма»' })
      .click();
    await expect(page.getByTestId('act-sample-banner')).toContainText('Примерная форма');
    await expectNoPageOverflow(page);
  });

  test('настройки этапов запуска: обязательность по умолчанию, «Запуск» заблокирован', async ({
    page,
  }) => {
    test.skip(!fpass, 'Задайте E2E_FRANCHISE_PASSWORD (пользователи франчайзинга)');
    await login(page, MANAGER, fpass);
    await page.goto('/franchise?tab=launch');
    await waitLoaded(page);
    await page.getByTestId('launch-defaults-open').click();
    const dialog = page.getByRole('dialog');
    const table = dialog.getByTestId('launch-defaults-table');
    await expect(table).toBeVisible();
    await expect(table.getByRole('checkbox', { name: /Обязательный этап: Запуск/ })).toBeDisabled();
    const boxes = table.getByRole('checkbox', { disabled: false });
    const first = boxes.first();
    const before = await first.isChecked();
    await first.click();
    await dialog.getByTestId('launch-defaults-save').click();
    await expect(page.getByText('Настройки сохранены').first()).toBeVisible();
    await page.getByTestId('launch-defaults-open').click();
    const again = page
      .getByRole('dialog')
      .getByTestId('launch-defaults-table')
      .getByRole('checkbox', { disabled: false })
      .first();
    expect(await again.isChecked()).toBe(!before);
    await again.click();
    await page.getByTestId('launch-defaults-save').click();
    await expect(page.getByText('Настройки сохранены').first()).toBeVisible();
  });

  test('пакетный расчёт роялти: итоги и причины по организациям', async ({ page }) => {
    test.skip(!fpass, 'Задайте E2E_FRANCHISE_PASSWORD (пользователи франчайзинга)');
    await login(page, MANAGER, fpass);
    await page.goto('/franchise?tab=royalty');
    await waitLoaded(page);
    await page.getByTestId('royalty-batch-open').click();
    const dialog = page.getByRole('dialog');
    await dialog.getByTestId('batch-run').click();
    const result = dialog.getByTestId('batch-result');
    await expect(result).toBeVisible();
    // группы по итогу/причине: свёрнутые раскрываем, чтобы увидеть организации
    const collapsed = result.getByRole('button', { expanded: false });
    while ((await collapsed.count()) > 0) await collapsed.first().click();
    const row = result.getByTestId('batch-row').filter({ hasText: ORG });
    await expect(row).toHaveCount(1);
    await expect(result).toContainText(/Не начислено|Создано|Уже существует|организаци/);
    await expect(result).toContainText('Организаций');
    // повтор идемпотентен
    await dialog.getByTestId('batch-run').click();
    await expect(result).toBeVisible();
  });

  test('назначение проверки: создание со сроком и фильтр просроченных', async ({
    page,
    request,
  }) => {
    test.skip(!fpass, 'Задайте E2E_FRANCHISE_PASSWORD (пользователи франчайзинга)');
    const token = await apiToken(request, MANAGER, fpass);
    const headers = { Authorization: `Bearer ${token}` };
    const title = `E2E аудит ${stamp}`;
    const created = await request.post('/api/v1/checklists/templates', {
      headers,
      data: {
        title,
        purpose: 'AUDIT',
        sections: [
          {
            title: 'Раздел',
            items: [{ title: 'Пункт', answerType: 'CHECKBOX', required: true }],
          },
        ],
      },
    });
    expect(created.ok(), await created.text()).toBeTruthy();
    const tpl = (await created.json()) as { id: string };
    const pub = await request.post(`/api/v1/checklists/templates/${tpl.id}/publish`, { headers });
    expect(pub.ok(), await pub.text()).toBeTruthy();

    await login(page, MANAGER, fpass);
    await page.goto('/checklists?tab=assignments');
    await waitLoaded(page);
    await page.getByTestId('assignment-create').click();
    const dialog = page.getByRole('dialog');
    await dialog.getByTestId('assignment-submit').click();
    await expect(dialog.getByRole('alert').filter({ hasText: 'Выберите шаблон' })).toBeVisible();
    await dialog.getByRole('combobox', { name: 'Шаблон аудита' }).click();
    await page.getByRole('option', { name: title }).click();
    await dialog.getByRole('combobox', { name: 'Организация' }).click();
    await page.getByRole('option', { name: ORG }).click();
    const due = new Date(Date.now() + 7 * 86_400_000);
    const ru = `${String(due.getDate()).padStart(2, '0')}.${String(due.getMonth() + 1).padStart(2, '0')}.${due.getFullYear()}`;
    await dialog.getByLabel('Срок проверки').fill(ru);
    await dialog.getByTestId('assignment-submit').click();
    await expect(page.getByText('Проверка назначена').first()).toBeVisible();
    const row = page.getByRole('row').filter({ hasText: title });
    await expect(row).toContainText(ORG);
    await expect(row).toContainText('Ожидает');
    await page.getByTestId('assignments-overdue-filter').click();
    await expect(page.getByRole('row').filter({ hasText: title })).toHaveCount(0);
    await page.getByTestId('assignments-overdue-filter').click();
    // отзыв (уборка)
    await page.getByRole('button', { name: `Отозвать назначение: ${title}` }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Отозвать' }).click();
    await expect(page.getByText('Назначение отозвано').first()).toBeVisible();
    await expectNoPageOverflow(page);
  });

  test('методика рейтинга: автор не утверждает свою версию, другой пользователь сети утверждает', async ({
    browser,
    page,
  }) => {
    test.skip(!fpass, 'Задайте E2E_FRANCHISE_PASSWORD (пользователи франчайзинга)');
    await login(page, MANAGER, fpass);
    await page.goto('/checklists?tab=methodology');
    await waitLoaded(page);
    await page.getByTestId('methodology-create').click();
    const dialog = page.getByRole('dialog');
    // обязательные поля пусты: значений по умолчанию нет
    await expect(dialog.getByLabel('Шкала', { exact: false })).toHaveValue('');
    await dialog.getByTestId('methodology-submit').click();
    await expect(dialog.getByText('Обязательное поле').first()).toBeVisible();
    await dialog.getByRole('textbox', { name: /^Название\s*\*?$/ }).fill(`E2E методика ${stamp}`);
    await dialog.getByLabel('Шкала', { exact: false }).fill('100');
    await dialog.getByLabel('Вес пункта по умолчанию').fill('1');
    await dialog.getByLabel('Знаков после запятой', { exact: false }).fill('1');
    await dialog.getByTestId('methodology-submit').click();
    await expect(page.getByText('Версия методики создана').first()).toBeVisible();
    const row = page.getByRole('row').filter({ hasText: `E2E методика ${stamp}` });
    await expect(row).toContainText('Не утверждена');

    // автор пытается утвердить свою версию — сервер отказывает, сообщение показано
    await row.getByTestId('methodology-approve').click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Утвердить' }).click();
    await expect(page.getByTestId('approve-error')).toBeVisible();
    await expect(row).toContainText('Не утверждена');

    // второй пользователь сети утверждает
    const ctx = await browser.newContext();
    const page2 = await ctx.newPage();
    await login(page2, MANAGER2, fpass);
    await page2.goto('/checklists?tab=methodology');
    await waitLoaded(page2);
    const row2 = page2.getByRole('row').filter({ hasText: `E2E методика ${stamp}` });
    await row2.getByTestId('methodology-approve').click();
    await page2.getByRole('alertdialog').getByRole('button', { name: 'Утвердить' }).click();
    await expect(page2.getByText('Методика утверждена').first()).toBeVisible();
    await expect(row2).toContainText('Утверждена');
    await expectNoPageOverflow(page2);
    await ctx.close();
  });
});
