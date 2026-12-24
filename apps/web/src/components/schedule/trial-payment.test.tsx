import type { LessonView } from '@izumrud/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from '@/shared/auth/auth-context';
import { testUser } from '@/test/render';

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const api = vi.hoisted(() => ({ book: vi.fn(), tariffs: vi.fn(), methods: vi.fn() }));

vi.mock('@/shared/api/schedule-api', () => ({
  trialsApi: { book: (...a: unknown[]) => api.book(...a), slots: vi.fn() },
}));
vi.mock('@/shared/api/enrollments-api', () => ({
  tariffsApi: { list: (...a: unknown[]) => api.tariffs(...a) },
  catalogApi: { groups: vi.fn(), coaches: vi.fn(), halls: vi.fn() },
}));
vi.mock('@/shared/api/children-api', () => ({
  childrenApi: { list: vi.fn().mockResolvedValue({ items: [] }) },
  accessBranchesApi: {
    list: vi
      .fn()
      .mockResolvedValue([{ id: 'b1', name: 'Филиал', organization: { id: 'o1', name: 'Орг' } }]),
  },
}));
vi.mock('@/shared/api/finance-api', () => ({
  newRequestKey: () => 'k',
  financeApi: { methods: (...a: unknown[]) => api.methods(...a) },
}));

import { TrialBookDialog } from './TrialBookDialog';

const lesson = {
  id: 'l1',
  title: 'Группа',
  date: '2026-12-29',
  startTime: '17:00',
  branch: { id: 'b1', name: 'Филиал' },
} as unknown as LessonView;

const paidResult = {
  status: 'PAID',
  message: 'ok',
  paymentId: 'p1',
  paymentNumber: 'PAY-7',
  allocated: '3000.00',
  toBalance: '0.00',
  chargeId: 'c1',
  warnings: [],
};
const booking = { id: 'bk1', duplicate: false };

function renderDialog(permissions: string[], onDone = vi.fn(), onClose = vi.fn()) {
  const value = {
    status: 'authenticated',
    user: { ...testUser, permissions },
    can: (p: string) => permissions.includes(p),
  } as unknown as AuthContextValue;
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <AuthContext value={value}>
        <MemoryRouter>
          <TrialBookDialog
            open
            onClose={onClose}
            onDone={onDone}
            lesson={lesson}
            child={{ id: 'c1', fullName: 'Тестова Алина' }}
          />
        </MemoryRouter>
      </AuthContext>
    </QueryClientProvider>,
  );
  return { onDone, onClose };
}

const PERMS = ['tariffs.read', 'trials.manage', 'finance.read', 'finance.payments.create'];

beforeEach(() => {
  localStorage.clear();
  for (const f of Object.values(api)) f.mockReset();
  api.tariffs.mockResolvedValue([
    { id: 't1', name: 'Пробное', status: 'ACTIVE', currentNetworkPrice: '3000.00' },
  ]);
  api.methods.mockResolvedValue([
    { id: 'm1', name: 'Наличные', channel: null, status: 'ACTIVE', requiresReference: false },
    { id: 'm2', name: 'Kaspi', channel: null, status: 'ACTIVE', requiresReference: true },
  ]);
});

describe('Запись на пробное: оплата (П2)', () => {
  it('платное пробное: блок оплаты последний, запись без оплаты допустима', async () => {
    api.book.mockResolvedValue({
      ...booking,
      paymentResult: { ...paidResult, status: 'NOT_PAID', paymentId: null, paymentNumber: null },
    });
    renderDialog(PERMS);
    expect(await screen.findByTestId('accept-payment')).toBeInTheDocument();
    // Блок свёрнут по умолчанию: «Записать» доступно без оплаты.
    expect(screen.getByTestId('trial-submit')).toBeEnabled();
    await userEvent.click(screen.getByTestId('trial-submit'));
    await waitFor(() => expect(api.book).toHaveBeenCalledTimes(1));
    const body = api.book.mock.calls[0]![0] as Record<string, unknown>;
    expect(body.requestKey).toMatch(/^k/);
    expect(body).not.toHaveProperty('payment');
  });

  it('с оплатой: сумма из цены, payment и requestKey уходят в запрос, при PAID диалог закрывается', async () => {
    api.book.mockResolvedValue({ ...booking, paymentResult: paidResult });
    const { onClose, onDone } = renderDialog(PERMS);
    const block = await screen.findByTestId('accept-payment');
    await userEvent.click(within(block).getByTestId('accept-payment-toggle'));
    expect(within(block).getByLabelText('Сумма оплаты, ₸')).toHaveValue('3000.00');
    expect(screen.getByTestId('trial-submit')).toBeDisabled();
    await userEvent.click(within(block).getByRole('combobox', { name: 'Способ оплаты' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Наличные' }));
    await userEvent.click(screen.getByTestId('trial-submit'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onDone).toHaveBeenCalled();
    expect(api.book.mock.calls[0]![0]).toMatchObject({
      payment: { amount: '3000.00', methodId: 'm1' },
    });
  });

  it('FAILED: запись сохранена, но оплата нет — диалог остаётся и честно сообщает об этом', async () => {
    api.book.mockResolvedValue({
      ...booking,
      paymentResult: {
        ...paidResult,
        status: 'FAILED',
        message: 'Касса недоступна',
        paymentId: null,
        paymentNumber: null,
      },
    });
    const { onClose, onDone } = renderDialog(PERMS);
    const block = await screen.findByTestId('accept-payment');
    await userEvent.click(within(block).getByTestId('accept-payment-toggle'));
    await userEvent.click(within(block).getByRole('combobox', { name: 'Способ оплаты' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Наличные' }));
    await userEvent.click(screen.getByTestId('trial-submit'));
    const result = await screen.findByTestId('trial-result');
    expect(result).toHaveTextContent('Запись на пробное сохранена без оплаты');
    expect(result).toHaveTextContent('Касса недоступна');
    expect(onDone).toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.click(screen.getByTestId('trial-result-close'));
    expect(onClose).toHaveBeenCalled();
  });

  it('бесплатное пробное и отсутствие права на оплаты: блока оплаты нет', async () => {
    api.tariffs.mockResolvedValue([
      { id: 't1', name: 'Пробное', status: 'ACTIVE', currentNetworkPrice: '0.00' },
    ]);
    renderDialog(PERMS);
    await screen.findByTestId('trial-price');
    expect(screen.queryByTestId('accept-payment')).toBeNull();
  });

  it('без права finance.payments.create блока оплаты нет даже у платного пробного', async () => {
    renderDialog(['tariffs.read', 'trials.manage']);
    await screen.findByTestId('trial-price');
    expect(screen.queryByTestId('accept-payment')).toBeNull();
  });
});
