import type {
  CurrentUser,
  FranchiseProfileView,
  RoyaltyDetailView,
  RoyaltyRowView,
} from '@izumrud/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/shared/api/errors';
import { renderWithAuth, testUser } from '@/test/render';
import { adjustSchema, paymentSchema, reverseSchema } from './royalty-schemas';
import { monthLabel, normalizeAmount, previousMonth } from './royalty-utils';
import { ru } from '@/shared/i18n';

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const api = {
  list: vi.fn(),
  summary: vi.fn(),
  get: vi.fn(),
  preview: vi.fn(),
  calculate: vi.fn(),
  pay: vi.fn(),
  reverse: vi.fn(),
  adjust: vi.fn(),
  calculateAll: vi.fn(),
};
vi.mock('@/shared/api/royalty-api', () => ({
  royaltyApi: new Proxy(
    {},
    {
      get:
        (_t, k: string) =>
        (...a: unknown[]) =>
          api[k as keyof typeof api](...a),
    },
  ),
}));
const fr = {
  listOrganizations: vi.fn(),
  getOrganization: vi.fn(),
  organizationPackage: vi.fn(),
  featureCatalog: vi.fn(),
  listPackages: vi.fn(),
  versions: vi.fn(),
};
vi.mock('@/shared/api/franchise-api', () => ({
  franchiseApi: new Proxy(
    {},
    {
      get:
        (_t, k: string) =>
        (...a: unknown[]) =>
          fr[k as keyof typeof fr](...a),
    },
  ),
}));
vi.mock('@/shared/api/organizations-api', () => ({
  organizationsApi: {
    accessible: vi.fn().mockResolvedValue([
      { id: 'org-1', name: 'Изумруд Тест', type: 'FRANCHISE' },
      { id: 'org-2', name: 'Изумруд Второй', type: 'FRANCHISE' },
      { id: 'org-own', name: 'Своя сеть', type: 'OWN' },
    ]),
  },
}));
vi.mock('@/shared/api/endpoints', () => ({
  healthApi: { ready: vi.fn() },
  auditApi: {},
  accessApi: { roles: vi.fn().mockResolvedValue([]) },
  authApi: {},
}));

const READ = ['franchise.read', 'royalty.read'];
const ALL_PERMS = [
  ...READ,
  'royalty.calculate',
  'royalty.payments.manage',
  'royalty.adjust',
] as CurrentUser['permissions'];

const auth = (permissions: CurrentUser['permissions'] = ALL_PERMS) => ({
  status: 'authenticated' as const,
  user: { ...testUser, permissions },
});

const row = (over: Partial<RoyaltyRowView> = {}): RoyaltyRowView => ({
  id: 'acc-1',
  organization: { id: 'org-1', name: 'Изумруд Тест' },
  month: '2026-11-01',
  status: 'PARTIALLY_PAID',
  model: 'FIXED_PLUS_PERCENT',
  packageVersionId: 'v1',
  fixedPart: '100000.00',
  percent: '5',
  baseAmount: '2000000.00',
  percentPart: '100000.00',
  accrued: '200000.00',
  adjustments: '-5000.00',
  total: '195000.00',
  paid: '50000.00',
  debt: '145000.00',
  dueDate: '2026-12-10',
  overdue: true,
  adjusted: true,
  createdAt: '2026-12-01T05:00:00.000Z',
  ...over,
});

