import type { ChargeDetail } from '@izumrud/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from '@/shared/auth/auth-context';

const api = vi.hoisted(() => ({ charge: vi.fn() }));
vi.mock('@/shared/api/finance-api', () => ({
  newRequestKey: () => 'k',
  financeApi: { charge: (...a: unknown[]) => api.charge(...a) },
}));

import { ChargeDetailPage } from './ChargeDetailPage';

const charge = (over: Record<string, unknown> = {}, calc: Record<string, unknown> = {}) =>
  ({
    id: 'ch1',
    number: 'Н-1',
    status: 'UNPAID',
    period: '2026-12',
    child: { id: 'c1', fullName: 'Тестова Алина' },
    service: { id: 's1', category: 'VOUCHER' },
    tariff: { id: 't1', name: 'Ваучер' },
    branch: { id: 'b1', name: 'Филиал' },
    trialBookingId: null,
    periodClosed: false,
    amount: '6000.00',
    voucherFundingAmount: '18000.00',
    adjustments: '0.00',
    net: '6000.00',
    paid: '0.00',
    remaining: '6000.00',
    accrualDate: '2026-12-01',
    author: null,
    adjustmentsList: [
      {
        id: 'a1',
        number: 'К-1',
        kind: 'RECALC_PARTIAL_FIRST_MONTH',
        netBefore: '24000.00',
        netAfter: '6000.00',
        createdAt: '2026-12-10T00:00:00Z',
        author: null,
        priorPeriod: false,
        reason: 'Перерасчёт',
      },
    ],
    recalculations: [],
    tasks: [],
    allocations: [],
    condition: null,
    priceVersion: null,
    calculation: {
      mode: 'FULL',
      basePrice: '24000.00',
      surcharge: '0.00',
      from: '2026-12-01',
      to: '2026-12-31',
      weekdays: [],
      n: null,
      k: null,
      beforeDiscount: '24000.00',
      discountType: 'NONE',
      discountPercent: '0',
      discountAmount: '0.00',
      discountApplied: false,
      voucherFunding: '18000.00',
      total: '6000.00',
      notes: [],
      segments: [],
      ...calc,
    },
    ...over,
  }) as unknown as ChargeDetail;

function renderPage() {
  const value = { can: () => false } as unknown as AuthContextValue;
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <AuthContext value={value}>
        <MemoryRouter initialEntries={['/finance/charges/ch1']}>
          <Routes>
            <Route path="/finance/charges/:id" element={<ChargeDetailPage />} />
          </Routes>
        </MemoryRouter>
      </AuthContext>
    </QueryClientProvider>,
  );
}

beforeEach(() => api.charge.mockReset());

describe('Начисление: ваучер и неполный первый месяц (В1-а, Ф2)', () => {
  it('показывает «Доплата родителя» и «Ваучер» отдельно и вид перерасчёта «Неполный первый месяц»', async () => {
    api.charge.mockResolvedValue(charge());
    renderPage();
    const totals = await screen.findByTestId('charge-totals');
    expect(within(totals).getByText('Доплата родителя')).toBeInTheDocument();
    expect(within(totals).getByText('Ваучер')).toBeInTheDocument();
    expect(within(totals).getByText(/18\D000/)).toBeInTheDocument();
    expect(
      within(screen.getByTestId('charge-adjustments')).getByText(/Неполный первый месяц/),
    ).toBeInTheDocument();
  });

  it('без ваучерной части компонент «Ваучер» не показывается', async () => {
    api.charge.mockResolvedValue(charge({ voucherFundingAmount: '0.00' }));
    renderPage();
    const totals = await screen.findByTestId('charge-totals');
    expect(within(totals).queryByText('Ваучер')).toBeNull();
    expect(within(totals).queryByText('Доплата родителя')).toBeNull();
  });

  it('снимок partialFirst: момент перерасчёта, K/N, пропорциональная сумма и ожидаемый перерасчёт', async () => {
    api.charge.mockResolvedValue(
      charge(
        {},
        {
          partialFirst: {
            trigger: 'AFTER_FIRST_LESSON',
            from: '2026-12-15',
            k: 8,
            n: 16,
            proratedAmount: '12000.00',
            expectedRecalc: '-12000.00',
          },
        },
      ),
    );
    renderPage();
    const block = await screen.findByTestId('charge-partial-first');
    expect(block).toHaveTextContent('Неполный первый месяц');
    expect(block).toHaveTextContent('после первого проведённого занятия');
    expect(block).toHaveTextContent('8 / 16');
  });
});
