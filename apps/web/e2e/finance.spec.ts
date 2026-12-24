import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { syntheticIin } from './helpers';

/**
 * E2E модуля «Тарифы, финансы и клиентский сервис» (ТЗ 2.2.1–2.2.21) на изолированном стенде.
 * Данные синтетические; подготовка — через API. Банковских интеграций нет (ожидают доступов).
 */
const admin = {
  email: process.env.E2E_ADMIN_EMAIL ?? '',
  password: process.env.E2E_ADMIN_PASSWORD ?? '',
};
const operator = {
  email: process.env.E2E_BRANCH_USER_EMAIL ?? '',
  password: process.env.E2E_BRANCH_USER_PASSWORD ?? '',
};
const LETTERS = 'абвгдеклмнопрстуфхцш';
const suffix = () =>
  Array.from({ length: 5 }, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join('');
const almatyToday = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Almaty' }).format(new Date());

async function login(page: Page, who: { email: string; password: string }) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(who.email);
  await page.getByLabel('Пароль', { exact: false }).first().fill(who.password);
  await page.getByRole('button', { name: 'Войти' }).click();
  await expect(page.getByRole('heading', { name: /Здравствуйте/ })).toBeVisible();
}

async function api(request: APIRequestContext) {
  const res = await request.post('/api/v1/auth/login', {
    data: { email: admin.email, password: admin.password },
  });
  expect(res.ok()).toBeTruthy();
  const token = ((await res.json()) as { accessToken: string }).accessToken;
  const headers = { Authorization: `Bearer ${token}` };
  return async <T>(method: 'GET' | 'POST' | 'PUT', url: string, data?: object): Promise<T> => {
    const r =
      method === 'GET'
        ? await request.get(`/api/v1${url}`, { headers })
        : method === 'PUT'
          ? await request.put(`/api/v1${url}`, { headers, data })
          : await request.post(`/api/v1${url}`, { headers, data });
    if (!r.ok()) throw new Error(`${method} ${url}: ${r.status()} ${await r.text()}`);
    return (await r.json()) as T;
  };
}

