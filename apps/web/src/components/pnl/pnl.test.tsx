import type { CurrentUser, ExpenseView, PnlFigureSet, PnlReport, PnlRow } from '@izumrud/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/shared/api/errors';
import { renderWithAuth, testUser } from '@/test/render';

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const pnl = {
  report: vi.fn(),
  revenue: vi.fn(),
  revenueExcel: vi.fn(),
  pnlExcel: vi.fn(),
  drill: vi.fn(),
  corrections: vi.fn(),
  fix: vi.fn(),
  allocation: vi.fn(),
  saveAllocation: vi.fn(),
};
const exp = {
  list: vi.fn(),
  get: vi.fn(),
  create: vi.fn(),
  reverse: vi.fn(),
  file: vi.fn(),
  categories: vi.fn(),
  createCategory: vi.fn(),
  updateCategory: vi.fn(),
};
vi.mock('@/shared/api/pnl-api', () => ({
  pnlApi: new Proxy(
    {},
    {
      get:
        (_t, k: string) =>
        (...a: unknown[]) =>
          pnl[k as keyof typeof pnl](...a),
    },
  ),
  expensesApi: new Proxy(
    {},
    {
      get:
        (_t, k: string) =>
        (...a: unknown[]) =>
          exp[k as keyof typeof exp](...a),
    },
  ),
}));
vi.mock('@/shared/api/children-api', () => ({
  accessBranchesApi: {
    list: vi
      .fn()
      .mockResolvedValue([
        { id: 'b1', name: 'Филиал Тестовый', organization: { id: 'o1', name: 'Орг', type: 'OWN' } },
      ]),
  },
}));
vi.mock('@/shared/api/organizations-api', () => ({
  organizationsApi: {
    accessible: vi.fn().mockResolvedValue([{ id: 'o1', name: 'Орг', type: 'OWN' }]),
  },
}));
vi.mock('@/shared/api/endpoints', () => ({
  healthApi: { ready: vi.fn() },
  auditApi: {},
  accessApi: { roles: vi.fn().mockResolvedValue([]) },
  authApi: {},
}));

const PERMS = [
  'pnl.read',
  'pnl.fix',
  'pnl.settings.manage',
  'expenses.read',
  'expenses.manage',
  'expense_categories.manage',
  'finance.charges.read',
] as CurrentUser['permissions'];

const auth = (permissions: CurrentUser['permissions'] = PERMS) => ({
  status: 'authenticated' as const,
  user: { ...testUser, permissions },
});

const figs = (over: Partial<PnlFigureSet> = {}): PnlFigureSet => ({
  charged: '100000.00',
  voucherFunding: '0.00',
  discounts: '5000.00',
  recalculations: '-2000.00',
  otherAdjustments: '0.00',
  incomeAfterCorrections: '98000.00',
  writeOffs: '0.00',
  debt: '10000.00',
  paid: '90000.00',
  refunds: '0.00',
  priorPeriodCorrections: '1500.00',
  expensesRegistry: '30000.00',
  expensesPayrollManual: '0.00',
  expensesNetworkWide: '5000.00',
  expensesFot: '40000.00',
  expensesAllocatedNetwork: null,
  expensesTotal: '75000.00',
  financialResult: '23000.00',
  ...over,
});

const row: PnlRow = {
  level: 'BRANCH',
  branchId: 'b1',
  branchName: 'Филиал Тестовый',
  directionId: null,
  directionName: null,
  resultScope: 'BRANCH_DIRECT',
  figures: figs(),
  fixation: null,
};

const report = (over: Partial<PnlReport> = {}): PnlReport => ({
  organizationId: 'o1',
  organizationName: 'Орг',
  month: '2026-11-01',
  basis: 'ACCRUAL',
  methodologyVersion: 'pnl-1',
  generatedAt: '2026-12-17T05:00:00.000Z',
  mode: 'LIVE',
  scope: { orgLevel: true, branchIds: null },
  rows: [row],
  totals: figs(),
  totalsFixation: null,
  fot: null,
  fotFixation: null,
  fixation: null,
  financeMonthClosed: false,
  positiveBalances: '2500.00',
  allocation: { method: null, enabled: false, byBranch: [] },
  classificationApproved: false,
  unavailable: [
    {
      field: 'chargedQuestioned',
      reason: 'NOT_APPROVED',
      questionId: 'Q-FIN-OPIU-02',
      message: 'Колонка недоступна',
    },
  ],
  warnings: [],
  ...over,
});

