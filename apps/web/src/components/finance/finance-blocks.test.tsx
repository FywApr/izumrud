import { PERMISSIONS, type EnrollmentPayable, type TrialOffsetCandidate } from '@izumrud/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from '@/shared/auth/auth-context';
import { EnrollmentPayableSummary } from './EnrollmentPayableSummary';
import { TrialOffsetBlock } from './TrialOffsetBlock';

const payableMock = vi.fn();
const candidateMock = vi.fn();
const offsetMock = vi.fn();

vi.mock('@/shared/api/finance-api', () => ({
  newRequestKey: () => 'ktestkey',
  financeApi: {
    payable: (...a: unknown[]) => payableMock(...a),
    trialCandidate: (...a: unknown[]) => candidateMock(...a),
    trialOffset: (...a: unknown[]) => offsetMock(...a),
  },
}));

function wrap(node: ReactNode, permissions: string[] = []) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const auth = {
    can: (p: string) => permissions.includes(p),
  } as unknown as AuthContextValue;
  return render(
    <QueryClientProvider client={qc}>
      <AuthContext value={auth}>{node}</AuthContext>
    </QueryClientProvider>,
  );
}

const payable: EnrollmentPayable = {
  serviceId: 's1',
  month: '2026-12',
  fullPrice: '30000.00',
  monthCharge: '24000.00',
  mode: 'PRORATED',
  expectedBalanceRemainder: '6000.00',
  chargeId: 'c1',
  autoOffsetNextMonth: true,
  trialOffset: null,
};

const candidate: TrialOffsetCandidate = {
  trialBookingId: 'tb1',
  chargeId: 'ch1',
  chargeNumber: 'N-1',
  lessonDate: '2026-12-01',
  amount: '3000.00',
  windowEnd: '2026-12-15',
  late: false,
  canApplyLate: false,
};

beforeEach(() => {
  payableMock.mockReset();
  candidateMock.mockReset();
  offsetMock.mockReset();
});

describe('EnrollmentPayableSummary', () => {
  it('показывает полную цену, начисление, остаток и заметку об автозачёте', async () => {
    payableMock.mockResolvedValue(payable);
    wrap(<EnrollmentPayableSummary serviceId="s1" />);
    expect(await screen.findByText('Стоимость абонемента (оплата родителя)')).toBeInTheDocument();
    expect(payableMock).toHaveBeenCalledWith('s1');
    expect(screen.getByText(/30\s?000/)).toBeInTheDocument();
    expect(screen.getByText(/24\s?000/)).toBeInTheDocument();
    expect(screen.getByText('Останется на лицевом счёте')).toBeInTheDocument();
    expect(
      screen.getByText('Остаток будет автоматически засчитан при начислении следующего месяца'),
    ).toBeInTheDocument();
  });

  it('скрывает заметку, если автозачёт выключен', async () => {
    payableMock.mockResolvedValue({ ...payable, autoOffsetNextMonth: false });
    wrap(<EnrollmentPayableSummary serviceId="s1" />);
    await screen.findByText('Останется на лицевом счёте');
    expect(screen.queryByText(/автоматически засчитан/)).not.toBeInTheDocument();
  });

  it('показывает ошибку загрузки', async () => {
    payableMock.mockRejectedValue(new Error('boom'));
    wrap(<EnrollmentPayableSummary serviceId="s1" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось рассчитать');
  });
});

describe('TrialOffsetBlock', () => {
  it('ничего не показывает без кандидата', async () => {
    candidateMock.mockResolvedValue(null);
    const { container } = wrap(<TrialOffsetBlock childId="c1" serviceId="s1" />);
    await waitFor(() => expect(candidateMock).toHaveBeenCalledWith('c1'));
    expect(container).toBeEmptyDOMElement();
  });

  it('зачитывает оплату пробного с ключом запроса', async () => {
    candidateMock.mockResolvedValue(candidate);
    offsetMock.mockResolvedValue({
      id: 'o1',
      trialBookingId: 'tb1',
      serviceId: 's1',
      chargeId: 'c1',
      amount: '3000.00',
      allocated: '3000.00',
      toBalance: '0.00',
      late: false,
      duplicate: false,
    });
    wrap(<TrialOffsetBlock childId="c1" serviceId="s1" />);
    expect(await screen.findByText(/Зачёт оплаты пробного занятия:/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Зачесть оплату пробного' }));
    await waitFor(() =>
      expect(offsetMock).toHaveBeenCalledWith({
        trialBookingId: 'tb1',
        serviceId: 's1',
        requestKey: 'ktestkey',
      }),
    );
    expect(await screen.findByTestId('trial-offset-done')).toBeInTheDocument();
  });

  it('просроченный зачёт без права — только пояснение', async () => {
    candidateMock.mockResolvedValue({ ...candidate, late: true, canApplyLate: false });
    wrap(<TrialOffsetBlock childId="c1" serviceId="s1" />);
    expect(
      await screen.findByText('Срок зачёта истёк — нужно решение руководителя'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Зачесть оплату пробного' })).toBeNull();
  });

  it('просроченный зачёт с правом требует причину', async () => {
    candidateMock.mockResolvedValue({ ...candidate, late: true, canApplyLate: true });
    offsetMock.mockResolvedValue({
      id: 'o1',
      trialBookingId: 'tb1',
      serviceId: 's1',
      chargeId: 'c1',
      amount: '3000.00',
      allocated: '3000.00',
      toBalance: '0.00',
      late: true,
      duplicate: false,
    });
    wrap(<TrialOffsetBlock childId="c1" serviceId="s1" />, [PERMISSIONS.FINANCE_TRIAL_OFFSET_LATE]);
    const button = await screen.findByRole('button', { name: 'Зачесть оплату пробного' });
    expect(button).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/Причина зачёта после срока/), 'Решение директора');
    expect(button).toBeEnabled();
    await userEvent.click(button);
    await waitFor(() =>
      expect(offsetMock).toHaveBeenCalledWith(
        expect.objectContaining({ reason: 'Решение директора' }),
      ),
    );
  });

  it('показывает сообщение сервера при 409', async () => {
    candidateMock.mockResolvedValue(candidate);
    offsetMock.mockRejectedValue(new Error('Зачёт уже выполнен'));
    wrap(<TrialOffsetBlock childId="c1" serviceId="s1" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Зачесть оплату пробного' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });
});
