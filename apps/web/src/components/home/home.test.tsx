import type { AccountingSummary, HomeSummary } from '@izumrud/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithAuth, testUser } from '@/test/render';

const api = vi.hoisted(() => ({ summary: vi.fn(), acc: vi.fn() }));

vi.mock('@/shared/api/home-api', () => ({
  homeApi: { summary: (...a: unknown[]) => api.summary(...a) },
  accountingSummaryApi: { summary: (...a: unknown[]) => api.acc(...a) },
}));
vi.mock('@/shared/api/enrollments-api', () => ({
  servicesApi: {
    registry: vi.fn().mockResolvedValue({
      items: [],
      meta: { page: 1, pageSize: 20, total: 0, totalPages: 1 },
    }),
  },
  catalogApi: { groups: vi.fn().mockResolvedValue([]), coaches: vi.fn().mockResolvedValue([]) },
}));
vi.mock('@/shared/api/children-api', () => ({
  accessBranchesApi: { list: vi.fn().mockResolvedValue([]) },
}));

const accounting = (over: Partial<AccountingSummary> = {}): AccountingSummary => ({
  assignedCoaches: [{ id: 'k1', fullName: 'Анна Тренер' }],
  hasAssignments: true,
  tasks: { open: 4, overdue: 1 },
  recalculations: { pending: 2 },
  transfers: { last30Days: 3 },
  voucherChildren: 7,
  ...over,
});

const base = (over: Partial<HomeSummary>): HomeSummary => ({
  mop: null,
  admin: null,
  manager: null,
  accounting: null,
  widgets: [],
  generatedAt: '2026-12-23T00:00:00.000Z',
  ...over,
});

const user = (permissions: string[]) => ({
  ...testUser,
  permissions: permissions as typeof testUser.permissions,
});

beforeEach(() => {
  api.summary.mockReset();
  api.acc.mockReset().mockResolvedValue(accounting());
});

