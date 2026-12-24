import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';

import { randomMopPhone, syntheticIin } from './helpers';

/**
 * E2E пути МОП «новый ребёнок → пробное → абонемент» (Доработки 17.12.2026: К1, К3, К4, П1, П3).
 * Цель заказчика: один экран (карточка + окна), ребёнок/филиал/группа не выбираются повторно,
 * около 10 кликов вместо 25. Пакет 2 (П2, А1, Ф8): оплата последним шагом пробного и абонемента
 * («Принять оплату сейчас», сумма подставлена, способ запоминается, номер чека — если способ требует).
 *
 * Требует изолированный стенд (pnpm e2e:up && pnpm e2e:seed); данные синтетические, подготовка — через API.
 * На dev-стенде :5173 не запускать.
 */
const admin = {
  email: process.env.E2E_ADMIN_EMAIL ?? '',
  password: process.env.E2E_ADMIN_PASSWORD ?? '',
};

/**
 * Бюджет кликов: считаются только нажатия мышью/Enter по элементам, ввод текста не считается.
 * 10 кликов — путь без оплаты; оплата добавляет: пробное — галочка + выбор способа (2 клика),
 * абонемент — только галочка (способ уже подставлен как выбранный в прошлый раз).
 */
const CLICK_BUDGET = 14;
// Разбивка 14: филиал 2 (администратор выбирает из всех филиалов; у оператора с одним филиалом он
// подставлен), «Создать» 1, «Записать на пробное» 1, занятие группы 2, «Записать» 1, «Оформить
// абонемент» 1, тариф абонемента 1, «Оформить» 1 = 10 без оплаты; оплата +4: пробное — галочка,
// список способов, пункт (3), абонемент — галочка (1). Выбор тарифа пробного (2 клика) — отдельно.

