import type {
  CurrentUser,
  PayrollPayoutView,
  PayrollPeriodStatus,
  PayrollStatementDetail,
  PayrollStatementPayouts,
} from '@izumrud/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/shared/api/errors';
import { ru } from '@/shared/i18n';
import { renderWithAuth, testUser } from '@/test/render';
import {
  canRegisterPayout,
  canReversePayout,
  classifyPayoutConflict,
  toCents,
  validatePayout,
} from './payout-utils';

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const periodMock = vi.fn();
const statementsMock = vi.fn();
const statementMock = vi.fn();
const payoutsMock = vi.fn();
const registerMock = vi.fn();
const reverseMock = vi.fn();
const periodPayoutsMock = vi.fn();
const exportMock = vi.fn();
const managerPdfMock = vi.fn();

vi.mock('@/shared/api/payroll-calc-api', () => ({
  payrollCalcApi: {
    period: (...a: unknown[]) => periodMock(...a),
    statements: (...a: unknown[]) => statementsMock(...a),
    statement: (...a: unknown[]) => statementMock(...a),
    run: vi.fn(),
    submit: vi.fn(),
    approve: vi.fn(),
    returnToDraft: vi.fn(),
    createOneOff: vi.fn(),
    cancelOneOff: vi.fn(),
    createCorrection: vi.fn(),
    addComment: vi.fn(),
  },
}));
vi.mock('@/shared/api/payroll-payouts-api', () => ({
  payrollPayoutsApi: {
    statementPayouts: (...a: unknown[]) => payoutsMock(...a),
    register: (...a: unknown[]) => registerMock(...a),
    reverse: (...a: unknown[]) => reverseMock(...a),
    periodPayouts: (...a: unknown[]) => periodPayoutsMock(...a),
    exportFile: (...a: unknown[]) => exportMock(...a),
    statementPayslipPdf: (...a: unknown[]) => managerPdfMock(...a),
    myPayslips: vi.fn(),
    myPayslip: vi.fn(),
    myPayslipPdf: vi.fn(),
  },
}));
vi.mock('@/shared/api/care-api', async (orig) => ({
  ...(await orig<typeof import('@/shared/api/care-api')>()),
  downloadBlob: vi.fn(),
}));
vi.mock('@/shared/api/payroll-api', () => ({
  payrollApi: { itemTypes: vi.fn().mockResolvedValue([]) },
}));
vi.mock('@/shared/api/children-api', () => ({
  accessBranchesApi: {
    list: vi
      .fn()
      .mockResolvedValue([
        { id: 'b1', name: 'Филиал', organization: { id: 'org1', name: 'Организация' } },
      ]),
  },
  childrenApi: {},
}));
vi.mock('@/shared/api/employees-api', () => ({
  employeesApi: {
    positions: vi.fn().mockResolvedValue([]),
    departments: vi.fn().mockResolvedValue([]),
    list: vi.fn().mockResolvedValue({ items: [], meta: {} }),
  },
}));

const P = ru.payPay;
const errs = P.form.errors;

const user = (permissions: string[]): CurrentUser => ({
  ...testUser,
  permissions: permissions as CurrentUser['permissions'],
});
const MANAGER = ['payroll.read', 'payroll.payouts.manage', 'payroll.export'];

const period = (status: PayrollPeriodStatus) => ({
  id: 'p1',
  organizationId: 'org1',
  month: '2026-11',
  status,
  currentRunId: 'r1',
  currentRun: null,
  submittedAt: null,
  approvedAt: null,
  approvedById: null,
  paidAt: null,
  statementsCount: 3,
  unresolvedCount: 0,
  canSubmit: true,
  totals: { accrued: '300.00', taxes: '30.00', net: '270.00' },
  payoutCounts:
    status === 'APPROVED' || status === 'PAID'
      ? { TO_PAY: 2, IN_PROGRESS: 1, PAID: 5, NOT_REQUIRED: 0 }
      : null,
  history: [],
});

