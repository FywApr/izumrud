import { expect, type APIRequestContext, type Page } from '@playwright/test';

/**
 * Ждёт завершения загрузки данных на странице: появилась основная область и исчезли индикаторы загрузки
 * (role=status «Загрузка…»). Нужен перед решением «данных нет — пропустить»: без него проверка наличия
 * строк выполняется до ответа API, и сценарий пропускается, хотя данные на стенде есть.
 */
export async function waitLoaded(page: Page): Promise<void> {
  // Модальный диалог делает остальную страницу недоступной (aria-hidden), поэтому ждём контейнер, а не заголовок.
  await page.locator('main').waitFor({ timeout: 15_000 });
  try {
    await expect(page.getByRole('status', { name: 'Загрузка…' })).toHaveCount(0, {
      timeout: 15_000,
    });
  } catch {
    // Индикатор не исчез (например, фоновый виджет): решение примет вызывающий тест по фактическим данным.
  }
}

/** Уникальный синтетический телефон +7702… (другие спецификации используют +7700/+7701). */
export function randomMopPhone(): string {
  return `+7702${String(Math.floor(Math.random() * 10_000_000)).padStart(7, '0')}`;
}

/**
 * Родитель обязателен (К1, Доработки 17.12.2026): заполняет нового родителя в форме «Новый ребёнок».
 * Режим «Создать нового» выбран по умолчанию для сотрудника с правом parents.create.
 */
export async function fillNewParent(
  page: Page,
  lastName: string,
  phone: string = randomMopPhone(),
): Promise<void> {
  await page.locator('input[name="parent.lastName"]').fill(lastName);
  await page.locator('input[name="parent.firstName"]').fill('Алия');
  await page.locator('input[name="parent.phone"]').fill(phone);
}

/**
 * После создания карточки открывается окно «Что дальше?» (К4). Закрывает его кнопкой «Открыть карточку»
 * и возвращает адрес карточки без параметров.
 */
export async function finishChildCreation(page: Page): Promise<string> {
  await expect(page).toHaveURL(/\/children\/[0-9a-f-]{36}\?next=1$/);
  await page.getByTestId('next-open').click();
  await expect(page).toHaveURL(/\/children\/[0-9a-f-]{36}$/);
  return page.url();
}

/** Синтетический ИИН с корректной контрольной цифрой (дата 14.05.2018, серия случайная). */
export function syntheticIin(): string {
  for (;;) {
    const base = `1805145${String(Math.floor(Math.random() * 9000) + 1000)}`;
    const d = base.split('').map(Number);
    let check = d.reduce((acc, v, i) => acc + v * (i + 1), 0) % 11;
    if (check === 10) {
      const w = [3, 4, 5, 6, 7, 8, 9, 10, 11, 1, 2];
      check = d.reduce((acc, v, i) => acc + v * w[i]!, 0) % 11;
    }
    if (check !== 10) return `${base}${check}`;
  }
}

/**
 * К1: ИИН обязателен для нового абонемента, а вводить его может только сотрудник с правом
 * `children.iin.read` (у демо-оператора филиала его нет: назначение прав — по согласованию с заказчиком).
 * Поэтому сценарии оператора проставляют синтетический ИИН ребёнка через API от имени администратора
 * (реальный endpoint PATCH /children/:id, без обхода проверок сервера).
 */
export async function setChildIinAsAdmin(
  request: APIRequestContext,
  childId: string,
): Promise<void> {
  const login = await request.post('/api/v1/auth/login', {
    data: {
      email: process.env.E2E_ADMIN_EMAIL ?? '',
      password: process.env.E2E_ADMIN_PASSWORD ?? '',
    },
  });
  expect(login.ok(), 'вход администратора для установки ИИН').toBeTruthy();
  const token = ((await login.json()) as { accessToken: string }).accessToken;
  const res = await request.patch(`/api/v1/children/${childId}`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { iin: syntheticIin() },
  });
  expect(res.ok(), `PATCH /children/${childId} iin: ${res.status()}`).toBeTruthy();
}
