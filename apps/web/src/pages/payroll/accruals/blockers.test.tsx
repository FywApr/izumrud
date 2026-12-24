import type { AuthContextValue } from '@/shared/auth/auth-context';
import type { PayrollPeriodView } from '@izumrud/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { AuthContext } from '@/shared/auth/auth-context';
import { Blockers } from './Blockers';

vi.mock('@/shared/api/enrollments-api', () => ({
  catalogApi: {
    coaches: vi.fn().mockResolvedValue(
      Array.from({ length: 8 }, (_, i) => ({
        id: `coach-${i}`,
        fullName: `Тренер Тестовый ${i}`,
      })),
    ),
  },
}));
vi.mock('@/shared/api/payroll-calc-api', () => ({
  payrollCalcApi: { statements: vi.fn().mockResolvedValue({ items: [], meta: { total: 0 } }) },
}));

const MESSAGE = 'Тренер с оплатами не связан с карточкой сотрудника: база не может быть начислена';

function renderBlockers(count: number) {
  const period = {
    currentRunId: 'r1',
    unresolvedCount: 0,
    currentRun: {
      warnings: Array.from({ length: count }, (_, i) => ({
        code: 'COACH_NO_EMPLOYEE',
        severity: 'BLOCKING',
        coachId: `coach-${i % 8}`,
        message: MESSAGE,
      })),
    },
  } as unknown as PayrollPeriodView;
  const auth = {
    can: () => true,
  } as unknown as AuthContextValue;
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <AuthContext value={auth}>
        <MemoryRouter>
          <Blockers
            organizationId="org1"
            month="2026-12"
            period={period}
            onOpenStatement={vi.fn()}
          />
        </MemoryRouter>
      </AuthContext>
    </QueryClientProvider>,
  );
}

describe('Blockers: одинаковые предупреждения группируются', () => {
  it('30 одинаковых предупреждений — одна строка со счётчиком и именами тренеров, свёрнутыми после 5', async () => {
    renderBlockers(30);
    const groups = await screen.findByTestId('blocker-groups');
    expect(within(groups).getAllByText(new RegExp(MESSAGE.slice(0, 30)))).toHaveLength(1);
    expect(screen.getByTestId('blocker-count')).toHaveTextContent('случаев: 30');
    const list = await screen.findByTestId('blocker-coaches');
    expect(await within(list).findByText('Тренер Тестовый 0')).toBeInTheDocument();
    expect(within(list).queryByText('Тренер Тестовый 5')).toBeNull();
    await userEvent.click(within(list).getByRole('button', { name: /Показать всех \(8\)/ }));
    expect(within(list).getByText('Тренер Тестовый 7')).toBeInTheDocument();
    expect(
      within(list).getAllByRole('link', { name: /Найти сотрудника для связи с тренером/ }),
    ).toHaveLength(8);
  });
});
