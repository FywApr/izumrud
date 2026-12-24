import type { ServiceDetail, TransferPreview } from '@izumrud/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/shared/api/errors';
import { AuthContext, type AuthContextValue } from '@/shared/auth/auth-context';
import { testUser } from '@/test/render';

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const api = vi.hoisted(() => ({
  get: vi.fn(),
  preview: vi.fn(),
  transfer: vi.fn(),
  options: vi.fn(),
}));

vi.mock('@/shared/api/enrollments-api', () => ({
  servicesApi: {
    get: (...a: unknown[]) => api.get(...a),
    transferPreview: (...a: unknown[]) => api.preview(...a),
    transfer: (...a: unknown[]) => api.transfer(...a),
  },
  enrollmentsApi: { options: (...a: unknown[]) => api.options(...a) },
}));
vi.mock('@/shared/api/children-api', () => ({
  accessBranchesApi: { list: vi.fn().mockResolvedValue([{ id: 'b1', name: 'Центр' }]) },
}));

import { TransferDialog } from './ServiceDialogs';
import { TransferPreviewPanel } from './TransferPreviewPanel';

const slots = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: `s${i + 1}`,
    dayOfWeek: i + 1,
    startMinute: 17 * 60,
    endMinute: 18 * 60,
  }));
const newGroup = {
  id: 'g2',
  name: 'Спортивная',
  level: 'BEGINNER',
  capacity: 10,
  activeServices: 1,
  direction: { id: 'd', name: 'Гимнастика' },
  coach: { id: 'k2', fullName: 'Мария Тренер' },
  hall: { id: 'h', name: 'Зал' },
  slots: slots(3),
};

const service = {
  id: 'svc1',
  childId: 'c1',
  status: 'ACTIVE',
  category: 'GROUP',
  branch: { id: 'b1', name: 'Центр' },
  group: { id: 'g1', name: 'Начальная' },
  coach: { id: 'k1', fullName: 'Анна Тренер' },
  conditions: [
    {
      id: 'cond1',
      validFrom: '2026-12-01',
      validTo: null,
      tariff: { id: 't1', name: 'Тариф 2' },
      tariffSnapshot: { lessonDurationMinutes: 60 },
      slots: [],
    },
  ],
} as unknown as ServiceDetail;

function preview(over: Partial<TransferPreview> = {}): TransferPreview {
  return {
    serviceId: 'svc1',
    transferDate: '2026-12-28',
    month: '2026-12',
    daysInMonth: 31,
    from: {
      branch: { id: 'b1', name: 'Центр' },
      group: { id: 'g1', name: 'Начальная' },
      coach: { id: 'k1', fullName: 'Анна Тренер' },
      tariff: { id: 't1', name: 'Тариф 2' },
      validFrom: '2026-12-01',
      finalPrice: '24300.00',
      parentAmount: '24300.00',
    },
    to: {
      branch: { id: 'b1', name: 'Центр' },
      group: { id: 'g2', name: 'Спортивная' },
      coach: { id: 'k2', fullName: 'Мария Тренер' },
      tariff: { id: 't3', name: 'Тариф 3' },
      validFrom: '2026-12-28',
      finalPrice: '28800.00',
      parentAmount: '28800.00',
    },
    before: {
      from: '2026-12-01',
      to: '2026-12-27',
      days: 2,
      lessons: 8,
      lessonsInMonth: 9,
      group: { id: 'g1', name: 'Начальная' },
      coach: null,
      tariff: { id: 't1', name: 'Тариф 2' },
      monthlyPrice: '24300.00',
      amount: '21600.00',
    },
    after: {
      from: '2026-12-28',
      to: '2026-12-31',
      days: 3,
      lessons: 2,
      lessonsInMonth: 13,
      group: { id: 'g2', name: 'Спортивная' },
      coach: null,
      tariff: { id: 't3', name: 'Тариф 3' },
      monthlyPrice: '28800.00',
      amount: '4430.77',
    },
    sameTariff: false,
    total: '26030.77',
    charged: { chargeId: 'ch1', number: 'N-1', net: '24300.00' },
    difference: '1730.77',
    toPay: '1730.77',
    remainder: '0.00',
    ruleNotice: 'через заявление и согласование',
    moneyVisible: true,
    defaults: {
      compatibleTariffs: [
        { id: 't3', name: 'Тариф 3', lessonsPerWeek: 3 },
        { id: 't1', name: 'Тариф 2', lessonsPerWeek: 2 },
      ],
      tariffId: 't3',
      tariffName: 'Тариф 3',
      groupSlots: [],
      slotIds: ['s1', 's2', 's3'],
      allGroupDaysSelected: true,
      usedDefaultTariff: true,
      usedDefaultSlots: true,
    },
    ...over,
  };
}

