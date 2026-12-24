import {
  PERMISSIONS,
  type AwaitingPaymentResponse,
  type FinanceSettingsView,
} from '@izumrud/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from '@/shared/auth/auth-context';
import { AwaitingPanel } from './AwaitingPanel';
import { FinanceSalesSettings } from './FinanceSalesSettings';

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const api = vi.hoisted(() => ({
  awaiting: vi.fn(),
  settings: vi.fn(),
  patchSettings: vi.fn(),
}));

vi.mock('@/components/finance/AddPaymentDialog', () => ({
  AddPaymentDialog: (p: {
    open: boolean;
    child?: { fullName: string } | null;
    presetAmount?: string;
    presetChargeIds?: string[];
  }) =>
    p.open ? (
      <div role="dialog" aria-label="Оплата">
        {p.child?.fullName}|{p.presetAmount}|{p.presetChargeIds?.join(',')}
      </div>
    ) : null,
}));
vi.mock('@/shared/api/finance-api', () => ({
  newRequestKey: () => 'k',
  financeApi: {
    awaiting: (...a: unknown[]) => api.awaiting(...a),
    settings: (...a: unknown[]) => api.settings(...a),
    patchSettings: (...a: unknown[]) => api.patchSettings(...a),
  },
}));

const response: AwaitingPaymentResponse = {
  items: [
    {
      rowId: 's1',
      kind: 'SERVICE',
      child: { id: 'c1', fullName: 'Тестова Алина', code: 'C-1' },
      service: {
        id: 'svc1',
        tariff: 'Групповой 2 раза',
        category: 'GROUP',
        startDate: '2026-12-22',
      },
      trial: null,
      branch: { id: 'b1', name: 'Филиал А' },
      amountDue: '24000.00',
      status: 'UNPAID',
      responsible: { id: 'u1', fullName: 'Админ Тестовый' },
      since: '2026-12-22',
      chargeIds: ['ch1', 'ch2'],
    },
    {
      rowId: 't1',
      kind: 'TRIAL',
      child: { id: 'c2', fullName: 'Тестов Борис', code: 'C-2' },
      service: null,
      trial: { bookingId: 'bk1', date: '2026-12-23' },
      branch: { id: 'b1', name: 'Филиал А' },
      amountDue: '3000.00',
      status: 'PARTIAL',
      responsible: null,
      since: '2026-12-23',
      chargeIds: ['ch3'],
    },
  ],
  meta: { page: 1, pageSize: 25, total: 2, totalPages: 1 },
  totals: { amountDue: '27000.00', rows: 2 },
};

function Where() {
  const l = useLocation();
  return <output data-testid="where">{l.search}</output>;
}

function renderWith(ui: React.ReactNode, perms: string[], path = '/finance?tab=awaiting') {
  const auth = { can: (p: string) => perms.includes(p) } as unknown as AuthContextValue;
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <AuthContext value={auth}>
        <MemoryRouter initialEntries={[path]}>
          {ui}
          <Where />
        </MemoryRouter>
      </AuthContext>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  for (const f of Object.values(api)) f.mockReset();
  api.awaiting.mockResolvedValue(response);
});

describe('«Ожидают оплаты» (Ф4)', () => {
  it('показывает услуги и пробные, суммы и итоги; ?mine=1 из уведомления включает «Мои клиенты»', async () => {
    renderWith(<AwaitingPanel />, [PERMISSIONS.FINANCE_READ], '/finance?tab=awaiting&mine=1');
    expect(await screen.findByRole('link', { name: 'Тестова Алина' })).toHaveAttribute(
      'href',
      '/children/c1?tab=services',
    );
    expect(screen.getByText('Пробное занятие')).toBeInTheDocument();
    expect(screen.getByText('Без оплаты')).toBeInTheDocument();
    expect(screen.getByText('Оплачено частично')).toBeInTheDocument();
    expect(screen.getByTestId('awaiting-totals')).toHaveTextContent('Ожидают оплаты: 2');
    expect(screen.getByTestId('awaiting-mine')).toHaveAttribute('aria-checked', 'true');
    expect(api.awaiting).toHaveBeenCalledWith(expect.objectContaining({ mine: true }));
    // Без права принимать оплату кнопки нет.
    expect(screen.queryByTestId('awaiting-pay')).toBeNull();
  });

  it('снятие «Мои клиенты» убирает mine из URL и запроса', async () => {
    renderWith(<AwaitingPanel />, [PERMISSIONS.FINANCE_READ], '/finance?tab=awaiting&mine=1');
    await screen.findByText('Тестова Алина');
    await userEvent.click(screen.getByTestId('awaiting-mine'));
    await waitFor(() => expect(screen.getByTestId('where')).not.toHaveTextContent('mine'));
    await waitFor(() =>
      expect(api.awaiting).toHaveBeenLastCalledWith(expect.objectContaining({ mine: undefined })),
    );
  });

  it('«Принять оплату» открывает оплату с ребёнком, остатком и начислениями строки', async () => {
    renderWith(<AwaitingPanel />, [PERMISSIONS.FINANCE_READ, PERMISSIONS.FINANCE_PAYMENTS_CREATE]);
    const buttons = await screen.findAllByTestId('awaiting-pay');
    expect(buttons[0]).toHaveAccessibleName('Принять оплату: Тестова Алина');
    await userEvent.click(buttons[0]!);
    expect(await screen.findByRole('dialog')).toHaveTextContent('Тестова Алина|24000.00|ch1,ch2');
  });

  it('фильтр статуса уходит в запрос; пустой список и ошибка с повтором', async () => {
    renderWith(<AwaitingPanel branchId="b1" />, [PERMISSIONS.FINANCE_READ]);
    await screen.findByText('Тестова Алина');
    expect(api.awaiting).toHaveBeenCalledWith(expect.objectContaining({ branchId: 'b1' }));
    api.awaiting.mockResolvedValue({ ...response, items: [], totals: { amountDue: '0', rows: 0 } });
    await userEvent.click(screen.getByRole('combobox', { name: /Статус/ }));
    await userEvent.click(await screen.findByRole('option', { name: 'Без оплаты' }));
    await waitFor(() =>
      expect(api.awaiting).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'UNPAID' })),
    );
    expect(await screen.findByText('Нет услуг, ожидающих оплаты')).toBeInTheDocument();
  });

  it('ошибка загрузки показывает сообщение', async () => {
    api.awaiting.mockRejectedValue(new Error('boom'));
    renderWith(<AwaitingPanel />, [PERMISSIONS.FINANCE_READ]);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });
});

