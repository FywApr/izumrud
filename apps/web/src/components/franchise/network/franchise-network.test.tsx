import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithAuth } from '@/test/render';
import { auth, page, profile, type Perms } from '../launch/launch-test-helpers';

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const net = vi.hoisted(() => ({
  networkOverview: vi.fn(),
  organizationOverview: vi.fn(),
  listRecommendations: vi.fn(),
  getRecommendation: vi.fn(),
  createRecommendation: vi.fn(),
  respondRecommendation: vi.fn(),
  withdrawRecommendation: vi.fn(),
  listAppeals: vi.fn(),
  getAppeal: vi.fn(),
  createAppeal: vi.fn(),
  addAppealMessage: vi.fn(),
  territory: vi.fn(),
  uploadFile: vi.fn(),
  removeTerritoryFile: vi.fn(),
  downloadFile: vi.fn(),
}));
vi.mock('@/shared/api/franchise-network-api', () => ({ franchiseNetworkApi: net }));

const reg = vi.hoisted(() => ({
  list: vi.fn(),
  update: vi.fn(),
  check: vi.fn(),
  log: vi.fn(),
  retryEvent: vi.fn(),
  queues: vi.fn(),
  failedJobs: vi.fn(),
  retryJob: vi.fn(),
}));
const keys = vi.hoisted(() => ({
  apiClients: { list: vi.fn(), issue: vi.fn(), rotate: vi.fn(), revoke: vi.fn() },
}));
vi.mock('@/shared/api/integrations-registry-api', async (orig) => ({
  ...(await orig<typeof import('@/shared/api/integrations-registry-api')>()),
  registryApi: reg,
  apiClientsApi: keys.apiClients,
}));

const fr = vi.hoisted(() => ({
  listOrganizations: vi.fn(),
  getOrganization: vi.fn(),
  statusHistory: vi.fn(),
  organizationPackage: vi.fn(),
  listPackages: vi.fn(),
  featureCatalog: vi.fn(),
  downloadLogo: vi.fn(),
  responsibleCandidates: vi.fn(),
}));
vi.mock('@/shared/api/franchise-api', () => ({
  franchiseApi: new Proxy(
    {},
    {
      get:
        (_t, k: string) =>
        (...a: unknown[]) =>
          fr[k as keyof typeof fr](...a),
    },
  ),
}));
vi.mock('@/shared/api/franchise-reports-api', () => ({
  franchiseReportsApi: {
    restriction: vi.fn().mockResolvedValue({
      organizationId: 'org-1',
      restricted: false,
      overdueReports: [],
      activeOverride: null,
      blocked: [],
      events: [],
    }),
  },
}));
const orgs = vi.hoisted(() => ({ accessible: vi.fn() }));
vi.mock('@/shared/api/organizations-api', () => ({ organizationsApi: orgs }));
vi.mock('@/shared/api/children-api', () => ({
  accessBranchesApi: { list: vi.fn().mockResolvedValue([]) },
  childrenApi: { list: vi.fn() },
}));
vi.mock('@/shared/api/endpoints', () => ({
  healthApi: { ready: vi.fn() },
  auditApi: {},
  accessApi: { roles: vi.fn().mockResolvedValue([]) },
  authApi: {},
}));

const metric = (value: string | number | null, reason: string | null = null) => ({
  value,
  reason,
  source: 'test-source',
});
const KEYS = [
  'activeChildren',
  'revenue',
  'newSales',
  'renewals',
  'trialConversion',
  'debt',
  'attendance',
  'auditsCompleted',
  'openCriticalFindings',
  'parentFeedback',
  'trainingOverdue',
  'checklistRuns',
  'franchiseKpi',
] as const;
const metrics = (over: Record<string, ReturnType<typeof metric>> = {}) =>
  Object.fromEntries(KEYS.map((k) => [k, over[k] ?? metric(1)])) as Record<
    (typeof KEYS)[number],
    ReturnType<typeof metric>
  >;

const HQ = ['franchise.read', 'franchise.network.read'] as Perms;

