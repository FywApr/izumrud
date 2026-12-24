import { PERMISSIONS } from '@izumrud/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/shared/api/errors';
import { AuthContext, type AuthContextValue } from '@/shared/auth/auth-context';

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const api = vi.hoisted(() => ({
  create: vi.fn(),
  updateMethod: vi.fn(),
  methods: vi.fn(),
}));
vi.mock('@/shared/api/finance-api', () => ({
  newRequestKey: () => 'key-1',
  financeApi: {
    account: vi.fn().mockResolvedValue({
      organizationId: 'o1',
      version: '1',
      available: '0.00',
      openCharges: [
        { id: 'ch1', number: 'Н-1', title: 'Абонемент', period: '2026-12', remaining: '24000.00' },
      ],
    }),
    methods: (...a: unknown[]) => api.methods(...a),
    preview: vi.fn().mockResolvedValue({
      lines: [],
      debtBefore: '0',
      debtAfter: '0',
      toBalance: '0',
    }),
    createPayment: (...a: unknown[]) => api.create(...a),
    updateMethod: (...a: unknown[]) => api.updateMethod(...a),
    createMethod: vi.fn(),
  },
}));
vi.mock('@/shared/api/children-api', () => ({
  accessBranchesApi: { list: vi.fn().mockResolvedValue([]) },
}));

import { MethodsPanel } from '@/pages/finance/MethodsPanel';
import { AddPaymentDialog } from './AddPaymentDialog';
import { ServicePayStatus } from './ServicePayStatus';

const methods = [
  {
    id: 'm1',
    name: 'Наличные',
    channel: null,
    status: 'ACTIVE',
    requiresReference: false,
    paymentsCount: 0,
    createdBy: null,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
  },
  {
    id: 'm2',
    name: 'Kaspi',
    channel: 'Перевод',
    status: 'ACTIVE',
    requiresReference: true,
    paymentsCount: 3,
    createdBy: null,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
  },
];

function wrap(node: React.ReactNode, perms: string[]) {
  const value = { can: (p: string) => perms.includes(p) } as unknown as AuthContextValue;
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <AuthContext value={value}>
        <MemoryRouter>{node}</MemoryRouter>
      </AuthContext>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  for (const f of Object.values(api)) f.mockReset();
  api.methods.mockResolvedValue(methods);
});

async function openMethod(name: string) {
  await userEvent.click(await screen.findByRole('combobox', { name: 'Способ оплаты' }));
  await userEvent.click(await screen.findByRole('option', { name: new RegExp(name) }));
}

