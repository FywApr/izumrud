import type { EnrollmentOptions, QuoteResult, TariffListItem } from '@izumrud/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/shared/api/errors';
import { renderWithAuth, testUser } from '@/test/render';

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const api = vi.hoisted(() => ({
  options: vi.fn(),
  quote: vi.fn(),
  create: vi.fn(),
  childUpdate: vi.fn(),
  forChild: vi.fn(),
  cancel: vi.fn(),
  nextLesson: vi.fn(),
}));

vi.mock('@/shared/api/enrollments-api', () => ({
  enrollmentsApi: {
    options: (...a: unknown[]) => api.options(...a),
    quote: (...a: unknown[]) => api.quote(...a),
    create: (...a: unknown[]) => api.create(...a),
  },
  tariffsApi: {},
  servicesApi: {},
  catalogApi: {},
}));
vi.mock('@/shared/api/children-api', () => ({
  childrenApi: {
    get: vi.fn().mockResolvedValue({
      id: 'c1',
      code: 'C-1',
      fullName: 'Тестова Алина',
      branches: [{ id: 'b1', name: 'Тестовый филиал' }],
    }),
    update: (...a: unknown[]) => api.childUpdate(...a),
    list: vi.fn(),
  },
  accessBranchesApi: { list: vi.fn().mockResolvedValue([{ id: 'b1', name: 'Тестовый филиал' }]) },
}));
vi.mock('@/shared/api/schedule-api', () => ({
  trialsApi: {
    forChild: (...a: unknown[]) => api.forChild(...a),
    cancel: (...a: unknown[]) => api.cancel(...a),
  },
  groupLessonsApi: { nextLesson: (...a: unknown[]) => api.nextLesson(...a) },
}));
vi.mock('@/shared/api/finance-api', () => ({
  financeApi: { trialCandidate: vi.fn().mockResolvedValue(null) },
}));

const tariff = {
  id: 't1',
  name: 'Групповой 2 раза',
  category: 'GROUP',
  lessonsPerWeek: 2,
  lessonDurationMinutes: 60,
  level: null,
  legacy: false,
  status: 'ACTIVE',
  currentNetworkPrice: '30000.00',
  compatible: true,
  incompatibilityReason: null,
} as unknown as TariffListItem & { compatible: boolean; incompatibilityReason: string | null };

const group = {
  id: 'g1',
  name: 'Группа Вт/Чт',
  level: 'BEGINNER',
  capacity: 10,
  activeServices: 1,
  direction: { id: 'd1', name: 'Гимнастика' },
  coach: { id: 'k1', fullName: 'Тренер Тестовый' },
  hall: { id: 'h1', name: 'Зал 1' },
  slots: [
    { id: 's1', dayOfWeek: 2, startMinute: 17 * 60, endMinute: 18 * 60 },
    { id: 's2', dayOfWeek: 4, startMinute: 17 * 60, endMinute: 18 * 60 },
  ],
};

const options = (withTariffs: boolean) =>
  ({
    coaches: [{ id: 'k1', fullName: 'Тренер Тестовый' }],
    groups: [group],
    tariffs: withTariffs ? [tariff] : [],
    surchargeOptions: [],
  }) as unknown as EnrollmentOptions;

const quoteBase = {
  saleType: 'FIRST_SALE',
  priceVersionId: 'pv1',
  basePrice: '30000.00',
  discountType: 'NONE',
  discountPercent: '0',
  discountAmount: '0.00',
  discountValidUntil: null,
  surchargeAmount: '0.00',
  finalPrice: '30000.00',
  voucherFundingAmount: '0.00',
  parentAmount: '30000.00',
  plannedEndDate: '2027-01-31',
  medical: { status: 'CLEARED', validUntil: null },
  notes: [],
  responsibleAdmin: null,
  coachCategory: null,
  paymentType: 'REGULAR',
  slots: [],
} as unknown as QuoteResult;

const BASE_PERMS = ['services.enroll', 'services.read', 'trials.manage', 'trials.read'] as const;
const user = (extra: string[] = []) => ({
  ...testUser,
  permissions: [...BASE_PERMS, ...extra] as typeof testUser.permissions,
});