const detail = (over: Partial<RoyaltyDetailView> = {}): RoyaltyDetailView => ({
  ...row(),
  calculation: {
    methodologyVersion: 'royalty-base-v1',
    formula: 'фикс + процент × база',
    packageVersion: {
      id: 'v1',
      packageCode: 'standard',
      packageName: 'Стандарт',
      version: 3,
      royaltyStartDate: null,
      paymentTermDays: 10,
    },
    base: {
      appliedToMain: '2100000.00',
      releasedFromMain: '100000.00',
      net: '2000000.00',
      refundsDoneInfo: '0.00',
      allocationsApplied: 12,
      allocationsReleased: 1,
    },
  },
  adjustmentsHistory: [
    {
      id: 'adj-1',
      amount: '-5000.00',
      reason: 'Скидка по договору',
      createdAt: '2026-12-02T05:00:00.000Z',
      createdBy: { id: 'u1', fullName: 'Тестов Админ' },
    },
  ],
  payments: [
    {
      id: 'pay-1',
      amount: '50000.00',
      paidOn: '2026-12-05',
      method: 'Банк',
      comment: 'Платёж 1',
      reason: null,
      reversesId: null,
      reversed: false,
      createdAt: '2026-12-05T05:00:00.000Z',
      createdBy: { id: 'u1', fullName: 'Тестов Админ' },
    },
  ],
  ...over,
});

const page = <T,>(items: T[]) => ({
  items,
  meta: { page: 1, pageSize: 20, total: items.length, totalPages: 1 },
});

const summaryData = {
  organizationId: null,
  accrued: '200000.00',
  adjustments: '-5000.00',
  paid: '50000.00',
  debt: '145000.00',
  overdueDebt: '145000.00',
  overdueCount: 1,
  rows: 1,
};

beforeEach(() => {
  for (const fn of [...Object.values(api), ...Object.values(fr)]) fn.mockReset();
  api.list.mockResolvedValue(page([row()]));
  api.summary.mockResolvedValue(summaryData);
  api.get.mockResolvedValue(detail());
});

describe('реестр роялти', () => {
  it('показывает строки, статус, признаки и итоги', async () => {
    renderWithAuth('/franchise?tab=royalty', auth());
    const link = await screen.findByRole('link', { name: 'Изумруд Тест' });
    const tr = link.closest('tr')!;
    expect(within(tr).getByText('Оплачено частично')).toBeInTheDocument();
    expect(within(tr).getByText('Просрочено')).toBeInTheDocument();
    expect(within(tr).getByText('Скорректировано')).toBeInTheDocument();
    expect(within(tr).getByText('ноябрь 2026')).toBeInTheDocument();
    expect(await screen.findByText('Просроченных начислений: 1')).toBeInTheDocument();
    expect(api.list).toHaveBeenCalledWith(expect.objectContaining({ page: 1, pageSize: 20 }));
  });

  it('фильтры статус/просрочка уходят на сервер', async () => {
    renderWithAuth('/franchise?tab=royalty', auth());
    await screen.findByRole('link', { name: 'Изумруд Тест' });
    await userEvent.click(screen.getByRole('checkbox', { name: 'Только с просрочкой' }));
    await waitFor(() =>
      expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ overdue: true })),
    );
    await userEvent.click(screen.getByRole('combobox', { name: 'Статус' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Оплачено' }));
    await waitFor(() =>
      expect(api.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: 'PAID', overdue: true }),
      ),
    );
  });

  it('пустой реестр и 403 показывают честные состояния', async () => {
    api.list.mockResolvedValue(page([]));
    const { unmount } = renderWithAuth('/franchise?tab=royalty', auth());
    expect(await screen.findByText('Начислений роялти нет')).toBeInTheDocument();
    unmount();
    api.list.mockRejectedValue(new ApiError(403, 'FORBIDDEN', 'Нет прав'));
    renderWithAuth('/franchise?tab=royalty', auth());
    expect(await screen.findByText('Нет доступа к реестру роялти')).toBeInTheDocument();
  });

  it('ошибка загрузки — сообщение и повтор', async () => {
    api.list.mockRejectedValue(new ApiError(500, 'INTERNAL_ERROR', 'Сбой'));
    renderWithAuth('/franchise?tab=royalty', auth());
    expect(await screen.findByRole('button', { name: 'Повторить' })).toBeInTheDocument();
  });

  it('без royalty.calculate нет кнопки расчёта', async () => {
    renderWithAuth('/franchise?tab=royalty', auth(READ as CurrentUser['permissions']));
    await screen.findByRole('link', { name: 'Изумруд Тест' });
    expect(screen.queryByTestId('royalty-calc-open')).not.toBeInTheDocument();
  });

  it('вкладки «Роялти» нет без royalty.read', async () => {
    fr.listOrganizations.mockResolvedValue(page([]));
    renderWithAuth('/franchise', auth(['franchise.read'] as CurrentUser['permissions']));
    await screen.findByRole('tab', { name: 'Франчайзи' });
    expect(screen.queryByRole('tab', { name: 'Роялти' })).not.toBeInTheDocument();
  });
});