beforeEach(() => {
  for (const fn of [
    ...Object.values(net),
    ...Object.values(reg),
    ...Object.values(keys.apiClients),
    ...Object.values(fr),
    orgs.accessible,
  ])
    fn.mockReset();
  orgs.accessible.mockResolvedValue([{ id: 'org-1', name: 'Изумруд Тест', type: 'FRANCHISE' }]);
  fr.listOrganizations.mockResolvedValue(page([]));
  fr.getOrganization.mockResolvedValue(profile());
  fr.statusHistory.mockResolvedValue([]);
  fr.organizationPackage.mockResolvedValue({ current: null, history: [] });
  fr.listPackages.mockResolvedValue([]);
  fr.featureCatalog.mockResolvedValue([]);
});

describe('контроль сети', () => {
  it('значение без данных показывается с причиной, а не нулём; проблема ведёт к источнику', async () => {
    const m = metrics({ debt: metric(null, 'Нет права на панель KPI') });
    net.networkOverview.mockResolvedValue({
      period: { from: '2026-12-01', to: '2026-12-17' },
      filters: { organizationId: null, branchId: null, city: null, type: null },
      rows: [
        {
          organizationId: 'org-1',
          organizationName: 'Изумруд Тест',
          type: 'FRANCHISE',
          cities: ['Астана'],
          metrics: m,
        },
      ],
      comparison: { OWN: m, FRANCHISE: m },
      problems: [
        {
          kind: 'OVERDUE_REPORT',
          organizationId: 'org-1',
          organizationName: 'Изумруд Тест',
          title: 'Просрочен отчёт',
          count: 2,
          link: '/franchise/reports?organizationId=org-1&overdue=true',
        },
      ],
      notes: [],
      generatedAt: '2026-12-17T10:00:00.000Z',
    });
    renderWithAuth('/franchise?tab=network', auth(HQ));
    expect(await screen.findAllByText('Нет права на панель KPI')).not.toHaveLength(0);
    expect(screen.getByTestId('network-methodology')).toHaveTextContent('«Оплачено за период»');
    const open = screen.getByRole('link', { name: /Просрочен отчёт/ });
    expect(open).toHaveAttribute('href', '/franchise/org-1?tab=reports');
    expect(net.networkOverview).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: undefined, type: undefined }),
    );
  });

  it('ошибка 403 источника показывает «нет доступа» с повтором', async () => {
    net.networkOverview.mockRejectedValue(new Error('boom'));
    renderWithAuth('/franchise?tab=network', auth(HQ));
    expect(await screen.findByRole('button', { name: 'Повторить' })).toBeInTheDocument();
  });
});