const detail = (status: PayrollPeriodStatus): PayrollStatementDetail => ({
  id: 's1',
  runId: 'r1',
  periodStatus: status,
  isCurrent: true,
  month: '2026-11',
  employeeId: 'e1',
  employeeName: 'Тестовый Сотрудник',
  personnelNumber: 'E-1',
  positionName: null,
  departmentName: null,
  payType: 'FIXED',
  accrued: '100.00',
  taxes: '10.00',
  net: '90.00',
  expectedIfAllPaid: '0.00',
  actualBasis: '0.00',
  difference: '0.00',
  unresolvedCount: 0,
  payoutStatus: status === 'DRAFT' ? null : 'IN_PROGRESS',
  paid: status === 'DRAFT' ? null : '30.00',
  remaining: status === 'DRAFT' ? null : '60.00',
  lines: [],
  snapshot: {},
  corrections: [],
  oneOffItems: [],
  comments: [],
  notes: [],
});

const payout = (over: Partial<PayrollPayoutView> = {}): PayrollPayoutView => ({
  id: 'po1',
  statementId: 's1',
  kind: 'PAYOUT',
  amount: '30.00',
  paidOn: '2026-12-01',
  method: 'Банковский перевод',
  reference: 'ПП-1',
  reason: null,
  reversesId: null,
  reversed: false,
  authorId: 'u1',
  authorName: 'Бухгалтер Тест',
  createdAt: '2026-12-01T05:00:00.000Z',
  ...over,
});

const payouts = (items: PayrollPayoutView[], remaining = '60.00'): PayrollStatementPayouts => ({
  statementId: 's1',
  net: '90.00',
  summary: { status: 'IN_PROGRESS', paid: '30.00', remaining },
  items,
});

const emptyList = (total = 0) => ({
  items: [],
  meta: { page: 1, pageSize: 20, total, totalPages: 1 },
  periodStatus: 'APPROVED',
  totals: null,
});

