import type {
  ClientWorkMetrics,
  CoachDashboard,
  ClientWorkReport,
  ClientWorkSeries,
  CoachMetrics,
  CurrentUser,
  RatioMetric,
} from '@izumrud/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithAuth, testUser } from '@/test/render';
import { ApiError } from '@/shared/api/errors';
import { formatMoney } from '@/shared/lib/format';

const clientWorkMock = vi.fn();
const seriesMock = vi.fn();
const settingsMock = vi.fn();
const coachesMock = vi.fn();
const dashboardMock = vi.fn();
const myDashboardMock = vi.fn();
const departmentsMock = vi.fn();
const catalogCoachesMock = vi.fn();

vi.mock('@/shared/api/analytics-api', () => ({
  analyticsApi: {
    clientWork: (...a: unknown[]) => clientWorkMock(...a),
    series: (...a: unknown[]) => seriesMock(...a),
    settings: (...a: unknown[]) => settingsMock(...a),
    updateSettings: vi.fn(),
    coaches: (...a: unknown[]) => coachesMock(...a),
    coachDashboard: (...a: unknown[]) => dashboardMock(...a),
    myCoachDashboard: (...a: unknown[]) => myDashboardMock(...a),
  },
}));
vi.mock('@/shared/api/employees-api', () => ({
  employeesApi: { departments: (...a: unknown[]) => departmentsMock(...a) },
}));
vi.mock('@/shared/api/enrollments-api', () => ({
  catalogApi: { coaches: (...a: unknown[]) => catalogCoachesMock(...a) },
}));
vi.mock('@/shared/api/children-api', () => ({
  accessBranchesApi: { list: vi.fn().mockResolvedValue([]) },
}));
vi.mock('@/shared/api/organizations-api', () => ({
  organizationsApi: { accessible: vi.fn().mockResolvedValue([]) },
}));
vi.mock('@/shared/api/endpoints', () => ({
  healthApi: { ready: vi.fn() },
  auditApi: {},
  accessApi: { roles: vi.fn().mockResolvedValue([]) },
  authApi: {},
}));

const ok = (percent: string): RatioMetric => ({
  status: 'OK',
  percent,
  numerator: 1,
  denominator: 2,
});
const noData: RatioMetric = {
  status: 'NO_DATA',
  percent: null,
  numerator: null,
  denominator: null,
};

function metrics(over: Partial<ClientWorkMetrics> = {}): ClientWorkMetrics {
  return {
    assignedChildren: 10,
    activeClients: 8,
    renewal: ok('80.0'),
    retention: { ...ok('96.0'), targetPercent: '95.0', meetsTarget: true },
    timelyPayment: { status: 'OK', percent: '70.0', numerator: '1.00', denominator: '2.00' },
    coverage: ok('55.0'),
    churn: { count: 1, percent: '12.5', status: 'OK' },
    risks: { status: 'OK', inPeriod: 3, atEnd: 2 },
    resolvedRisks: { status: 'OK', value: 1 },
    returningClients: { status: 'METHOD_NOT_APPROVED', value: null },
    taskCompletion: {
      status: 'METHOD_NOT_APPROVED',
      percent: null,
      numerator: null,
      denominator: null,
    },
    ...over,
  };
}

const report = (total: ClientWorkMetrics): ClientWorkReport => ({
  organizationId: 'o1',
  period: { from: '2026-12-01', to: '2026-12-12' },
  retentionTargetPercent: '95.0',
  total,
  byAdmin: [{ admin: { id: 'a1', fullName: 'Админ Один' }, branch: null, metrics: total }],
  byBranch: [{ admin: null, branch: { id: 'b1', name: 'Филиал Один' }, metrics: total }],
});

const series: ClientWorkSeries = {
  organizationId: 'o1',
  retentionTargetPercent: '95.0',
  items: [
    {
      month: '2026-10',
      renewal: ok('80.0'),
      retention: { ...ok('90.0'), targetPercent: '95.0', meetsTarget: false },
    },
    {
      month: '2026-11',
      renewal: ok('85.0'),
      retention: { ...noData, targetPercent: '95.0', meetsTarget: null },
    },
  ],
};

const user = (permissions: CurrentUser['permissions']): CurrentUser => ({
  ...testUser,
  permissions,
});
const auth = (permissions: CurrentUser['permissions']) => ({
  status: 'authenticated' as const,
  user: user(permissions),
});