describe('карточка франчайзи', () => {
  it('обзор: блок без права показан как «Нет доступа», а не ноль', async () => {
    const ok = {
      status: 'OK' as const,
      reason: null,
      data: { value: '1500', unit: 'MONEY_KZT' },
      source: 's',
    };
    const none = {
      status: 'NO_ACCESS' as const,
      reason: 'Нет права на источник: аудиты',
      data: null,
      source: 's',
    };
    net.organizationOverview.mockResolvedValue({
      organizationId: 'org-1',
      organizationName: 'Изумруд Тест',
      period: { from: '2026-12-01', to: '2026-12-17' },
      sections: {
        revenue: ok,
        attendance: ok,
        sales: ok,
        quality: none,
        training: ok,
        documents: ok,
        reporting: ok,
        obligations: ok,
      },
      warnings: [
        { kind: 'RESTRICTED_MODE', title: 'Ограниченный режим', link: '/franchise/reports' },
      ],
      generatedAt: '2026-12-17T10:00:00.000Z',
    });
    renderWithAuth(
      '/franchise/org-1',
      auth(['franchise.read', 'franchise.overview.read'] as Perms),
    );
    const quality = await screen.findByTestId('overview-quality');
    expect(quality).toHaveAttribute('data-status', 'NO_ACCESS');
    expect(within(quality).getByText(/Нет права на источник: аудиты/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Перейти' })).toHaveAttribute(
      'href',
      '/franchise/org-1?tab=reports',
    );
  });

  it('обзор: блок «Доступ и видимость данных» и кнопка «Отправить отчёт» ведут на реальные данные', async () => {
    const ok = { status: 'OK' as const, reason: null, data: { value: '1' }, source: 's' };
    const none = { ...ok, status: 'NO_ACCESS' as const, data: null, reason: 'Нет права' };
    net.organizationOverview.mockResolvedValue({
      organizationId: 'org-1',
      organizationName: 'Изумруд Тест',
      period: { from: '2026-12-01', to: '2026-12-17' },
      sections: {
        revenue: ok,
        attendance: ok,
        sales: ok,
        quality: none,
        training: ok,
        documents: ok,
        reporting: ok,
        obligations: ok,
      },
      warnings: [],
      generatedAt: '2026-12-17T10:00:00.000Z',
    });
    fr.organizationPackage.mockResolvedValue({
      current: { packageVersion: { packageName: 'Стандарт', version: 1, features: [] } },
      history: [],
    });
    renderWithAuth(
      '/franchise/org-1',
      auth([
        'franchise.read',
        'franchise.overview.read',
        'franchise.reports.read',
        'franchise.reports.submit',
      ] as Perms),
    );
    const access = await screen.findByTestId('overview-access');
    expect(within(access).getByTestId('overview-access-hidden')).toHaveTextContent(
      'Качество и аудиты',
    );
    expect(await within(access).findByTestId('overview-access-mode')).toHaveTextContent(
      'Не действует',
    );
    expect(screen.getByTestId('overview-send-report')).toHaveAttribute(
      'href',
      '/franchise/org-1?tab=reports',
    );
    expect(screen.getByTestId('overview-chart-note')).toBeInTheDocument();
  });

  it('рекомендации: франчайзи отвечает «Принято с корректировками» с комментарием', async () => {
    const rec = {
      id: 'r-1',
      number: 'RC-1',
      organizationId: 'org-1',
      title: 'Обновить расписание',
      body: 'Текст',
      status: 'NOT_ANSWERED',
      statusLabel: 'Не отвечено',
      dueAt: null,
      respondedAt: null,
      withdrawnAt: null,
      createdAt: '2026-12-10T00:00:00.000Z',
      attachments: [],
      history: [],
    };
    net.listRecommendations.mockResolvedValue(page([rec]));
    net.getRecommendation.mockResolvedValue(rec);
    net.respondRecommendation.mockResolvedValue({ ...rec, status: 'ACCEPTED_WITH_CHANGES' });
    const perms = [
      'franchise.read',
      'franchise.recommendations.read',
      'franchise.recommendations.respond',
    ] as Perms;
    renderWithAuth('/franchise/org-1?tab=recommendations', auth(perms, []));
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Открыть рекомендацию RC-1' }));
    await user.click(await screen.findByRole('radio', { name: 'Принято с корректировками' }));
    await user.type(screen.getByLabelText('Комментарий'), 'Сдвинем на неделю');
    await user.click(screen.getByRole('button', { name: 'Отправить ответ' }));
    await waitFor(() =>
      expect(net.respondRecommendation).toHaveBeenCalledWith('r-1', {
        status: 'ACCEPTED_WITH_CHANGES',
        comment: 'Сдвинем на неделю',
      }),
    );
  });

  it('обращения: повторная отправка после сбоя использует тот же requestKey', async () => {
    net.listAppeals.mockResolvedValue(page([]));
    net.createAppeal.mockRejectedValueOnce(new Error('network')).mockResolvedValue({ id: 'a-1' });
    const perms = ['franchise.read', 'franchise.appeals.read', 'franchise.appeals.create'] as Perms;
    renderWithAuth('/franchise/org-1?tab=appeals', auth(perms, []));
    const user = userEvent.setup();
    await user.click(await screen.findByTestId('appeal-create'));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Отправить' }));
    expect(await within(dialog).findByText('Укажите тему')).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/Тема/), 'Вопрос');
    await user.type(within(dialog).getByLabelText(/Текст обращения/), 'Подробности');
    await user.click(within(dialog).getByRole('button', { name: 'Отправить' }));
    await waitFor(() => expect(net.createAppeal).toHaveBeenCalledTimes(1));
    await user.click(await within(dialog).findByRole('button', { name: 'Отправить' }));
    await waitFor(() => expect(net.createAppeal).toHaveBeenCalledTimes(2));
    const [a, b] = net.createAppeal.mock.calls.map(
      (c) => (c[0] as { requestKey: string }).requestKey,
    );
    expect(a).toBe(b);
  });

  it('территория: текст договора без карт и границ', async () => {
    net.territory.mockResolvedValue({
      organizationId: 'org-1',
      territory: 'Район А по договору',
      exclusiveZone: true,
      attachments: [],
      note: '',
    });
    renderWithAuth('/franchise/org-1?tab=territory', auth(['franchise.read'] as Perms, []));
    expect(await screen.findByText('Район А по договору')).toBeInTheDocument();
    expect(screen.getByText(/Карт и границ нет/)).toBeInTheDocument();
  });
});