function renderDialog() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const value = {
    status: 'authenticated',
    user: { ...testUser, permissions: ['services.transfer'] },
    can: () => true,
  } as unknown as AuthContextValue;
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthContext value={value}>
        <TransferDialog serviceId="svc1" open onOpenChange={() => undefined} />
      </AuthContext>
    </QueryClientProvider>,
  );
}

async function selectNewGroup() {
  await userEvent.click(await screen.findByRole('combobox', { name: 'Группа' }));
  await userEvent.click(await screen.findByRole('option', { name: 'Спортивная' }));
}

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
  api.get.mockResolvedValue(service);
  api.options.mockResolvedValue({
    coaches: [],
    groups: [{ ...newGroup, id: 'g1', name: 'Начальная' }, newGroup],
    tariffs: [],
    surchargeOptions: [],
  });
  api.preview.mockResolvedValue(preview());
});

describe('Перевод: предпросмотр (ПР3, ПР4)', () => {
  it('предпросмотр считается без явного тарифа и дней; по умолчанию — первый совместимый тариф и все дни', async () => {
    renderDialog();
    await selectNewGroup();
    const panel = await screen.findByTestId('transfer-preview');
    await waitFor(() => expect(api.preview).toHaveBeenCalled());
    const body = api.preview.mock.calls[0]![1] as Record<string, unknown>;
    expect(body).toMatchObject({ branchId: 'b1', groupId: 'g2' });
    expect(body).not.toHaveProperty('tariffId');
    expect(body).not.toHaveProperty('slotIds');
    // Было / станет
    expect(panel).toHaveTextContent('Начальная');
    expect(panel).toHaveTextContent('Спортивная');
    expect(panel).toHaveTextContent(/24\s300/);
    // До и после даты перевода
    const parts = within(panel).getAllByTestId('preview-part');
    expect(parts[0]).toHaveTextContent('До 28.12.2026');
    expect(parts[0]).toHaveTextContent(/21\s600/);
    expect(parts[1]).toHaveTextContent('С 28.12.2026');
    expect(parts[1]).toHaveTextContent(/4\s430,77/);
    expect(within(panel).getByTestId('preview-topay')).toHaveTextContent(/1\s730,77/);
    // Все дни группы выбраны, тариф по умолчанию — первый совместимый
    const days = within(screen.getByRole('group', { name: 'Дни занятий' })).getAllByRole(
      'checkbox',
    );
    expect(days.map((d) => d.getAttribute('aria-checked'))).toEqual(['true', 'true', 'true']);
    expect(screen.getByRole('combobox', { name: 'Тариф' })).toHaveTextContent('Тариф 3');
    expect(screen.getByTestId('transfer-defaults-note')).toHaveTextContent('Тариф 3');
  });

  it('подтверждение активно только после расчёта и причины и отправляет значения из предпросмотра', async () => {
    api.transfer.mockResolvedValue(service);
    renderDialog();
    await selectNewGroup();
    await screen.findByTestId('transfer-preview');
    const submit = screen.getByTestId('transfer-submit');
    await waitFor(() => expect(api.preview).toHaveBeenCalled());
    expect(submit).toBeDisabled(); // нет причины
    await userEvent.type(screen.getByLabelText('Причина'), 'По просьбе родителя');
    await waitFor(() => expect(submit).toBeEnabled());
    await userEvent.click(submit);
    await waitFor(() => expect(api.transfer).toHaveBeenCalled());
    expect(api.transfer.mock.calls[0]![1]).toMatchObject({
      branchId: 'b1',
      groupId: 'g2',
      tariffId: 't3',
      slotIds: ['s1', 's2', 's3'],
      reason: 'По просьбе родителя',
    });
  });

  it('число дней не совпадает с тарифом — подсказка и блокировка', async () => {
    renderDialog();
    await selectNewGroup();
    await screen.findByTestId('transfer-preview');
    const days = within(screen.getByRole('group', { name: 'Дни занятий' })).getAllByRole(
      'checkbox',
    );
    await userEvent.type(screen.getByLabelText('Причина'), 'Причина');
    await userEvent.click(days[2]!); // сняли третий день — осталось 2 при тарифе «3 в неделю»
    expect(await screen.findByTestId('transfer-blocked')).toHaveTextContent('нужно 3 в неделю');
    expect(screen.getByTestId('transfer-submit')).toBeDisabled();
  });

  it('ошибка расчёта: сообщение сервера, повтор и заблокированное подтверждение', async () => {
    api.preview.mockRejectedValue(
      new ApiError(400, 'VALIDATION_ERROR', 'Тариф несовместим с группой: нужны все дни группы'),
    );
    renderDialog();
    await selectNewGroup();
    const err = await screen.findByTestId('transfer-preview-error');
    expect(err).toHaveTextContent('нужны все дни группы');
    expect(within(err).getByRole('button', { name: 'Повторить' })).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Причина'), 'Причина');
    expect(screen.getByTestId('transfer-submit')).toBeDisabled();
    expect(screen.getByTestId('transfer-blocked')).toBeInTheDocument();
  });
});

