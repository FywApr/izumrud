import type {
  CurrentUser,
  PayrollPeriodStatus,
  PayrollStatementDetail,
  PayrollStatementLineView,
} from '@izumrud/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/shared/api/errors';
import { formatMoney } from '@/shared/lib/format';
import { renderWithAuth, testUser } from '@/test/render';
import { classifyConflict, currentLineValue, groupLines, periodActions } from './accruals-utils';

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const periodMock = vi.fn();
const runMock = vi.fn();
const statementsMock = vi.fn();
const statementMock = vi.fn();
const correctionMock = vi.fn();
const commentMock = vi.fn();

vi.mock('@/shared/api/payroll-calc-api', () => ({
  payrollCalcApi: {
    period: (...a: unknown[]) => periodMock(...a),
    run: (...a: unknown[]) => runMock(...a),
    statements: (...a: unknown[]) => statementsMock(...a),
    statement: (...a: unknown[]) => statementMock(...a),
    createCorrection: (...a: unknown[]) => correctionMock(...a),
    addComment: (...a: unknown[]) => commentMock(...a),
    submit: vi.fn(),
    approve: vi.fn(),
    returnToDraft: vi.fn(),
    createOneOff: vi.fn(),
    cancelOneOff: vi.fn(),
  },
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

const user = (permissions: string[]): CurrentUser => ({
  ...testUser,
  permissions: permissions as CurrentUser['permissions'],
});
const ALL_PERMS = [
  'payroll.read',
  'payroll.calculate',
  'payroll.approve',
  'payroll.corrections.manage',
];

const period = (status: PayrollPeriodStatus, over: Record<string, unknown> = {}) => ({
  id: 'p1',
  organizationId: 'org1',
  month: '2026-12',
  status,
  currentRunId: 'r1',
  currentRun: {
    id: 'r1',
    month: '2026-12',
    status: 'DONE',
    cutoffAt: '2026-12-13T10:00:00.000Z',
    startedAt: '2026-12-13T10:00:00.000Z',
    finishedAt: '2026-12-13T10:00:01.000Z',
    startedById: 'u1',
    inputDigest: null,
    statementsCount: 1,
    unresolvedCount: 0,
    warnings: [],
    reused: false,
  },
  submittedAt: null,
  approvedAt: null,
  approvedById: null,
  paidAt: null,
  statementsCount: 1,
  unresolvedCount: 0,
  canSubmit: true,
  totals: { accrued: '100.00', taxes: '10.00', net: '90.00' },
  history: [],
  ...over,
});

const listItem = (payType: 'FIXED' | 'PERCENT_OF_PAYMENTS' | 'PIECE_KPI') => ({
  id: 's1',
  employeeId: 'e1',
  employeeName: 'Тестовый Сотрудник',
  personnelNumber: 'E-1',
  positionName: 'Должность',
  departmentName: null,
  branchId: 'b1',
  branchName: 'Филиал',
  payType,
  unresolvedCount: 0,
  hasComment: false,
  accrued: '100.00',
  taxes: '10.00',
  net: '999.00',
  expectedIfAllPaid: '500.00',
  actualBasis: '300.00',
  difference: '200.00',
  payoutStatus: null as null | 'TO_PAY' | 'PAID',
  paid: null as string | null,
  remaining: null as string | null,
});

const line = (over: Partial<PayrollStatementLineView>): PayrollStatementLineView => ({
  id: 'l1',
  lineKey: 'SALARY',
  block: 'SALARY',
  label: 'Оклад',
  amount: '100.00',
  quantity: null,
  ratePercent: null,
  status: 'OK',
  note: null,
  basis: {},
  basisItems: [],
  ...over,
});

const detail = (
  payType: PayrollStatementDetail['payType'],
  lines: PayrollStatementLineView[],
  over: Partial<PayrollStatementDetail> = {},
): PayrollStatementDetail => ({
  id: 's1',
  runId: 'r1',
  periodStatus: 'DRAFT',
  isCurrent: true,
  month: '2026-12',
  employeeId: 'e1',
  employeeName: 'Тестовый Сотрудник',
  personnelNumber: 'E-1',
  positionName: 'Должность',
  departmentName: null,
  payType,
  accrued: '100.00',
  taxes: '10.00',
  net: '999.00',
  expectedIfAllPaid: '500.00',
  actualBasis: '300.00',
  difference: '200.00',
  unresolvedCount: 0,
  payoutStatus: null,
  paid: null,
  remaining: null,
  lines,
  snapshot: {},
  corrections: [],
  oneOffItems: [],
  comments: [],
  notes: [],
  ...over,
});

function setup(
  status: PayrollPeriodStatus,
  payType: 'FIXED' | 'PERCENT_OF_PAYMENTS' | 'PIECE_KPI' = 'FIXED',
  perms = ALL_PERMS,
  periodOver: Record<string, unknown> = {},
  itemOver: Record<string, unknown> = {},
) {
  periodMock.mockResolvedValue(period(status, periodOver));
  statementsMock.mockResolvedValue({
    items: [{ ...listItem(payType), ...itemOver }],
    meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
    periodStatus: status,
    totals: null,
  });
  return renderWithAuth('/payroll?tab=accruals', { user: user(perms), status: 'authenticated' });
}

async function openStatement() {
  await userEvent.click(await screen.findByRole('button', { name: /Открыть ведомость: Тестовый/ }));
  return screen.findByTestId('statement-sheet');
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('Начисления: действия периода по статусу и правам', () => {
  it('черновик: расчёт и передача, без утверждения', async () => {
    setup('DRAFT');
    expect(await screen.findByRole('button', { name: 'Рассчитать' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Передать на согласование' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Утвердить' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Вернуть на доработку' })).toBeNull();
    expect(screen.getByText('Черновик')).toBeInTheDocument();
  });

  it('на утверждении: утвердить и вернуть, без расчёта', async () => {
    setup('ON_APPROVAL');
    expect(await screen.findByRole('button', { name: 'Утвердить' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Вернуть на доработку' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Рассчитать' })).toBeNull();
  });

  it('утверждён: действий нет', async () => {
    setup('APPROVED');
    await screen.findByText('Утверждён');
    for (const name of [
      'Рассчитать',
      'Передать на согласование',
      'Утвердить',
      'Вернуть на доработку',
    ])
      expect(screen.queryByRole('button', { name })).toBeNull();
  });

  it('без права payroll.calculate кнопки расчёта нет', async () => {
    setup('DRAFT', 'FIXED', ['payroll.read']);
    await screen.findByText('Черновик');
    expect(screen.queryByRole('button', { name: 'Рассчитать' })).toBeNull();
  });

  it('передача отключена при нерешённых строках (canSubmit=false)', async () => {
    setup('DRAFT', 'FIXED', ALL_PERMS, { canSubmit: false, unresolvedCount: 2 });
    expect(await screen.findByRole('button', { name: 'Передать на согласование' })).toBeDisabled();
  });

  it('возврат требует причину', async () => {
    setup('ON_APPROVAL');
    await userEvent.click(await screen.findByRole('button', { name: 'Вернуть на доработку' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Вернуть' }));
    expect(await within(dialog).findByText('Укажите причину возврата')).toBeInTheDocument();
  });

  it('чистые функции: права и статусы', () => {
    const rights = { canRead: true, canCalculate: true, canApprove: false, canCorrect: false };
    expect(periodActions('DRAFT', rights).run).toBe(true);
    expect(periodActions('ON_APPROVAL', rights).approve).toBe(false);
    expect(periodActions('PAID', { ...rights, canApprove: true }).returnToDraft).toBe(false);
  });
});

describe('Начисления: ошибки 409 при расчёте', () => {
  it('одновременный запуск', async () => {
    runMock.mockRejectedValue(
      new ApiError(
        409,
        'PAYROLL_RUN_IN_PROGRESS',
        'Расчёт этого периода уже выполняется, повторите позже',
      ),
    );
    setup('DRAFT');
    await userEvent.click(await screen.findByRole('button', { name: 'Рассчитать' }));
    const alert = await screen.findByTestId('conflict-concurrent');
    expect(alert).toHaveTextContent('Расчёт уже выполняется');
  });

  it('перезапустите расчёт: отдельное сообщение и кнопка', async () => {
    runMock.mockRejectedValue(
      new ApiError(
        409,
        'PAYROLL_RUN_STALE',
        'Исходные данные изменены после расчёта: перезапустите расчёт',
      ),
    );
    setup('DRAFT');
    await userEvent.click(await screen.findByRole('button', { name: 'Рассчитать' }));
    const alert = await screen.findByTestId('conflict-restart');
    expect(alert).toHaveTextContent('Требуется перезапуск расчёта');
    expect(within(alert).getByRole('button', { name: 'Перезапустить расчёт' })).toBeInTheDocument();
  });

  it('классификация 409', () => {
    expect(
      classifyConflict(
        new ApiError(409, 'PAYROLL_RUN_IN_PROGRESS', 'Период обрабатывается другим запросом'),
      ),
    ).toBe('CONCURRENT');
    expect(classifyConflict(new ApiError(409, 'CONFLICT', 'Что-то ещё'))).toBe('OTHER');
    // Классификация — по коду, а не по тексту сообщения.
    expect(
      classifyConflict(
        new ApiError(409, 'CONFLICT', 'Исходные данные изменены: перезапустите расчёт'),
      ),
    ).toBe('OTHER');
    expect(classifyConflict(new ApiError(409, 'PAYROLL_UNRESOLVED_LINES', 'x'))).toBe('OTHER');
    expect(classifyConflict(new ApiError(500, 'INTERNAL_ERROR', 'x'))).toBeNull();
  });

  it('запуск передаёт requestKey', async () => {
    runMock.mockResolvedValue({ ...period('DRAFT').currentRun, reused: false });
    setup('DRAFT');
    await userEvent.click(await screen.findByRole('button', { name: 'Рассчитать' }));
    await waitFor(() => expect(runMock).toHaveBeenCalled());
    const [org, month, key] = runMock.mock.calls[0] as [string, string, string];
    expect(org).toBe('org1');
    expect(month).toMatch(/^\d{4}-\d{2}$/);
    expect(key.length).toBeGreaterThan(8);
  });
});

describe('Начисления: таблица ведомостей', () => {
  it('суммы показываются как пришли с сервера, без расчёта на клиенте', async () => {
    setup('DRAFT', 'PERCENT_OF_PAYMENTS');
    const row = (
      await screen.findByRole('button', { name: /Открыть ведомость: Тестовый/ })
    ).closest('tr')!;
    // 100 - 10 = 90, но сервер вернул 999: клиент ничего не пересчитывает.
    expect(row.textContent).toContain(formatMoney('999.00'));
    expect(row.textContent).not.toContain(formatMoney('90.00'));
  });

  it('FIXED: колонки долгов в строке не заполняются', async () => {
    setup('DRAFT', 'FIXED');
    const row = (
      await screen.findByRole('button', { name: /Открыть ведомость: Тестовый/ })
    ).closest('tr')!;
    expect(row.textContent).not.toContain(formatMoney('200.00'));
    expect(row.textContent).not.toContain(formatMoney('500.00'));
  });

  it('статус выплаты: «—» до утверждения, бейдж — когда сервер вернул статус', async () => {
    setup('DRAFT', 'FIXED');
    const row = (
      await screen.findByRole('button', { name: /Открыть ведомость: Тестовый/ })
    ).closest('tr')!;
    expect(row).toHaveTextContent('Статус выплаты появится после утверждения периода');
  });

  it('статус выплаты из ответа сервера', async () => {
    setup('APPROVED', 'FIXED', ALL_PERMS, {}, { payoutStatus: 'TO_PAY' });
    const row = (
      await screen.findByRole('button', { name: /Открыть ведомость: Тестовый/ })
    ).closest('tr')!;
    expect(within(row).getByText('К выплате')).toBeInTheDocument();
  });

  it('тренер: показывает разницу по долгам', async () => {
    setup('DRAFT', 'PERCENT_OF_PAYMENTS');
    const row = (
      await screen.findByRole('button', { name: /Открыть ведомость: Тестовый/ })
    ).closest('tr')!;
    expect(row.textContent).toContain(formatMoney('200.00'));
  });

  it('ТЗ 2.3.16: группы, долг учеников и разбивка по видам занятий — значения сервера', async () => {
    setup(
      'DRAFT',
      'PERCENT_OF_PAYMENTS',
      ALL_PERMS,
      {},
      {
        groups: [
          { id: 'g1', name: 'Группа А' },
          { id: 'g2', name: 'Группа Б' },
        ],
        studentDebt: '777.00',
        byLessonKind: [
          { kind: 'MAIN_GROUPS', amount: '123.00' },
          { kind: 'INDIVIDUAL', amount: null },
        ],
        kpi: null,
      },
    );
    const row = (
      await screen.findByRole('button', { name: /Открыть ведомость: Тестовый/ })
    ).closest('tr')!;
    expect(row).toHaveTextContent('Группа А, Группа Б');
    expect(row.textContent).toContain(formatMoney('777.00'));
    expect(row).toHaveTextContent('Основные группы');
    expect(row.textContent).toContain(formatMoney('123.00'));
    expect(row).toHaveTextContent('Индивидуальные занятия');
    expect(screen.getByRole('columnheader', { name: 'Долг учеников' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'KPI' })).toBeInTheDocument();
  });

  it('PIECE_KPI: показатели план/факт и премия; null без прав — «—»', async () => {
    setup(
      'DRAFT',
      'PIECE_KPI',
      ALL_PERMS,
      {},
      {
        groups: null,
        studentDebt: null,
        byLessonKind: null,
        kpi: [
          { kind: 'RETENTION', plan: '90.0000', fact: '85.5000', status: 'OK', amount: '5000.00' },
          { kind: 'TASKS', plan: '10.0000', fact: null, status: 'NO_DATA', amount: null },
        ],
      },
    );
    const row = (
      await screen.findByRole('button', { name: /Открыть ведомость: Тестовый/ })
    ).closest('tr')!;
    expect(row).toHaveTextContent('Удержание');
    expect(row).toHaveTextContent('план 90 / факт 85.5');
    expect(row.textContent).toContain(formatMoney('5000.00'));
    expect(row).toHaveTextContent('план 10 / факт —');
    expect(within(row).getByText('Нет данных')).toBeInTheDocument();
  });

  it('фильтр FIXED скрывает колонки долга, видов занятий и KPI', async () => {
    periodMock.mockResolvedValue(period('DRAFT'));
    statementsMock.mockResolvedValue({
      items: [
        { ...listItem('FIXED'), groups: null, studentDebt: '1.00', byLessonKind: null, kpi: null },
      ],
      meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
      periodStatus: 'DRAFT',
      totals: null,
    });
    renderWithAuth('/payroll?tab=accruals&apt=FIXED', {
      user: user(ALL_PERMS),
      status: 'authenticated',
    });
    await screen.findByRole('button', { name: /Открыть ведомость: Тестовый/ });
    expect(screen.queryByRole('columnheader', { name: 'Долг учеников' })).toBeNull();
    expect(screen.queryByRole('columnheader', { name: 'По видам занятий' })).toBeNull();
    expect(screen.queryByRole('columnheader', { name: 'KPI' })).toBeNull();
    expect(screen.getByRole('columnheader', { name: 'Группы' })).toBeInTheDocument();
  });
});

describe('Начисления: боковая панель', () => {
  it('FIXED скрывает блок долгов и занятий', async () => {
    setup('DRAFT', 'FIXED');
    statementMock.mockResolvedValue(detail('FIXED', [line({})]));
    const sheet = await openStatement();
    await within(sheet).findByText('Итого начислено');
    expect(within(sheet).queryByTestId('debts-summary')).toBeNull();
    expect(within(sheet).queryByText('Основные группы')).toBeNull();
    // итог не пересчитывается на клиенте
    expect(within(sheet).getByTestId('statement-totals').textContent).toContain(
      formatMoney('999.00'),
    );
  });

  it('тренер: показывает долги и замены с бейджем «Правило не утверждено»', async () => {
    setup('DRAFT', 'PERCENT_OF_PAYMENTS');
    statementMock.mockResolvedValue(
      detail('PERCENT_OF_PAYMENTS', [
        line({ id: 'a', lineKey: 'MAIN', block: 'MAIN_GROUPS', label: 'Основные группы: Груп-1' }),
        line({
          id: 'b',
          lineKey: 'SUBST:EARNED:1',
          block: 'SUBSTITUTION_EARNED',
          label: 'Замена',
          amount: '0.00',
          status: 'RULE_NOT_APPROVED',
        }),
        line({
          id: 'c',
          lineKey: 'RATE',
          block: 'INDIVIDUAL',
          label: 'Индивидуальные',
          amount: null,
          status: 'RATE_MISSING',
        }),
      ]),
    );
    const sheet = await openStatement();
    expect(await within(sheet).findByTestId('debts-summary')).toBeInTheDocument();
    expect(within(sheet).getByText('Правило не утверждено')).toBeInTheDocument();
    expect(within(sheet).getByText('Ставка не задана')).toBeInTheDocument();
    expect(within(sheet).getByText('сумма не определена')).toBeInTheDocument();
  });

  it('KPI: план/факт/вес/фонд и бейджи методики и данных', async () => {
    setup('DRAFT', 'PIECE_KPI');
    const kpi = (id: string, status: PayrollStatementLineView['status']) =>
      line({
        id,
        lineKey: `KPI:${id}`,
        block: 'KPI_BONUS',
        label: `Премия KPI: ${id}`,
        amount: '0.00',
        status,
        basis: { plan: '10.0000', fact: '7.0000', weightPercent: '40.00', fund: '1000.00' },
      });
    statementMock.mockResolvedValue(
      detail('PIECE_KPI', [kpi('RETENTION', 'METHOD_NOT_APPROVED'), kpi('TASKS', 'NO_DATA')]),
    );
    const sheet = await openStatement();
    expect(await within(sheet).findByText('Показатель пока не рассчитывается')).toBeInTheDocument();
    expect(within(sheet).getByText('Нет данных')).toBeInTheDocument();
    expect(within(sheet).getAllByTestId('kpi-details')).toHaveLength(2);
    expect(within(sheet).queryByTestId('debts-summary')).not.toBeNull();
  });

  it('замена: количество занятий, а не сумма', async () => {
    setup('DRAFT', 'PERCENT_OF_PAYMENTS');
    statementMock.mockResolvedValue(
      detail('PERCENT_OF_PAYMENTS', [
        line({
          id: 's',
          lineKey: 'SUBST:EARNED:1',
          block: 'SUBSTITUTION_EARNED',
          label: 'Замена',
          amount: '0.00',
          quantity: '1.00',
          status: 'RULE_NOT_APPROVED',
        }),
      ]),
    );
    const sheet = await openStatement();
    expect(await within(sheet).findByText(/Занятий: 1$/)).toBeInTheDocument();
  });

  it('возврат периода: ошибка сервера показывается в диалоге', async () => {
    const { payrollCalcApi } = await import('@/shared/api/payroll-calc-api');
    vi.mocked(payrollCalcApi.returnToDraft).mockRejectedValue(
      new ApiError(
        409,
        'PAYROLL_RUN_IN_PROGRESS',
        'Период обрабатывается другим запросом, повторите позже',
      ),
    );
    setup('ON_APPROVAL');
    await userEvent.click(await screen.findByRole('button', { name: 'Вернуть на доработку' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByRole('textbox'), 'Нужна проверка');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Вернуть' }));
    expect(await within(dialog).findByTestId('conflict-concurrent')).toBeInTheDocument();
  });

  it('основание строки раскрывается списком', async () => {
    setup('DRAFT', 'PERCENT_OF_PAYMENTS');
    statementMock.mockResolvedValue(
      detail('PERCENT_OF_PAYMENTS', [
        line({
          block: 'MAIN_GROUPS',
          lineKey: 'MAIN',
          label: 'Основные группы',
          basis: { attributed: '300.00', items: 1 },
          basisItems: [
            {
              id: 'bi1',
              allocationId: 'a1',
              substitutionId: null,
              chargeId: 'c1',
              childId: 'ch1',
              childName: 'Ребёнок Тестовый',
              chargePeriod: '2026-12',
              attributedAmount: '300.00',
              ratePercent: '10.0000',
              earnedTotal: '30.00',
              priorIncluded: '0.00',
              earnedAmount: '30.00',
              deferredAmount: '0.00',
            },
          ],
        }),
      ]),
    );
    const sheet = await openStatement();
    await userEvent.click(await within(sheet).findByRole('button', { name: /Основание строки/ }));
    expect(
      within(await screen.findByTestId('basis')).getByText('Ребёнок Тестовый'),
    ).toBeInTheDocument();
  });

  it('корректировка требует основание и не отправляется без него', async () => {
    setup('DRAFT', 'FIXED');
    statementMock.mockResolvedValue(detail('FIXED', [line({})]));
    correctionMock.mockResolvedValue({});
    const sheet = await openStatement();
    const form = await within(sheet).findByRole('form', { name: 'Новая корректировка' });
    await userEvent.click(within(form).getByRole('combobox', { name: /Строка/ }));
    await userEvent.click(await screen.findByRole('option', { name: 'Оклад' }));
    await userEvent.type(within(form).getByRole('textbox', { name: /Новое значение/ }), '150.50');
    await userEvent.click(within(form).getByRole('button', { name: 'Применить корректировку' }));
    expect(await within(form).findByText('Укажите основание корректировки')).toBeInTheDocument();
    expect(correctionMock).not.toHaveBeenCalled();
    await userEvent.type(within(form).getByRole('textbox', { name: /Основание/ }), 'Ошибка ввода');
    await userEvent.click(within(form).getByRole('button', { name: 'Применить корректировку' }));
    await waitFor(() => expect(correctionMock).toHaveBeenCalledTimes(1));
    const [id, body] = correctionMock.mock.calls[0] as [string, Record<string, string>];
    expect(id).toBe('s1');
    expect(body).toMatchObject({ lineKey: 'SALARY', newAmount: '150.50', reason: 'Ошибка ввода' });
    expect(typeof body.requestKey).toBe('string');
  });

  it('без права корректировок формы нет; комментарий — по праву утверждения', async () => {
    setup('DRAFT', 'FIXED', ['payroll.read']);
    statementMock.mockResolvedValue(detail('FIXED', [line({})]));
    const sheet = await openStatement();
    await within(sheet).findByText('Итого начислено');
    expect(within(sheet).queryByRole('form', { name: 'Новая корректировка' })).toBeNull();
    expect(within(sheet).queryByRole('button', { name: 'Добавить комментарий' })).toBeNull();
  });

  it('комментарий: пустой текст не отправляется', async () => {
    setup('DRAFT', 'FIXED');
    statementMock.mockResolvedValue(detail('FIXED', [line({})]));
    const sheet = await openStatement();
    await userEvent.click(
      await within(sheet).findByRole('button', { name: 'Добавить комментарий' }),
    );
    expect(await within(sheet).findByText('Введите текст комментария')).toBeInTheDocument();
    expect(commentMock).not.toHaveBeenCalled();
  });

  it('история корректировок «было → стало»', () => {
    const d = detail('FIXED', [line({})], {
      corrections: [
        {
          id: 'c1',
          statementId: 's1',
          lineKey: 'SALARY',
          sourceMonth: '2026-12',
          targetMonth: '2026-12',
          field: 'amount',
          oldValue: '100.00',
          newValue: '120.00',
          delta: '20.00',
          reason: 'x',
          authorId: 'u',
          authorName: 'A',
          createdAt: '2026-12-13T10:00:00.000Z',
        },
      ],
    });
    expect(currentLineValue(d, d.lines[0]!)).toBe('120.00');
    expect(groupLines(d.lines, 'FIXED').map((g) => g.block)).toEqual(['SALARY']);
  });
});

describe('Начисления: доступ и отсутствие денежной арифметики', () => {
  it('пользователь только с payroll.read открывает раздел сразу на «Начислениях»', async () => {
    periodMock.mockResolvedValue(period('DRAFT'));
    statementsMock.mockResolvedValue({
      items: [],
      meta: { page: 1, pageSize: 20, total: 0, totalPages: 0 },
      periodStatus: 'DRAFT',
      totals: null,
    });
    renderWithAuth('/payroll', { user: user(['payroll.read']), status: 'authenticated' });
    expect(await screen.findByText('Черновик')).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Шаблоны мотивации' })).toBeNull();
  });

  it('в коде вкладки нет преобразования денег в число', () => {
    const sources = import.meta.glob(['./*.ts', './*.tsx', '!./*.test.tsx'], {
      query: '?raw',
      import: 'default',
      eager: true,
    });
    for (const [file, src] of Object.entries(sources)) {
      // Number() допустим только для номера страницы из URL.
      expect(src, file).not.toMatch(
        /parseFloat|toFixed|Number\((?!params\.get\('ap(?:age|size)'\))/,
      );
    }
    expect(Object.keys(sources).length).toBeGreaterThan(5);
  });
});

describe('Начисления: разделение обязанностей и проекции', () => {
  it('403 PAYROLL_SELF_APPROVAL_FORBIDDEN при утверждении — понятное сообщение', async () => {
    const { payrollCalcApi } = await import('@/shared/api/payroll-calc-api');
    vi.mocked(payrollCalcApi.approve).mockRejectedValue(
      new ApiError(403, 'PAYROLL_SELF_APPROVAL_FORBIDDEN', 'Forbidden'),
    );
    setup('ON_APPROVAL');
    await userEvent.click(await screen.findByRole('button', { name: 'Утвердить' }));
    const dialog = await screen.findByRole('alertdialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Утвердить' }));
    const alert = await screen.findByTestId('self-approval-forbidden');
    expect(alert).toHaveTextContent(
      'Утвердить период должен другой сотрудник — вы отправили его на согласование',
    );
  });

  it('403 PAYROLL_SELF_ACTION_FORBIDDEN при корректировке — «Нельзя проводить операции по своей ведомости»', async () => {
    correctionMock.mockRejectedValue(
      new ApiError(403, 'PAYROLL_SELF_ACTION_FORBIDDEN', 'Forbidden'),
    );
    setup('DRAFT', 'FIXED');
    statementMock.mockResolvedValue(detail('FIXED', [line({})]));
    const sheet = await openStatement();
    const form = within(await within(sheet).findByRole('form', { name: 'Новая корректировка' }));
    await userEvent.click(form.getByRole('combobox', { name: /Строка/ }));
    await userEvent.click(await screen.findByRole('option', { name: 'Оклад' }));
    await userEvent.type(form.getByRole('textbox', { name: /Новое значение/ }), '150');
    await userEvent.type(form.getByRole('textbox', { name: /Основание/ }), 'Проверка');
    await userEvent.click(form.getByRole('button', { name: 'Применить корректировку' }));
    expect(await within(sheet).findByTestId('self-action-forbidden')).toHaveTextContent(
      'Нельзя проводить операции по своей ведомости',
    );
  });

  it('проекция OWN скрывает корректировки, разовые записи и примечания', async () => {
    setup('DRAFT', 'FIXED');
    statementMock.mockResolvedValue(
      detail('FIXED', [line({})], { projection: 'OWN', notes: ['Внутреннее примечание'] }),
    );
    const sheet = await openStatement();
    await within(sheet).findByText('Итого начислено');
    expect(within(sheet).queryByText('Корректировки')).toBeNull();
    expect(within(sheet).queryByText('Разовые доплаты и удержания')).toBeNull();
    expect(within(sheet).queryByText('Внутреннее примечание')).toBeNull();
  });

  it('CORRECTION_STALE: «было → стало» только при наличии params', async () => {
    const stale = (params?: Record<string, string>) => ({
      code: 'CORRECTION_STALE',
      severity: 'BLOCKING' as const,
      message: 'Строка «SALARY» изменилась после корректировки: отмените корректировку встречной',
      ...(params ? { params } : {}),
    });
    periodMock.mockResolvedValue(
      period('DRAFT', {
        currentRun: {
          ...period('DRAFT').currentRun,
          warnings: [
            stale({ lineKey: 'SALARY', oldValue: '100.00', newValue: '120.00' }),
            stale({ lineKey: 'SALARY' }),
          ],
        },
      }),
    );
    statementsMock.mockResolvedValue({
      items: [],
      meta: { page: 1, pageSize: 20, total: 0, totalPages: 0 },
      periodStatus: 'DRAFT',
      totals: null,
    });
    renderWithAuth('/payroll?tab=accruals', { user: user(ALL_PERMS), status: 'authenticated' });
    const blockers = await screen.findByTestId('blockers');
    const values = within(blockers).getAllByTestId('stale-values');
    expect(values).toHaveLength(1);
    expect(values[0]!.textContent?.replace(/\s+/g, ' ')).toContain(
      `было ${formatMoney('100.00')}, сейчас ${formatMoney('120.00')}`.replace(/\s+/g, ' '),
    );
  });
});
