import { PERMISSIONS, type SubstitutionView } from '@izumrud/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from '@/shared/auth/auth-context';
import { testUser } from '@/test/render';

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const listMock = vi.fn();
const page = (items: unknown[], total = items.length) => ({
  items,
  meta: { page: 1, pageSize: 20, total, totalPages: Math.max(1, Math.ceil(total / 20)) },
});
const cancelMock = vi.fn();
const confirmSubMock = vi.fn();
const confirmMethMock = vi.fn();

vi.mock('@/shared/api/substitutions-api', () => ({
  substitutionsApi: {
    list: (...a: unknown[]) => listMock(...a),
    get: vi.fn(),
    create: vi.fn(),
    cancel: (...a: unknown[]) => cancelMock(...a),
    confirmAsSubstitute: (...a: unknown[]) => confirmSubMock(...a),
    confirmAsMethodist: (...a: unknown[]) => confirmMethMock(...a),
  },
}));
vi.mock('@/shared/api/schedule-api', () => ({
  scheduleApi: { lesson: vi.fn() },
  attendanceApi: {},
  trialsApi: {},
}));
vi.mock('@/shared/api/enrollments-api', () => ({
  catalogApi: { coaches: vi.fn().mockResolvedValue([]), halls: vi.fn().mockResolvedValue([]) },
  tariffsApi: {},
}));
vi.mock('@/shared/api/children-api', () => ({
  accessBranchesApi: { list: vi.fn().mockResolvedValue([]) },
  childrenApi: {},
}));

import {
  SubstitutionActions,
  SubstitutionStatusBadge,
} from '@/components/schedule/substitution-ui';
import { SubstitutionsPage } from './SubstitutionsPage';

function sub(over: Partial<SubstitutionView> = {}): SubstitutionView {
  return {
    id: 's1',
    organizationId: 'o1',
    branchId: 'b1',
    branchName: 'Тестовый филиал',
    lessonId: 'l1',
    date: '2026-12-20',
    startTime: '17:00',
    endTime: '18:00',
    groupId: 'g1',
    groupName: 'Группа А',
    lessonTitle: 'Группа А',
    replacedCoach: { id: 'c1', fullName: 'Тренер Первый' },
    substituteCoach: { id: 'c2', fullName: 'Тренер Второй' },
    basis: 'Больничный',
    status: 'PENDING',
    displayStatus: 'PENDING',
    displayStatusLabel: 'Ожидает подтверждения',
    lessonHeld: false,
    attendanceMarked: false,
    substituteConfirmation: { confirmed: false, at: null },
    methodistConfirmation: { confirmed: true, at: '2026-12-11T05:00:00.000Z' },
    confirmedAt: null,
    eligibleForPayroll: false,
    cancelledAt: null,
    cancelReason: null,
    createdAt: '2026-12-10T05:00:00.000Z',
    actions: { confirmAsSubstitute: false, confirmAsMethodist: false, cancel: false },
    ...over,
  };
}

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

beforeEach(() => {
  listMock.mockReset();
  cancelMock.mockReset();
  confirmSubMock.mockReset();
  confirmMethMock.mockReset();
});

describe('Статусы замен', () => {
  it('показывает все четыре статуса, включая вычисляемый «Проведена, ожидает подтверждения»', () => {
    render(
      <>
        <SubstitutionStatusBadge status="PENDING" />
        <SubstitutionStatusBadge status="HELD_AWAITING_CONFIRMATION" />
        <SubstitutionStatusBadge status="CONFIRMED" />
        <SubstitutionStatusBadge status="CANCELLED" />
      </>,
    );
    for (const label of [
      'Ожидает подтверждения',
      'Проведена, ожидает подтверждения',
      'Подтверждена',
      'Отменена',
    ])
      expect(screen.getByText(label)).toBeInTheDocument();
  });
});

describe('Действия по замене', () => {
  it('кнопки видны только по флагам actions сервера (владение/право)', () => {
    const { unmount } = wrap(<SubstitutionActions sub={sub()} />);
    expect(screen.queryByRole('button')).toBeNull();
    unmount();
    wrap(
      <SubstitutionActions
        sub={sub({
          actions: { confirmAsSubstitute: true, confirmAsMethodist: false, cancel: false },
        })}
      />,
    );
    expect(screen.getByRole('button', { name: 'Подтвердить (замещающий)' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Подтвердить (методист)' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Отменить замену' })).toBeNull();
  });

  it('методист и менеджер видят свои кнопки; подтверждение вызывает API', async () => {
    confirmMethMock.mockResolvedValue(sub());
    wrap(
      <SubstitutionActions
        sub={sub({
          actions: { confirmAsSubstitute: false, confirmAsMethodist: true, cancel: true },
        })}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Подтвердить (замещающий)' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Подтвердить (методист)' }));
    await waitFor(() => expect(confirmMethMock).toHaveBeenCalledWith('s1'));
    expect(screen.getByRole('button', { name: 'Отменить замену' })).toBeInTheDocument();
  });

  it('отмена требует причину и отправляет её в API', async () => {
    cancelMock.mockResolvedValue(sub({ status: 'CANCELLED', displayStatus: 'CANCELLED' }));
    wrap(
      <SubstitutionActions
        sub={sub({
          actions: { confirmAsSubstitute: false, confirmAsMethodist: false, cancel: true },
        })}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Отменить замену' }));
    const dialog = await screen.findByRole('dialog');
    const submit = within(dialog).getByTestId('sub-cancel-submit');
    expect(submit).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText('Причина отмены'), '   ');
    expect(submit).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText('Причина отмены'), 'Тренер вышел');
    expect(submit).toBeEnabled();
    await userEvent.click(submit);
    await waitFor(() => expect(cancelMock).toHaveBeenCalledWith('s1', 'Тренер вышел'));
  });
});

describe('Страница замен', () => {
  const perms = [PERMISSIONS.SCHEDULE_SUBSTITUTIONS_APPROVE];

  it('показывает колонки ТЗ, подтверждения да/нет и передаёт фильтры в API', async () => {
    listMock.mockResolvedValue(page([sub()]));
    wrap(<SubstitutionsPage />, perms);
    const row = await screen.findByRole('row', { name: /Тренер Первый/ });
    expect(within(row).getByText('Тренер Второй')).toBeInTheDocument();
    expect(within(row).getByText('Больничный')).toBeInTheDocument();
    expect(within(row).getByText('Нет')).toBeInTheDocument();
    expect(within(row).getByText('Да')).toBeInTheDocument();
    expect(listMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ page: 1, pageSize: 20, mine: undefined }),
    );
    await userEvent.click(screen.getByRole('checkbox', { name: 'Только мои' }));
    await waitFor(() =>
      expect(listMock).toHaveBeenLastCalledWith(expect.objectContaining({ mine: true })),
    );
    await userEvent.type(
      within(screen.getByRole('group', { name: 'Дата с' })).getByLabelText('Дата с'),
      '2026-12-01',
    );
    await waitFor(() =>
      expect(listMock).toHaveBeenLastCalledWith(expect.objectContaining({ from: '2026-12-01' })),
    );
  });

  it('пустое состояние и ошибка с повтором', async () => {
    listMock.mockResolvedValueOnce(page([]));
    const { unmount } = wrap(<SubstitutionsPage />, perms);
    expect(await screen.findByText('Замен не найдено')).toBeInTheDocument();
    unmount();
    listMock.mockRejectedValue(new Error('boom'));
    wrap(<SubstitutionsPage />, perms);
    expect(await screen.findByRole('button', { name: /Повторить/ })).toBeInTheDocument();
  });
});