beforeEach(() => {
  vi.clearAllMocks();
  departmentsMock.mockResolvedValue([
    {
      id: 'd1',
      organizationId: 'o1',
      name: 'Тренерский отдел',
      parentId: null,
      headEmployee: null,
      status: 'ACTIVE',
    },
  ]);
  catalogCoachesMock.mockResolvedValue([]);
  seriesMock.mockResolvedValue(series);
  settingsMock.mockResolvedValue({
    organizationId: 'o1',
    retentionTargetPercent: '95.0',
    lowAttendanceRiskEnabled: false,
    noMedicalClearanceRiskEnabled: false,
  });
});

describe('client work analytics', () => {
  it('renders NO_DATA and METHOD_NOT_APPROVED as text, never as 0', async () => {
    clientWorkMock.mockResolvedValue(report(metrics({ renewal: noData, coverage: noData })));
    renderWithAuth('/analytics/client-work', auth(['client_work.analytics.read']));
    const kpis = await screen.findByTestId('client-work-kpis');
    expect(within(kpis).getAllByText('Нет данных').length).toBeGreaterThanOrEqual(2);
    expect(within(kpis).getAllByText('Показатель пока не рассчитывается')).toHaveLength(2);
    expect(within(kpis).queryByText('0 %')).toBeNull();
    expect(within(kpis).getByText('цель 95.0 %', { exact: false })).toBeTruthy();
  });

  it('draws renewal and retention as two separate lines with a gap for NO_DATA', async () => {
    clientWorkMock.mockResolvedValue(report(metrics()));
    renderWithAuth('/analytics/client-work', auth(['client_work.analytics.read']));
    const chart = await screen.findByTestId('monthly-chart');
    expect(within(chart).getByTestId('series-renewal').querySelectorAll('polyline')).toHaveLength(
      1,
    );
    // удержание: одна точка и пропуск — линия не рисуется, нулевой точки нет
    expect(within(chart).getByTestId('series-retention').querySelectorAll('circle')).toHaveLength(
      1,
    );
  });

  it('shows settings only with client_work.configure', async () => {
    clientWorkMock.mockResolvedValue(report(metrics()));
    const { unmount } = renderWithAuth(
      '/analytics/client-work',
      auth(['client_work.analytics.read']),
    );
    await screen.findByTestId('client-work-kpis');
    expect(screen.queryByText('Настройки аналитики')).toBeNull();
    unmount();
    renderWithAuth(
      '/analytics/client-work',
      auth(['client_work.analytics.read', 'client_work.configure']),
    );
    expect(await screen.findByText('Настройки аналитики')).toBeTruthy();
    expect(await screen.findByLabelText('Риск: посещаемость ниже порога')).toBeTruthy();
  });

  it('forbids the page without permission', async () => {
    renderWithAuth('/analytics/client-work', auth([]));
    await waitFor(() => expect(screen.queryByTestId('client-work-kpis')).toBeNull());
    expect(clientWorkMock).not.toHaveBeenCalled();
  });
});

const coach = (over: Partial<CoachMetrics> = {}): CoachMetrics => ({
  coach: { id: 'c1', fullName: 'Тренер Один' },
  employeeId: null,
  children: 5,
  groups: 2,
  attendance: ok('90.0'),
  renewal: ok('80.0'),
  retention: { ...ok('96.0'), targetPercent: '95.0', meetsTarget: true },
  churn: { count: 0, percent: '0.0', status: 'OK' },
  trials: { bookings: 3, attended: 2, noShow: 1 },
  debts: null,
  turnover: null,
  certificatesChecked: false,
  attention: [],
  ...over,
});

describe('client work drill-down', () => {
  it('links admin rows to the children list filtered by responsible admin', async () => {
    clientWorkMock.mockResolvedValue(report(metrics()));
    renderWithAuth(
      '/analytics/client-work?branchId=b1',
      auth(['client_work.analytics.read', 'children.read']),
    );
    const link = await screen.findByRole('link', {
      name: 'Открыть действующих детей администратора Админ Один',
    });
    const href = new URL(link.getAttribute('href') ?? '', 'http://x');
    expect(href.pathname).toBe('/children');
    expect(href.searchParams.get('responsibleAdminId')).toBe('a1');
    expect(href.searchParams.get('status')).toBe('ACTIVE');
    expect(href.searchParams.get('branchId')).toBe('b1');
  });

  it('hides the admin drill-down without children.read', async () => {
    clientWorkMock.mockResolvedValue(report(metrics()));
    renderWithAuth('/analytics/client-work', auth(['client_work.analytics.read']));
    await screen.findByTestId('client-work-kpis');
    expect(screen.queryByText('Дети администратора')).toBeNull();
  });
});

