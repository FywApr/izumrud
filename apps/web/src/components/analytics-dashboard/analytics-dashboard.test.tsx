import type {
  CapacityRanking,
  CurrentUser,
  KpiBranchTable,
  KpiCard,
  KpiDashboard,
  KpiFinanceBlock,
  KpiGroupTable,
} from '@izumrud/shared';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/shared/api/errors';
import { renderWithAuth, testUser } from '@/test/render';
import { formatMoney } from '@/shared/lib/format';

const api = {
  dashboard: vi.fn(),
  finance: vi.fn(),
  branches: vi.fn(),
  groups: vi.fn(),
  childDrill: vi.fn(),
  capacityRanking: vi.fn(),
  branchAnalytics: vi.fn(),
  employees: vi.fn(),
  trials: vi.fn(),
  createSnapshot: vi.fn(),
  snapshots: vi.fn(),
  snapshot: vi.fn(),
};
vi.mock('@/shared/api/analytics-dashboard-api', () => ({
  analyticsDashboardApi: {
    dashboard: (...a: unknown[]) => api.dashboard(...a),
    finance: (...a: unknown[]) => api.finance(...a),
    branches: (...a: unknown[]) => api.branches(...a),
    groups: (...a: unknown[]) => api.groups(...a),
    childDrill: (...a: unknown[]) => api.childDrill(...a),
    capacityRanking: (...a: unknown[]) => api.capacityRanking(...a),
    branchAnalytics: (...a: unknown[]) => api.branchAnalytics(...a),
    employees: (...a: unknown[]) => api.employees(...a),
    trials: (...a: unknown[]) => api.trials(...a),
    createSnapshot: (...a: unknown[]) => api.createSnapshot(...a),
    snapshots: (...a: unknown[]) => api.snapshots(...a),
    snapshot: (...a: unknown[]) => api.snapshot(...a),
  },
}));
vi.mock('@/shared/api/children-api', () => ({
  accessBranchesApi: {
    list: vi
      .fn()
      .mockResolvedValue([
        { id: 'b1', name: 'Филиал Тестовый', organization: { id: 'o1', name: 'Орг', type: 'OWN' } },
      ]),
  },
}));
vi.mock('@/shared/api/organizations-api', () => ({
  organizationsApi: {
    accessible: vi.fn().mockResolvedValue([{ id: 'o1', name: 'Орг', type: 'OWN' }]),
  },
}));
vi.mock('@/shared/api/endpoints', () => ({
  healthApi: { ready: vi.fn() },
  auditApi: {},
  accessApi: { roles: vi.fn().mockResolvedValue([]) },
  authApi: {},
}));
vi.mock('@/shared/api/reports-api', () => ({
  reportsApi: {
    drill: vi
      .fn()
      .mockResolvedValue({ columns: [], rows: [], total: 0, sum: null, page: 1, pageSize: 50 }),
  },
}));

const auth = (permissions: string[]) => ({
  status: 'authenticated' as const,
  user: { ...testUser, permissions: permissions as CurrentUser['permissions'] },
});

const period = { from: '2026-12-01', to: '2026-12-17' };
const methodology = (over: Partial<KpiCard['methodology']> = {}) => ({
  id: 'M1',
  text: 'Текст методики',
  basis: 'TZ' as const,
  questionId: null,
  ...over,
});
const card = (over: Partial<KpiCard>): KpiCard => ({
  code: 'ACTIVE_CHILDREN',
  label: 'Действующие дети',
  status: 'OK',
  value: '120',
  unit: 'COUNT',
  period,
  previous: { period: { from: '2026-11-01', to: '2026-11-17' }, status: 'OK', value: '110' },
  delta: '10',
  components: [],
  source: 'Услуги детей',
  methodology: methodology(),
  reason: null,
  drills: [],
  ...over,
});

const dashboardData = (cards: KpiCard[]): KpiDashboard => ({
  organizationId: 'o1',
  branchId: null,
  period,
  previousPeriod: period,
  cards,
  notes: [],
  computedAt: '2026-12-17T10:00:00Z',
});