const trial = {
  bookingId: 'bk1',
  status: 'ATTENDED',
  attempt: 1,
  date: '2026-12-22', // вторник
  startsAt: '2026-12-22T12:00:00Z',
  lessonId: 'l1',
  branch: { id: 'b1', name: 'Тестовый филиал' },
  group: { id: 'g1', name: 'Группа Вт/Чт' },
  coach: { id: 'k1', fullName: 'Тренер Тестовый' },
  feedback: null,
};

async function pickTariffManually() {
  await userEvent.click(await screen.findByRole('combobox', { name: 'Группа' }));
  await userEvent.click(await screen.findByRole('option', { name: 'Группа Вт/Чт' }));
  const days = within(screen.getByRole('group', { name: 'Дни занятий' })).getAllByRole('checkbox');
  await userEvent.click(days[0]!);
  await userEvent.click(days[1]!);
  await userEvent.click(await screen.findByRole('radio', { name: /Групповой 2 раза/ }));
}

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
  api.options.mockImplementation((q: { slotIds?: string[] }) =>
    Promise.resolve(options(Boolean(q.slotIds?.length))),
  );
  api.quote.mockResolvedValue(quoteBase);
  api.forChild.mockResolvedValue([trial]);
  api.nextLesson.mockResolvedValue({
    groupId: 'g1',
    lesson: {
      lessonId: 'l2',
      slotId: 's1',
      date: '2026-12-29',
      startTime: '17:00',
      endTime: '18:00',
      startsAt: '2026-12-29T12:00:00Z',
    },
  });
});

describe('Абонемент из пробного (П3)', () => {
  it('подставляет филиал, группу, день недели пробного и дату ближайшего занятия; всё редактируется', async () => {
    renderWithAuth('/enrollments/new?childId=c1&trialId=bk1', {
      status: 'authenticated',
      user: user(),
    });
    const note = await screen.findByTestId('trial-prefill-note');
    expect(note).toHaveTextContent('Группа Вт/Чт');
    expect(note).toHaveTextContent('Тренер Тестовый');
    await waitFor(() =>
      expect(api.options).toHaveBeenCalledWith(
        expect.objectContaining({ branchId: 'b1', groupId: 'g1', slotIds: ['s1'] }),
      ),
    );
    const days = within(screen.getByRole('group', { name: 'Дни занятий' })).getAllByRole(
      'checkbox',
    );
    expect(days[0]).toHaveAttribute('aria-checked', 'true'); // вторник — день пробного
    expect(days[1]).toHaveAttribute('aria-checked', 'false');
    expect(await screen.findByTestId('start-suggested')).toHaveTextContent('29.12.2026');
    expect(api.nextLesson).toHaveBeenCalledWith('g1', expect.any(String));
    // Смена группы сбрасывает дни: подсказка не навязывается.
    await userEvent.click(days[1]!);
    expect(days[1]).toHaveAttribute('aria-checked', 'true');
  });

  it('без trialId форма пустая — подстановки нет', async () => {
    renderWithAuth('/enrollments/new?childId=c1', { status: 'authenticated', user: user() });
    await screen.findByText(/Сначала выберите группу и дни занятий/);
    expect(screen.queryByTestId('trial-prefill-note')).toBeNull();
    expect(api.forChild).not.toHaveBeenCalled();
  });
});