describe('Главная под роль (Д5)', () => {
  it('МОП: пробные ведут в карточку ребёнка, счётчики — в списки', async () => {
    api.summary.mockResolvedValue(
      base({
        widgets: ['MOP'],
        mop: {
          upcomingTrials: [
            {
              bookingId: 'b1',
              startsAt: '2026-12-24T10:00:00.000Z',
              child: { id: 'c1', fullName: 'Тестова Алина' },
              group: null,
              branch: { id: 'br1', name: 'Центр' },
            },
          ],
          upcomingTrialsTotal: 3,
          notBooked: 5,
          awaitingPayment: { count: 2, amount: '60000.00' },
        },
      }),
    );
    renderWithAuth('/', { status: 'authenticated', user: user([]) });
    const trials = await screen.findByTestId('home-trials');
    expect(within(trials).getByRole('link', { name: /Тестова Алина/ })).toHaveAttribute(
      'href',
      '/children/c1',
    );
    expect(screen.getByText('Показаны 1 из 3')).toBeInTheDocument();
    expect(screen.getByTestId('home-not-booked')).toHaveAttribute(
      'href',
      '/children?trial=NOT_BOOKED',
    );
    expect(screen.getByTestId('home-not-booked')).toHaveTextContent('5');
    expect(screen.getByTestId('home-awaiting')).toHaveAttribute(
      'href',
      '/finance?tab=awaiting&mine=1',
    );
  });

  it('МОП: без пробных — честная пустая подпись; без права на финансы плитки оплаты нет', async () => {
    api.summary.mockResolvedValue(
      base({
        widgets: ['MOP'],
        mop: { upcomingTrials: [], upcomingTrialsTotal: 0, notBooked: 0, awaitingPayment: null },
      }),
    );
    renderWithAuth('/', { status: 'authenticated', user: user([]) });
    expect(await screen.findByTestId('home-trials-empty')).toBeInTheDocument();
    expect(screen.queryByTestId('home-awaiting')).not.toBeInTheDocument();
  });

  it('виджеты выводятся в порядке widgets; null-блоки скрыты', async () => {
    api.summary.mockResolvedValue(
      base({
        widgets: ['ADMIN', 'MANAGER', 'MOP'],
        admin: { debtors: { count: 4, amount: '120000.00' }, renewalsDue: null },
        manager: { kpi: true, reports: false, employees: true },
        mop: null,
      }),
    );
    renderWithAuth('/', { status: 'authenticated', user: user([]) });
    const root = await screen.findByTestId('home-widgets');
    const ids = within(root)
      .getAllByTestId(/^widget-/)
      .map((e) => e.getAttribute('data-testid'));
    expect(ids).toEqual(['widget-home-admin', 'widget-home-manager']);
    expect(screen.getByTestId('home-debtors')).toHaveAttribute('href', '/finance?tab=debtors');
    expect(screen.queryByTestId('home-renewals')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Дашборд руководителя/ })).toHaveAttribute(
      'href',
      '/analytics/dashboard',
    );
    expect(screen.queryByRole('link', { name: /^Отчёты/ })).not.toBeInTheDocument();
  });

  it('админ: продления ведут в реестр с фильтром «заканчиваются в этом месяце»', async () => {
    api.summary.mockResolvedValue(
      base({
        widgets: ['ADMIN'],
        admin: { debtors: { count: 0, amount: '0.00' }, renewalsDue: 9 },
      }),
    );
    renderWithAuth('/', { status: 'authenticated', user: user([]) });
    expect(await screen.findByTestId('home-renewals')).toHaveAttribute(
      'href',
      '/enrollments/registry?ending=1',
    );
  });

  it('учёт: счётчики и подсказка, если закрепления не настроены', async () => {
    api.summary.mockResolvedValue(
      base({
        widgets: ['ACCOUNTING'],
        accounting: accounting({ hasAssignments: false, assignedCoaches: [] }),
      }),
    );
    renderWithAuth('/', { status: 'authenticated', user: user(['tasks.configure']) });
    expect(await screen.findByTestId('home-no-assignments')).toHaveTextContent(
      'Закрепления за тренерами не настроены',
    );
    expect(screen.getByRole('link', { name: /закрепления учёта/ })).toHaveAttribute(
      'href',
      '/settings/task-settings',
    );
    expect(screen.getByTestId('home-acc-tasks')).toHaveTextContent('4');
    expect(screen.getByTestId('home-acc-transfers')).toHaveAttribute(
      'href',
      '/enrollments/transfers?mine=1',
    );
  });

  it('ошибка загрузки показывает повтор', async () => {
    api.summary.mockRejectedValueOnce(new Error('boom'));
    api.summary.mockResolvedValue(base({ widgets: [] }));
    renderWithAuth('/', { status: 'authenticated', user: user([]) });
    const retry = await screen.findByRole('button', { name: /Повторить/ });
    await userEvent.click(retry);
    await waitFor(() => expect(api.summary).toHaveBeenCalledTimes(2));
  });
});

describe('Переключатель «Мои группы / Все» (У1)', () => {
  const registry = '/enrollments/registry';
  const services = ['services.read', 'children.read'];

  it('не показывается без прав учёта', async () => {
    renderWithAuth(registry, { status: 'authenticated', user: user(services) });
    await screen.findByRole('search');
    expect(screen.queryByTestId('my-groups-toggle')).not.toBeInTheDocument();
  });

  it('сотрудник учёта: включает mine в запросе и видит подсказку при отсутствии закреплений', async () => {
    api.acc.mockResolvedValue(accounting({ hasAssignments: false, assignedCoaches: [] }));
    renderWithAuth(registry, {
      status: 'authenticated',
      user: user([...services, 'finance.recalc.request']),
    });
    const toggle = await screen.findByTestId('my-groups-toggle');
    expect(await screen.findByTestId('no-assignments')).toHaveTextContent(
      'Закрепления за тренерами не настроены',
    );
    await userEvent.click(within(toggle).getByRole('button', { name: 'Мои группы' }));
    expect(within(toggle).getByRole('button', { name: 'Мои группы' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });
});