const cell = (value: string | null, status: 'OK' | 'NO_DATA' = 'OK') => ({
  status,
  value,
  reason: null,
  questionId: null,
});

const emptyFinance = (): KpiFinanceBlock => {
  const c = (code: string, label: string) =>
    card({ code, label, status: 'NO_DATA', value: null, delta: null });
  return {
    organizationId: 'o1',
    branchId: null,
    period,
    charged: c('CHARGED', 'Начислено'),
    paid: c('PAID', 'Оплачено'),
    turnover: c('TURNOVER', 'Оборот'),
    debt: c('DEBT_FIN', 'Задолженность (финансы)'),
    positiveBalances: c('BALANCES', 'Положительные остатки'),
    fot: {
      status: 'NO_ACCESS',
      reason: null,
      accrued: null,
      net: null,
      paidOut: null,
      unpaid: null,
      withheld: cell(null, 'NO_DATA'),
      fotToTurnover: cell(null, 'NO_DATA'),
      byBranch: cell(null, 'NO_DATA'),
      byRole: [],
      byMonth: [],
      source: 'Ведомости',
      methodology: methodology(),
    },
    notes: [],
  };
};

const branchTable = (): KpiBranchTable => ({
  organizationId: 'o1',
  period,
  notes: [],
  rows: [
    {
      branchId: 'b1',
      name: 'Филиал Тестовый',
      analyticsPath: '/analytics/branches/b1',
      children: cell('12'),
      groups: cell('3'),
      avgLoad: cell('55.5'),
      mainServicesTurnover: cell('1000.00'),
      renewal: cell(null, 'NO_DATA'),
      retention: cell(null, 'NO_DATA'),
      attendance: cell(null, 'NO_DATA'),
      debt: cell('0.00'),
    },
  ],
});
const groupTable = (): KpiGroupTable => ({
  organizationId: 'o1',
  branchId: null,
  period,
  rows: [],
  page: 1,
  pageSize: 50,
  total: 0,
});

const DASH_PERMS = ['analytics.kpi.read', 'analytics.reports.read', 'children.read'];

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  api.finance.mockResolvedValue(emptyFinance());
  api.branches.mockResolvedValue(branchTable());
  api.groups.mockResolvedValue(groupTable());
});