describe('предпросмотр и расчёт', () => {
  const openDialog = async () => {
    renderWithAuth('/franchise?tab=royalty', auth());
    await screen.findByRole('link', { name: 'Изумруд Тест' });
    await userEvent.click(await screen.findByTestId('royalty-calc-open'));
    return screen.findByRole('dialog');
  };

  it('предпросмотр — черновик с разложением, расчёт не вызывается; затем фиксация', async () => {
    api.preview.mockResolvedValue({
      draft: detail({ id: null, status: 'DRAFT' }),
      skipped: null,
      existing: null,
    });
    api.calculate.mockResolvedValue({ outcome: 'CREATED', accrual: detail() });
    const dialog = await openDialog();
    expect(within(dialog).getByTestId('royalty-calculate')).toBeDisabled();
    await userEvent.click(within(dialog).getByTestId('royalty-preview'));
    expect(await within(dialog).findByTestId('royalty-breakdown')).toBeInTheDocument();
    expect(within(dialog).getByText('Предварительный расчёт (черновик)')).toBeInTheDocument();
    expect(api.calculate).not.toHaveBeenCalled();
    expect(api.preview).toHaveBeenCalledWith({
      organizationId: 'org-1',
      month: `${previousMonth()}-01`,
    });
    await userEvent.click(within(dialog).getByTestId('royalty-calculate'));
    await waitFor(() =>
      expect(api.calculate).toHaveBeenCalledWith({
        organizationId: 'org-1',
        month: `${previousMonth()}-01`,
      }),
    );
  });

  it('нет модели/пакета: честное «Начисление не выполняется», расчёт заблокирован', async () => {
    api.preview.mockResolvedValue({
      draft: null,
      skipped: { reason: 'MODEL_NONE', message: 'Модель роялти не включена («Не начисляется»)' },
      existing: null,
    });
    const dialog = await openDialog();
    await userEvent.click(within(dialog).getByTestId('royalty-preview'));
    expect(
      await within(dialog).findByText(
        /Начисление не выполняется: в пакете не задана модель роялти/,
      ),
    ).toBeInTheDocument();
    expect(within(dialog).getByTestId('royalty-calculate')).toBeDisabled();
  });

  it('за месяц уже есть снимок: показано расхождение, повторный расчёт недоступен', async () => {
    api.preview.mockResolvedValue({
      draft: detail({ id: null, status: 'DRAFT' }),
      skipped: null,
      existing: {
        id: 'acc-1',
        baseAmount: '1900000.00',
        accrued: '195000.00',
        difference: '5000.00',
      },
    });
    const dialog = await openDialog();
    await userEvent.click(within(dialog).getByTestId('royalty-preview'));
    const block = await within(dialog).findByTestId('royalty-existing');
    expect(block).toHaveTextContent('За этот месяц начисление уже есть');
    expect(block).toHaveTextContent(/Расхождение с текущим расчётом/);
    expect(within(dialog).getByTestId('royalty-calculate')).toBeDisabled();
  });

  it('сервер вернул NOT_ACCRUED при расчёте — сообщение, диалог не закрывается', async () => {
    api.preview.mockResolvedValue({
      draft: detail({ id: null, status: 'DRAFT' }),
      skipped: null,
      existing: null,
    });
    api.calculate.mockResolvedValue({
      outcome: 'NOT_ACCRUED',
      reason: 'RATES_MISSING',
      message: 'В версии пакета не заданы ставки',
    });
    const dialog = await openDialog();
    await userEvent.click(within(dialog).getByTestId('royalty-preview'));
    await within(dialog).findByTestId('royalty-breakdown');
    await userEvent.click(within(dialog).getByTestId('royalty-calculate'));
    expect(await within(dialog).findByText(/в пакете не задана модель роялти/)).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});

describe('карточка начисления', () => {
  const open = async (perms: CurrentUser['permissions'] = ALL_PERMS) => {
    renderWithAuth('/franchise?tab=royalty', auth(perms));
    await userEvent.click(
      await screen.findByRole('button', { name: /Открыть: Изумруд Тест, ноябрь 2026/ }),
    );
    return screen.findByTestId('royalty-breakdown');
  };

  it('показывает разложение, оплаты и историю корректировок', async () => {
    const breakdown = await open();
    expect(within(breakdown).queryByText(/royalty-base-v1/)).toBeNull();
    expect(screen.getByText('Скидка по договору')).toBeInTheDocument();
    expect(screen.getByTestId('royalty-payment-pay-1')).toBeInTheDocument();
    expect(screen.getByText(/Стандарт · v3/)).toBeInTheDocument();
  });

  it('без прав на оплату/корректировку кнопок нет', async () => {
    await open(['franchise.read', 'royalty.read'] as CurrentUser['permissions']);
    expect(screen.queryByTestId('royalty-pay')).not.toBeInTheDocument();
    expect(screen.queryByTestId('royalty-adjust')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Сторно/ })).not.toBeInTheDocument();
  });

  it('оплата: валидация без вызова API, один ключ идемпотентности и явная ошибка переплаты 409', async () => {
    api.pay.mockRejectedValueOnce(
      new ApiError(409, 'CONFLICT', 'Сумма оплаты 999999.00 больше долга 145000.00'),
    );
    api.pay.mockResolvedValueOnce(detail({ paid: '195000.00', debt: '0.00', status: 'PAID' }));
    await open();
    await userEvent.click(screen.getByTestId('royalty-pay'));
    const dialog = await screen.findByRole('dialog', { name: 'Регистрация оплаты роялти' });
    await userEvent.click(within(dialog).getByTestId('royalty-pay-submit'));
    expect(await within(dialog).findByText('Укажите сумму')).toBeInTheDocument();
    expect(api.pay).not.toHaveBeenCalled();

    await userEvent.type(within(dialog).getByLabelText(/Сумма/), '999999,00');
    await userEvent.click(within(dialog).getByTestId('royalty-pay-submit'));
    expect(await within(dialog).findByText('Сумма превышает долг')).toBeInTheDocument();
    expect(within(dialog).getByRole('alert')).toHaveTextContent(/больше долга/);
    const first = api.pay.mock.calls[0]!;
    expect(first[0]).toBe('acc-1');
    expect(first[1]).toMatchObject({ amount: '999999.00' });
    expect(first[1].requestKey).toMatch(/^[A-Za-z0-9._:-]{8,80}$/);

    // повтор из того же диалога использует тот же ключ
    await userEvent.clear(within(dialog).getByLabelText(/Сумма/));
    await userEvent.type(within(dialog).getByLabelText(/Сумма/), '145000');
    await userEvent.click(within(dialog).getByTestId('royalty-pay-submit'));
    await waitFor(() => expect(api.pay).toHaveBeenCalledTimes(2));
    expect(api.pay.mock.calls[1]![1].requestKey).toBe(first[1].requestKey);
    expect(api.pay.mock.calls[1]![1].amount).toBe('145000');
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Регистрация оплаты роялти' })).toBeNull(),
    );
  });

  it('сторно требует причину и отправляет её с ключом', async () => {
    api.reverse.mockResolvedValue(detail());
    await open();
    await userEvent.click(screen.getByRole('button', { name: /^Сторно:/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Сторно оплаты роялти' });
    await userEvent.click(within(dialog).getByTestId('royalty-reverse-submit'));
    expect(
      await within(dialog).findByText('Укажите причину (не менее 3 символов)'),
    ).toBeInTheDocument();
    expect(api.reverse).not.toHaveBeenCalled();
    await userEvent.type(within(dialog).getByLabelText(/Причина сторно/), 'Ошибочный платёж');
    await userEvent.click(within(dialog).getByTestId('royalty-reverse-submit'));
    await waitFor(() => expect(api.reverse).toHaveBeenCalled());
    expect(api.reverse.mock.calls[0]![0]).toBe('pay-1');
    expect(api.reverse.mock.calls[0]![1]).toMatchObject({ reason: 'Ошибочный платёж' });
  });

  it('корректировка: сумма со знаком и причина обязательны', async () => {
    api.adjust.mockResolvedValue(detail());
    await open();
    await userEvent.click(screen.getByTestId('royalty-adjust'));
    const dialog = await screen.findByRole('dialog', { name: 'Корректировка начисления' });
    await userEvent.type(within(dialog).getByLabelText(/Сумма со знаком/), '0');
    await userEvent.click(within(dialog).getByTestId('royalty-adjust-submit'));
    expect(await within(dialog).findByText('Сумма не может быть нулевой')).toBeInTheDocument();
    await userEvent.clear(within(dialog).getByLabelText(/Сумма со знаком/));
    await userEvent.type(within(dialog).getByLabelText(/Сумма со знаком/), '-2500,50');
    await userEvent.type(within(dialog).getByLabelText(/Причина/), 'Пересчёт базы');
    await userEvent.click(within(dialog).getByTestId('royalty-adjust-submit'));
    await waitFor(() => expect(api.adjust).toHaveBeenCalled());
    expect(api.adjust.mock.calls[0]![1]).toMatchObject({
      amount: '-2500.50',
      reason: 'Пересчёт базы',
    });
  });
});

describe('вкладка «Финансы и роялти» в карточке франчайзи', () => {
  const profile = (royaltyModel: 'NONE' | 'FIXED'): FranchiseProfileView =>
    ({
      organizationId: 'org-1',
      organizationName: 'Изумруд Тест',
      status: 'ACTIVE',
      legalForm: 'TOO',
      legalName: 'ТОО Тест',
      bin: '123456789012',
      city: null,
      address: null,
      phone: null,
      workingHours: null,
      contractNumber: null,
      contractDate: null,
      territory: null,
      exclusiveZone: false,
      responsibleAdminUserId: null,
      responsibleAdminName: null,
      bank: null,
      licenses: [],
      head: null,
      contacts: [],
      logoFileId: null,
      hasLogo: false,
      hallsCount: 0,
      branchesCount: 0,
      currentPackage: {
        id: 'a1',
        organizationId: 'org-1',
        packageVersion: {
          id: 'v1',
          packageId: 'p1',
          version: 1,
          features: [],
          royaltyModel,
          fixedAmount: royaltyModel === 'FIXED' ? '150000.00' : null,
          percent: null,
          royaltyStartDate: null,
          paymentTermDays: null,
          comment: null,
          createdAt: '2026-12-01T05:00:00.000Z',
          packageCode: 'std',
          packageName: 'Стандарт',
        },
        validFrom: '2026-11-01T00:00:00.000Z',
        validTo: null,
        reason: null,
      },
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z',
    }) as FranchiseProfileView;

  it('запрашивает только свою организацию и предупреждает об отсутствии модели', async () => {
    fr.getOrganization.mockResolvedValue(profile('NONE'));
    renderWithAuth('/franchise/org-1?tab=finance', auth());
    expect(await screen.findByTestId('royalty-no-model')).toHaveTextContent(
      'Начисление не выполняется: в пакете не задана модель роялти',
    );
    await waitFor(() =>
      expect(api.list).toHaveBeenCalledWith(expect.objectContaining({ organizationId: 'org-1' })),
    );
    expect(api.summary).toHaveBeenCalledWith('org-1');
  });

  it('при заданной модели предупреждения нет', async () => {
    fr.getOrganization.mockResolvedValue(profile('FIXED'));
    renderWithAuth('/franchise/org-1?tab=finance', auth());
    await screen.findByText('Условия роялти по текущему пакету');
    expect(screen.queryByTestId('royalty-no-model')).not.toBeInTheDocument();
  });
});

describe('пакетный расчёт роялти', () => {
  const batchRow = (n: number, over = {}) => ({
    organizationId: `org-${n}`,
    organizationName: `Организация ${n}`,
    outcome: 'NOT_ACCRUED' as const,
    accrualId: null,
    reason: 'NO_PACKAGE' as const,
    message: null,
    ...over,
  });
  it('группирует одинаковые строки, раскрывает ошибки и создания, сворачивает остальное', async () => {
    api.calculateAll.mockResolvedValue({
      month: '2026-11-01',
      totals: { organizations: 5, created: 1, existing: 0, notAccrued: 3, errors: 1 },
      rows: [
        batchRow(1),
        batchRow(2),
        batchRow(3),
        batchRow(4, { outcome: 'CREATED', reason: null, accrualId: 'a1' }),
        batchRow(5, { outcome: 'ERROR', reason: null, message: 'Сбой расчёта' }),
      ],
    });
    renderWithAuth('/franchise?tab=royalty', auth());
    const user = userEvent.setup();
    await user.click(await screen.findByTestId('royalty-batch-open'));
    await user.click(await screen.findByTestId('batch-run'));
    const result = await screen.findByTestId('batch-result');
    expect(within(result).getByText('Результат за ноябрь 2026')).toBeInTheDocument();
    expect(within(result).getAllByTestId('batch-group')).toHaveLength(3);
    expect(
      within(result).getByText('3 организации: На конец месяца не было назначенного пакета'),
    ).toBeInTheDocument();
    // ERROR и CREATED раскрыты, NOT_ACCRUED свёрнута
    expect(within(result).getAllByTestId('batch-row')).toHaveLength(2);
    const collapsed = within(result).getByRole('button', { name: /3 организации/ });
    expect(collapsed).toHaveAttribute('aria-expanded', 'false');
    await user.click(collapsed);
    expect(within(result).getAllByTestId('batch-row')).toHaveLength(5);
    // фильтр по итогу
    await user.click(within(result).getByRole('button', { name: /^Ошибка \(1\)/ }));
    expect(within(result).getAllByTestId('batch-group')).toHaveLength(1);
  });
});

describe('схемы и утилиты', () => {
  it('payment: сумма > 0, до двух знаков, дата не в будущем', () => {
    const s = paymentSchema(ru, '2026-12-17');
    const ok = { amount: '100,5', paidOn: '2026-12-17', method: '', comment: '' };
    expect(s.safeParse(ok).success).toBe(true);
    expect(s.safeParse({ ...ok, amount: '0.00' }).success).toBe(false);
    expect(s.safeParse({ ...ok, amount: '10.123' }).success).toBe(false);
    expect(s.safeParse({ ...ok, amount: '-5' }).success).toBe(false);
    expect(s.safeParse({ ...ok, paidOn: '2026-12-18' }).success).toBe(false);
  });
  it('adjust допускает знак, но не ноль; reverse — причину от 3 символов', () => {
    const s = adjustSchema(ru);
    expect(s.safeParse({ amount: '-5000.00', reason: 'abc' }).success).toBe(true);
    expect(s.safeParse({ amount: '+5', reason: 'abc' }).success).toBe(false);
    expect(s.safeParse({ amount: '0', reason: 'abc' }).success).toBe(false);
    expect(reverseSchema(ru).safeParse({ reason: 'ab' }).success).toBe(false);
  });
  it('monthLabel и normalizeAmount', () => {
    expect(monthLabel('2026-01-01')).toBe('январь 2026');
    expect(normalizeAmount(' 1 000,5 ')).toBe('1000.5');
  });
});