const expense = (over: Partial<ExpenseView> = {}): ExpenseView => ({
  id: 'e1',
  organizationId: 'o1',
  branchId: 'b1',
  branchName: 'Филиал Тестовый',
  category: { id: 'c1', name: 'Аренда', isPayroll: false },
  period: '2026-11-01',
  expenseDate: '2026-11-05',
  amount: '150000.00',
  basis: 'Договор аренды',
  hasFile: true,
  fileName: 'dogovor.pdf',
  reversesId: null,
  reversedById: null,
  isPayroll: false,
  author: { id: 'u1', fullName: 'Тестовый Бухгалтер' },
  createdAt: '2026-11-05T05:00:00.000Z',
  ...over,
});

const meta = { page: 1, pageSize: 20, total: 0, totalPages: 1 };

beforeEach(() => {
  vi.clearAllMocks();
  pnl.report.mockResolvedValue(report());
  pnl.revenue.mockResolvedValue({
    organizationId: 'o1',
    organizationName: 'Орг',
    month: '2026-11-01',
    generatedAt: '2026-12-17T05:00:00.000Z',
    columns: [
      { key: 'charged', label: 'Начислено (подтверждённое)', unavailable: false },
      { key: 'chargedQuestioned', label: 'Начислено («под вопросом»)', unavailable: true },
    ],
    rows: [row],
    totals: figs(),
    totalsFixation: null,
    fixation: null,
    unavailable: [],
    warnings: [],
  });
  pnl.corrections.mockResolvedValue({
    mode: 'ENTERED_IN_MONTH',
    totalAmount: '1500.00',
    fixation: null,
    limitations: ['У корректировок начислений нет поля «файл-основание»'],
    items: [
      {
        source: 'CHARGE_ADJUSTMENT',
        sourceId: 'a1',
        number: 'К-1',
        kind: 'CORRECTION',
        childId: 'ch1',
        childCode: 'D-1',
        childName: 'Тестовый Ребёнок',
        branchId: 'b1',
        branchName: 'Филиал Тестовый',
        sourceMonth: '2026-10-01',
        enteredMonth: '2026-11-01',
        enteredAt: '2026-11-10T05:00:00.000Z',
        amount: '1500.00',
        affectsResult: true,
        reason: 'Ошибка в тарифе',
        author: { id: 'u1', fullName: 'Тестовый Бухгалтер' },
        hasBasisFile: false,
      },
    ],
    meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
  });
  exp.list.mockResolvedValue({
    items: [expense()],
    meta: { ...meta, total: 1 },
    total: '150000.00',
  });
  exp.categories.mockResolvedValue([
    {
      id: 'c1',
      organizationId: 'o1',
      code: 'RENT',
      name: 'Аренда',
      isBase: true,
      isPayroll: false,
      status: 'ACTIVE',
      sortOrder: 10,
    },
  ]);
});