describe('management dashboard', () => {
  it('shows status with question id and no number for a METHODOLOGY_PENDING card', async () => {
    api.dashboard.mockResolvedValue(
      dashboardData([
        card({
          code: 'RETENTION',
          label: 'Удержание',
          status: 'METHODOLOGY_PENDING',
          value: null,
          unit: 'PERCENT',
          delta: null,
          previous: null,
          methodology: methodology({ basis: 'PENDING', questionId: 'Q-AN-01' }),
          reason: 'Методика не утверждена',
        }),
      ]),
    );
    renderWithAuth('/analytics/dashboard', auth(DASH_PERMS));
    const section = await screen.findByTestId('kpi-card-RETENTION');
    expect(within(section).getByText('Не рассчитывается — методика на согласовании')).toBeTruthy();
    // Код открытого вопроса не выводится в тексте карточки.
    expect(within(section).queryByText(/Q-AN-01/)).toBeNull();
    expect(within(section).queryByTestId('kpi-value')).toBeNull();
    expect(within(section).queryByText(/\d\s?%/)).toBeNull();
    expect(within(section).queryByText('0')).toBeNull();
  });

  it('shows the access label for a NO_ACCESS card', async () => {
    api.dashboard.mockResolvedValue(
      dashboardData([
        card({
          code: 'MAIN_SERVICES_TURNOVER',
          label: 'Оборот основных услуг',
          status: 'NO_ACCESS',
          value: null,
          unit: 'MONEY_KZT',
          delta: null,
          previous: null,
        }),
      ]),
    );
    renderWithAuth('/analytics/dashboard', auth(DASH_PERMS));
    const section = await screen.findByTestId('kpi-card-MAIN_SERVICES_TURNOVER');
    expect(within(section).getByText('Нет доступа')).toBeTruthy();
    expect(within(section).queryByTestId('kpi-value')).toBeNull();
  });

  it('renders period, unit, source, dynamics and the methodology popover for an OK card', async () => {
    api.dashboard.mockResolvedValue(dashboardData([card({})]));
    renderWithAuth('/analytics/dashboard', auth(DASH_PERMS));
    const section = await screen.findByTestId('kpi-card-ACTIVE_CHILDREN');
    expect(within(section).getByTestId('kpi-value').textContent).toBe('120');
    expect(within(section).getByTestId('kpi-delta').textContent).toBe('+10');
    // Технический источник не выводится на карточке: он в popover и по-русски.
    expect(within(section).queryByText(/Услуги детей/)).toBeNull();
    fireEvent.click(
      within(section).getByRole('button', { name: 'Методика показателя: Действующие дети' }),
    );
    expect(await screen.findByText('Текст методики')).toBeTruthy();
    expect(screen.getByText(/Источник: Карточки детей и их услуги/)).toBeTruthy();
    expect(screen.getByText(/Единица: количество/)).toBeTruthy();
  });

  it('opens the child-list drill from a card', async () => {
    api.dashboard.mockResolvedValue(
      dashboardData([
        card({
          drills: [
            {
              label: 'Список детей',
              target: {
                kind: 'LIST',
                endpoint: '/analytics/dashboard/drill/active-children',
                params: { from: period.from, to: period.to, organizationId: 'o1' },
              },
            },
          ],
        }),
      ]),
    );
    api.childDrill.mockResolvedValue({
      card: 'active-children',
      period,
      total: 1,
      flagged: null,
      page: 1,
      pageSize: 50,
      rows: [{ childId: 'c1', childCode: 'CH-0001', branchId: 'b1', flag: null }],
    });
    renderWithAuth('/analytics/dashboard', auth(DASH_PERMS));
    fireEvent.click(await screen.findByRole('button', { name: 'Список детей' }));
    expect(await screen.findByText('CH-0001')).toBeTruthy();
    expect(api.childDrill).toHaveBeenCalledWith(
      '/analytics/dashboard/drill/active-children',
      expect.objectContaining({ organizationId: 'o1' }),
      1,
      50,
    );
  });

  it('disables the report drill without analytics.reports.read', async () => {
    api.dashboard.mockResolvedValue(
      dashboardData([
        card({
          drills: [
            {
              label: 'Детализация оборота',
              target: {
                kind: 'REPORT_DRILL',
                endpoint: '/reports/drill',
                request: {
                  query: { dataset: 'payments' } as never,
                  rowKeys: {},
                  measure: 'amount',
                },
              },
            },
          ],
        }),
      ]),
    );
    renderWithAuth('/analytics/dashboard', auth(['analytics.kpi.read']));
    const button = await screen.findByRole('button', { name: 'Детализация оборота' });
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });

  it('navigates from a branch row to the branch analytics page', async () => {
    api.dashboard.mockResolvedValue(dashboardData([card({})]));
    api.branchAnalytics.mockResolvedValue({
      organizationId: 'o1',
      branch: { id: 'b1', name: 'Филиал Тестовый' },
      dashboard: dashboardData([card({ code: 'X1', label: 'Карточка филиала' })]),
      capacity: null,
      groups: groupTable(),
      recommendations: [],
    });
    renderWithAuth('/analytics/dashboard', auth(DASH_PERMS));
    fireEvent.click(
      await screen.findByRole('link', { name: 'Аналитика филиала: Филиал Тестовый' }),
    );
    expect(
      await screen.findByRole('heading', { name: 'Аналитика филиала: Филиал Тестовый', level: 1 }),
    ).toBeTruthy();
    expect(await screen.findByTestId('kpi-card-X1')).toBeTruthy();
    expect(api.branchAnalytics).toHaveBeenCalledWith(
      'b1',
      expect.objectContaining({ organizationId: 'o1' }),
    );
  });

  it('keeps money values as strings and separates the positive balances note', async () => {
    api.dashboard.mockResolvedValue(dashboardData([card({})]));
    const fin = emptyFinance();
    fin.charged = card({
      code: 'CHARGED',
      label: 'Начислено',
      unit: 'MONEY_KZT',
      value: '1234.50',
      delta: null,
      previous: null,
    });
    api.finance.mockResolvedValue(fin);
    renderWithAuth('/analytics/dashboard', auth(DASH_PERMS));
    const charged = await screen.findByTestId('kpi-card-CHARGED');
    expect(within(charged).getByTestId('kpi-value').textContent).toBe(formatMoney('1234.50'));
    expect(await screen.findByText('Положительные остатки')).toBeTruthy();
  });

  it('shows an error state with retry when the dashboard fails', async () => {
    api.dashboard.mockRejectedValue(new Error('boom'));
    renderWithAuth('/analytics/dashboard', auth(DASH_PERMS));
    await waitFor(() => expect(screen.getAllByRole('alert').length).toBeGreaterThan(0));
  });

  it('forbids the page without analytics.kpi.read', async () => {
    renderWithAuth('/analytics/dashboard', auth([]));
    await waitFor(() => expect(screen.queryByText('Ключевые показатели')).toBeNull());
    expect(api.dashboard).not.toHaveBeenCalled();
  });
});

