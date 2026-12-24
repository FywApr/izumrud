import {
  REPORT_LIMITS,
  type BaseReportInfo,
  type CurrentUser,
  type ReportCatalog,
  type ReportResult,
  type ReportTemplateView,
} from '@izumrud/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/shared/api/errors';
import { ru } from '@/shared/i18n';
import { renderWithAuth, testUser } from '@/test/render';
import {
  draftToQuery,
  emptyDraft,
  isComputedDataset,
  reportWebRoute,
  splitReportDescription,
  unavailableLabel,
  validateDraft,
} from './report-utils';

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const api = {
  catalog: vi.fn(),
  baseList: vi.fn(),
  baseRun: vi.fn(),
  run: vi.fn(),
  drill: vi.fn(),
  templates: vi.fn(),
  createTemplate: vi.fn(),
  updateTemplate: vi.fn(),
  archiveTemplate: vi.fn(),
  runTemplate: vi.fn(),
  requestExport: vi.fn(),
  exports: vi.fn(),
  exportGet: vi.fn(),
  exportDownload: vi.fn(),
};
vi.mock('@/shared/api/reports-api', () => ({
  reportsApi: {
    catalog: (...a: unknown[]) => api.catalog(...a),
    baseList: (...a: unknown[]) => api.baseList(...a),
    baseRun: (...a: unknown[]) => api.baseRun(...a),
    run: (...a: unknown[]) => api.run(...a),
    drill: (...a: unknown[]) => api.drill(...a),
    templates: (...a: unknown[]) => api.templates(...a),
    createTemplate: (...a: unknown[]) => api.createTemplate(...a),
    updateTemplate: (...a: unknown[]) => api.updateTemplate(...a),
    archiveTemplate: (...a: unknown[]) => api.archiveTemplate(...a),
    runTemplate: (...a: unknown[]) => api.runTemplate(...a),
    requestExport: (...a: unknown[]) => api.requestExport(...a),
    exports: (...a: unknown[]) => api.exports(...a),
    exportGet: (...a: unknown[]) => api.exportGet(...a),
    exportDownload: (...a: unknown[]) => api.exportDownload(...a),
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
const saveBlob = vi.fn();
vi.mock('@/shared/lib/files', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/shared/lib/files')>()),
  saveBlob: (...a: unknown[]) => saveBlob(...a),
}));

const ALL_PERMS = [
  'analytics.reports.read',
  'analytics.reports.export',
  'analytics.builder.use',
  'analytics.report_templates.manage',
  'children.read',
  'finance.charges.read',
] as CurrentUser['permissions'];

const auth = (permissions: CurrentUser['permissions'] = ALL_PERMS) => ({
  status: 'authenticated' as const,
  user: { ...testUser, permissions },
});

const dim = (key: string, label: string, over: Record<string, unknown> = {}) => ({
  key,
  label,
  type: 'text' as const,
  filterOps: ['eq' as const, 'in' as const],
  groupable: true,
  ...over,
});

const computedDataset = {
  key: 'pnl',
  label: 'ОПиУ (вычисляемый)',
  description: 'Значения страницы ОПиУ',
  timeKind: 'range' as const,
  timeLabel: 'Месяцы периода',
  permission: 'pnl.read',
  defaultMeasures: ['charged'],
  dimensions: [dim('month', 'Месяц', { type: 'month', filterOps: [] })],
  measures: [
    {
      key: 'charged',
      label: 'Начислено',
      type: 'money' as const,
      aggregator: 'sum' as const,
      nature: 'ACCRUAL' as const,
      sensitive: false,
      drill: false,
    },
  ],
  unavailable: [],
};

const catalog: ReportCatalog = {
  limits: REPORT_LIMITS,
  deferred: [
    { key: 'pnl', label: 'ОПиУ', questionId: null, reason: 'Реализуется отдельным пакетом' },
  ],
  datasets: [
    {
      key: 'payments',
      label: 'Оплаты',
      description: 'Поступления денег',
      timeKind: 'range',
      timeLabel: 'Дата оплаты',
      permission: 'finance.read',
      defaultMeasures: ['amount'],
      dimensions: [
        dim('month', 'Месяц', { type: 'month' }),
        dim('branch', 'Филиал', { type: 'id', lookup: '/branches' }),
        dim('method', 'Способ оплаты', {
          type: 'enum',
          enumValues: [{ value: 'CASH', label: 'Наличные' }],
        }),
        dim('child_status', 'Статус ребёнка'),
        dim('category', 'Категория'),
      ],
      measures: [
        {
          key: 'amount',
          label: 'Сумма оплат',
          type: 'money',
          aggregator: 'sum',
          nature: 'CASH',
          sensitive: false,
          drill: true,
        },
        {
          key: 'count',
          label: 'Число оплат',
          type: 'int',
          aggregator: 'count',
          nature: 'COUNT',
          sensitive: false,
          drill: true,
        },
      ],
      unavailable: [
        { key: 'margin', label: 'Маржа', questionId: 'Q-AN-05', reason: 'Методика не утверждена' },
      ],
    },
    computedDataset,
  ],
};

const baseInfo = (over: Partial<BaseReportInfo>): BaseReportInfo => ({
  key: 'payments-period',
  title: 'Оплаты за период',
  description: 'Поступления по месяцам',
  source: 'builder',
  dataset: 'payments',
  permissions: [],
  existingPath: null,
  filters: ['period', 'organization', 'branch'],
  exportable: true,
  unavailable: null,
  ...over,
});

const query = {
  dataset: 'payments',
  measures: ['amount'],
  rows: ['month'],
  period: { from: '2026-12-01', to: '2026-12-17' },
};

const result = (over: Partial<ReportResult> = {}): ReportResult => ({
  dataset: 'payments',
  title: 'Оплаты за период',
  generatedAt: '2026-12-17T05:00:00.000Z',
  period: { from: '2026-12-01', to: '2026-12-17' },
  columns: [
    { key: 'month', label: 'Месяц', role: 'dimension', type: 'month' },
    { key: 'amount', label: 'Сумма оплат', role: 'measure', type: 'money', measureKey: 'amount' },
  ],
  rows: [
    { keys: { month: '2026-12' }, values: { month: 'Декабрь 2026', amount: '150000.50' } },
    { keys: { month: '2026-11' }, values: { month: 'Ноябрь 2026', amount: null } },
  ],
  totals: { amount: '150000.50' },
  page: 1,
  pageSize: 100,
  totalRows: 2,
  notes: [],
  drillable: true,
  query,
  ...over,
});

const template = (over: Partial<ReportTemplateView> = {}): ReportTemplateView => ({
  id: '11111111-1111-4111-8111-111111111111',
  organizationId: 'o1',
  ownerUserId: testUser.id,
  name: 'Мой шаблон',
  dataset: 'payments',
  config: { dataset: 'payments', measures: ['count'], rows: ['method'], columns: [], filters: [] },
  visibility: 'PRIVATE',
  version: 1,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-02T00:00:00.000Z',
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  api.catalog.mockResolvedValue(catalog);
  api.baseList.mockResolvedValue([
    baseInfo({}),
    baseInfo({
      key: 'finance-debtors',
      title: 'Должники: список детей',
      source: 'existing',
      dataset: null,
      existingPath: '/finance/reports/debts',
      webPath: '/finance',
      filters: [],
    }),
    baseInfo({
      key: 'royalty',
      title: 'Роялти',
      source: 'service',
      dataset: null,
      exportable: false,
      unavailable: { key: 'royalty', label: 'Роялти', questionId: 'Q-FR-01a', reason: 'x' },
    }),
  ]);
  api.templates.mockResolvedValue([]);
  api.exports.mockResolvedValue([]);
});

describe('report-utils', () => {
  it('unavailableLabel: «Методика не утверждена» без кода вопроса либо причина', () => {
    expect(unavailableLabel({ key: 'a', label: 'A', questionId: 'Q-AN-05', reason: 'r' }, ru)).toBe(
      'Показатель пока не рассчитывается',
    );
    expect(
      unavailableLabel(
        { key: 'a', label: 'A', questionId: null, reason: 'Нет данных (Q-AN-07)' },
        ru,
      ),
    ).toBe('Нет данных');
    expect(
      unavailableLabel({ key: 'a', label: 'A', questionId: null, reason: 'Другой пакет' }, ru),
    ).toBe('Другой пакет');
  });

  it('reportWebRoute берёт только внутренний webPath из API', () => {
    expect(reportWebRoute({ webPath: '/finance' })).toBe('/finance');
    expect(reportWebRoute({ webPath: '/pnl' })).toBe('/pnl');
    expect(reportWebRoute({ webPath: null })).toBeNull();
    expect(reportWebRoute({})).toBeNull();
    expect(reportWebRoute({ webPath: '//evil.example' })).toBeNull();
    expect(reportWebRoute({ webPath: 'https://evil.example' })).toBeNull();
  });

  it('isComputedDataset: вычисляемый набор — без детализации и без фильтров', () => {
    expect(isComputedDataset(catalog.datasets[0])).toBe(false);
    expect(isComputedDataset(computedDataset)).toBe(true);
    expect(isComputedDataset(undefined)).toBe(false);
  });

  it('validateDraft повторяет REPORT_LIMITS', () => {
    const ds = catalog.datasets[0];
    const base = {
      ...emptyDraft('2026-12-01', '2026-12-17'),
      dataset: 'payments',
      measures: ['amount'],
    };
    expect(validateDraft(base, ds, ru)).toEqual([]);
    expect(validateDraft({ ...base, measures: [] }, ds, ru)).toContain(
      'Выберите хотя бы один показатель',
    );
    expect(
      validateDraft({ ...base, rows: ['month', 'branch', 'method', 'category'] }, ds, ru),
    ).toContain(`Измерений в строках не более ${REPORT_LIMITS.maxRowDimensions}`);
    expect(validateDraft({ ...base, rows: ['month'], columns: ['month'] }, ds, ru)).toContain(
      'Измерение «Месяц» уже используется в строках',
    );
    expect(validateDraft({ ...base, from: '2024-01-01', to: '2026-12-17' }, ds, ru)).toContain(
      `Период не более ${REPORT_LIMITS.maxPeriodMonths} месяцев`,
    );
    expect(validateDraft({ ...base, from: '2026-12-18' }, ds, ru)).toContain(
      'Начало периода позже конца',
    );
    expect(
      validateDraft(
        { ...base, filters: [{ id: 'x', dimension: 'method', op: 'eq', values: [''] }] },
        ds,
        ru,
      ),
    ).toContain('Фильтр 1: укажите значение');
  });

  it('draftToQuery не отправляет неполные фильтры и период для набора без времени', () => {
    const ds = catalog.datasets[0];
    const q = draftToQuery(
      {
        ...emptyDraft('2026-12-01', '2026-12-17'),
        dataset: 'payments',
        measures: ['amount'],
        filters: [
          { id: 'a', dimension: 'method', op: 'eq', values: ['CASH'] },
          { id: 'b', dimension: 'method', op: 'in', values: [''] },
        ],
      },
      ds,
      'o1',
    );
    expect(q.filters).toEqual([{ dimension: 'method', op: 'eq', value: 'CASH' }]);
    expect(q.period).toEqual({ from: '2026-12-01', to: '2026-12-17' });
    expect(q.organizationId).toBe('o1');
  });
});

describe('«Отчёты»: список базовых отчётов', () => {
  it('группирует отчёты, ведёт на существующие и показывает «Методика не утверждена (Q-…)» без запуска', async () => {
    renderWithAuth('/reports', auth());
    expect(await screen.findByRole('heading', { name: 'Оплаты за период' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Перейти к отчёту: Должники/ })).toHaveAttribute(
      'href',
      '/finance',
    );
    expect(screen.getByText('Показатель пока не рассчитывается')).toBeInTheDocument();
    expect(screen.queryByText(/Q-FR-01a/)).toBeNull();
    expect(screen.queryByRole('link', { name: /Открыть: Роялти/ })).toBeNull();
    expect(screen.getByRole('link', { name: /Открыть: Оплаты за период/ })).toHaveAttribute(
      'href',
      '/reports/base/payments-period',
    );
  });

  it('базовый отчёт «Роялти» (service) открывается как обычный базовый отчёт', async () => {
    api.baseList.mockResolvedValue([
      baseInfo({
        key: 'royalty',
        title: 'Роялти франчайзи',
        source: 'service',
        dataset: null,
        webPath: '/franchise',
        exportable: true,
        filters: ['period', 'organization'],
      }),
    ]);
    renderWithAuth('/reports', auth());
    expect(await screen.findByRole('link', { name: /Открыть: Роялти франчайзи/ })).toHaveAttribute(
      'href',
      '/reports/base/royalty',
    );
  });

  it('показывает ошибку и повтор при сбое загрузки', async () => {
    api.baseList.mockRejectedValueOnce(new ApiError(500, 'INTERNAL_ERROR', 'boom'));
    renderWithAuth('/reports', auth());
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByRole('heading', { name: 'Оплаты за период' })).toBeInTheDocument();
  });

  it('без права analytics.reports.read страница недоступна и API не вызывается', async () => {
    renderWithAuth('/reports', auth([]));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Отчёты' })).toBeNull());
    expect(api.baseList).not.toHaveBeenCalled();
  });
});

describe('базовый отчёт: запуск, детализация, выгрузка', () => {
  const open = async (perms = ALL_PERMS) => {
    api.baseRun.mockResolvedValue(result());
    renderWithAuth('/reports/base/payments-period', auth(perms));
    return screen.findByRole('region', { name: 'Оплаты за период' });
  };

  it('запускает отчёт с периодом и организацией, показывает итоги и «—» для null', async () => {
    const table = await open();
    expect(api.baseRun).toHaveBeenCalledWith(
      'payments-period',
      expect.objectContaining({ organizationId: 'o1', page: 1, pageSize: 100 }),
    );
    expect(within(table).getByText('Декабрь 2026')).toBeInTheDocument();
    expect(within(table).getByText('Итого')).toBeInTheDocument();
    expect(within(table).getByText('—')).toBeInTheDocument();
  });

  it('открывает панель детализации по клику на ячейку и ссылается на карточку ребёнка', async () => {
    api.drill.mockResolvedValue({
      dataset: 'payments',
      measure: 'amount',
      columns: [
        { key: 'paidOn', label: 'Дата оплаты', type: 'date' },
        { key: 'amount', label: 'Сумма', type: 'money' },
        { key: 'childId', label: 'ID ребёнка', type: 'id' },
      ],
      rows: [{ paidOn: '2026-12-05', amount: '150000.50', childId: 'c-1' }],
      page: 1,
      pageSize: 50,
      total: 1,
      sum: '150000.50',
    });
    const table = await open();
    await userEvent.click(
      within(table).getByRole('button', { name: /Детализация: Декабрь 2026 — Сумма оплат/ }),
    );
    const sheet = await screen.findByRole('dialog', { name: 'Детализация' });
    expect(api.drill).toHaveBeenCalledWith(
      expect.objectContaining({
        query,
        rowKeys: { month: '2026-12' },
        measure: 'amount',
        page: 1,
      }),
    );
    expect(await within(sheet).findByRole('link', { name: 'Карточка ребёнка' })).toHaveAttribute(
      'href',
      '/children/c-1',
    );
    expect(within(sheet).getByText(/Сумма записей/)).toBeInTheDocument();
  });

  it('отчёт без детализации не показывает кнопок в ячейках', async () => {
    api.baseRun.mockResolvedValue(result({ drillable: false }));
    renderWithAuth('/reports/base/payments-period', auth());
    const table = await screen.findByRole('region', { name: 'Оплаты за период' });
    expect(within(table).queryByRole('button')).toBeNull();
  });

  it('ошибка 413 показывается обычным русским текстом', async () => {
    api.baseRun.mockRejectedValue(new ApiError(413, 'INTERNAL_ERROR', 'Payload Too Large'));
    renderWithAuth('/reports/base/payments-period', auth());
    expect(await screen.findByText(/Результат слишком большой/)).toBeInTheDocument();
  });

  it('выгрузка 200: файл сохраняется сразу', async () => {
    api.requestExport.mockResolvedValue({
      kind: 'file',
      blob: new Blob(['x']),
      fileName: 'report.xlsx',
    });
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'Выгрузить в Excel' }));
    await waitFor(() => expect(saveBlob).toHaveBeenCalledWith(expect.any(Blob), 'report.xlsx'));
    const arg = api.requestExport.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(arg.requestKey).toEqual(expect.any(String));
    expect(arg.baseReport).toMatchObject({ key: 'payments-period' });
  });

  it('выгрузка 202: опрос статуса до DONE, затем скачивание', async () => {
    const view = (status: string, extra = {}) => ({
      id: '22222222-2222-4222-8222-222222222222',
      organizationId: 'o1',
      title: 'Оплаты за период',
      status,
      rowCount: null,
      error: null,
      downloadable: false,
      createdAt: '2026-12-17T05:00:00.000Z',
      finishedAt: null,
      ...extra,
    });
    api.requestExport.mockResolvedValue({ kind: 'async', export: view('QUEUED') });
    api.exportGet
      .mockResolvedValueOnce(view('RUNNING'))
      .mockResolvedValue(view('DONE', { rowCount: 7000, downloadable: true }));
    api.exportDownload.mockResolvedValue({ blob: new Blob(['x']), fileName: 'big.xlsx' });
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'Выгрузить в Excel' }));
    expect(
      await screen.findByText(/Большой отчёт: выгрузка выполняется в фоне/),
    ).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
    const download = await screen.findByRole('button', { name: 'Скачать' }, { timeout: 8000 });
    expect(api.exportGet.mock.calls.length).toBeGreaterThanOrEqual(2);
    await userEvent.click(download);
    await waitFor(() => expect(saveBlob).toHaveBeenCalledWith(expect.any(Blob), 'big.xlsx'));
  }, 15000);

  it('кнопка выгрузки скрыта без analytics.reports.export', async () => {
    await open(['analytics.reports.read'] as CurrentUser['permissions']);
    expect(screen.queryByRole('button', { name: 'Выгрузить в Excel' })).toBeNull();
  });
});

