import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { syntheticIin } from './helpers';

/**
 * E2E модуля «Группы и залы, расписание, посещаемость, пробные» (ТЗ 2.1.18–2.1.27) на
 * изолированном стенде (pnpm e2e:up && pnpm e2e:seed). Данные синтетические; подготовка — через API.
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
function almatyMinutesNow(): number {
  const [h, m] = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Almaty',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
    .format(new Date())
    .split(':')
    .map(Number) as [number, number];
  return h * 60 + m;
}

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
  const call = async <T>(method: 'GET' | 'POST', url: string, data?: object): Promise<T> => {
    const r =
      method === 'GET'
        ? await request.get(`/api/v1${url}`, { headers })
        : await request.post(`/api/v1${url}`, { headers, data });
    if (!r.ok()) throw new Error(`${method} ${url}: ${r.status()} ${await r.text()}`);
    return (await r.json()) as T;
  };
  return call;
}

test('Группа → расписание → отмена и замена → посещаемость → пробное', async ({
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
  const day1 = addDays(today, 1);
  const day2 = addDays(today, 2);

  // Подготовка: тренер, группа (рано утром — без пересечений с демо-группами), тариф, дети, услуга.
  const branches = await call<{ items: { id: string; name: string }[] }>(
    'GET',
    '/branches?search=' + encodeURIComponent('Центральный'),
  );
  const branch = branches.items.find((b) => b.name === 'Демо-филиал Центральный')!;
  // Отдельный зал на прогон: прошлые прогоны занимают свои залы (конфликты расписания реальны).
  const hall = await call<{ id: string; name: string }>('POST', '/halls', {
    branchId: branch.id,
    name: `Зал E2E ${tag}`,
  });
  const direction = (await call<{ id: string }[]>('GET', '/directions'))[0]!;
  const coach = await call<{ id: string }>('POST', '/coaches', {
    fullName: `Тренер E2E ${tag}`,
    branchIds: [branch.id],
  });
  const groupName = `Группа E2E ${tag}`;
  const group = await call<{ id: string; slots: { id: string; dayOfWeek: number }[] }>(
    'POST',
    '/groups',
    {
      name: groupName,
      directionId: direction.id,
      level: 'BEGINNER',
      branchId: branch.id,
      hallId: hall.id,
      coachId: coach.id,
      slots: [dow(day1), dow(day2)].map((d) => ({
        dayOfWeek: d,
        startTime: '06:00',
        endTime: '07:00',
      })),
    },
  );
  const tariff = await call<{ id: string }>('POST', '/tariffs', {
    name: `Тариф E2E ${tag}`,
    category: 'GROUP',
    directionId: direction.id,
    level: 'BEGINNER',
    lessonsPerWeek: 1,
    lessonDurationMinutes: 60,
    price: { amount: '15000', effectiveFrom: '2026-01-01', scope: 'NETWORK' },
  });
  const child = await call<{ id: string }>('POST', '/children', {
    lastName: `Посещаемость${tag}`,
    firstName: 'Тест',
    birthDate: '2018-05-05',
    iin: syntheticIin(), // К1: абонемент требует ИИН
    status: 'TRIAL',
    branchId: branch.id,
    newParent: {
      parent: {
        lastName: `Посещаемость${tag}`,
        firstName: 'Мама',
        phone: `+7 700 300 ${String(Math.floor(Math.random() * 9000) + 1000)}`,
      },
      relationshipType: 'MOTHER',
    },
  });
  await call('POST', '/enrollments', {
    childId: child.id,
    branchId: branch.id,
    coachId: coach.id,
    groupId: group.id,
    tariffId: tariff.id,
    slotIds: [group.slots.find((s) => s.dayOfWeek === dow(day1))!.id],
    startDate: today,
    durationMonths: 1,
    discount: { type: 'NONE' },
  });
  const trialName = `Пробный${tag}`;
  await call('POST', '/children', {
    lastName: trialName,
    firstName: 'Тест',
    birthDate: '2019-02-02',
    status: 'TRIAL',
    branchId: branch.id,
    newParent: {
      parent: {
        lastName: trialName,
        firstName: 'Папа',
        phone: `+7 700 400 ${String(Math.floor(Math.random() * 9000) + 1000)}`,
      },
      relationshipType: 'FATHER',
    },
  });

  await login(page, admin);

  // 1. Реестр групп → карточка: дети из услуг, подбор тарифов.
  await page.goto(`/groups?search=${encodeURIComponent(groupName)}`);
  await page.getByRole('link', { name: groupName, exact: true }).first().click();
  await expect(page).toHaveURL(/\/groups\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId('group-summary')).toContainText(hall.name);
  await page.getByRole('tab', { name: 'Дети' }).click();
  await expect(page.getByTestId('group-children')).toContainText(`Посещаемость${tag}`);
  await page.getByRole('tab', { name: 'Тарифы' }).click();
  await expect(
    page
      .getByTestId('group-tariffs')
      .locator('li')
      .filter({ hasText: `Тариф E2E ${tag}` }),
  ).toContainText('Доступен');

  // 2. Расписание: занятия сформированы из шаблона; отмена по вине школы и замена.
  await page.goto(`/schedule?groupId=${group.id}&mode=list&date=${today}`);
  const cards = page.getByTestId('lesson-card');
  await expect(cards.first()).toBeVisible();
  await cards.first().click();
  const sheet = page.getByTestId('lesson-sheet');
  await sheet.getByRole('button', { name: 'Отменить занятие' }).click();
  await page.getByRole('dialog').last().getByLabel('Причина', { exact: true }).fill('Ремонт зала');
  await page.getByTestId('cancel-submit').click();
  await expect(sheet.getByText('Отменено').first()).toBeVisible();
  await sheet.getByRole('button', { name: 'Назначить замену' }).click();
  const move = page.getByRole('dialog').last();
  await move.getByLabel('Новая дата').fill(addDays(today, 4).split('-').reverse().join('.'));
  await move.getByLabel('Начало').fill('06:00');
  await move.getByLabel('Окончание').fill('07:00');
  await move.getByLabel('Причина', { exact: true }).fill('Замена после ремонта');
  await page.getByTestId('move-submit').click();
  await expect(sheet.getByTestId('lesson-history')).toContainText('Назначена замена');
  await sheet.getByRole('button', { name: 'Заменяющее / новое занятие' }).click();
  await expect(sheet.getByText('Замена отменённого').first()).toBeVisible();
  await expect(sheet.getByTestId('lesson-history')).toContainText('Создано как замена');
  await page.keyboard.press('Escape');

  // 3. Пробное: запись существующего ребёнка в занятие группы из карточки занятия.
  await page.goto(`/schedule?groupId=${group.id}&mode=list&date=${today}&status=SCHEDULED`);
  await page.getByTestId('lesson-card').first().click();
  await page
    .getByTestId('lesson-sheet')
    .getByRole('button', { name: 'Записать на пробное' })
    .click();
  const trialDialog = page.getByRole('dialog').last();
  await trialDialog.getByLabel('Поиск ребёнка по ФИО').fill(trialName);
  await trialDialog.getByTestId('trial-child-results').getByRole('button').first().click();
  // Замечания 30.11.2026, 1.5: если для филиала несколько тарифов пробного — выбор обязателен.
  const trialTariff = trialDialog.getByRole('combobox', { name: 'Тариф пробного занятия' });
  if (await trialTariff.isVisible()) {
    await trialTariff.click();
    await page.getByRole('option').first().click();
  }
  await page.getByTestId('trial-submit').click();
  await expect(page.getByText('Ребёнок записан на пробное')).toBeVisible();
  await page.goto('/children?trial=UPCOMING');
  await expect(page.getByText(trialName).first()).toBeVisible();

  // 4. Посещаемость: разовое дополнительное занятие группы сегодня вечером, отметка и правка с причиной.
  test.skip(almatyMinutesNow() > 22 * 60 + 50, 'Слишком поздно для занятия «сегодня»');
  const extra = await call<{ id: string }>('POST', '/schedule/lessons', {
    kind: 'ADDITIONAL',
    branchId: branch.id,
    hallId: hall.id,
    coachId: coach.id,
    groupId: group.id,
    date: today,
    startTime: '23:00',
    endTime: '23:30',
  });
  await page.goto(`/attendance?date=${today}&lesson=${extra.id}`);
  const row = page.getByTestId('roster-row').filter({ hasText: `Посещаемость${tag}` });
  await expect(row.getByTestId('medical-warning')).toBeVisible();
  await row.getByRole('radio', { name: 'Присутствовал' }).click();
  await expect(page.getByTestId('attendance-progress')).toHaveText('Отмечено 1 из 1');
  await expect(page.getByRole('button', { name: /всех/i })).toHaveCount(0);
  await row.getByRole('radio', { name: 'Отсутствовал' }).click();
  await page.getByLabel('Причина', { exact: true }).fill('Ушёл до начала занятия');
  await page.getByTestId('mark-reason-submit').click();
  await expect(row.getByRole('radio', { name: 'Отсутствовал' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await row.getByRole('button', { name: /История изменений/ }).click();
  await expect(page.getByTestId('mark-history')).toContainText('Присутствовал → Отсутствовал');
});

test('Оператор филиала: календарь и посещаемость без управления расписанием', async ({ page }) => {
  test.skip(!operator.email, 'Задайте E2E_BRANCH_USER_*');
  await login(page, operator);
  await page.goto('/schedule');
  await expect(page.getByRole('heading', { name: 'Расписание' })).toBeVisible();
  await expect(page.getByTestId('lesson-create')).toHaveCount(0);
  await page.goto('/attendance');
  await expect(page.getByRole('heading', { name: 'Посещаемость' })).toBeVisible();
  await page.goto('/trials');
  await expect(page.getByRole('tab', { name: 'Аналитика' })).toHaveCount(0);
});