describe('Ручная оплата: номер чека / перевода (Ф8)', () => {
  const dialog = (extra: Record<string, unknown> = {}) => (
    <AddPaymentDialog
      open
      onOpenChange={vi.fn()}
      child={{ id: 'c1', fullName: 'Тестова Алина' }}
      presetAmount="24000.00"
      {...extra}
    />
  );

  it('способ с requiresReference делает поле обязательным и блокирует сохранение; номер уходит в запрос', async () => {
    api.create.mockResolvedValue({ id: 'p1', duplicate: false });
    wrap(dialog(), [PERMISSIONS.FINANCE_PAYMENTS_CREATE]);
    await openMethod('Kaspi');
    const ref = screen.getByLabelText(/Номер чека \/ перевода/);
    expect(ref).toHaveAttribute('aria-required', 'true');
    expect(screen.getByTestId('payment-submit')).toBeDisabled();
    await userEvent.type(ref, 'KSP-777');
    await waitFor(() => expect(screen.getByTestId('payment-submit')).toBeEnabled());
    await userEvent.click(screen.getByTestId('payment-submit'));
    await waitFor(() => expect(api.create).toHaveBeenCalled());
    expect(api.create.mock.calls[0]![0]).toMatchObject({
      externalReference: 'KSP-777',
      methodId: 'm2',
      amount: '24000.00',
      requestKey: 'key-1',
    });
  });

  it('способ без обязательного номера: поле необязательно', async () => {
    wrap(dialog(), [PERMISSIONS.FINANCE_PAYMENTS_CREATE]);
    await openMethod('Наличные');
    expect(screen.getByLabelText(/Номер чека или перевода/)).not.toHaveAttribute(
      'aria-required',
      'true',
    );
    await waitFor(() => expect(screen.getByTestId('payment-submit')).toBeEnabled());
  });

  it('предварительно выбранные начисления из «Ожидают оплаты» уходят в запрос', async () => {
    api.create.mockResolvedValue({ id: 'p1', duplicate: false });
    wrap(dialog({ presetChargeIds: ['ch1'] }), [PERMISSIONS.FINANCE_PAYMENTS_CREATE]);
    await openMethod('Наличные');
    await userEvent.click(screen.getByTestId('payment-submit'));
    await waitFor(() => expect(api.create).toHaveBeenCalled());
    expect(api.create.mock.calls[0]![0]).toMatchObject({ chargeIds: ['ch1'] });
  });

  it('DUPLICATE_REFERENCE: оплата сохранена, предупреждение показано и не блокирует', async () => {
    api.create.mockResolvedValue({
      id: 'p1',
      duplicate: false,
      warnings: [{ code: 'DUPLICATE_REFERENCE', message: 'Номер уже есть', paymentIds: ['p0'] }],
    });
    const onOpenChange = vi.fn();
    wrap(dialog({ onOpenChange }), [PERMISSIONS.FINANCE_PAYMENTS_CREATE]);
    await openMethod('Наличные');
    await userEvent.click(screen.getByTestId('payment-submit'));
    expect(await screen.findByTestId('payment-warnings')).toHaveTextContent('Номер уже есть');
    expect(onOpenChange).not.toHaveBeenCalled();
    await userEvent.click(screen.getAllByRole('button', { name: 'Закрыть' }).at(-1)!);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('400 по externalReference показывается у поля', async () => {
    api.create.mockRejectedValue(
      new ApiError(400, 'VALIDATION_ERROR', 'Ошибка', undefined, [
        { field: 'externalReference', messages: ['Номер не подходит'] },
      ]),
    );
    wrap(dialog(), [PERMISSIONS.FINANCE_PAYMENTS_CREATE]);
    await openMethod('Наличные');
    await userEvent.click(screen.getByTestId('payment-submit'));
    expect(await screen.findByText('Номер не подходит')).toBeInTheDocument();
  });
});

describe('Способы оплаты: «Требует номер чека/перевода»', () => {
  it('переключатель отправляет requiresReference через PATCH', async () => {
    api.updateMethod.mockResolvedValue(methods[0]);
    wrap(<MethodsPanel />, [PERMISSIONS.FINANCE_PAYMENT_METHODS_MANAGE]);
    const toggle = await screen.findByRole('checkbox', {
      name: 'Требует номер чека/перевода: Наличные',
    });
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    expect(
      screen.getByRole('checkbox', { name: 'Требует номер чека/перевода: Kaspi' }),
    ).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(toggle);
    await waitFor(() =>
      expect(api.updateMethod).toHaveBeenCalledWith('m1', { requiresReference: true }),
    );
  });

  it('без права управления — только текстовый признак', async () => {
    wrap(<MethodsPanel />, [PERMISSIONS.FINANCE_READ]);
    expect(await screen.findByText('Требуется')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });
});

describe('«Без оплаты» в строке услуги', () => {
  it('UNPAID: бейдж, сумма и «Принять оплату» открывает форму оплаты с остатком', async () => {
    wrap(
      <ServicePayStatus
        service={{ unpaid: true, awaitingStatus: 'UNPAID', payableAmount: '24000.00' }}
        child={{ id: 'c1', fullName: 'Тестова Алина' }}
        serviceLabel="Групповой"
      />,
      [PERMISSIONS.FINANCE_PAYMENTS_CREATE],
    );
    expect(screen.getByText('Без оплаты')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Принять оплату: Групповой' }));
    expect(await screen.findByLabelText('Сумма, ₸')).toHaveValue('24000.00');
  });

  it('PARTIAL — «Оплачено частично»; без права кнопки нет; оплаченные и без finance.read — ничего', () => {
    const { container, rerender } = wrap(
      <ServicePayStatus
        service={{ awaitingStatus: 'PARTIAL', payableAmount: '5000.00' }}
        child={{ id: 'c1', fullName: 'А' }}
        serviceLabel="X"
      />,
      [],
    );
    expect(screen.getByText('Оплачено частично')).toBeInTheDocument();
    expect(screen.queryByTestId('service-pay')).toBeNull();
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <AuthContext value={{ can: () => true } as unknown as AuthContextValue}>
          <ServicePayStatus service={{}} child={{ id: 'c1', fullName: 'А' }} serviceLabel="X" />
        </AuthContext>
      </QueryClientProvider>,
    );
    expect(container.querySelector('[data-testid="service-pay-status"]')).toBeNull();
  });
});