describe('capacity ranking', () => {
  it('renders both rankings, the noData list and recommendations', async () => {
    const row = (id: string, name: string) => ({
      branchId: id,
      name,
      availableHours: 100,
      occupiedHours: 40,
      freeHours: 60,
      loadPercent: '40.0',
      groupCapacity: 30,
      groupEnrollments: 20,
      freePlaces: 10,
      hallsWithoutSchedule: [],
      analyticsPath: `/analytics/branches/${id}`,
    });
    const data: CapacityRanking = {
      organizationId: 'o1',
      period,
      largestReserve: [row('b1', 'Филиал Резерв')],
      limitedByHallsOrTime: [{ ...row('b2', 'Филиал Предел'), atOrAboveThreshold: null }],
      thresholdStatus: 'METHODOLOGY_PENDING',
      thresholdQuestionId: 'Q-AN-06',
      loadThresholdPercent: null,
      noData: [{ branchId: 'b3', name: 'Филиал Без Графика', reason: 'График залов не задан' }],
      recommendations: [
        {
          code: 'GROUP_FREE_PLACES',
          branchId: 'b1',
          fact: 'В группе 5 свободных мест',
          hallId: null,
          groupId: 'g1',
          window: null,
          value: 5,
        },
      ],
      rules: ['Правило расчёта'],
    };
    api.capacityRanking.mockResolvedValue(data);
    renderWithAuth('/analytics/capacity', auth(DASH_PERMS));
    expect(await screen.findByText('Филиал Резерв')).toBeTruthy();
    expect(screen.getByText('Филиал Предел')).toBeTruthy();
    const noData = screen.getByTestId('capacity-no-data');
    expect(within(noData).getByText('Филиал Без Графика')).toBeTruthy();
    expect(within(noData).getByText('График залов не задан')).toBeTruthy();
    expect(screen.getByText('В группе 5 свободных мест', { exact: false })).toBeTruthy();
    expect(screen.queryByText(/Q-AN-06/)).toBeNull();
    expect(screen.getAllByText(/не согласован с заказчиком/).length).toBeGreaterThan(0);
  });
});