describe('ИИН при оформлении (К2)', () => {
  const noIin = { ...quoteBase, iin: { required: true, present: false } } as QuoteResult;

  it('с правом children.iin.read: поле ИИН в форме блокирует оформление, после сохранения оформление доступно', async () => {
    api.quote.mockResolvedValueOnce(noIin).mockResolvedValue({
      ...quoteBase,
      iin: { required: true, present: true },
    });
    api.childUpdate.mockResolvedValue({});
    renderWithAuth('/enrollments/new?childId=c1', {
      status: 'authenticated',
      user: user(['children.iin.read']),
    });
    await pickTariffManually();
    const gate = await screen.findByTestId('iin-gate');
    expect(screen.getByTestId('enrollment-submit')).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('укажите ИИН ребёнка');
    const input = within(gate).getByLabelText('ИИН ребёнка');
    await userEvent.type(input, '123');
    await userEvent.click(within(gate).getByRole('button', { name: 'Сохранить ИИН' }));
    expect(api.childUpdate).not.toHaveBeenCalled();
    expect(within(gate).getByText('ИИН должен состоять из 12 цифр')).toBeInTheDocument();
    await userEvent.clear(input);
    await userEvent.type(input, '000000000001');
    await userEvent.click(within(gate).getByRole('button', { name: 'Сохранить ИИН' }));
    await waitFor(() =>
      expect(api.childUpdate).toHaveBeenCalledWith('c1', { iin: '000000000001' }),
    );
    await waitFor(() => expect(screen.queryByTestId('iin-gate')).toBeNull());
    await waitFor(() => expect(screen.getByTestId('enrollment-submit')).toBeEnabled());
  });

  it('без права на ИИН: понятное сообщение, кто может заполнить, оформление заблокировано', async () => {
    api.quote.mockResolvedValue(noIin);
    renderWithAuth('/enrollments/new?childId=c1', { status: 'authenticated', user: user() });
    await pickTariffManually();
    const gate = await screen.findByTestId('iin-gate');
    expect(within(gate).getByTestId('iin-gate-norights')).toHaveTextContent('Просмотр ИИН');
    expect(within(gate).queryByLabelText('ИИН ребёнка')).toBeNull();
    expect(screen.getByTestId('enrollment-submit')).toBeDisabled();
  });

  it('дубль ИИН (409) — ссылка на существующую карточку', async () => {
    api.quote.mockResolvedValue(noIin);
    api.childUpdate.mockRejectedValue(
      new ApiError(409, 'CONFLICT', 'ИИН уже указан у другого ребёнка', undefined, undefined, [
        { id: 'other', label: 'Другой Ребёнок', description: 'C-5' },
      ]),
    );
    renderWithAuth('/enrollments/new?childId=c1', {
      status: 'authenticated',
      user: user(['children.iin.read']),
    });
    await pickTariffManually();
    const gate = await screen.findByTestId('iin-gate');
    await userEvent.type(within(gate).getByLabelText('ИИН ребёнка'), '000000000002');
    await userEvent.click(within(gate).getByRole('button', { name: 'Сохранить ИИН' }));
    const conflict = await within(gate).findByTestId('iin-gate-conflict');
    expect(within(conflict).getByRole('link')).toHaveAttribute('href', '/children/other');
  });

  it('если ИИН не нужен (продление) — блока нет и оформление доступно', async () => {
    api.quote.mockResolvedValue({ ...quoteBase, iin: { required: false, present: false } });
    renderWithAuth('/enrollments/new?childId=c1', { status: 'authenticated', user: user() });
    await pickTariffManually();
    await waitFor(() => expect(screen.getByTestId('enrollment-submit')).toBeEnabled());
    expect(screen.queryByTestId('iin-gate')).toBeNull();
  });
});

describe('Открытые пробные при оформлении (К3)', () => {
  const open = {
    bookingId: 'bk9',
    date: '2026-12-30',
    startsAt: '2026-12-30T12:00:00Z',
    group: { id: 'g1', name: 'Группа Вт/Чт' },
    coach: { id: 'k1', fullName: 'Тренер Тестовый' },
    branch: { id: 'b1', name: 'Тестовый филиал' },
  };

  it('предлагает отменить запись и ничего не отменяет само', async () => {
    api.quote.mockResolvedValue({ ...quoteBase, openTrials: [open] });
    api.cancel.mockResolvedValue({});
    renderWithAuth('/enrollments/new?childId=c1', { status: 'authenticated', user: user() });
    await pickTariffManually();
    const notice = await screen.findByTestId('open-trials');
    expect(notice).toHaveTextContent('Группа Вт/Чт');
    expect(api.cancel).not.toHaveBeenCalled();
    // Оформление не блокируется открытым пробным.
    await waitFor(() => expect(screen.getByTestId('enrollment-submit')).toBeEnabled());
    await userEvent.click(within(notice).getByRole('button', { name: 'Отменить запись' }));
    await waitFor(() =>
      expect(api.cancel).toHaveBeenCalledWith('bk9', 'Ребёнок оформляет абонемент'),
    );
  });

  it('без права trials.manage кнопки отмены нет, пользователь только видит уведомление', async () => {
    api.quote.mockResolvedValue({ ...quoteBase, openTrials: [open] });
    renderWithAuth('/enrollments/new?childId=c1', {
      status: 'authenticated',
      user: { ...testUser, permissions: ['services.enroll', 'services.read'] as never },
    });
    await pickTariffManually();
    const notice = await screen.findByTestId('open-trials');
    expect(within(notice).queryByRole('button')).toBeNull();
  });
});