function openSheet(status: PayrollPeriodStatus, perms = MANAGER) {
  periodMock.mockResolvedValue(period(status));
  statementsMock.mockResolvedValue(emptyList());
  statementMock.mockResolvedValue(detail(status));
  return renderWithAuth('/payroll?tab=accruals&amonth=2026-11&statement=s1', {
    user: user(perms),
    status: 'authenticated',
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('Выплаты: проверки без арифметики с плавающей точкой', () => {
  const ok = { amount: '60', paidOn: '2026-12-01', method: 'Касса', reference: '' };
  it('toCents — точные целые тиыны', () => {
    expect(toCents('0.1')).toBe(10n);
    expect(toCents('1234567890.99')).toBe(123456789099n);
    expect(toCents('-5.5')).toBe(-550n);
    expect(toCents('1,25')).toBe(125n);
    expect(toCents('1.234')).toBeNull();
    expect(toCents('abc')).toBeNull();
  });
  it('сумма ≤ остатка с сервера, > 0, до 2 знаков; дата не в будущем; способ обязателен', () => {
    expect(validatePayout(ok, '60.00', '2026-12-14', errs)).toEqual({});
    expect(validatePayout({ ...ok, amount: '60.01' }, '60.00', '2026-12-14', errs).amount).toBe(
      errs.amountOverRemainder('60.00'),
    );
    expect(validatePayout({ ...ok, amount: '0' }, '60.00', '2026-12-14', errs).amount).toBe(
      errs.amountPositive,
    );
    expect(validatePayout({ ...ok, amount: '1.005' }, '60.00', '2026-12-14', errs).amount).toBe(
      errs.amountFormat,
    );
    expect(validatePayout({ ...ok, amount: '' }, '60.00', '2026-12-14', errs).amount).toBe(
      errs.amountRequired,
    );
    expect(
      validatePayout({ ...ok, paidOn: '2026-12-15' }, '60.00', '2026-12-14', errs).paidOn,
    ).toBe(errs.dateFuture);
    expect(validatePayout({ ...ok, method: '   ' }, '60.00', '2026-12-14', errs).method).toBe(
      errs.methodRequired,
    );
  });
  it('регистрация/отмена — только утверждённый период, право и остаток', () => {
    const p = payouts([]);
    expect(canRegisterPayout('APPROVED', true, true, p)).toBe(true);
    expect(canRegisterPayout('DRAFT', true, true, p)).toBe(false);
    expect(canRegisterPayout('PAID', true, true, p)).toBe(false);
    expect(canRegisterPayout('APPROVED', true, false, p)).toBe(false);
    expect(canRegisterPayout('APPROVED', true, true, payouts([], '0.00'))).toBe(false);
    expect(canReversePayout(payout(), 'APPROVED', true, true)).toBe(true);
    expect(canReversePayout(payout({ reversed: true }), 'APPROVED', true, true)).toBe(false);
    expect(canReversePayout(payout({ kind: 'REVERSAL' }), 'APPROVED', true, true)).toBe(false);
    expect(canReversePayout(payout(), 'PAID', true, true)).toBe(false);
  });
  it('409: коды ADR-057 и «период выплачен»', () => {
    expect(
      classifyPayoutConflict(new ApiError(409, 'PAYROLL_PAYOUT_LIMIT_EXCEEDED', 'осталось 5')),
    ).toBe('LIMIT');
    expect(
      classifyPayoutConflict(
        new ApiError(409, 'PAYROLL_PAYOUT_NOT_ALLOWED', 'Период полностью выплачен'),
      ),
    ).toBe('PERIOD_PAID');
    expect(classifyPayoutConflict(new ApiError(409, 'PAYROLL_PAYOUT_NOT_ALLOWED', 'x'))).toBe(
      'NOT_ALLOWED',
    );
    expect(classifyPayoutConflict(new ApiError(400, 'VALIDATION_ERROR', 'x'))).toBeNull();
    expect(
      classifyPayoutConflict(new ApiError(409, 'CONFLICT', 'Сумма выплат не может превышать')),
    ).toBe('OTHER');
    expect(classifyPayoutConflict(new ApiError(409, 'IDEMPOTENCY_KEY_REUSED', 'x'))).toBe(
      'KEY_REUSED',
    );
  });
});

describe('Панель ведомости: блок выплат', () => {
  it('черновик: выплаты не запрашиваются и не регистрируются', async () => {
    openSheet('DRAFT');
    const block = await screen.findByTestId('payouts-block');
    expect(within(block).getByText(P.block.notApproved)).toBeInTheDocument();
    expect(within(block).queryByRole('button', { name: P.block.register })).toBeNull();
    expect(payoutsMock).not.toHaveBeenCalled();
  });

  it('без payroll.payouts.manage — только просмотр операций', async () => {
    payoutsMock.mockResolvedValue(payouts([payout()]));
    openSheet('APPROVED', ['payroll.read']);
    const item = await screen.findByTestId('payout-item');
    expect(within(item).getByText('Банковский перевод')).toBeInTheDocument();
    expect(within(item).getByText('ПП-1')).toBeInTheDocument();
    expect(within(item).getByText(/Бухгалтер Тест/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: P.block.register })).toBeNull();
    expect(screen.queryByRole('button', { name: /Отменить выплату от/ })).toBeNull();
  });

  it('отменённая выплата и запись отмены отображаются, повторная отмена недоступна', async () => {
    payoutsMock.mockResolvedValue(
      payouts([
        payout({ reversed: true }),
        payout({
          id: 'po2',
          kind: 'REVERSAL',
          amount: '-30.00',
          reason: 'Ошибка реквизитов',
          reversesId: 'po1',
        }),
      ]),
    );
    openSheet('APPROVED');
    const items = await screen.findAllByTestId('payout-item');
    expect(items).toHaveLength(2);
    expect(within(items[0]!).getByText(P.block.reversed)).toBeInTheDocument();
    expect(within(items[1]!).getByText('Ошибка реквизитов')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Отменить выплату от/ })).toBeNull();
  });

  it('форма: сумма больше остатка не отправляется; корректная — с requestKey и нормализованной суммой', async () => {
    const u = userEvent.setup();
    payoutsMock.mockResolvedValue(payouts([]));
    registerMock.mockResolvedValue({
      payout: payout(),
      statement: payouts([]),
      periodStatus: 'APPROVED',
      reused: false,
    });
    openSheet('APPROVED');
    await u.click(await screen.findByRole('button', { name: P.block.register }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByTestId('payout-remaining')).toHaveTextContent('60');
    await u.type(within(dialog).getByLabelText(new RegExp(P.form.amount)), '60,01');
    await u.type(within(dialog).getByLabelText(new RegExp(P.form.paidOn)), '2026-12-01');
    await u.type(within(dialog).getByLabelText(new RegExp(P.form.method)), 'Касса');
    await u.click(within(dialog).getByRole('button', { name: P.form.submit }));
    expect(within(dialog).getByText(errs.amountOverRemainder('60.00'))).toBeInTheDocument();
    expect(registerMock).not.toHaveBeenCalled();

    const amount = within(dialog).getByLabelText(new RegExp(P.form.amount));
    await u.clear(amount);
    await u.type(amount, '60');
    await u.click(within(dialog).getByRole('button', { name: P.form.submit }));
    await waitFor(() => expect(registerMock).toHaveBeenCalledTimes(1));
    const [sid, body] = registerMock.mock.calls[0] as [string, Record<string, string>];
    expect(sid).toBe('s1');
    expect(body).toMatchObject({ amount: '60', paidOn: '2026-12-01', method: 'Касса' });
    expect(body.reference).toBeUndefined();
    expect(body.requestKey).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('409 «период выплачен» и превышение остатка — понятные сообщения', async () => {
    const u = userEvent.setup();
    payoutsMock.mockResolvedValue(payouts([]));
    registerMock.mockRejectedValueOnce(
      new ApiError(409, 'PAYROLL_PAYOUT_NOT_ALLOWED', 'Период полностью выплачен'),
    );
    registerMock.mockRejectedValueOnce(
      new ApiError(
        409,
        'PAYROLL_PAYOUT_LIMIT_EXCEEDED',
        'Сумма выплат не может превышать «К выплате»: осталось 10.00',
      ),
    );
    openSheet('APPROVED');
    await u.click(await screen.findByRole('button', { name: P.block.register }));
    const dialog = await screen.findByRole('dialog');
    await u.type(within(dialog).getByLabelText(new RegExp(P.form.amount)), '50');
    await u.type(within(dialog).getByLabelText(new RegExp(P.form.paidOn)), '2026-12-01');
    await u.type(within(dialog).getByLabelText(new RegExp(P.form.method)), 'Касса');
    await u.click(within(dialog).getByRole('button', { name: P.form.submit }));
    expect(await within(dialog).findByTestId('payout-conflict-period_paid')).toHaveTextContent(
      P.conflict.periodPaidTitle,
    );
    await u.click(within(dialog).getByRole('button', { name: P.form.submit }));
    expect(await within(dialog).findByTestId('payout-conflict-limit')).toHaveTextContent(
      'осталось 10.00',
    );
    // Повтор той же формы — тот же ключ идемпотентности.
    const k1 = (registerMock.mock.calls[0] as [string, { requestKey: string }])[1].requestKey;
    const k2 = (registerMock.mock.calls[1] as [string, { requestKey: string }])[1].requestKey;
    expect(k1).toBe(k2);
  });

  it('отмена выплаты требует причину', async () => {
    const u = userEvent.setup();
    payoutsMock.mockResolvedValue(payouts([payout()]));
    reverseMock.mockResolvedValue({
      payout: payout({ id: 'po2', kind: 'REVERSAL' }),
      statement: payouts([]),
      periodStatus: 'APPROVED',
      reused: false,
    });
    openSheet('APPROVED');
    await u.click(await screen.findByRole('button', { name: /Отменить выплату от/ }));
    const dialog = await screen.findByRole('dialog');
    await u.click(within(dialog).getByRole('button', { name: P.block.reverseConfirm }));
    expect(within(dialog).getByText(P.block.reverseReasonRequired)).toBeInTheDocument();
    expect(reverseMock).not.toHaveBeenCalled();
    await u.type(within(dialog).getByLabelText(new RegExp(P.block.reverseReason)), 'Ошибка');
    await u.click(within(dialog).getByRole('button', { name: P.block.reverseConfirm }));
    await waitFor(() =>
      expect(reverseMock).toHaveBeenCalledWith('s1', 'po1', 'Ошибка', expect.any(String)),
    );
  });
});

describe('Вкладки «Выплаты» и «Отчёты», экспорт', () => {
  it('сводка статусов — payoutCounts периода с сервера; реестр со ссылкой на ведомость', async () => {
    periodMock.mockResolvedValue(period('APPROVED'));
    periodPayoutsMock.mockResolvedValue([
      {
        ...payout(),
        employeeId: 'e1',
        employeeName: 'Тестовый Сотрудник',
        personnelNumber: 'E-1',
        month: '2026-11',
      },
    ]);
    renderWithAuth('/payroll?tab=payouts&amonth=2026-11', {
      user: user(MANAGER),
      status: 'authenticated',
    });
    expect(await screen.findByTestId('payout-count-PAID')).toHaveTextContent('5');
    expect(screen.getByTestId('payout-count-TO_PAY')).toHaveTextContent('2');
    expect(screen.getByTestId('payout-count-TO_PAY')).toHaveTextContent('К выплате');
    expect(screen.getByTestId('payout-count-IN_PROGRESS')).toHaveTextContent('В обработке');
    expect(screen.getByTestId('payout-count-NOT_REQUIRED')).toHaveTextContent(
      'Выплата не требуется',
    );
    const link = await screen.findByRole('link', { name: /Открыть ведомость: Тестовый/ });
    expect(link.getAttribute('href')).toContain('statement=s1');
    expect(link.getAttribute('href')).toContain('tab=accruals');
    expect(periodPayoutsMock).toHaveBeenCalledWith('2026-11', { organizationId: 'org1' });
    // Отдельных запросов списка по статусам нет — используется агрегат периода.
    expect(statementsMock).not.toHaveBeenCalled();
  });

  it('payoutCounts = null (период не утверждён) — пояснение вместо сводки', async () => {
    periodMock.mockResolvedValue(period('DRAFT'));
    periodPayoutsMock.mockResolvedValue([]);
    renderWithAuth('/payroll?tab=payouts&amonth=2026-11', {
      user: user(MANAGER),
      status: 'authenticated',
    });
    expect(await screen.findByText(P.register.summaryNone)).toBeInTheDocument();
    expect(screen.queryByTestId('payout-count-PAID')).toBeNull();
  });

  it('экспорт из «Начислений» передаёт текущие фильтры URL', async () => {
    const u = userEvent.setup();
    periodMock.mockResolvedValue(period('APPROVED'));
    statementsMock.mockResolvedValue(emptyList());
    exportMock.mockResolvedValue({ blob: new Blob(['x']), fileName: 'f.xlsx' });
    renderWithAuth('/payroll?tab=accruals&amonth=2026-11&aq=Иван&abranch=b1&apt=FIXED&ast=OK', {
      user: user(MANAGER),
      status: 'authenticated',
    });
    await u.click(await screen.findByRole('button', { name: P.exportButtonFor }));
    await waitFor(() =>
      expect(exportMock).toHaveBeenCalledWith('2026-11', 'statements', {
        organizationId: 'org1',
        search: 'Иван',
        branchId: 'b1',
        departmentId: undefined,
        positionId: undefined,
        payType: 'FIXED',
        status: 'OK',
      }),
    );
  });

  it('без payroll.export кнопки экспорта нет, вкладка «Отчёты» скрыта', async () => {
    periodMock.mockResolvedValue(period('APPROVED'));
    statementsMock.mockResolvedValue(emptyList());
    renderWithAuth('/payroll?tab=accruals&amonth=2026-11', {
      user: user(['payroll.read']),
      status: 'authenticated',
    });
    await screen.findByRole('tab', { name: ru.pay.tabs.accruals });
    expect(screen.queryByRole('tab', { name: ru.pay.tabs.reports })).toBeNull();
    expect(screen.queryByRole('button', { name: P.exportButtonFor })).toBeNull();
  });

  it('«Отчёты» без payroll.read: предупреждение о скрытых суммах, реестр не выгружается', async () => {
    const u = userEvent.setup();
    exportMock.mockResolvedValue({ blob: new Blob(['x']), fileName: 'f.xlsx' });
    renderWithAuth('/payroll?tab=reports&amonth=2026-11&apos=pos1', {
      user: user(['payroll.export', 'payroll.calculate']),
      status: 'authenticated',
    });
    expect(await screen.findByTestId('amounts-omitted')).toHaveTextContent(
      P.reports.amountsOmitted,
    );
    expect(screen.getByTestId('export-filters')).toHaveTextContent(
      P.reports.filterLabels.positionId,
    );
    expect(
      screen.queryByRole('button', { name: `${P.reports.payouts}: ${P.reports.download}` }),
    ).toBeNull();
    await u.click(
      screen.getByRole('button', { name: `${P.reports.statements}: ${P.reports.download}` }),
    );
    await waitFor(() =>
      expect(exportMock).toHaveBeenCalledWith(
        '2026-11',
        'statements',
        expect.objectContaining({ organizationId: 'org1', positionId: 'pos1' }),
      ),
    );
  });
});