describe('TransferPreviewPanel', () => {
  const noop = () => undefined;

  it('перевод с 1-го числа: части «до» нет', () => {
    render(
      <TransferPreviewPanel
        preview={preview({ before: null })}
        loading={false}
        error={null}
        onRetry={noop}
      />,
    );
    expect(screen.getAllByTestId('preview-part')).toHaveLength(1);
  });

  it('начисление не сформировано — честное сообщение вместо доплаты', () => {
    render(
      <TransferPreviewPanel
        preview={preview({ difference: null, toPay: null, remainder: null, charged: null })}
        loading={false}
        error={null}
        onRetry={noop}
      />,
    );
    expect(screen.getByTestId('preview-not-charged')).toHaveTextContent(
      'Начисление за месяц ещё не сформировано',
    );
    expect(screen.queryByTestId('preview-topay')).toBeNull();
  });

  it('остаток на лицевом счёте при отрицательной разнице', () => {
    render(
      <TransferPreviewPanel
        preview={preview({ difference: '-500.00', toPay: '0.00', remainder: '500.00' })}
        loading={false}
        error={null}
        onRetry={noop}
      />,
    );
    expect(screen.getByTestId('preview-remainder')).toHaveTextContent(/500/);
  });

  it('без права на финансы суммы скрыты и это сказано', () => {
    render(
      <TransferPreviewPanel
        preview={preview({
          moneyVisible: false,
          difference: null,
          toPay: null,
          remainder: null,
          total: null,
          charged: null,
          from: { ...preview().from, finalPrice: null },
          to: { ...preview().to, finalPrice: null },
          before: { ...preview().before!, amount: null, monthlyPrice: null },
          after: { ...preview().after, amount: null, monthlyPrice: null },
        })}
        loading={false}
        error={null}
        onRetry={noop}
      />,
    );
    expect(screen.getByTestId('preview-money-hidden')).toBeInTheDocument();
    expect(screen.queryByTestId('preview-topay')).toBeNull();
    expect(screen.getByTestId('transfer-preview')).not.toHaveTextContent('₸');
  });
});
