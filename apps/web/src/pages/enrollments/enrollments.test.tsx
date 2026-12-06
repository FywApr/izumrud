import type { EnrollmentOptions, QuoteResult, TariffListItem } from '@izumrud/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithAuth, testUser } from '@/test/render';

// jsdom не реализует pointer capture и scrollIntoView, которые использует Radix Select.
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const optionsMock = vi.fn();
const quoteMock = vi.fn();
const createMock = vi.fn();
const tariffListMock = vi.fn();
const surchargeListMock = vi.fn();
const surchargeCreateMock = vi.fn();
const mismatchMock = vi.fn();

vi.mock('@/shared/api/enrollments-api', () => ({
  enrollmentsApi: {
    options: (...a: unknown[]) => optionsMock(...a),
    quote: (...a: unknown[]) => quoteMock(...a),
    create: (...a: unknown[]) => createMock(...a),
  },
  tariffsApi: {
    list: (...a: unknown[]) => tariffListMock(...a),
    surchargeOptions: (...a: unknown[]) => surchargeListMock(...a),
    createSurchargeOption: (...a: unknown[]) => surchargeCreateMock(...a),
    updateSurchargeOption: vi.fn(),
    coachCategories: vi.fn().mockResolvedValue([]),
    cities: vi.fn().mockResolvedValue([]),
  },
  servicesApi: { calendarMismatch: (...a: unknown[]) => mismatchMock(...a) },
  catalogApi: { directions: vi.fn().mockResolvedValue([]) },
}));
vi.mock('@/shared/api/children-api', () => ({
  childrenApi: {
    get: vi.fn().mockResolvedValue({
      id: 'c1',
      code: 'C-1',
      fullName: 'Тестова Алина',
      branches: [{ id: 'b1', name: 'Тестовый филиал' }],
    }),
    list: vi.fn(),
  },
  parentsApi: {},
  accessBranchesApi: {
    list: vi.fn().mockResolvedValue([{ id: 'b1', name: 'Тестовый филиал' }]),
  },
  communicationsApi: {},
}));
vi.mock('@/shared/api/endpoints', () => ({
  healthApi: { ready: vi.fn() },
  auditApi: {},
  accessApi: {},
  authApi: {},
}));
vi.mock('@/shared/api/finance-api', () => ({ financeApi: {} }));

const base = {
  directionId: null,
  direction: null,
  level: null,
  lessonsPerMonth: null,
  validityDays: null,
  territory: 'NETWORK',
  territoryCity: null,
  territoryBranches: [],
  priceByCoachCategory: false,
  status: 'ACTIVE',
  currentNetworkPrice: '30000.00',
  versionsCount: 1,
  updatedAt: '2026-12-01T00:00:00Z',
} as const;

const tariff = (over: Partial<TariffListItem> & { id: string; name: string }) =>
  ({
    ...base,
    category: 'GROUP',
    lessonsPerWeek: 2,
    lessonDurationMinutes: 60,
    legacy: false,
    ...over,
  }) as TariffListItem;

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
    { id: 's1', dayOfWeek: 2, startMinute: 17 * 60, endMinute: 18 * 60 + 30 },
    { id: 's2', dayOfWeek: 4, startMinute: 17 * 60, endMinute: 18 * 60 + 30 },
  ],
};

const quote: QuoteResult = {
  saleType: 'FIRST_SALE',
  priceVersionId: 'pv1',
  basePrice: '30000.00',
  discountType: 'NONE',
  discountPercent: '0',
  discountAmount: '0.00',
  discountValidUntil: null,
  surchargeAmount: '5000.00',
  finalPrice: '30000.00',
  voucherFundingAmount: '25000.00',
  parentAmount: '5000.00',
  plannedEndDate: '2027-01-31',
  medical: { status: 'CLEARED', validUntil: null },
  notes: ['Абонемент начинается со следующего занятия после пробного'],
  responsibleAdmin: null,
  coachCategory: null,
  paymentType: 'VOUCHER_WITH_SURCHARGE',
  slots: [],
} as unknown as QuoteResult;

