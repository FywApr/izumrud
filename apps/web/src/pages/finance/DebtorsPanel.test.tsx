import { PERMISSIONS, type DebtorRow } from '@izumrud/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from '@/shared/auth/auth-context';
import { DebtorsPanel } from './DebtorsPanel';

const debtorsMock = vi.fn();

vi.mock('@/components/finance/AddPaymentDialog', () => ({
  AddPaymentDialog: (p: {
    open: boolean;
    child?: { id: string; fullName: string } | null;
    presetAmount?: string;
  }) =>
    p.open ? (
      <div role="dialog" aria-label="Ручная оплата">
        {p.child?.fullName}|{p.presetAmount}
      </div>
    ) : null,
}));
vi.mock('@/shared/api/finance-api', () => ({
  newRequestKey: () => 'k',
  financeApi: {
    debtors: (...a: unknown[]) => debtorsMock(...a),
    debtorSummary: () =>
      Promise.resolve({ total: 1, newCount: 1, chronic: 0, amount: '9000.00', dynamics: [] }),
  },
}));

const row: DebtorRow = {
  child: { id: 'c1', fullName: 'Тестовый Ребёнок', code: 'C1', status: 'ACTIVE' },
  parent: null,
  branch: null,
  groups: [],
  debt: '9000.00',
  daysOverdue: 3,
  oldestChargeDate: '2026-12-01',
  lastChargeDate: '2026-12-01',
  responsible: null,
  lastContact: null,
  promisedPaymentOn: null,
  promiseOverdue: false,
  badge: { kind: 'NEW', months: 0 },
};

function renderPanel(permissions: string[]) {
  const auth = { can: (p: string) => permissions.includes(p) } as unknown as AuthContextValue;
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <AuthContext value={auth}>
        <MemoryRouter>
          <DebtorsPanel />
        </MemoryRouter>
      </AuthContext>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  debtorsMock.mockReset();
  debtorsMock.mockResolvedValue({
    items: [row],
    total: 1,
    page: 1,
    pageSize: 25,
    totalDebt: '9000.00',
  });
});

describe('DebtorsPanel: принять оплату', () => {
  it('открывает форму оплаты с ребёнком и суммой долга', async () => {
    renderPanel([PERMISSIONS.FINANCE_PAYMENTS_CREATE]);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Принять оплату: Тестовый Ребёнок' }),
    );
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Тестовый Ребёнок|9000.00')).toBeInTheDocument();
  });

  it('скрывает кнопку без права на ручные оплаты', async () => {
    renderPanel([]);
    await screen.findByText('Тестовый Ребёнок');
    expect(screen.queryByRole('button', { name: /Принять оплату/ })).toBeNull();
  });
});