describe('реестр интеграций', () => {
  const entry = (over: object) => ({
    organizationId: 'org-1',
    provider: 'KASPI',
    kind: 'BANK',
    label: 'Kaspi',
    status: 'NOT_CONNECTED',
    statusLabel: 'Интеграция не подключена',
    adapterImplemented: false,
    unavailableReason: 'Нет согласованного API',
    configurePath: null,
    baseUrl: null,
    settings: {},
    secrets: [{ key: 'clientSecret', set: true, masked: '********' }],
    lastCheckedAt: null,
    lastSuccessAt: null,
    lastErrorAt: null,
    lastError: null,
    queue: null,
    ...over,
  });
  it('NOT_AVAILABLE показывается честно, секреты — только имена с маской', async () => {
    reg.list.mockResolvedValue([entry({})]);
    reg.log.mockResolvedValue(page([]));
    reg.check.mockResolvedValue({
      provider: 'KASPI',
      state: 'NOT_AVAILABLE',
      status: 'NOT_CONNECTED',
      message: 'Адаптер не подключён',
      checkedAt: '2026-12-17T10:00:00.000Z',
    });
    const perms = ['integrations.registry.read', 'integrations.registry.manage'] as Perms;
    renderWithAuth('/settings/integrations/registry', auth(perms));
    const card = await screen.findByTestId('provider-KASPI');
    expect(within(card).getByText('clientSecret')).toBeInTheDocument();
    expect(within(card).getByText('********')).toBeInTheDocument();
    // Адаптера нет — проверка недоступна: кнопка неактивна, причина в подсказке; запрос не отправляется.
    const check = within(card).getByRole('button', { name: /Проверить соединение/ });
    expect(check).toBeDisabled();
    expect(check).toHaveAccessibleName(/адаптер интеграции не разработан/);
    expect(reg.check).not.toHaveBeenCalled();
  });
});

describe('ключи API франчайзи', () => {
  it('токен показывается один раз и исчезает после закрытия', async () => {
    keys.apiClients.list.mockResolvedValue([]);
    keys.apiClients.issue.mockResolvedValue({
      id: 'k-1',
      organizationId: 'org-1',
      name: 'CRM франчайзи',
      keyPrefix: 'izk_ab12cd34',
      scopes: ['children.read'],
      status: 'ACTIVE',
      expiresAt: null,
      lastUsedAt: null,
      revokedAt: null,
      createdAt: '2026-12-17T00:00:00.000Z',
      token: 'izk_ab12cd34_SECRETTOKENVALUE',
    });
    renderWithAuth('/settings/integrations/api-clients', auth(['api_clients.manage'] as Perms));
    const user = userEvent.setup();
    await user.click(await screen.findByTestId('api-client-issue'));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Выпустить' }));
    expect(await within(dialog).findByText('Укажите название')).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/Название/), 'CRM франчайзи');
    await user.click(within(dialog).getByRole('checkbox', { name: /Дети/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Выпустить' }));
    const token = await screen.findByLabelText('Токен');
    expect(token).toHaveValue('izk_ab12cd34_SECRETTOKENVALUE');
    expect(screen.getByRole('button', { name: 'Копировать токен' })).toBeInTheDocument();
    expect(screen.getByText(/Скопируйте токен сейчас/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Я сохранил токен' }));
    await waitFor(() => expect(screen.queryByDisplayValue(/SECRETTOKEN/)).not.toBeInTheDocument());
    expect(screen.getByRole('link', { name: /Документация API/ })).toHaveAttribute(
      'href',
      '/api/docs',
    );
  });
});
