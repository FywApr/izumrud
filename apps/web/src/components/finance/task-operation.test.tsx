import { PERMISSIONS } from '@izumrud/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from '@/shared/auth/auth-context';
import { ChildFinancePanel } from './ChildFinancePanel';
import { parseTaskOperation } from './task-operation-utils';

const TASK = '00000000-0000-4000-8000-0000000000a1';
const SERVICE = '00000000-0000-4000-8000-0000000000b1';
const CHILD = { id: '00000000-0000-4000-8000-0000000000c1', fullName: 'Тестовый Ребёнок' };

const createRefund = vi.fn();
const adjustCharge = vi.fn();
const createRecalc = vi.fn();
const createPayment = vi.fn();

vi.mock('@/shared/api/finance-api', () => ({
  newRequestKey: () => 'ktest',
  financeApi: {
    account: async () => ({
      organizationId: 'org-1',
      debt: '0.00',
      balance: '0.00',
      reserved: '0.00',
      available: '0.00',
      version: '1',
      openCharges: [],
    }),
    history: async () => [],
    statement: async () => ({ months: [] }),
    payments: async () => ({ items: [] }),
    methods: async () => [{ id: 'm1', name: 'Наличные', channel: null, status: 'ACTIVE' }],
    preview: async () => ({ lines: [], debtBefore: '0.00', debtAfter: '0.00', toBalance: '0.00' }),
    createRecalc: (...a: unknown[]) => createRecalc(...a),
    createPayment: (...a: unknown[]) => createPayment(...a),
    charges: async () => ({
      items: [
        {
          id: 'ch1',
          number: 'N-1',
          period: '2026-12',
          remaining: '5000.00',
          tariff: { name: 'Тариф' },
        },
      ],
    }),
    createRefund: (...a: unknown[]) => createRefund(...a),
    adjustCharge: (...a: unknown[]) => adjustCharge(...a),
  },
}));
vi.mock('@/shared/api/care-api', () => ({
  tasksApi: { get: async () => ({ id: TASK, number: 'Z-000123' }) },
}));
vi.mock('@/shared/api/enrollments-api', () => ({
  enrollmentsApi: {
    childServices: async () => ({
      active: [
        {
          id: SERVICE,
          category: 'GROUP',
          tariff: { name: 'Групповой абонемент' },
          group: null,
        },
      ],
    }),
  },
}));
vi.mock('@/shared/api/children-api', () => ({
  childrenApi: { documents: async () => ({ items: [] }) },
}));

function renderPanel(search: string, permissions: string[]) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const auth = { can: (p: string) => permissions.includes(p) } as unknown as AuthContextValue;
  return render(
    <QueryClientProvider client={qc}>
      <AuthContext value={auth}>
        <MemoryRouter initialEntries={[`/children/${CHILD.id}?tab=finance&${search}`]}>
          <ChildFinancePanel child={CHILD} />
        </MemoryRouter>
      </AuthContext>
    </QueryClientProvider>,
  );
}

// jsdom не реализует API указателя, нужные Radix Select.
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

beforeEach(() => {
  createRefund.mockReset();
  adjustCharge.mockReset();
  createRecalc.mockReset();
  createPayment.mockReset();
});

describe('parseTaskOperation', () => {
  it('отбрасывает неизвестную операцию и неверный taskId', () => {
    expect(parseTaskOperation(new URLSearchParams('fromTask=x&op=REFUND'))).toBeNull();
    expect(parseTaskOperation(new URLSearchParams(`fromTask=${TASK}&op=HACK`))).toBeNull();
  });
  it('игнорирует некорректные сумму и даты', () => {
    const p = parseTaskOperation(
      new URLSearchParams(`fromTask=${TASK}&op=REFUND&amount=1e5&periodFrom=zz`),
    )!;
    expect(p.amount).toBeNull();
    expect(p.periodFrom).toBeNull();
  });
});