describe('ОПиУ', () => {
  it('показывает баннер «Предварительно», корректировки и недоступную колонку с подсказкой', async () => {
    renderWithAuth('/pnl', auth());
    expect(
      await screen.findByRole('heading', {
        name: 'Предварительно: методика на согласовании с заказчиком',
      }),
    ).toBeInTheDocument();
    const statement = await screen.findByRole('region', { name: /ОПиУ за месяц/ });
    // «Начислено под вопросом» — «—» с пояснением, не число
    const dash = within(statement).getByRole('img', {
      name: 'Методика на согласовании с заказчиком',
    });
    expect(dash).toHaveTextContent('—');
    expect(await screen.findByText('Ошибка в тарифе')).toBeInTheDocument();
    expect(screen.getByText(/файл-основание/)).toBeInTheDocument();
    // справочные показатели отделены от дохода
    expect(within(statement).getByText('Справочно — не доход')).toBeInTheDocument();
    expect(within(statement).getByText('Положительные остатки (не доход)')).toBeInTheDocument();
  });

  it('для зафиксированного месяца выводит три колонки', async () => {
    const fixedFig = figs({ charged: '90000.00' });
    pnl.report.mockResolvedValue(
      report({
        fixation: {
          id: 'f2',
          version: 2,
          fixedAt: '2026-12-01T05:00:00.000Z',
          fixedBy: { id: 'u1', fullName: 'Тестовый Бухгалтер' },
          methodologyVersion: 'pnl-1',
          versions: [
            { id: 'f1', version: 1, fixedAt: '2026-11-30T05:00:00.000Z' },
            { id: 'f2', version: 2, fixedAt: '2026-12-01T05:00:00.000Z' },
          ],
        },
        totalsFixation: {
          atFixation: fixedFig,
          afterFixation: figs({ charged: '10000.00' }),
          total: figs(),
        },
      }),
    );
    renderWithAuth('/pnl', auth());
    const statement = await screen.findByRole('region', { name: /ОПиУ за месяц/ });
    const head = within(statement)
      .getAllByRole('columnheader')
      .map((h) => h.textContent);
    expect(head).toEqual(
      expect.arrayContaining([
        'На дату фиксации',
        'Корректировки после фиксации',
        'Итого с учётом корректировок',
      ]),
    );
    expect(screen.getByText(/Зафиксирован: версия 2/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Версия 1 от/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Версия 2 от/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('фиксация: подтверждение объясняет, что работа не блокируется, и отправляет requestKey', async () => {
    pnl.fix.mockResolvedValue({ id: 'f1', version: 1 });
    const user = userEvent.setup();
    renderWithAuth('/pnl', auth());
    await user.click(await screen.findByRole('button', { name: 'Зафиксировать месяц' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(/НЕ блокирует работу/)).toBeInTheDocument();
    expect(pnl.fix).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Зафиксировать' }));
    await waitFor(() => expect(pnl.fix).toHaveBeenCalledTimes(1));
    const body = pnl.fix.mock.calls[0]![0] as {
      month: string;
      requestKey: string;
      organizationId: string;
    };
    expect(body.organizationId).toBe('o1');
    expect(body.month).toMatch(/^\d{4}-\d{2}-01$/);
    expect(body.requestKey.length).toBeGreaterThanOrEqual(8);
  });

  it('кнопка фиксации скрыта без права pnl.fix', async () => {
    renderWithAuth('/pnl', auth(['pnl.read'] as CurrentUser['permissions']));
    await screen.findByRole('region', { name: /ОПиУ за месяц/ });
    expect(screen.queryByRole('button', { name: 'Зафиксировать месяц' })).toBeNull();
  });

  it('обе кнопки Excel скрыты без pnl.export; с правом — скачивают полный ОПиУ и отчёт по выручке', async () => {
    const { unmount } = renderWithAuth('/pnl', auth(['pnl.read'] as CurrentUser['permissions']));
    await screen.findByRole('region', { name: /ОПиУ за месяц/ });
    expect(screen.queryByTestId('pnl-excel-full')).toBeNull();
    expect(screen.queryByTestId('pnl-excel-revenue')).toBeNull();
    unmount();

    pnl.pnlExcel.mockResolvedValue({ blob: new Blob(['x']), fileName: 'ОПиУ.xlsx' });
    pnl.revenueExcel.mockResolvedValue({ blob: new Blob(['y']), fileName: 'rev.xlsx' });
    renderWithAuth('/pnl', auth(['pnl.read', 'pnl.export'] as CurrentUser['permissions']));
    await screen.findByRole('region', { name: /ОПиУ за месяц/ });
    await userEvent.click(screen.getByRole('button', { name: 'Выгрузить' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Скачать ОПиУ (Excel)' }));
    await waitFor(() => expect(pnl.pnlExcel).toHaveBeenCalledTimes(1));
    expect(pnl.pnlExcel.mock.calls[0]![0]).toMatchObject({ month: expect.stringMatching(/-01$/) });
    expect(pnl.revenueExcel).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Выгрузить' }));
    await userEvent.click(await screen.findByTestId('pnl-excel-revenue'));
    await waitFor(() => expect(pnl.revenueExcel).toHaveBeenCalledTimes(1));
  });

  it('переход к первичным операциям: боковая панель с суммой выборки', async () => {
    pnl.drill.mockResolvedValue({
      metric: 'CHARGED',
      totalAmount: '100000.00',
      items: [
        {
          entity: 'CHARGE',
          id: 'ch-1',
          number: 'Н-100',
          date: '2026-11-03T05:00:00.000Z',
          branchId: 'b1',
          branchName: 'Филиал Тестовый',
          childId: null,
          childCode: null,
          childName: 'Тестовый Ребёнок',
          employeeId: null,
          label: 'Абонемент ноябрь',
          amount: '100000.00',
        },
      ],
      meta: { page: 1, pageSize: 50, total: 1, totalPages: 1 },
    });
    const user = userEvent.setup();
    renderWithAuth('/pnl', auth());
    const statement = await screen.findByRole('region', { name: /ОПиУ за месяц/ });
    await user.click(
      within(statement).getByRole('button', {
        name: /Начислено за оказанные услуги: .*Показать операции/,
      }),
    );
    const sheet = await screen.findByRole('dialog', { name: 'Первичные операции' });
    expect(await within(sheet).findByText('Абонемент ноябрь')).toBeInTheDocument();
    expect(within(sheet).getByRole('link', { name: /Н-100/ })).toHaveAttribute(
      'href',
      '/finance/charges/ch-1',
    );
    expect(within(sheet).getByTestId('drill-sum')).toHaveTextContent('совпадает с ячейкой отчёта');
    expect(pnl.drill).toHaveBeenCalledWith(
      expect.objectContaining({ metric: 'CHARGED', organizationId: 'o1', page: 1 }),
    );
  });

  it('403 показывает состояние «нет доступа»', async () => {
    pnl.report.mockRejectedValue(new ApiError(403, 'FORBIDDEN', 'Недостаточно прав'));
    renderWithAuth('/pnl', auth());
    expect(await screen.findByRole('alert')).toHaveTextContent('Недостаточно прав');
  });

  it('включение распределения требует явного подтверждения', async () => {
    pnl.allocation.mockResolvedValue({
      organizationId: 'o1',
      method: null,
      enabled: false,
      updatedAt: null,
      note: '',
    });
    pnl.saveAllocation.mockResolvedValue({});
    const user = userEvent.setup();
    renderWithAuth('/pnl', auth());
    await user.click(
      await screen.findByRole('button', { name: 'Распределение общесетевых расходов' }),
    );
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/пока не утверждены заказчиком/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('checkbox', { name: 'Включить распределение' }));
    expect(within(dialog).getByRole('button', { name: 'Сохранить' })).toBeDisabled();
    await user.click(within(dialog).getByRole('combobox', { name: 'Метод распределения' }));
    await user.click(await screen.findByRole('option', { name: 'Поровну между филиалами' }));
    await user.click(within(dialog).getByRole('checkbox', { name: /метод не утверждён/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Сохранить' }));
    await waitFor(() =>
      expect(pnl.saveAllocation).toHaveBeenCalledWith({
        organizationId: 'o1',
        method: 'EQUAL',
        enabled: true,
      }),
    );
  });
});

describe('Расходы', () => {
  it('создание: файл-основание обязателен, без него запрос не отправляется', async () => {
    const user = userEvent.setup();
    renderWithAuth('/expenses', auth());
    await user.click(await screen.findByRole('button', { name: 'Добавить расход' }));
    const dialog = await screen.findByRole('dialog', { name: 'Добавить расход' });
    await user.click(within(dialog).getByRole('button', { name: 'Сохранить расход' }));
    expect(await within(dialog).findByText('Приложите файл-основание')).toBeInTheDocument();
    expect(
      within(dialog)
        .getAllByRole('alert')
        .map((a) => a.textContent),
    ).toContain('Выберите статью');
    expect(within(dialog).getByText('Укажите основание')).toBeInTheDocument();
    expect(exp.create).not.toHaveBeenCalled();
  });

  it('создание с файлом отправляет multipart-данные и requestKey', async () => {
    exp.create.mockResolvedValue({ expense: expense(), warnings: [] });
    const user = userEvent.setup();
    renderWithAuth('/expenses', auth());
    await user.click(await screen.findByRole('button', { name: 'Добавить расход' }));
    const dialog = await screen.findByRole('dialog', { name: 'Добавить расход' });
    await user.click(within(dialog).getByRole('combobox', { name: 'Статья' }));
    await user.click(await screen.findByRole('option', { name: 'Аренда' }));
    await user.type(within(dialog).getByLabelText(/Сумма/), '150000,50');
    await user.type(within(dialog).getByLabelText(/^Основание/), 'Договор аренды');
    const file = new File(['%PDF'], 'dogovor.pdf', { type: 'application/pdf' });
    await user.upload(within(dialog).getByLabelText(/Файл-основание/), file);
    await user.click(within(dialog).getByRole('button', { name: 'Сохранить расход' }));
    await waitFor(() => expect(exp.create).toHaveBeenCalledTimes(1));
    const [input, sent] = exp.create.mock.calls[0] as [Record<string, unknown>, File];
    expect(sent).toBe(file);
    expect(input).toMatchObject({
      organizationId: 'o1',
      categoryId: 'c1',
      amount: '150000.50',
      basis: 'Договор аренды',
    });
    expect(input).not.toHaveProperty('branchId');
    expect(String(input.requestKey).length).toBeGreaterThanOrEqual(8);
  });

  it('возможный двойной учёт зарплаты: предупреждение сервера и повтор с подтверждением', async () => {
    exp.categories.mockResolvedValue([
      {
        id: 'c9',
        organizationId: 'o1',
        code: null,
        name: 'ФОТ вручную',
        isBase: false,
        isPayroll: true,
        status: 'ACTIVE',
        sortOrder: 70,
      },
    ]);
    exp.create
      .mockRejectedValueOnce(
        new ApiError(
          409,
          'POSSIBLE_DUPLICATE',
          'Зарплата за месяц уже учтена расчётом',
          undefined,
          undefined,
          [{ id: 'x', label: 'Проведённый расчёт зарплаты за месяц' }] as never,
        ),
      )
      .mockResolvedValueOnce({ expense: expense(), warnings: [] });
    const user = userEvent.setup();
    renderWithAuth(
      '/expenses',
      auth([...PERMS, 'expenses.payroll_manual'] as CurrentUser['permissions']),
    );
    await user.click(await screen.findByRole('button', { name: 'Добавить расход' }));
    const dialog = await screen.findByRole('dialog', { name: 'Добавить расход' });
    await user.click(within(dialog).getByRole('combobox', { name: 'Статья' }));
    await user.click(await screen.findByRole('option', { name: /ФОТ вручную/ }));
    await user.type(within(dialog).getByLabelText(/Сумма/), '1000');
    await user.type(within(dialog).getByLabelText(/^Основание/), 'Ручной ввод');
    await user.upload(
      within(dialog).getByLabelText(/Файл-основание/),
      new File(['x'], 'a.png', { type: 'image/png' }),
    );
    await user.click(within(dialog).getByRole('button', { name: 'Сохранить расход' }));
    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent('Зарплата за месяц уже учтена расчётом');
    expect(alert).toHaveTextContent('Проведённый расчёт зарплаты за месяц');
    await user.click(within(alert).getByRole('button', { name: 'Всё равно сохранить' }));
    await waitFor(() => expect(exp.create).toHaveBeenCalledTimes(2));
    expect(exp.create.mock.calls[1]![0]).toMatchObject({ acknowledgeDuplicate: true });
    expect((exp.create.mock.calls[1]![0] as { requestKey: string }).requestKey).toBe(
      (exp.create.mock.calls[0]![0] as { requestKey: string }).requestKey,
    );
  });

  it('сторно: причина обязательна, затем отправляется reason и requestKey', async () => {
    exp.reverse.mockResolvedValue({});
    const user = userEvent.setup();
    renderWithAuth('/expenses', auth());
    await user.click(await screen.findByRole('button', { name: /Сторнировать расход/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Сторно расхода' });
    await user.click(within(dialog).getByRole('button', { name: 'Сторнировать' }));
    expect(await within(dialog).findByText('Укажите причину')).toBeInTheDocument();
    expect(exp.reverse).not.toHaveBeenCalled();
    await user.type(within(dialog).getByLabelText(/Причина сторно/), 'Ошибочный ввод');
    await user.click(within(dialog).getByRole('button', { name: 'Сторнировать' }));
    await waitFor(() =>
      expect(exp.reverse).toHaveBeenCalledWith('e1', {
        reason: 'Ошибочный ввод',
        requestKey: expect.any(String),
      }),
    );
  });

  it('сторнированные и сторно-записи не имеют кнопки «Сторно»; пустой список — пустое состояние', async () => {
    exp.list.mockResolvedValueOnce({
      items: [
        expense({ reversedById: 'e2' }),
        expense({ id: 'e2', amount: '-150000.00', reversesId: 'e1' }),
      ],
      meta: { ...meta, total: 2 },
      total: '0.00',
    });
    renderWithAuth('/expenses', auth());
    await screen.findByRole('region', { name: 'Реестр расходов' });
    expect(screen.queryByRole('button', { name: /Сторнировать расход/ })).toBeNull();
    expect(screen.getByText('Сторнирован')).toBeInTheDocument();
  });

  it('пустой реестр', async () => {
    exp.list.mockResolvedValue({ items: [], meta, total: '0.00' });
    renderWithAuth('/expenses', auth());
    expect(await screen.findByRole('heading', { name: 'Расходов не найдено' })).toBeInTheDocument();
  });

  it('без expenses.manage кнопки добавления и сторно скрыты', async () => {
    renderWithAuth('/expenses', auth(['expenses.read'] as CurrentUser['permissions']));
    await screen.findByRole('region', { name: 'Реестр расходов' });
    expect(screen.queryByRole('button', { name: 'Добавить расход' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Сторнировать расход/ })).toBeNull();
  });
});