describe('coaches analytics summary', () => {
  const coachesReport = (items: CoachMetrics[], financeVisible = false) => ({
    organizationId: 'o1',
    period: { from: '2026-12-01', to: '2026-12-12' },
    retentionTargetPercent: '90.0',
    financeVisible,
    items,
  });

  it('hides finance columns when financeVisible is false', async () => {
    coachesMock.mockResolvedValue(coachesReport([coach()]));
    renderWithAuth('/coaches/analytics', auth(['coaches.analytics.read']));
    await screen.findByTestId('coaches-table');
    expect(screen.queryByRole('columnheader', { name: /^Долги/ })).toBeNull();
    expect(screen.queryByRole('columnheader', { name: /^Оборот/ })).toBeNull();
    // цель удержания — из отчёта организации, а не константа
    expect(screen.getByTestId('retention-target').textContent).toContain('90.0 %');
  });

  it('shows debts and turnover status when financeVisible', async () => {
    coachesMock.mockResolvedValue(
      coachesReport(
        [
          coach({
            debts: { children: 2, amount: '1500.00' },
            turnover: { status: 'METHOD_NOT_APPROVED', amount: null },
          }),
        ],
        true,
      ),
    );
    renderWithAuth('/coaches/analytics', auth(['coaches.analytics.read']));
    await screen.findByTestId('coaches-table');
    expect(screen.getByRole('columnheader', { name: /^Долги/ })).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: /^Оборот/ })).toBeTruthy();
    // Testing Library нормализует пробелы в тексте узла (в т. ч. неразрывные), но не в строке-образце.
    expect(screen.getByText(`2 · ${formatMoney('1500.00')}`.replace(/\s+/g, ' '))).toBeTruthy();
    expect(screen.getByText('Показатель пока не рассчитывается')).toBeTruthy();
  });

  it('renders attention reasons from the server only', async () => {
    coachesMock.mockResolvedValue(
      coachesReport([
        // удержание ниже цели, но сервер не вернул причин — клиент не додумывает
        coach({
          retention: { ...ok('50.0'), targetPercent: '90.0', meetsTarget: false },
          attention: [],
        }),
        coach({
          coach: { id: 'c2', fullName: 'Тренер Два' },
          attention: ['CERTIFICATE_EXPIRED', 'TASKS_OVERDUE'],
        }),
      ]),
    );
    renderWithAuth('/coaches/analytics', auth(['coaches.analytics.read']));
    await screen.findByTestId('coaches-table');
    const lists = screen.getAllByTestId('attention');
    expect(lists).toHaveLength(1);
    expect(within(lists[0]!).getByText('Справка истекла')).toBeTruthy();
    expect(within(lists[0]!).getByText('Просроченные задачи')).toBeTruthy();
    expect(screen.queryByText('Удержание ниже цели')).toBeNull();
  });

  it('passes department and coach filters from the URL and links the employee card', async () => {
    coachesMock.mockResolvedValue(coachesReport([coach({ employeeId: 'e1' })]));
    renderWithAuth(
      '/coaches/analytics?from=2026-11-01&to=2026-11-30&departmentId=d1&coachId=c1',
      auth(['coaches.analytics.read', 'employees.read', 'groups.read']),
    );
    await screen.findByTestId('coaches-table');
    expect(coachesMock).toHaveBeenCalledWith(
      expect.objectContaining({
        from: '2026-11-01',
        to: '2026-11-30',
        departmentId: 'd1',
        coachId: 'c1',
      }),
    );
    expect(departmentsMock).toHaveBeenCalled();
    expect(screen.getByRole('combobox', { name: 'Подразделение' })).toBeTruthy();
    expect(
      screen
        .getByRole('link', { name: 'Открыть карточку сотрудника Тренер Один' })
        .getAttribute('href'),
    ).toBe('/employees/e1');
  });

  it('does not request departments without employees.read', async () => {
    coachesMock.mockResolvedValue(coachesReport([coach({ employeeId: 'e1' })]));
    renderWithAuth('/coaches/analytics', auth(['coaches.analytics.read']));
    await screen.findByTestId('coaches-table');
    expect(departmentsMock).not.toHaveBeenCalled();
    expect(screen.queryByRole('combobox', { name: 'Подразделение' })).toBeNull();
    expect(screen.queryByRole('link', { name: /Открыть карточку сотрудника/ })).toBeNull();
  });
});

