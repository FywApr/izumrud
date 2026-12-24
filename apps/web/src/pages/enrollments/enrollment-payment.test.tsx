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
  methods: vi.fn(),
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
  accessBranchesApi: {
    list: vi
      .fn()
      .mockResolvedValue([
        { id: 'b1', name: 'Тестовый филиал', organization: { id: 'o1', name: 'Орг' } },
      ]),
  },
}));
vi.mock('@/shared/api/schedule-api', () => ({
  trialsApi: {
    forChild: (...a: unknown[]) => api.forChild(...a),
    cancel: (...a: unknown[]) => api.cancel(...a),
  },
  groupLessonsApi: { nextLesson: (...a: unknown[]) => api.nextLesson(...a) },
}));
vi.mock('@/shared/api/finance-api', () => ({
  newRequestKey: () => 'k1',
  financeApi: {
    trialCandidate: vi.fn().mockResolvedValue(null),
    methods: (...a: unknown[]) => api.methods(...a),
    accrueService: vi.fn().mockResolvedValue({ result: 'OK' }),
    account: vi.fn().mockResolvedValue({ available: '0.00', openCharges: [] }),
    payable: vi.fn().mockResolvedValue(null),
  },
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

const BASE_PERMS = [
  'services.enroll',
  'services.read',
  'trials.manage',
  'trials.read',
  'finance.read',
  'finance.payments.create',
] as const;
const user = (extra: string[] = []) => ({
  ...testUser,
  permissions: [...BASE_PERMS, ...extra] as typeof testUser.permissions,
});

async function pickTariffManually() {
  await userEvent.click(await screen.findByRole('combobox', { name: 'Группа' }));
  await userEvent.click(await screen.findByRole('option', { name: 'Группа Вт/Чт' }));
  const days = within(screen.getByRole('group', { name: 'Дни занятий' })).getAllByRole('checkbox');
  await userEvent.click(days[0]!);
  await userEvent.click(days[1]!);
  await userEvent.click(await screen.findByRole('radio', { name: /Групповой 2 раза/ }));
}

beforeEach(() => {
  localStorage.clear();
  for (const fn of Object.values(api)) fn.mockReset();
  api.options.mockImplementation((q: { slotIds?: string[] }) =>
    Promise.resolve(options(Boolean(q.slotIds?.length))),
  );
  api.quote.mockResolvedValue(quoteBase);
  api.forChild.mockResolvedValue([]);
  api.nextLesson.mockResolvedValue({ groupId: 'g1', lesson: null });
  api.methods.mockResolvedValue([
    { id: 'm1', name: 'Наличные', channel: null, status: 'ACTIVE', requiresReference: false },
    { id: 'm2', name: 'Kaspi', channel: null, status: 'ACTIVE', requiresReference: true },
  ]);
});

const service = { id: 'svc1', childId: 'c1' };
const paid = {
  status: 'PAID',
  message: 'Оплата проведена',
  paymentId: 'p1',
  paymentNumber: 'PAY-0001',
  allocated: '30000.00',
  toBalance: '0.00',
  chargeId: 'ch1',
  warnings: [],
};

async function openPayBlock() {
  await pickTariffManually();
  const block = await screen.findByTestId('accept-payment');
  await waitFor(() => expect(screen.getByTestId('enrollment-submit')).toBeEnabled());
  await userEvent.click(within(block).getByTestId('accept-payment-toggle'));
  return block;
}

describe('Оплата последним шагом оформления (А1)', () => {
  it('сумма подставлена из расчёта, способ выбирается, requestKey и payment уходят в запрос; PAID показывает номер оплаты', async () => {
    api.create.mockResolvedValue({
      ...service,
      duplicate: false,
      paymentResult: paid,
    });
    renderWithAuth('/enrollments/new?childId=c1', { status: 'authenticated', user: user() });
    const block = await openPayBlock();
    expect(within(block).getByLabelText('Сумма оплаты, ₸')).toHaveValue('30000.00');
    // Пока способ не выбран — отправка недоступна и причина названа.
    expect(screen.getByTestId('enrollment-submit')).toBeDisabled();
    await userEvent.click(within(block).getByRole('combobox', { name: 'Способ оплаты' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Наличные' }));
    const submit = screen.getByTestId('enrollment-submit');
    await waitFor(() => expect(submit).toBeEnabled());
    expect(submit).toHaveTextContent('Оформить и принять оплату');
    await userEvent.click(submit);
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(1));
    const body = api.create.mock.calls[0]![0] as {
      requestKey: string;
      payment: { amount: string; methodId: string };
    };
    expect(body.requestKey).toMatch(/^k[0-9a-f]{32}$/);
    expect(body.payment).toEqual({ amount: '30000.00', methodId: 'm1' });
    const result = await screen.findByTestId('sale-payment-result');
    expect(result).toHaveTextContent('Оплата PAY-0001 принята и сохранена');
    expect(result).not.toHaveTextContent('без оплаты');
  });

  it('способ с обязательным номером: поле «Номер чека / перевода» обязательно, номер уходит в запрос', async () => {
    api.create.mockResolvedValue({ ...service, duplicate: false, paymentResult: paid });
    renderWithAuth('/enrollments/new?childId=c1', { status: 'authenticated', user: user() });
    const block = await openPayBlock();
    await userEvent.click(within(block).getByRole('combobox', { name: 'Способ оплаты' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Kaspi' }));
    const ref = within(block).getByLabelText(/Номер чека \/ перевода/);
    expect(ref).toHaveAttribute('aria-required', 'true');
    expect(screen.getByTestId('enrollment-submit')).toBeDisabled();
    await userEvent.type(ref, 'KSP-123');
    await waitFor(() => expect(screen.getByTestId('enrollment-submit')).toBeEnabled());
    await userEvent.click(screen.getByTestId('enrollment-submit'));
    await waitFor(() => expect(api.create).toHaveBeenCalled());
    expect((api.create.mock.calls[0]![0] as { payment: object }).payment).toEqual({
      amount: '30000.00',
      methodId: 'm2',
      externalReference: 'KSP-123',
    });
  });

  it('FAILED: «Абонемент сохранён без оплаты», сообщение сервера и ссылка на «Ожидают оплаты»; успех оплаты не показывается', async () => {
    api.create.mockResolvedValue({
      ...service,
      duplicate: false,
      paymentResult: {
        ...paid,
        status: 'FAILED',
        message: 'Касса недоступна',
        paymentId: null,
        paymentNumber: null,
        allocated: null,
        toBalance: null,
      },
    });
    renderWithAuth('/enrollments/new?childId=c1', { status: 'authenticated', user: user() });
    const block = await openPayBlock();
    await userEvent.click(within(block).getByRole('combobox', { name: 'Способ оплаты' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Наличные' }));
    await userEvent.click(screen.getByTestId('enrollment-submit'));
    const result = await screen.findByTestId('sale-payment-result');
    expect(result).toHaveTextContent('Абонемент сохранён без оплаты');
    expect(result).toHaveTextContent('Касса недоступна');
    expect(result).not.toHaveTextContent('принята и сохранена');
    expect(within(result).getByRole('link', { name: /Ожидают оплаты/ })).toHaveAttribute(
      'href',
      '/finance?tab=awaiting',
    );
  });

  it('дубль номера: предупреждение не блокирует; duplicate:true — тот же результат с пояснением', async () => {
    api.create.mockResolvedValue({
      ...service,
      duplicate: true,
      paymentResult: {
        ...paid,
        warnings: [
          { code: 'DUPLICATE_REFERENCE', message: 'Номер уже использован', paymentIds: ['p0'] },
        ],
      },
    });
    renderWithAuth('/enrollments/new?childId=c1', { status: 'authenticated', user: user() });
    const block = await openPayBlock();
    await userEvent.click(within(block).getByRole('combobox', { name: 'Способ оплаты' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Наличные' }));
    await userEvent.click(screen.getByTestId('enrollment-submit'));
    const result = await screen.findByTestId('sale-payment-result');
    expect(result).toHaveTextContent('принята и сохранена');
    expect(result).toHaveTextContent('Повторная отправка');
    expect(screen.getByTestId('payment-warnings')).toHaveTextContent('Номер уже использован');
  });

  it('400 по полям оплаты: ошибки у полей, ключ повтора сохраняется между попытками', async () => {
    api.create
      .mockRejectedValueOnce(
        new ApiError(400, 'VALIDATION_ERROR', 'Ошибка', undefined, [
          { field: 'payment.externalReference', messages: ['Номер обязателен'] },
        ]),
      )
      .mockResolvedValue({ ...service, duplicate: false, paymentResult: paid });
    renderWithAuth('/enrollments/new?childId=c1', { status: 'authenticated', user: user() });
    const block = await openPayBlock();
    await userEvent.click(within(block).getByRole('combobox', { name: 'Способ оплаты' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Наличные' }));
    await userEvent.click(screen.getByTestId('enrollment-submit'));
    expect(await within(block).findByText('Номер обязателен')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('enrollment-submit'));
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(2));
    const keys = api.create.mock.calls.map((c) => (c[0] as { requestKey: string }).requestKey);
    expect(keys[0]).toBe(keys[1]);
  });

  it('без оплаты: блок свёрнут, payment в запрос не попадает, результат «без оплаты» не выдаётся за успех', async () => {
    api.create.mockResolvedValue({
      ...service,
      duplicate: false,
      paymentResult: {
        ...paid,
        status: 'NOT_PAID',
        message: '',
        paymentId: null,
        paymentNumber: null,
        allocated: null,
        toBalance: null,
      },
    });
    renderWithAuth('/enrollments/new?childId=c1', { status: 'authenticated', user: user() });
    await pickTariffManually();
    await screen.findByTestId('accept-payment');
    await waitFor(() => expect(screen.getByTestId('enrollment-submit')).toBeEnabled());
    await userEvent.click(screen.getByTestId('enrollment-submit'));
    await waitFor(() => expect(api.create).toHaveBeenCalled());
    expect(api.create.mock.calls[0]![0]).not.toHaveProperty('payment');
    expect(await screen.findByTestId('sale-payment-result')).toHaveTextContent(
      'Абонемент сохранён без оплаты',
    );
  });

  it('без права на приём оплаты блок оплаты не показывается', async () => {
    renderWithAuth('/enrollments/new?childId=c1', {
      status: 'authenticated',
      user: {
        ...testUser,
        permissions: [
          'services.enroll',
          'services.read',
          'trials.read',
        ] as typeof testUser.permissions,
      },
    });
    await pickTariffManually();
    await waitFor(() => expect(screen.getByTestId('enrollment-submit')).toBeEnabled());
    expect(screen.queryByTestId('accept-payment')).toBeNull();
  });
});