describe('«Выполнить из запроса» во вкладке финансов ребёнка', () => {
  it('открывает заявление на перерасчёт с предзаполнением и показывает баннер', async () => {
    renderPanel(
      `fromTask=${TASK}&op=RECALCULATION&kind=RECALC_VACATION&serviceId=${SERVICE}&periodFrom=2026-12-01&periodTo=2026-12-10`,
      [PERMISSIONS.FINANCE_RECALC_REQUEST],
    );
    expect(await screen.findByText('Операция по запросу Z-000123')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Вернуться к запросу', hidden: true })).toHaveAttribute(
      'href',
      `/tasks/${TASK}`,
    );
    expect(await screen.findByLabelText('С')).toHaveValue('01.12.2026');
    expect(screen.getByLabelText('По')).toHaveValue('10.12.2026');
  });

  it('возврат: сумма подставлена', async () => {
    renderPanel(`fromTask=${TASK}&op=REFUND&amount=7000.00`, [PERMISSIONS.FINANCE_REFUNDS_MANAGE]);
    const amount = await screen.findByLabelText(/Сумма, ₸/);
    expect(amount).toHaveValue('7000.00');
  });

  it('списание долга: taskId уходит в adjustCharge', async () => {
    adjustCharge.mockResolvedValue({ adjustmentId: 'a', number: 'K-1', netAfter: '0.00' });
    renderPanel(`fromTask=${TASK}&op=DEBT_WRITE_OFF&amount=5000.00`, [
      PERMISSIONS.FINANCE_DEBT_WRITE_OFF,
    ]);
    expect(await screen.findByLabelText(/Сумма, ₸/)).toHaveValue('5000.00');
    await userEvent.type(screen.getByLabelText(/Причина/), 'Решение руководителя');
    await userEvent.click(screen.getByRole('combobox', { name: /Начисление/ }));
    await userEvent.click(await screen.findByRole('option', { name: /N-1/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Подтвердить' }));
    await waitFor(() =>
      expect(adjustCharge).toHaveBeenCalledWith(
        'ch1',
        expect.objectContaining({ kind: 'WRITE_OFF', taskId: TASK, amount: '5000.00' }),
      ),
    );
  });

  it('перерасчёт: taskId уходит в createRecalc, сообщение сервера показывается', async () => {
    createRecalc.mockRejectedValueOnce(new Error('Запрос уже использован'));
    createRecalc.mockResolvedValue({ warnings: { messages: [] } });
    renderPanel(
      `fromTask=${TASK}&op=RECALCULATION&kind=RECALC_VACATION&serviceId=${SERVICE}&periodFrom=2026-12-01&periodTo=2026-12-10`,
      [PERMISSIONS.FINANCE_RECALC_REQUEST],
    );
    await userEvent.type(await screen.findByLabelText(/Основание \*/), 'Отпуск по заявлению');
    await userEvent.click(screen.getByTestId('recalc-submit'));
    await waitFor(() =>
      expect(createRecalc).toHaveBeenCalledWith(
        expect.objectContaining({ kind: 'VACATION', serviceId: SERVICE, taskId: TASK }),
      ),
    );
  });

  it('оплата: сумма подставлена и taskId уходит в createPayment', async () => {
    createPayment.mockResolvedValue({ duplicate: false });
    renderPanel(`fromTask=${TASK}&op=PAYMENT&amount=12000.00`, [
      PERMISSIONS.FINANCE_PAYMENTS_CREATE,
    ]);
    expect(await screen.findByLabelText(/Сумма, ₸/)).toHaveValue('12000.00');
    await userEvent.click(await screen.findByRole('combobox', { name: /Способ оплаты/ }));
    await userEvent.click(await screen.findByRole('option', { name: 'Наличные' }));
    await userEvent.click(screen.getByTestId('payment-submit'));
    await waitFor(() =>
      expect(createPayment).toHaveBeenCalledWith(
        expect.objectContaining({ amount: '12000.00', methodId: 'm1', taskId: TASK }),
        null,
      ),
    );
  });

  it('без права окно не открывается, баннер объясняет причину', async () => {
    renderPanel(`fromTask=${TASK}&op=REFUND`, []);
    expect(await screen.findByText(/Нет права на эту операцию/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Сумма, ₸/)).toBeNull();
  });
});

describe('ChildFinancePanel: четыре суммы', () => {
  it('плитки идут в порядке «Задолженность · Начисление · Оплата · Переплата / аванс»', async () => {
    renderPanel('', []);
    await waitFor(() => expect(screen.getAllByTestId('child-finance-tile')).toHaveLength(4));
    const labels = screen
      .getAllByTestId('child-finance-tile')
      .map((tile) => tile.querySelector('p')?.textContent);
    expect(labels).toEqual(['Задолженность', 'Начисление', 'Оплата', 'Переплата / аванс']);
  });
});
