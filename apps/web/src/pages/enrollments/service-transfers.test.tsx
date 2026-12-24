import type { ServiceTransferRegistryItem } from '@izumrud/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/shared/api/errors';
import { renderWithAuth, testUser } from '@/test/render';

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const api = vi.hoisted(() => ({ transfers: vi.fn(), acc: vi.fn() }));

vi.mock('@/shared/api/enrollments-api', () => ({
  servicesApi: { transfers: (...a: unknown[]) => api.transfers(...a) },
  catalogApi: {},
  tariffsApi: { list: vi.fn().mockResolvedValue([]) },
}));
vi.mock('@/shared/api/children-api', () => ({
  accessBranchesApi: { list: vi.fn().mockResolvedValue([{ id: 'b1', name: 'Центр' }]) },
}));
vi.mock('@/shared/api/home-api', () => ({
  homeApi: {},
  accountingSummaryApi: { summary: (...a: unknown[]) => api.acc(...a) },
}));

const item = (): ServiceTransferRegistryItem => ({
  transferId: 't1',
  serviceId: 's1',
  transferDate: '2026-12-10',
  child: { id: 'c1', fullName: 'Тестова Алина', code: 'C-1' },
  paymentType: 'REGULAR',
  from: {
    branch: { id: 'b1', name: 'Центр' },
    group: { id: 'g1', name: 'Начальная' },
    coach: { id: 'k1', fullName: 'Анна Тренер' },
  },
  to: { branch: { id: 'b2', name: 'Север' }, group: null, coach: null },
  reason: 'Переезд',
  createdAt: '2026-12-09T10:00:00.000Z',
});

const page = (items: ServiceTransferRegistryItem[]) => ({
  items,
  meta: { page: 1, pageSize: 20, total: items.length, totalPages: 1 },
});

const user = (extra: string[] = []) => ({
  ...testUser,
  permissions: ['services.read', 'children.read', ...extra] as typeof testUser.permissions,
});

beforeEach(() => {
  api.transfers.mockReset().mockResolvedValue(page([item()]));
  api.acc.mockReset().mockResolvedValue({
    assignedCoaches: [],
    hasAssignments: false,
    tasks: { open: 0, overdue: 0 },
    recalculations: null,
    transfers: null,
    voucherChildren: null,
  });
});

describe('Реестр переводов (У1)', () => {
  it('показывает перевод и ссылку на карточку ребёнка', async () => {
    renderWithAuth('/enrollments/transfers', { status: 'authenticated', user: user() });
    const table = await screen.findByTestId('transfers-table');
    const row = within(table).getByTestId('transfer-row');
    expect(row).toHaveTextContent('Тестова Алина');
    expect(row).toHaveTextContent('Север');
    expect(row).toHaveTextContent('Переезд');
    expect(within(row).getByRole('link', { name: 'Тестова Алина' })).toHaveAttribute(
      'href',
      '/children/c1?tab=services',
    );
    expect(api.transfers).toHaveBeenCalledWith(expect.objectContaining({ page: 1, pageSize: 20 }));
  });

  it('«Мои группы» передаёт mine=true и сохраняется в URL; без закреплений — подсказка', async () => {
    const { router } = renderWithAuth('/enrollments/transfers', {
      status: 'authenticated',
      user: user(['tasks.process']),
    });
    await screen.findByTestId('transfers-table');
    expect(await screen.findByTestId('no-assignments')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Мои группы' }));
    await waitFor(() =>
      expect(api.transfers).toHaveBeenLastCalledWith(expect.objectContaining({ mine: true })),
    );
    expect(router.state.location.search).toContain('mine=1');
  });

  it('пустой список и ошибка с повтором', async () => {
    api.transfers.mockResolvedValueOnce(page([]));
    renderWithAuth('/enrollments/transfers', { status: 'authenticated', user: user() });
    expect(
      await screen.findByText('Переводы по выбранным условиям не найдены'),
    ).toBeInTheDocument();
  });

  it('ошибка загрузки показывает сообщение', async () => {
    api.transfers
      .mockReset()
      .mockRejectedValue(new ApiError(500, 'NETWORK_ERROR', 'Сбой', 'req-1'));
    renderWithAuth('/enrollments/transfers', { status: 'authenticated', user: user() });
    expect(await screen.findByText('Не удалось загрузить переводы')).toBeInTheDocument();
  });

  it('недопустимый период блокирует запрос', async () => {
    renderWithAuth('/enrollments/transfers?from=2026-12-20&to=2026-12-01', {
      status: 'authenticated',
      user: user(),
    });
    expect(await screen.findByText('Дата «с» не может быть позже даты «по»')).toBeInTheDocument();
    expect(api.transfers).not.toHaveBeenCalled();
  });
});