function dashboard(over: Partial<CoachDashboard> = {}): CoachDashboard {
  return {
    organizationId: 'o1',
    period: { from: '2026-12-01', to: '2026-12-12' },
    retentionTargetPercent: '95.0',
    financeVisible: false,
    coach: { id: 'c1', fullName: 'Тренер Один', employeeId: null, branches: [] },
    metrics: coach(),
    groups: [
      {
        id: 'g1',
        name: 'Группа А',
        branch: { id: 'b1', name: 'Филиал Один' },
        children: 6,
        capacity: 20,
        freePlaces: 14,
        fillPercent: '30.0',
        attendance: ok('87.5'),
      },
    ],
    load: ok('30.0'),
    lessons: { held: 10, upcoming: 2, cancelled: 0 },
    ranks: { submitted: 0, assigned: 0, pending: 0 },
    certificates: { visible: false, items: null },
    tasks: { open: 1, overdue: 0 },
    payroll: { link: null },
    ...over,
  };
}

describe('coach dashboard (detail)', () => {
  it('uses the dashboard endpoint, shows MANAGE payroll link and NO_DATA vs 0', async () => {
    dashboardMock.mockResolvedValue(
      dashboard({
        payroll: { link: 'MANAGE' },
        metrics: coach({
          renewal: noData,
          churn: { count: 0, percent: '0.0', status: 'OK' },
        }),
      }),
    );
    renderWithAuth(
      '/coaches/analytics/c1?from=2026-12-01&to=2026-12-12',
      auth(['coaches.analytics.read']),
    );
    const kpis = await screen.findByTestId('coach-kpis');
    expect(dashboardMock).toHaveBeenCalledWith(
      'c1',
      expect.objectContaining({ from: '2026-12-01', to: '2026-12-12' }),
    );
    expect(within(within(kpis).getByLabelText('Продление')).getByText('Нет данных')).toBeTruthy();
    expect(within(within(kpis).getByLabelText('Отток')).getByText('0 (0 %)')).toBeTruthy();
    expect(
      within(screen.getByTestId('coach-payroll'))
        .getByRole('link', { name: /Ведомости зарплаты/ })
        .getAttribute('href'),
    ).toBe('/payroll');
    // справки скрыты, если сервер их не показывает
    expect(screen.queryByTestId('coach-certificates')).toBeNull();
    // загрузка групп
    const groups = screen.getByTestId('coach-groups');
    expect(within(groups).getByText('6 / 20')).toBeTruthy();
    expect(within(groups).getByText('30 %')).toBeTruthy();
  });

  it('hides the payroll section when link is null and shows visible certificates', async () => {
    dashboardMock.mockResolvedValue(
      dashboard({
        certificates: {
          visible: true,
          items: [{ type: 'TB_CERT', status: 'EXPIRED', validUntil: '2026-11-01' }],
        },
      }),
    );
    renderWithAuth('/coaches/analytics/c1', auth(['coaches.analytics.read']));
    const certs = await screen.findByTestId('coach-certificates');
    expect(within(certs).getByText('Истекла')).toBeTruthy();
    expect(within(certs).getByText('01.11.2026')).toBeTruthy();
    expect(screen.queryByTestId('coach-payroll')).toBeNull();
  });
});

describe('my coach dashboard', () => {
  it('shows the not-linked state on 404', async () => {
    myDashboardMock.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'Тренер не найден'));
    renderWithAuth('/me/coach-dashboard', auth(['schedule.read.own']));
    expect(await screen.findByText('Учётная запись не связана с тренером')).toBeTruthy();
  });

  it('shows OWN payroll link and quick actions only for permitted routes', async () => {
    myDashboardMock.mockResolvedValue(
      dashboard({
        payroll: { link: 'OWN' },
        metrics: coach({ attention: ['RETENTION_NO_DATA'] }),
      }),
    );
    renderWithAuth(
      '/me/coach-dashboard',
      auth(['schedule.read.own', 'attendance.mark.own', 'payroll.read.own']),
    );
    const payroll = await screen.findByTestId('coach-payroll');
    expect(
      within(payroll)
        .getByRole('link', { name: /Мой расчётный лист/ })
        .getAttribute('href'),
    ).toBe('/me/payslips');
    const qa = screen.getByTestId('quick-actions');
    expect(
      within(qa)
        .getByRole('link', { name: /Открыть занятие и отметить посещаемость/ })
        .getAttribute('href'),
    ).toBe('/attendance');
    expect(within(qa).queryByRole('link', { name: /Подать заявку на разряд/ })).toBeNull();
    expect(within(qa).queryByRole('link', { name: /Мои замены/ })).toBeNull();
    expect(screen.getByText('Нет данных по удержанию')).toBeTruthy();
  });

  it('forbids the page without schedule.read.own or coaches.analytics.read', async () => {
    renderWithAuth('/me/coach-dashboard', auth([]));
    await waitFor(() => expect(screen.queryByTestId('coach-kpis')).toBeNull());
    expect(myDashboardMock).not.toHaveBeenCalled();
  });
});