describe('конструктор', () => {
  const chooseDataset = async () => {
    await userEvent.click(await screen.findByRole('combobox', { name: 'Набор данных' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Оплаты' }));
  };

  it('валидирует показатели и лимит строк до запроса к серверу', async () => {
    renderWithAuth('/reports/builder', auth());
    await chooseDataset();
    const run = screen.getByRole('button', { name: 'Построить отчёт' });
    expect(run).toBeEnabled();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Сумма оплат' }));
    expect(run).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent('Выберите хотя бы один показатель');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Сумма оплат' }));
    expect(run).toBeEnabled();
    for (const name of ['Месяц', 'Филиал', 'Способ оплаты']) {
      await userEvent.click(screen.getByRole('checkbox', { name }));
    }
    // четвёртое измерение строк заблокировано (лимит 3)
    expect(screen.getByRole('checkbox', { name: 'Категория' })).toBeDisabled();
    expect(api.run).not.toHaveBeenCalled();
  });

  it('вычисляемый набор: сводная таблица и фильтры отключены с пояснением', async () => {
    renderWithAuth('/reports/builder', auth());
    await userEvent.click(await screen.findByRole('combobox', { name: 'Набор данных' }));
    await userEvent.click(await screen.findByRole('option', { name: 'ОПиУ (вычисляемый)' }));
    expect(await screen.findByTestId('computed-note')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Столбцы (сводная таблица)' })).toBeDisabled();
    expect(screen.getByText('Фильтры недоступны для этого набора данных')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Добавить фильтр/ })).toBeNull();
  });

  it('описание шаблона показывается в списке «Мои шаблоны»', async () => {
    api.templates.mockResolvedValue([template({ description: 'Для директора филиала' })]);
    renderWithAuth('/reports/builder', auth());
    await userEvent.click(await screen.findByRole('tab', { name: 'Мои шаблоны' }));
    expect(await screen.findByTestId('template-description')).toHaveTextContent(
      'Для директора филиала',
    );
  });

  it('сохранение шаблона передаёт описание', async () => {
    api.createTemplate.mockResolvedValue(template({ description: 'Для директора' }));
    renderWithAuth('/reports/builder', auth());
    await chooseDataset();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Месяц' }));
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить как шаблон' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Название/), 'Мой шаблон');
    await userEvent.type(within(dialog).getByLabelText('Описание'), 'Для директора');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить как шаблон' }));
    await waitFor(() => expect(api.createTemplate).toHaveBeenCalled());
    expect(api.createTemplate.mock.calls[0]?.[0]).toMatchObject({ description: 'Для директора' });
  });

  it('показывает недоступные показатели с вопросом и наборы вне конструктора', async () => {
    renderWithAuth('/reports/builder', auth());
    await chooseDataset();
    expect(screen.getByText('Маржа')).toBeInTheDocument();
    expect(screen.getByText(/Показатель пока не рассчитывается/)).toBeInTheDocument();
    expect(screen.queryByText(/Q-AN-05/)).toBeNull();
    expect(screen.getByText(/Реализуется отдельным пакетом/)).toBeInTheDocument();
  });

  it('строит отчёт и отправляет запрос по каталогу', async () => {
    api.run.mockResolvedValue(result());
    renderWithAuth('/reports/builder', auth());
    await chooseDataset();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Месяц' }));
    await userEvent.click(screen.getByRole('button', { name: 'Построить отчёт' }));
    expect(await screen.findByRole('region', { name: 'Оплаты за период' })).toBeInTheDocument();
    const [sent, paging] = api.run.mock.calls[0] as [Record<string, unknown>, unknown];
    expect(sent).toMatchObject({
      dataset: 'payments',
      measures: ['amount'],
      rows: ['month'],
      organizationId: 'o1',
    });
    expect(paging).toEqual({ page: 1, pageSize: 100 });
  });

  it('показывает ошибку сервера 400 понятным текстом', async () => {
    api.run.mockRejectedValue(new ApiError(400, 'VALIDATION_ERROR', 'Начало периода позже конца'));
    renderWithAuth('/reports/builder', auth());
    await chooseDataset();
    await userEvent.click(screen.getByRole('button', { name: 'Построить отчёт' }));
    expect(await screen.findByText('Начало периода позже конца')).toBeInTheDocument();
  });

  it('сохраняет шаблон, затем открывает его из «Мои шаблоны»', async () => {
    const saved = template({
      config: {
        dataset: 'payments',
        measures: ['amount'],
        rows: ['month'],
        columns: [],
        filters: [],
      },
    });
    api.createTemplate.mockResolvedValue(saved);
    renderWithAuth('/reports/builder', auth());
    await chooseDataset();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Месяц' }));
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить как шаблон' }));
    const dialog = await screen.findByRole('dialog');
    // пустое название не принимается
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить как шаблон' }));
    expect(await within(dialog).findByText('Введите название')).toBeInTheDocument();
    expect(api.createTemplate).not.toHaveBeenCalled();
    await userEvent.type(within(dialog).getByLabelText(/Название/), 'Мой шаблон');
    api.templates.mockResolvedValue([saved]);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить как шаблон' }));
    await waitFor(() => expect(api.createTemplate).toHaveBeenCalled());
    expect(api.createTemplate.mock.calls[0]?.[0]).toMatchObject({
      name: 'Мой шаблон',
      visibility: 'PRIVATE',
      organizationId: 'o1',
      config: { dataset: 'payments', measures: ['amount'], rows: ['month'] },
    });

    // новый черновик → открыть шаблон из списка
    await userEvent.click(screen.getByRole('button', { name: 'Сбросить' }));
    await userEvent.click(screen.getByRole('tab', { name: 'Мои шаблоны' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Открыть: Мой шаблон' }));
    expect(await screen.findByText('Редактируется шаблон: Мой шаблон')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Месяц' })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Сохранить изменения' })).toBeInTheDocument();
  });

  it('запуск шаблона использует /templates/:id/run, архивирование убирает шаблон', async () => {
    const tpl = template();
    api.templates.mockResolvedValue([tpl]);
    api.runTemplate.mockResolvedValue(result());
    api.archiveTemplate.mockResolvedValue(undefined);
    renderWithAuth('/reports/builder', auth());
    await userEvent.click(await screen.findByRole('tab', { name: 'Мои шаблоны' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Запустить: Мой шаблон' }));
    expect(await screen.findByRole('region', { name: 'Оплаты за период' })).toBeInTheDocument();
    expect(api.runTemplate).toHaveBeenCalledWith(
      tpl.id,
      expect.objectContaining({ page: 1, pageSize: 100 }),
    );
    await userEvent.click(screen.getByRole('tab', { name: 'Мои шаблоны' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Архивировать: Мой шаблон' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Архивировать' }));
    await waitFor(() => expect(api.archiveTemplate).toHaveBeenCalledWith(tpl.id));
  });

  it('без analytics.builder.use страница недоступна', async () => {
    renderWithAuth(
      '/reports/builder',
      auth(['analytics.reports.read'] as CurrentUser['permissions']),
    );
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: 'Конструктор отчётов' })).toBeNull(),
    );
    expect(api.catalog).not.toHaveBeenCalled();
  });
});

describe('splitReportDescription', () => {
  it('текст нового формата (без кодов вопросов) не меняется', () => {
    expect(
      splitReportDescription(
        'Реестр роялти по месяцам; методика расчёта базы на согласовании с заказчиком.',
      ),
    ).toEqual({
      text: 'Реестр роялти по месяцам; методика расчёта базы на согласовании с заказчиком.',
      refs: [],
    });
  });

  it('убирает ссылки на ТЗ и коды вопросов из текста и возвращает их отдельно', () => {
    expect(
      splitReportDescription('Продление и удержание по филиалам (ТЗ 2.4.3) — расчёт модуля.'),
    ).toEqual({ text: 'Продление и удержание по филиалам — расчёт модуля.', refs: ['ТЗ 2.4.3'] });
    expect(
      splitReportDescription('Фонд оплаты труда по ведомостям; по филиалам не делится — Q-AN-05.'),
    ).toEqual({
      text: 'Фонд оплаты труда по ведомостям; по филиалам не делится.',
      refs: ['Q-AN-05'],
    });
    const royalty = splitReportDescription(
      'Реестр роялти по месяцам: начислено, долг и срок (ТЗ 2.5.9, 2.5.12); база процента — методика royalty-base-v1 (Q-FR-01a).',
    );
    expect(royalty.text).toBe('Реестр роялти по месяцам: начислено, долг и срок.');
    expect(royalty.refs).toEqual(['Q-FR-01a', 'ТЗ 2.5.9, 2.5.12']);
    expect(
      splitReportDescription('Доступные часы и загрузка по филиалам (мощность, ТЗ 2.5.5).').text,
    ).toBe('Доступные часы и загрузка по филиалам (мощность).');
  });
});
