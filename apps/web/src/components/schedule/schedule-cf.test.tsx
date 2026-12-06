import type { SlotImpact } from '@izumrud/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { testUser } from '@/test/render';
import { ApiError } from '@/shared/api/errors';
import { AuthContext, type AuthContextValue } from '@/shared/auth/auth-context';

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const impactMock = vi.fn();
let impactFail = false;
const rosterMock = vi.fn();
const tariffListMock = vi.fn();

vi.mock('@/shared/api/schedule-api', () => ({
  groupsRegistryApi: {
    slotImpact: (...a: unknown[]) =>
      impactFail
        ? Promise.reject(new ApiError(500, 'INTERNAL_ERROR', 'network'))
        : impactMock(...a),
  },
  attendanceApi: { roster: (...a: unknown[]) => rosterMock(...a) },
  scheduleApi: { lessons: vi.fn().mockResolvedValue({ items: [] }) },
  trialsApi: { book: vi.fn() },
}));
vi.mock('@/shared/api/enrollments-api', () => ({
  tariffsApi: { list: (...a: unknown[]) => tariffListMock(...a) },
  catalogApi: {
    groups: vi.fn().mockResolvedValue([]),
    coaches: vi.fn().mockResolvedValue([]),
    halls: vi.fn().mockResolvedValue([]),
  },
}));
vi.mock('@/shared/api/children-api', () => ({
  childrenApi: { list: vi.fn().mockResolvedValue({ items: [] }) },
  accessBranchesApi: { list: vi.fn().mockResolvedValue([]) },
}));

import { AttendanceMarker } from './AttendanceMarker';
import { SlotImpactDialog } from './SlotImpactDialog';
import { TrialBookDialog } from './TrialBookDialog';

function wrap(node: ReactNode, permissions: string[] = []) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const value = {
    status: 'authenticated',
    user: { ...testUser, permissions },
    can: (p: string) => permissions.includes(p),
  } as unknown as AuthContextValue;
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthContext value={value}>
        <MemoryRouter>{node}</MemoryRouter>
      </AuthContext>
    </QueryClientProvider>,
  );
}

const impactWith = (total: number): SlotImpact =>
  ({
    total,
    blocked: total > 0,
    futureLessons: 4,
    services: Array.from({ length: total }, (_, i) => ({
      serviceId: `svc${i}`,
      child: { id: `c${i}`, fullName: `Тестов Ребёнок ${i + 1}` },
      tariffName: 'Групповой 2 раза',
      serviceStatus: 'ACTIVE',
      startDate: '2026-11-25',
      days: [
        {
          slotId: 's1',
          dayOfWeek: 1,
          startMinute: 17 * 60,
          endMinute: 18 * 60 + 30,
          childStartMinute: 17 * 60 + 30,
          childEndMinute: 18 * 60 + 30,
        },
      ],
    })),
  }) as unknown as SlotImpact;