test('Начисление → ручная оплата → долг → карточка начисления → выписка и сверка', async ({
  page,
  request,
  isMobile,
}) => {
  test.skip(!admin.email, 'Задайте E2E_ADMIN_*');
  test.skip(
    isMobile,
    'Сценарий с диалогами — на desktop; мобильная вёрстка — визуальной проверкой',
  );
  const call = await api(request);
  const tag = suffix();
  const today = almatyToday();
  const month = `${today.slice(0, 7)}-01`;

  const branches = await call<{
    items: { id: string; name: string; organization: { id: string } }[];
  }>('GET', '/branches?search=' + encodeURIComponent('Центральный'));
  const branch = branches.items.find((b) => b.name === 'Демо-филиал Центральный')!;
  const orgId = branch.organization.id;
  // Автоначисление стенда запускается явно (как в реальной эксплуатации).
  const settings = await call<{ accrualStartMonth: string | null }>(
    'GET',
    `/finance/settings?organizationId=${orgId}`,
  );
  if (!settings.accrualStartMonth)
    await call('PUT', '/finance/settings', {
      organizationId: orgId,
      accrualStartMonth: month.slice(0, 7),
    });

  const hall = await call<{ id: string }>('POST', '/halls', {
    branchId: branch.id,
    name: `Зал фин ${tag}`,
  });
  const direction = (await call<{ id: string }[]>('GET', '/directions'))[0]!;
  const coach = await call<{ id: string }>('POST', '/coaches', {
    fullName: `Тренер фин ${tag}`,
    branchIds: [branch.id],
  });
  const group = await call<{ id: string; slots: { id: string }[] }>('POST', '/groups', {
    name: `Группа фин ${tag}`,
    directionId: direction.id,
    level: 'BEGINNER',
    branchId: branch.id,
    hallId: hall.id,
    coachId: coach.id,
    slots: [{ dayOfWeek: 7, startTime: '06:00', endTime: '07:00' }],
  });
  const tariff = await call<{ id: string }>('POST', '/tariffs', {
    name: `Тариф фин ${tag}`,
    category: 'GROUP',
    directionId: direction.id,
    level: 'BEGINNER',
    lessonsPerWeek: 1,
    lessonDurationMinutes: 60,
    price: { amount: '20000', effectiveFrom: '2026-01-01', scope: 'NETWORK' },
  });
  const childName = `Финансова${tag}`;
  const child = await call<{ id: string }>('POST', '/children', {
    lastName: childName,
    firstName: 'Тест',
    birthDate: '2018-05-05',
    iin: syntheticIin(), // К1: абонемент требует ИИН
    status: 'TRIAL',
    branchId: branch.id,
    newParent: {
      parent: {
        lastName: childName,
        firstName: 'Мама',
        phone: `+7 700 500 ${String(Math.floor(Math.random() * 9000) + 1000)}`,
      },
      relationshipType: 'MOTHER',
    },
  });
  const service = await call<{ id: string }>('POST', '/enrollments', {
    childId: child.id,
    branchId: branch.id,
    coachId: coach.id,
    groupId: group.id,
    tariffId: tariff.id,
    slotIds: [group.slots[0]!.id],
    startDate: month,
    durationMonths: 1,
    discount: { type: 'NONE' },
  });
  expect(
    (await call<{ result: string }>('POST', `/finance/services/${service.id}/accrue`)).result,
  ).toBe('created');

  await login(page, admin);
  // Карточка ребёнка → Финансы: долг из начисления.
  await page.goto(`/children/${child.id}?tab=finance`);
  const panel = page.getByTestId('child-finance');
  await expect(panel).toContainText('20 000');
  // Ручная оплата: автор — вошедший; предпросмотр распределения; долг уменьшается сразу.
  await panel.getByRole('button', { name: 'Добавить ручную оплату' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Сумма, ₸').fill('15000');
  await dialog.getByRole('combobox', { name: 'Способ оплаты' }).click();
  await page.getByRole('option').first().click();
  // Первый способ на стенде может требовать номер чека / перевода (Ф8): тогда заполняем его.
  const reference = dialog.getByLabel(/Номер чека \/ перевода/);
  if (await reference.isVisible()) await reference.fill(`E2E-${tag}`);
  await expect(dialog.getByTestId('payment-preview')).toContainText('15 000');
  await dialog.getByTestId('payment-submit').click();
  await expect(page.getByText('Оплата проведена')).toBeVisible();
  await expect(panel).toContainText('5 000');
  // Финансовая история: оплата и распределение.
  await expect(panel.getByTestId('finance-history')).toContainText('Распределение оплаты');

  // Реестр начислений → карточка: формула и статус «Частично».
  await page.goto(`/finance?tab=charges`);
  await page.getByLabel('Поиск по ФИО или коду').first().fill(childName);
  const link = page.getByRole('link', { name: /^CH-/ }).first();
  await expect(link).toBeVisible();
  await link.click();
  await expect(page.getByTestId('charge-calculation')).toContainText('Полный месяц');
  await expect(page.getByTestId('charge-totals')).toContainText('5 000');
  await expect(page.getByText('Частично').first()).toBeVisible();
  await expect(page.getByTestId('charge-allocations')).toContainText('Оплата PM-');

  // Должники: частичный долг виден.
  await page.goto('/finance?tab=debtors');
  await page.getByLabel('Поиск по ФИО или коду').first().fill(childName);
  await expect(page.getByRole('link', { name: new RegExp(childName) }).first()).toBeVisible();
  // Нераспознанные: банки ожидают доступов (без имитации операций).
  await page.goto('/finance?tab=unmatched');
  await expect(page.getByTestId('bank-status')).toContainText('Ожидает доступов');
  // Сверка сходится.
  await page.goto('/finance?tab=reconciliation');
  await expect(page.getByTestId('reconciliation')).toContainText('Сходится');
});

test('Оператор филиала: просмотр и ручная оплата без согласования, возвратов и закрытия месяца', async ({
  page,
}) => {
  test.skip(!operator.email, 'Задайте E2E_BRANCH_USER_*');
  await login(page, operator);
  await page.goto('/finance');
  await expect(page.getByRole('heading', { name: 'Финансы и оплаты' })).toBeVisible();
  await expect(page.getByTestId('add-payment')).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Сверка и периоды' })).toHaveCount(0);
  await page.goto('/finance?tab=refunds');
  await expect(page.getByRole('button', { name: 'Оформить возврат' })).toHaveCount(0);
});