describe('снимки показателей (ТЗ 2.5.8)', () => {
  const info = {
    id: 's1',
    kind: 'KPI' as const,
    organizationId: 'o1',
    month: '2026-11-01',
    version: 2,
    methodologyVersion: 'kpi-snapshot-v1',
    period: { from: '2026-11-01', to: '2026-11-30' },
    fixedAt: '2026-12-02T05:00:00.000Z',
    fixedBy: { id: 'u1', fullName: 'Тестов Админ' },
  };
  const view = () => ({
    ...info,
    sections: { fot: false },
    payload: {
      dashboard: dashboardData([
        card({
          code: 'ACTIVE_CHILDREN',
          drills: [
            {
              label: 'Список детей',
              target: { kind: 'CHILD_LIST', endpoint: '/x', params: {} },
            } as unknown as KpiCard['drills'][number],
          ],
        }),
      ]),
      branches: branchTable(),
      finance: emptyFinance(),
    },
  });
  const page = <T,>(items: T[]) => ({
    items,
    meta: { page: 1, pageSize: 20, total: items.length, totalPages: 1 },
  });
  const SNAP_PERMS = [...DASH_PERMS, 'analytics.snapshots.read', 'analytics.snapshots.manage'];

  beforeEach(() => {
    api.dashboard.mockResolvedValue(dashboardData([card({})]));
  });

  it('кнопки фиксации и списка видны только с правами', async () => {
    renderWithAuth('/analytics/dashboard', auth(DASH_PERMS));
    await screen.findByTestId('kpi-card-ACTIVE_CHILDREN');
    expect(screen.queryByTestId('snapshot-fix')).toBeNull();
    expect(screen.queryByTestId('snapshot-list')).toBeNull();
  });

  it('фиксация: один ключ повтора, месяц YYYY-MM-01, затем открывается снимок', async () => {
    api.createSnapshot.mockResolvedValue(view());
    api.snapshot.mockResolvedValue(view());
    api.snapshots.mockResolvedValue(page([info]));
    renderWithAuth('/analytics/dashboard', auth(SNAP_PERMS));
    await screen.findByTestId('kpi-card-ACTIVE_CHILDREN');
    await userEvent.click(await screen.findByTestId('snapshot-fix'));
    const dialog = await screen.findByRole('dialog', { name: 'Зафиксировать показатели за месяц' });
    fireEvent.change(within(dialog).getByLabelText('Месяц: месяц'), { target: { value: '11' } });
    await userEvent.click(within(dialog).getByTestId('snapshot-fix-submit'));
    await waitFor(() => expect(api.createSnapshot).toHaveBeenCalled());
    const body = api.createSnapshot.mock.calls[0]![0] as Record<string, string>;
    expect(body).toMatchObject({ organizationId: 'o1', month: '2026-11-01' });
    expect(body.requestKey).toMatch(/^[A-Za-z0-9._:-]{8,80}$/);
    const snap = await screen.findByTestId('snapshot-view');
    expect(within(snap).getByText('Тестов Админ')).toBeInTheDocument();
    expect(within(snap).getByText('kpi-snapshot-v1')).toBeInTheDocument();
    // зафиксированные значения не ведут в живую детализацию
    expect(within(snap).queryByRole('button', { name: 'Список детей' })).toBeNull();
  });

  it('список версий: период, версия, автор, методика; пустое состояние и ошибка', async () => {
    api.snapshots.mockResolvedValue(page([info]));
    api.snapshot.mockResolvedValue(view());
    renderWithAuth('/analytics/dashboard', auth(SNAP_PERMS));
    await userEvent.click(await screen.findByTestId('snapshot-list'));
    const sheet = await screen.findByRole('dialog');
    expect(await within(sheet).findByText('v2')).toBeInTheDocument();
    expect(within(sheet).getByText('Тестов Админ')).toBeInTheDocument();
    expect(within(sheet).getByText('kpi-snapshot-v1')).toBeInTheDocument();
    await userEvent.click(within(sheet).getByRole('button', { name: /Открыть: ноябрь 2026, v2/ }));
    expect(await within(sheet).findByTestId('snapshot-view')).toBeInTheDocument();
    expect(api.snapshot).toHaveBeenCalledWith('s1');
  });

  it('пустой список снимков', async () => {
    api.snapshots.mockResolvedValue(page([]));
    renderWithAuth('/analytics/dashboard', auth(SNAP_PERMS));
    await userEvent.click(await screen.findByTestId('snapshot-list'));
    expect(await screen.findByText('Снимков пока нет')).toBeInTheDocument();
  });

  it('ошибка сервера при фиксации показывается в диалоге', async () => {
    api.createSnapshot.mockRejectedValue(
      new ApiError(403, 'FORBIDDEN', 'Фиксация только на уровне организации'),
    );
    renderWithAuth('/analytics/dashboard', auth(SNAP_PERMS));
    await userEvent.click(await screen.findByTestId('snapshot-fix'));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByTestId('snapshot-fix-submit'));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Фиксация только на уровне организации',
    );
  });
});