describe('Удаление дня расписания: влияние на услуги', () => {
  beforeEach(() => {
    impactMock.mockReset();
    impactFail = false;
  });

  it('если затронуты услуги — список детей, дней со временем ребёнка, ссылки и заблокированная архивация', async () => {
    impactMock.mockResolvedValue(impactWith(2));
    const onConfirm = vi.fn();
    wrap(
      <SlotImpactDialog
        groupId="g1"
        slotId="s1"
        onClose={() => undefined}
        onConfirm={onConfirm}
        confirming={false}
      />,
    );
    expect(await screen.findByTestId('slot-impact-total')).toHaveTextContent('2');
    expect(screen.getAllByText(/Сначала измените условия услуг/).length).toBeGreaterThan(0);
    expect(screen.getAllByTestId('slot-impact-service')).toHaveLength(2);
    expect(screen.getAllByText(/Пн 17:30–18:30/).length).toBe(2);
    expect(
      screen.getByRole('link', { name: 'Изменить условия: Тестов Ребёнок 1' }),
    ).toHaveAttribute('href', '/services/svc0');
    const confirm = screen.getByRole('button', { name: 'Убрать день' });
    expect(confirm).toBeDisabled();
    await userEvent.click(confirm);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('если услуг нет — подтверждение архивации', async () => {
    impactMock.mockResolvedValue(impactWith(0));
    const onConfirm = vi.fn();
    wrap(
      <SlotImpactDialog
        groupId="g1"
        slotId="s1"
        onClose={() => undefined}
        onConfirm={onConfirm}
        confirming={false}
      />,
    );
    const confirm = await screen.findByRole('button', { name: 'Убрать день' });
    await waitFor(() => expect(confirm).toBeEnabled());
    await userEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledWith('s1');
  });

  it('ошибка проверки не разрешает архивацию и предлагает повтор', async () => {
    impactFail = true;
    wrap(
      <SlotImpactDialog
        groupId="g1"
        slotId="s1"
        onClose={() => undefined}
        onConfirm={() => undefined}
        confirming={false}
      />,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось проверить');
    expect(screen.getByRole('button', { name: 'Убрать день' })).toBeDisabled();
  });
});

describe('Табель: время ребёнка', () => {
  it('показывает «с 17:30, 60 мин» только у детей с временем', async () => {
    const row = (id: string, name: string, childTime: unknown) => ({
      child: { id, fullName: name },
      source: 'SERVICE',
      services: [{ id: `s-${id}`, tariffName: 'Групповой 2 раза', category: 'GROUP' }],
      childTime,
      medical: { status: 'CLEARED', validUntil: null },
      mark: null,
      trial: null,
    });
    rosterMock.mockResolvedValue({
      lesson: { id: 'l1' },
      rows: [
        row('c1', 'Тестова Алина', {
          startMinute: 17 * 60 + 30,
          endMinute: 18 * 60 + 30,
          durationMinutes: 60,
        }),
        row('c2', 'Тестова Мария', null),
      ],
      markable: true,
      markableReason: null,
      canMark: false,
      canCorrect: false,
      requiresReason: false,
    });
    wrap(<AttendanceMarker lessonId="l1" />);
    const notes = await screen.findAllByTestId('roster-child-time');
    expect(notes).toHaveLength(1);
    expect(notes[0]).toHaveTextContent('с 17:30, 60 мин');
  });
});

describe('Запись на пробное: тариф и цена', () => {
  const trialTariff = (id: string, name: string, price: string | null) => ({
    id,
    name,
    status: 'ACTIVE',
    currentNetworkPrice: price,
  });

  it('при нескольких тарифах требуется выбор', async () => {
    tariffListMock
      .mockReset()
      .mockResolvedValue([
        trialTariff('t1', 'Пробное Алматы', '3000.00'),
        trialTariff('t2', 'Пробное Астана', '2500.00'),
      ]);
    wrap(<TrialBookDialog open onClose={() => undefined} />, ['tariffs.read']);
    expect(await screen.findByText(/несколько тарифов пробного/)).toBeInTheDocument();
    expect(tariffListMock).toHaveBeenCalledWith({ tab: 'TRIAL' });
    expect(screen.getByTestId('trial-submit')).toBeDisabled();
  });

  it('единственный тариф показывает цену и не требует выбора', async () => {
    tariffListMock.mockReset().mockResolvedValue([trialTariff('t1', 'Пробное занятие', '3000.00')]);
    wrap(<TrialBookDialog open onClose={() => undefined} />, ['tariffs.read']);
    const price = await screen.findByTestId('trial-price');
    expect(price).toHaveTextContent('Пробное занятие');
    expect(price).toHaveTextContent(/3\s?000/);
    expect(screen.queryByText(/несколько тарифов пробного/)).toBeNull();
  });

  it('нет тарифа пробного — предупреждение', async () => {
    tariffListMock.mockReset().mockResolvedValue([]);
    wrap(<TrialBookDialog open onClose={() => undefined} />, ['tariffs.read']);
    expect(await screen.findByText(/Не найден действующий тариф/)).toBeInTheDocument();
  });

  it('без права tariffs.read тарифы не запрашиваются — выбор за сервером', async () => {
    tariffListMock.mockReset();
    wrap(<TrialBookDialog open onClose={() => undefined} />, []);
    await screen.findByText('Записать на пробное', { selector: '[data-slot="dialog-title"], h2' });
    expect(tariffListMock).not.toHaveBeenCalled();
  });
});