const optionsData = (slotsSelected: boolean): EnrollmentOptions =>
  ({
    coaches: [{ id: 'k1', fullName: 'Тренер Тестовый' }],
    groups: [group],
    tariffs: slotsSelected
      ? [
          {
            ...tariff({ id: 't1', name: 'Групповой 2 раза' }),
            compatible: true,
            incompatibilityReason: null,
          },
          {
            ...tariff({ id: 't2', name: 'Групповой 3 раза', lessonsPerWeek: 3 }),
            compatible: false,
            incompatibilityReason: 'По тарифу 3 занятия в неделю',
          },
        ]
      : [],
    surchargeOptions: [
      {
        id: 'so1',
        name: 'Доплата 5 000',
        amount: '5000.00',
        status: 'ACTIVE',
        createdAt: '',
        updatedAt: '',
      },
    ],
  }) as unknown as EnrollmentOptions;

const user = {
  ...testUser,
  permissions: [
    'services.enroll',
    'services.read',
    'tariffs.read',
    'tariffs.manage',
  ] as typeof testUser.permissions,
};

describe('Оформление абонемента: порядок «дни → тариф», тип оплаты, ваучер', () => {
  beforeEach(() => {
    optionsMock
      .mockReset()
      .mockImplementation((q: { slotIds?: string[] }) =>
        Promise.resolve(optionsData(Boolean(q.slotIds?.length))),
      );
    quoteMock.mockReset().mockResolvedValue(quote);
    createMock.mockReset();
  });

  it('тарифы появляются только после выбора дней; несовместимые скрыты со счётчиком и причиной', async () => {
    renderWithAuth('/enrollments/new?childId=c1', { status: 'authenticated', user });
    expect(await screen.findByText(/Сначала выберите группу и дни занятий/)).toBeInTheDocument();

    await userEvent.click(await screen.findByRole('combobox', { name: 'Группа' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Группа Вт/Чт' }));
    const days = within(screen.getByRole('group', { name: 'Дни занятий' })).getAllByRole(
      'checkbox',
    );
    await userEvent.click(days[0]!);
    await userEvent.click(days[1]!);

    await waitFor(() =>
      expect(optionsMock).toHaveBeenCalledWith(
        expect.objectContaining({ groupId: 'g1', slotIds: ['s1', 's2'] }),
      ),
    );
    expect(await screen.findByRole('radio', { name: /Групповой 2 раза/ })).toBeEnabled();
    expect(screen.queryByRole('radio', { name: /Групповой 3 раза/ })).not.toBeInTheDocument();
    expect(screen.getByTestId('incompatible-count')).toHaveTextContent('Несовместимых тарифов: 1');

    await userEvent.click(screen.getByRole('button', { name: 'Показать несовместимые' }));
    const incompatible = screen.getByRole('radio', { name: /Групповой 3 раза/ });
    expect(incompatible).toBeDisabled();
    expect(incompatible).toHaveTextContent('По тарифу 3 занятия в неделю');
  });

  it('смена дней сбрасывает выбранный тариф', async () => {
    renderWithAuth('/enrollments/new?childId=c1', { status: 'authenticated', user });
    await userEvent.click(await screen.findByRole('combobox', { name: 'Группа' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Группа Вт/Чт' }));
    const days = within(screen.getByRole('group', { name: 'Дни занятий' })).getAllByRole(
      'checkbox',
    );
    await userEvent.click(days[0]!);
    await userEvent.click(days[1]!);
    const radio = await screen.findByRole('radio', { name: /Групповой 2 раза/ });
    await userEvent.click(radio);
    expect(radio).toHaveAttribute('aria-checked', 'true');

    await userEvent.click(days[1]!); // снимаем день
    await waitFor(() =>
      expect(screen.getByRole('radio', { name: /Групповой 2 раза/ })).toHaveAttribute(
        'aria-checked',
        'false',
      ),
    );
    expect(screen.getByTestId('enrollment-submit')).toBeDisabled();
  });

  it('«Ваучер с доплатой»: сумма только из справочника, номер заявки обязателен, уходит в расчёт и оформление', async () => {
    createMock.mockResolvedValue({ id: 'svc1', childId: 'c1' });
    renderWithAuth('/enrollments/new?childId=c1', { status: 'authenticated', user });
    await userEvent.click(await screen.findByRole('combobox', { name: 'Группа' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Группа Вт/Чт' }));
    const days = within(screen.getByRole('group', { name: 'Дни занятий' })).getAllByRole(
      'checkbox',
    );
    await userEvent.click(days[0]!);
    await userEvent.click(days[1]!);
    await userEvent.click(await screen.findByRole('radio', { name: /Групповой 2 раза/ }));

    // Свободного поля суммы доплаты нет
    const paymentGroup = await screen.findByTestId('payment-type');
    expect(within(paymentGroup).queryByRole('spinbutton')).toBeNull();
    await userEvent.click(within(paymentGroup).getByRole('radio', { name: 'Ваучер с доплатой' }));
    expect(screen.getByTestId('enrollment-submit')).toBeDisabled();

    await userEvent.click(screen.getByRole('combobox', { name: 'Сумма доплаты' }));
    await userEvent.click(await screen.findByRole('option', { name: /Доплата 5 000/ }));

    await waitFor(() =>
      expect(quoteMock).toHaveBeenCalledWith(
        expect.objectContaining({
          paymentType: 'VOUCHER_WITH_SURCHARGE',
          surchargeOptionId: 'so1',
          slotIds: ['s1', 's2'],
        }),
      ),
    );
    // Номер заявки обязателен: ошибка — только после ухода из поля, причина блокировки — сразу
    await waitFor(() =>
      expect(screen.getByText(/Чтобы оформить, заполните: номер заявки/)).toBeInTheDocument(),
    );
    expect(screen.queryByText('Номер заявки обязателен для ваучера')).not.toBeInTheDocument();
    await userEvent.click(screen.getByLabelText(/Номер заявки/));
    await userEvent.tab();
    expect(screen.getByText('Номер заявки обязателен для ваучера')).toBeInTheDocument();
    expect(screen.getByTestId('enrollment-submit')).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/Номер заявки/), 'ЗВ-2026-1');
    await waitFor(() => expect(screen.getByTestId('enrollment-submit')).toBeEnabled());

    // Окончание периода и примечание расчёта (пробное) — из ответа сервера
    expect(screen.getByTestId('end-of-period')).toHaveTextContent('31.01.2027');
    expect(screen.getByTestId('quote-notes')).toHaveTextContent(
      'следующего занятия после пробного',
    );
    // Категория тренера не показывается, если сервер вернул null
    expect(screen.queryByTestId('quote-coach-category')).toBeNull();

    await userEvent.click(screen.getByTestId('enrollment-submit'));
    await waitFor(() =>
      expect(createMock).toHaveBeenCalledWith(
        expect.objectContaining({
          paymentType: 'VOUCHER_WITH_SURCHARGE',
          surchargeOptionId: 'so1',
          voucherApplicationNumber: 'ЗВ-2026-1',
        }),
      ),
    );
  });

  it('время ребёнка: тариф короче занятия группы — общее время и childTimes в запросе', async () => {
    renderWithAuth('/enrollments/new?childId=c1', { status: 'authenticated', user });
    await userEvent.click(await screen.findByRole('combobox', { name: 'Группа' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Группа Вт/Чт' }));
    const days = within(screen.getByRole('group', { name: 'Дни занятий' })).getAllByRole(
      'checkbox',
    );
    await userEvent.click(days[0]!);
    await userEvent.click(days[1]!);
    await userEvent.click(await screen.findByRole('radio', { name: /Групповой 2 раза/ }));
    expect(await screen.findByTestId('child-time')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('combobox', { name: 'Общее время начала' }));
    await userEvent.click(await screen.findByRole('option', { name: '17:30' }));
    await waitFor(() =>
      expect(quoteMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          childTimes: [
            { slotId: 's1', childStartMinute: 17 * 60 + 30 },
            { slotId: 's2', childStartMinute: 17 * 60 + 30 },
          ],
        }),
      ),
    );
  });
});

describe('Справочник тарифов', () => {
  beforeEach(() => {
    tariffListMock
      .mockReset()
      .mockImplementation((q: { tab?: string }) =>
        Promise.resolve(
          q.tab === 'LEGACY_VOUCHER'
            ? []
            : [tariff({ id: 't1', name: 'Групповой 2 раза', validityDays: 30 })],
        ),
      );
    surchargeListMock.mockReset().mockResolvedValue([
      {
        id: 'so1',
        name: 'Доплата 5 000',
        amount: '5000.00',
        status: 'ACTIVE',
        createdAt: '',
        updatedAt: '',
      },
    ]);
    surchargeCreateMock.mockReset().mockResolvedValue({});
    mismatchMock.mockReset().mockResolvedValue([]);
  });

  it('вкладки по категориям; «Прежние ваучерные» скрыта, пока пусто; срок действия помечен «устар.»', async () => {
    renderWithAuth('/enrollments/tariffs', { status: 'authenticated', user });
    expect(await screen.findByRole('tab', { name: 'Групповые' })).toBeInTheDocument();
    for (const name of [
      'Индивидуальные',
      'Дополнительные',
      'Пробное',
      'Постановка программ',
      'Разовые',
      'Архив',
    ])
      expect(screen.getByRole('tab', { name })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Прежние ваучерные' })).toBeNull();
    expect(await screen.findByRole('link', { name: 'Групповой 2 раза' })).toBeInTheDocument();
    expect(tariffListMock).toHaveBeenCalledWith(expect.objectContaining({ tab: 'GROUP' }));
    expect(screen.getByText('(устар.)')).toBeInTheDocument();
  });

  it('вкладка «Прежние ваучерные» появляется, если есть тарифы', async () => {
    tariffListMock.mockImplementation((q: { tab?: string }) =>
      Promise.resolve(
        q.tab === 'LEGACY_VOUCHER'
          ? [tariff({ id: 'v1', name: 'Ваучер', category: 'VOUCHER', legacy: true })]
          : [],
      ),
    );
    renderWithAuth('/enrollments/tariffs', { status: 'authenticated', user });
    expect(await screen.findByRole('tab', { name: 'Прежние ваучерные' })).toBeInTheDocument();
  });

  it('справочник доплат: добавление суммы без ручного ввода в оформлении', async () => {
    renderWithAuth('/enrollments/tariffs', { status: 'authenticated', user });
    expect(await screen.findByText('Доплата 5 000')).toBeInTheDocument();
    const add = screen.getByRole('button', { name: 'Добавить' });
    expect(add).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Название'), 'Доплата 7 000');
    await userEvent.type(screen.getByLabelText('Сумма, ₸'), '7000');
    await userEvent.click(add);
    await waitFor(() =>
      expect(surchargeCreateMock).toHaveBeenCalledWith({
        name: 'Доплата 7 000',
        amount: '7000',
      }),
    );
  });

  it('отчёт расхождений календаря с пометкой об автоматическом изменении дат', async () => {
    mismatchMock.mockResolvedValue([
      {
        serviceId: 'svc1',
        childId: 'c1',
        childName: 'Тестова Алина',
        branch: { id: 'b1', name: 'Тестовый филиал' },
        tariffName: 'Групповой 2 раза',
        startDate: '2026-11-25',
        plannedEndDate: '2026-12-24',
        monthEnd: '2026-12-31',
      },
    ]);
    renderWithAuth('/enrollments/tariffs', { status: 'authenticated', user });
    expect(
      await screen.findByRole('link', { name: /Открыть услугу: Тестова Алина/ }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('mismatch-note')).toHaveTextContent(
      'Даты не изменяются автоматически',
    );
  });
});
