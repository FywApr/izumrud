import type {
  PayrollPeriodView,
  PayrollStatementDetail,
  PayrollStatementLineView,
} from '@izumrud/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from '@/shared/auth/auth-context';
import { InfoNotices } from './InfoNotices';
import { OneOffBlock } from './StatementActions';
import { StatementLines } from './StatementLines';

const api = vi.hoisted(() => ({ createOneOff: vi.fn() }));

vi.mock('@/shared/api/payroll-calc-api', () => ({
  payrollCalcApi: {
    createOneOff: (...a: unknown[]) => api.createOneOff(...a),
    cancelOneOff: vi.fn(),
  },
}));
vi.mock('@/shared/api/payroll-api', () => ({
  payrollApi: { itemTypes: vi.fn().mockResolvedValue([]) },
}));

const detail = {
  id: 's1',
  isCurrent: true,
  periodStatus: 'DRAFT',
  month: '2026-12',
  employeeId: 'e1',
  oneOffItems: [],
} as unknown as PayrollStatementDetail;

const rights = { canRead: true, canCalculate: true, canApprove: true, canCorrect: true };

function wrap(node: React.ReactNode) {
  const auth = { can: () => true, user: null } as unknown as AuthContextValue;
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <AuthContext value={auth}>
        <MemoryRouter>{node}</MemoryRouter>
      </AuthContext>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  api.createOneOff.mockReset().mockResolvedValue({});
});

describe('З4: корректировка ваучера за месяц', () => {
  it('отправляет voucherAdjustment без типа из справочника', async () => {
    wrap(<OneOffBlock detail={detail} organizationId="org1" rights={rights} />);
    await userEvent.click(screen.getByTestId('oneoff-voucher'));
    await userEvent.type(screen.getByRole('textbox', { name: /Сумма/ }), '1500');
    await userEvent.type(screen.getByRole('textbox', { name: /Основание/ }), 'Поступил ваучер');
    await userEvent.click(screen.getByRole('button', { name: 'Добавить' }));
    await waitFor(() => expect(api.createOneOff).toHaveBeenCalledTimes(1));
    expect(api.createOneOff).toHaveBeenCalledWith(
      expect.objectContaining({
        voucherAdjustment: true,
        itemTypeId: undefined,
        kind: 'BONUS',
        amount: '1500',
      }),
    );
  });

  it('без флага ваучера поле voucherAdjustment не отправляется', async () => {
    wrap(<OneOffBlock detail={detail} organizationId="org1" rights={rights} />);
    await userEvent.type(screen.getByRole('textbox', { name: /Сумма/ }), '100');
    await userEvent.type(screen.getByRole('textbox', { name: /Основание/ }), 'Премия');
    await userEvent.click(screen.getByRole('button', { name: 'Добавить' }));
    await waitFor(() => expect(api.createOneOff).toHaveBeenCalledTimes(1));
    expect(api.createOneOff.mock.calls[0]?.[0].voucherAdjustment).toBeUndefined();
  });

  it('без права на корректировки формы нет', () => {
    wrap(
      <OneOffBlock
        detail={detail}
        organizationId="org1"
        rights={{ ...rights, canCorrect: false }}
      />,
    );
    expect(screen.queryByTestId('oneoff-voucher')).not.toBeInTheDocument();
  });
});

describe('З1/ПО1: удержания и предупреждения', () => {
  it('строка удержания помечена и показывает отрицательную сумму', () => {
    const line = {
      id: 'l1',
      lineKey: 'PERCENT:DEDUCTION',
      block: 'PERCENT_REVENUE',
      label: 'Базовая часть: удержание за возвраты и перерасчёты',
      amount: '-12000.00',
      quantity: null,
      ratePercent: null,
      status: 'OK',
      note: null,
      basis: {},
      basisItems: [],
    } as unknown as PayrollStatementLineView;
    wrap(<StatementLines lines={[line]} payType="PERCENT_OF_PAYMENTS" />);
    const row = screen.getByTestId('line-PERCENT:DEDUCTION');
    expect(row).toHaveTextContent('Удержание');
    expect(row).toHaveTextContent(/-\s?12/);
  });

  it('INFO-предупреждения выводятся понятным текстом и сводятся по коду', () => {
    const period = {
      currentRun: {
        warnings: [
          { code: 'REVERSAL_CARRIED', severity: 'INFO', message: 'x' },
          { code: 'REVERSAL_CARRIED', severity: 'INFO', message: 'x' },
          { code: 'SUBSTITUTION_AWAITING_MARKS', severity: 'INFO', message: 'y' },
          { code: 'RATE_MISSING', severity: 'BLOCKING', message: 'z' },
        ],
      },
    } as unknown as PayrollPeriodView;
    wrap(<InfoNotices period={period} />);
    const box = screen.getByTestId('payroll-info-notices');
    expect(box).toHaveTextContent('перенесено на следующий месяц');
    expect(box).toHaveTextContent('сотрудников: 2');
    expect(box).toHaveTextContent('после отметки посещаемости');
    expect(box).not.toHaveTextContent('z');
  });
});