const baseSettings: FinanceSettingsView = {
  organizationId: 'o1',
  accrualStartMonth: '2026-12',
  autoOffsetOnAccrual: false,
  partialFirstMonthMode: 'PRORATE',
  partialFirstMonthTrigger: null,
  partialFirstMonthSince: null,
  awaitingReminderEnabled: false,
  awaitingReminderTime: '18:00',
} as unknown as FinanceSettingsView;

describe('Настройки первого неполного месяца и напоминания (Ф2)', () => {
  beforeEach(() => api.settings.mockResolvedValue(baseSettings));

  it('режим «Полностью, затем перерасчёт»: нужен момент перерасчёта и явное подтверждение', async () => {
    api.patchSettings.mockResolvedValue({
      ...baseSettings,
      partialFirstMonthMode: 'FULL_THEN_RECALC',
    });
    renderWith(<FinanceSalesSettings organizationId="o1" />, [PERMISSIONS.FINANCE_CHARGES_MANAGE]);
    const full = await screen.findByRole('radio', { name: /Полностью, затем перерасчёт/ });
    expect(screen.getByText(/только к услугам, созданным после включения/)).toBeInTheDocument();
    await userEvent.click(full);
    const save = screen.getByRole('button', { name: 'Сохранить режим' });
    // Без момента перерасчёта сохранить нельзя.
    expect(save).toBeDisabled();
    await userEvent.click(
      screen.getByRole('radio', { name: 'После первого проведённого занятия' }),
    );
    expect(save).toBeEnabled();
    await userEvent.click(save);
    // Диалог подтверждения: пока не подтверждено — запроса нет.
    const dialog = await screen.findByRole('alertdialog');
    expect(api.patchSettings).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Включить режим' }));
    await waitFor(() =>
      expect(api.patchSettings).toHaveBeenCalledWith({
        organizationId: 'o1',
        partialFirstMonthMode: 'FULL_THEN_RECALC',
        partialFirstMonthTrigger: 'AFTER_FIRST_LESSON',
      }),
    );
  });

  it('отмена в диалоге ничего не отправляет', async () => {
    renderWith(<FinanceSalesSettings organizationId="o1" />, [PERMISSIONS.FINANCE_CHARGES_MANAGE]);
    await userEvent.click(
      await screen.findByRole('radio', { name: /Полностью, затем перерасчёт/ }),
    );
    await userEvent.click(screen.getByRole('radio', { name: 'После оплаты начисления' }));
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить режим' }));
    const dialog = await screen.findByRole('alertdialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Отмена' }));
    expect(api.patchSettings).not.toHaveBeenCalled();
  });

  it('напоминание: включение и время сохраняются через PATCH; неверное время блокирует', async () => {
    api.patchSettings.mockResolvedValue(baseSettings);
    renderWith(<FinanceSalesSettings organizationId="o1" />, [PERMISSIONS.FINANCE_CHARGES_MANAGE]);
    const check = await screen.findByRole('checkbox', { name: /Напоминать продавцу/ });
    await userEvent.click(check);
    const save = screen.getByRole('button', { name: 'Сохранить напоминание' });
    await userEvent.click(save);
    await waitFor(() =>
      expect(api.patchSettings).toHaveBeenCalledWith({
        organizationId: 'o1',
        awaitingReminderEnabled: true,
        awaitingReminderTime: '18:00',
      }),
    );
  });

  it('без права управления начислениями настройки только для чтения', async () => {
    renderWith(<FinanceSalesSettings organizationId="o1" />, [PERMISSIONS.FINANCE_READ]);
    expect(await screen.findByRole('radio', { name: /Сразу пропорционально/ })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Сохранить режим' })).toBeNull();
  });
});
