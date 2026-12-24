import type { ChildDetail, ServiceListItem } from '@izumrud/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from '@/shared/auth/auth-context';
import { testUser } from '@/test/render';

const api = vi.hoisted(() => ({ childServices: vi.fn() }));
vi.mock('@/shared/api/enrollments-api', () => ({
  enrollmentsApi: { childServices: (...a: unknown[]) => api.childServices(...a) },
}));

import { ChildServicesTab } from './ChildServicesTab';

const base = {
  childId: 'c1',
  category: 'GROUP',
  tariff: { id: 't1', name: 'Групповой 2 раза' },
  branch: { id: 'b1', name: 'Центр' },
  saleType: 'FIRST_SALE',
  paymentType: 'REGULAR',
  saleResponsibleAdmin: null,
  openChangeRequestId: null,
  current: {
    slots: [],
    finalPrice: '24300.00',
    parentAmount: '24300.00',
    voucherFundingAmount: '0.00',
    discountType: 'NONE',
    validFrom: '2026-12-01',
  },
} as const;

const segment = (over: Record<string, unknown>) => ({
  version: 1,
  validTo: null,
  isCurrent: false,
  endedBy: null,
  endedByTransferId: null,
  startedByTransferId: null,
  serviceStartDate: '2026-12-01',
  ...over,
});

const active = {
  ...base,
  id: 'svc1',
  status: 'ACTIVE',
  group: { id: 'g2', name: 'Спортивная' },
  coach: { id: 'k2', fullName: 'Мария Тренер' },
  startDate: '2026-12-01',
  plannedEndDate: '2026-12-31',
  endedOn: null,
  endReason: null,
  segment: segment({
    conditionId: 'cond2',
    version: 2,
    validFrom: '2026-12-28',
    isCurrent: true,
    startedByTransferId: 'tr1',
  }),
} as unknown as ServiceListItem;

const closed = {
  ...base,
  id: 'svc1',
  status: 'ENDED',
  group: { id: 'g1', name: 'Начальная' },
  coach: { id: 'k1', fullName: 'Анна Тренер' },
  startDate: '2026-12-01',
  plannedEndDate: '2026-12-31',
  endedOn: '2026-12-27',
  endReason: null,
  segment: segment({
    conditionId: 'cond1',
    validFrom: '2026-12-01',
    validTo: '2026-12-27',
    endedBy: 'TRANSFER',
    endedByTransferId: 'tr1',
  }),
} as unknown as ServiceListItem;

function renderTab() {
  api.childServices.mockResolvedValue({
    active: [active],
    ended: [closed],
    expulsions: [],
    abilities: { enroll: false, expel: false },
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const value = {
    status: 'authenticated',
    user: { ...testUser, permissions: ['services.read'] },
    can: (p: string) => p === 'services.read',
  } as unknown as AuthContextValue;
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthContext value={value}>
        <MemoryRouter>
          <ChildServicesTab child={{ id: 'c1' } as ChildDetail} />
        </MemoryRouter>
      </AuthContext>
    </QueryClientProvider>,
  );
}

describe('Услуга с переводом: сегменты (ПР2)', () => {
  it('действующая строка — «с даты перевода»; закрытый сегмент — в «Завершённых» с прежней группой и пометкой', async () => {
    renderTab();
    const cards = await screen.findAllByTestId('service-card');
    expect(cards).toHaveLength(2);
    const [current, ended] = cards;
    expect(current).toHaveTextContent('Спортивная');
    expect(current).toHaveTextContent('с 28.12.2026');
    expect(current).not.toHaveTextContent('с 01.12.2026');
    expect(ended).toHaveTextContent('Начальная');
    expect(ended).toHaveTextContent('Анна Тренер');
    expect(ended).toHaveTextContent('с 01.12.2026 до 27.12.2026');
    expect(within(ended!).getByTestId('segment-transferred')).toHaveTextContent(
      'переведён в Спортивная',
    );
  });

  it('две строки одной услуги не конфликтуют по ключу (нет предупреждений React)', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    renderTab();
    await screen.findAllByTestId('service-card');
    expect(spy.mock.calls.filter((c) => String(c[0]).includes('same key'))).toHaveLength(0);
    spy.mockRestore();
  });
});