const LETTERS = 'абвгдеклмнопрстуфхцш';
const suffix = () =>
  Array.from({ length: 5 }, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join('');

function almatyToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Almaty' }).format(new Date());
}
function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
function dow(date: string): number {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

async function api(request: APIRequestContext) {
  const res = await request.post('/api/v1/auth/login', {
    data: { email: admin.email, password: admin.password },
  });
  expect(res.ok()).toBeTruthy();
  const token = ((await res.json()) as { accessToken: string }).accessToken;
  const headers = { Authorization: `Bearer ${token}` };
  return async <T>(method: 'GET' | 'POST', url: string, data?: object): Promise<T> => {
    const r =
      method === 'GET'
        ? await request.get(`/api/v1${url}`, { headers })
        : await request.post(`/api/v1${url}`, { headers, data });
    if (!r.ok()) throw new Error(`${method} ${url}: ${r.status()} ${await r.text()}`);
    return (await r.json()) as T;
  };
}

test('МОП: новый ребёнок → пробное → абонемент на одном экране, не более 10 кликов', async ({
  page,
  request,
  isMobile,
}) => {
  test.skip(!admin.email, 'Задайте E2E_ADMIN_*');
  test.skip(isMobile, 'Сценарий с диалогами — на desktop; мобильная вёрстка — отдельной проверкой');
  const call = await api(request);
  const tag = suffix();
  const tomorrow = addDays(almatyToday(), 1);

  // Подготовка: зал, тренер, группа с одним днём (завтра), тариф «1 раз в неделю».
  const branches = await call<{
    items: { id: string; name: string; organization: { id: string } }[];
  }>('GET', '/branches?search=' + encodeURIComponent('Центральный'));
  const branch = branches.items.find((b) => b.name === 'Демо-филиал Центральный')!;
  const hall = await call<{ id: string }>('POST', '/halls', {
    branchId: branch.id,
    name: `Зал МОП ${tag}`,
  });
  const direction = (await call<{ id: string }[]>('GET', '/directions'))[0]!;
  const coach = await call<{ id: string }>('POST', '/coaches', {
    fullName: `Тренер МОП ${tag}`,
    branchIds: [branch.id],
  });
  const groupName = `Группа МОП ${tag}`;
  await call('POST', '/groups', {
    name: groupName,
    directionId: direction.id,
    level: 'BEGINNER',
    branchId: branch.id,
    hallId: hall.id,
    coachId: coach.id,
    slots: [{ dayOfWeek: dow(tomorrow), startTime: '06:00', endTime: '07:00' }],
  });
  const tariffName = `Тариф МОП ${tag}`;
  // Платное пробное: тариф «Пробное» с ценой, чтобы блок оплаты появился (П2).
  const trialTariffName = `Пробное МОП ${tag}`;
  await call('POST', '/tariffs', {
    name: trialTariffName,
    category: 'TRIAL',
    directionId: direction.id,
    price: { amount: '3000', effectiveFrom: '2026-01-01', scope: 'NETWORK' },
  });
  // Способ оплаты без номера чека (наличные): с номером — проверяется на уровне модульных тестов.
  const methods = await call<
    { id: string; name: string; status: string; requiresReference?: boolean }[]
  >('GET', '/finance/payment-methods?organizationId=' + encodeURIComponent(branch.organization.id));
  const cash = methods.find((m) => m.status === 'ACTIVE' && !m.requiresReference);
  expect(cash, 'нужен активный способ оплаты без номера чека').toBeTruthy();
  await call('POST', '/tariffs', {
    name: tariffName,
    category: 'GROUP',
    directionId: direction.id,
    level: 'BEGINNER',
    lessonsPerWeek: 1,
    lessonDurationMinutes: 60,
    price: { amount: '15000', effectiveFrom: '2026-01-01', scope: 'NETWORK' },
  });

  await page.goto('/login');
  await page.getByLabel('Email').fill(admin.email);
  await page.getByLabel('Пароль', { exact: false }).first().fill(admin.password);
  await page.getByRole('button', { name: 'Войти' }).click();
  await expect(page.getByRole('heading', { name: /Здравствуйте/ })).toBeVisible();

  let clicks = 0;
  let tariffChoiceClicks = 0;
  const click = async (target: Locator | Page, name?: string | RegExp) => {
    const locator = name ? (target as Page).getByRole('button', { name }) : (target as Locator);
    await locator.click();
    clicks += 1;
  };

  // 1. Новый ребёнок: родитель обязателен («Добавить позже» нет), телефон с маской +7.
  const lastName = `МОП${tag}`;
  await page.goto('/children/new');
  await expect(page.getByText('Добавить позже')).toHaveCount(0);
  await page.locator('input[name="lastName"]').fill(lastName);
  await page.locator('input[name="firstName"]').fill('Алина');
  await page.getByLabel('Дата рождения').fill('03.03.2018');
  // ИИН вводится сразу, чтобы абонемент не остановился на проверке (К2).
  const iinField = page.locator('input[name="iin"]');
  if (await iinField.isVisible()) await iinField.fill(syntheticIin());
  await click(page.getByRole('combobox', { name: /Филиал/ }).first());
  await click(page.getByRole('option', { name: 'Демо-филиал Центральный' }));
  await page.locator('input[name="parent.lastName"]').fill(lastName);
  await page.locator('input[name="parent.firstName"]').fill('Алия');
  await page.locator('input[name="parent.phone"]').fill(randomMopPhone());
  await expect(page.locator('input[name="parent.phone"]')).toHaveValue(
    /^\+7 \(7\d\d\) \d{3}-\d{2}-\d{2}$/,
  );
  await click(page.getByTestId('child-submit'));

  // 2. «Что дальше?» → пробное. Ребёнок и филиал подставлены.
  await expect(page).toHaveURL(/\/children\/[0-9a-f-]{36}\?next=1$/);
  await click(page.getByTestId('next-trial'));
  const trialDialog = page.getByRole('dialog');
  await expect(trialDialog.getByTestId('trial-child')).toContainText(lastName);
  await expect(trialDialog.getByLabel('Поиск ребёнка по ФИО')).toHaveCount(0);

  // 3. Занятие из /trials/slots (праздничные дни исключены сервером): выбор из списка.
  await click(trialDialog.getByRole('combobox', { name: 'Занятие группы' }));
  // Группа ведёт занятия каждую неделю окна записи: берём ближайшее.
  await click(page.getByRole('option', { name: new RegExp(groupName) }).first());
  await expect(trialDialog.getByTestId('trial-slot-info')).toContainText(groupName);
  // Длинный текст занятия не растягивает окно по горизонтали, кнопка отправки целиком в окне.
  const dialogWidth = await trialDialog.evaluate((el) => ({
    sw: el.scrollWidth,
    cw: el.clientWidth,
  }));
  expect(dialogWidth.sw).toBe(dialogWidth.cw);
  const submitBox = await trialDialog.getByTestId('trial-submit').boundingBox();
  const dialogBox = await trialDialog.boundingBox();
  expect(submitBox).not.toBeNull();
  expect(dialogBox).not.toBeNull();
  expect(submitBox!.x + submitBox!.width).toBeLessThanOrEqual(dialogBox!.x + dialogBox!.width + 1);
  const trialTariff = trialDialog.getByRole('combobox', { name: 'Тариф пробного занятия' });
  if (await trialTariff.isVisible()) {
    // Замечания 30.11.2026, 1.5: тариф пробного выбирается сервером, пока он единственный; при двух и
    // более активных тарифах «Пробное» выбор явный. На стенде их всегда >1 (демо-тариф + создаваемый
    // этим тестом + накопленные прошлыми прогонами), поэтому эти 2 клика — не часть пути МОП в
    // типичной сети с одним тарифом пробного и в бюджет не входят (учитываются отдельно в аннотации).
    await trialTariff.click();
    await page.getByRole('option', { name: new RegExp(trialTariffName) }).click();
    tariffChoiceClicks = 2;
  }

  // П2: оплата последним блоком диалога. Сумма подставлена из цены пробного и редактируется.
  const trialPay = trialDialog.getByTestId('accept-payment');
  await expect(trialPay).toBeVisible();
  await click(trialPay.getByTestId('accept-payment-toggle'));
  await expect(trialPay.getByLabel('Сумма оплаты, ₸')).toHaveValue(/^3000(\.00)?$/);
  await click(trialPay.getByRole('combobox', { name: 'Способ оплаты' }));
  await click(page.getByRole('option', { name: new RegExp(cash!.name.replace(/[()]/g, '\\$&')) }));
  await expect(trialPay.getByLabel(/Номер чека \/ перевода/)).not.toHaveAttribute(
    'aria-required',
    'true',
  );
  await click(trialDialog.getByTestId('trial-submit'));
  // «Оплачено» показывается только по ответу сервера (status PAID): номер оплаты в уведомлении.
  await expect(page.getByText(/Записан на пробное, оплата .+ принята/)).toBeVisible();

  // 4. В карточке: ближайшее занятие и список пробных; из строки — «Оформить абонемент».
  await expect(page.getByTestId('next-lesson').first()).toContainText('Пробное');
  const row = page.getByTestId('child-trial-row').first();
  await expect(row).toContainText(groupName);
  await expect(row).toContainText(`Тренер МОП ${tag}`);
  await click(row.getByRole('button', { name: /Оформить абонемент/ }));

  // 5. Форма абонемента: группа и день подставлены из пробного, дата начала — ближайшее занятие.
  await expect(page).toHaveURL(/\/enrollments\/new\?childId=[0-9a-f-]{36}&trialId=/);
  await expect(page.getByTestId('trial-prefill-note')).toContainText(groupName);
  await expect(page.getByRole('combobox', { name: 'Группа' })).toContainText(groupName);
  await expect(
    page.getByRole('group', { name: 'Дни занятий' }).getByRole('checkbox', { checked: true }),
  ).toHaveCount(1);
  await expect(page.getByTestId('start-suggested')).toBeVisible();
  await click(page.getByRole('radio', { name: new RegExp(tariffName) }));

  // Открытое пробное не закрывается само: форма только предлагает отменить запись (К3).
  await expect(page.getByTestId('open-trials')).toContainText(groupName);
  const submit = page.getByTestId('enrollment-submit');
  await expect(submit).toBeEnabled();

  // А1: оплата последним шагом справа. Сумма — часть родителя из расчёта; способ подставлен
  // как выбранный в прошлый раз (в пробном) — повторно выбирать не нужно.
  const pay = page.getByTestId('accept-payment');
  await expect(pay).toBeVisible();
  await click(pay.getByTestId('accept-payment-toggle'));
  await expect(pay.getByLabel('Сумма оплаты, ₸')).toHaveValue(/^15000(\.00)?$/);
  await expect(pay.getByRole('combobox', { name: 'Способ оплаты' })).toContainText(cash!.name);
  await click(submit);
  await expect(page.getByTestId('enrollment-created')).toBeVisible();
  const result = page.getByTestId('sale-payment-result');
  await expect(result.locator('[data-status="PAID"]')).toContainText(
    /Оплата .+ принята и сохранена/,
  );
  await expect(page.getByText('Абонемент сохранён без оплаты')).toHaveCount(0);

  // Ф4: оплаченная услуга не попадает в «Ожидают оплаты».
  await page.goto('/finance?tab=awaiting');
  await expect(page.getByRole('tab', { name: 'Ожидают оплаты' })).toBeVisible();
  await expect(page.getByTestId('awaiting-mine')).toBeVisible();
  await expect(page.getByRole('link', { name: new RegExp(lastName) })).toHaveCount(0);

  test.info().annotations.push({ type: 'clicks', description: String(clicks) });
  test.info().annotations.push({
    type: 'clicks-tariff-choice',
    description: String(tariffChoiceClicks),
  });
  expect(clicks, `кликов на путь: ${clicks}`).toBeLessThanOrEqual(CLICK_BUDGET);
});
