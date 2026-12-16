import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type {
  CrmActionResult,
  CrmBulkPreview,
  CrmBulkResult,
  CrmConnectionView,
  CrmEventView,
  PermissionCode,
} from '@izumrud/shared';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CrmActionButtons } from '@/components/crm/CrmActionButtons';
import { ApiError } from '@/shared/api/errors';
import { ru } from '@/shared/i18n';
import { renderWithAuth, testUser } from '@/test/render';
import { buildCrmUpdate, crmFormSchema, initialCrmForm } from './crm-logic';

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const api = vi.hoisted(() => ({
  getConnection: vi.fn(),
  updateConnection: vi.fn(),
  check: vi.fn(),
  rotateWebhookSecret: vi.fn(),
  status: vi.fn(),
  log: vi.fn(),
  events: vi.fn(),
  retry: vi.fn(),
  bulkPreview: vi.fn(),
  bulkSend: vi.fn(),
  childEvents: vi.fn(),
  childAction: vi.fn(),
}));

vi.mock('@/shared/api/integrations-api', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/shared/api/integrations-api')>();
  return { ...original, integrationsApi: api };
});
const childrenList = vi.hoisted(() => vi.fn());
vi.mock('@/shared/api/children-api', () => ({
  accessBranchesApi: {
    list: vi
      .fn()
      .mockResolvedValue([
        { id: 'b1', name: 'Тестовый филиал', organization: { id: 'o1', name: 'Орг', type: 'OWN' } },
      ]),
  },
  childrenApi: { list: (...a: unknown[]) => childrenList(...a) },
}));
vi.mock('@/shared/api/endpoints', () => ({
  healthApi: { ready: vi.fn() },
  auditApi: {},
  accessApi: { roles: vi.fn().mockResolvedValue([]) },
  authApi: {},
}));

const m = ru.crm;
const SECRET = 'whsec-test-value-0123456789abcdef';

function asUser(permissions: PermissionCode[]) {
  return { status: 'authenticated' as const, user: { ...testUser, permissions } };
}

function connection(over: Partial<CrmConnectionView> = {}): CrmConnectionView {
  return {
    organizationId: 'o1',
    provider: 'AMOCRM',
    status: 'NOT_CONNECTED',
    statusLabel: 'Интеграция не подключена',
    baseUrl: null,
    hasCredentials: false,
    hasWebhookSecret: false,
    webhookPath: null,
    lastCheckedAt: null,
    lastSuccessAt: null,
    lastErrorAt: null,
    lastError: null,
    updatedAt: null,
    secretStorageAvailable: true,
    ...over,
  };
}

function event(over: Partial<CrmEventView> = {}): CrmEventView {
  return {
    id: 'e1',
    organizationId: 'o1',
    branchId: 'b1',
    provider: 'AMOCRM',
    kind: 'CALL',
    kindLabel: 'Позвонить',
    entityType: 'Child',
    entityId: 'c1',
    childId: 'c1',
    status: 'NOT_CONNECTED',
    statusLabel: 'Интеграция не подключена',
    attempts: 0,
    nextAttemptAt: null,
    externalId: null,
    lastError: null,
    requestedById: null,
    sentAt: null,
    createdAt: '2026-12-10T05:00:00.000Z',
    updatedAt: '2026-12-10T05:00:00.000Z',
    ...over,
  };
}

beforeEach(() => {
  Object.values(api).forEach((fn) => fn.mockReset());
  childrenList.mockReset();
  api.status.mockResolvedValue({
    organizationId: 'o1',
    provider: 'AMOCRM',
    status: 'NOT_CONNECTED',
    statusLabel: 'Интеграция не подключена',
    lastSuccessAt: null,
    pendingCount: 0,
    failedCount: 2,
  });
});

describe('CRM settings', () => {
  const configure: PermissionCode[] = ['integrations.crm.configure'];

  it('never prefills the token, shows saved flag and NOT_CONNECTED status', async () => {
    api.getConnection.mockResolvedValue(
      connection({ hasCredentials: true, baseUrl: 'https://demo.amocrm.ru' }),
    );
    renderWithAuth('/settings/integrations', asUser(configure));
    const token = await screen.findByLabelText(m.form.token);
    expect(token).toHaveAttribute('type', 'password');
    expect(token).toHaveValue('');
    expect(screen.getByLabelText(m.form.baseUrl)).toHaveValue('https://demo.amocrm.ru');
    expect(screen.getByText(m.form.tokenSaved)).toBeInTheDocument();
    expect(
      within(screen.getByTestId('crm-connection-status')).getByText('Интеграция не подключена'),
    ).toBeInTheDocument();
    expect(screen.getByText(m.adapterNote)).toBeInTheDocument();
    expect(
      screen.getByRole('radio', { name: `${m.provider.bitrix}: ${m.provider.bitrixHint}` }),
    ).toBeDisabled();
  });

  it('shows the missing encryption key warning and the 409 from save', async () => {
    const user = userEvent.setup();
    api.getConnection.mockResolvedValue(connection({ secretStorageAvailable: false }));
    api.updateConnection.mockRejectedValue(
      new ApiError(409, 'CONFLICT', 'На сервере не задан ключ шифрования доступов CRM'),
    );
    renderWithAuth('/settings/integrations', asUser(configure));
    expect(await screen.findByTestId('crm-no-key')).toHaveTextContent(m.noKey);
    await user.type(screen.getByLabelText(m.form.baseUrl), 'https://demo.amocrm.ru');
    await user.type(screen.getByLabelText(m.form.token), 'x'.repeat(30));
    await user.click(screen.getByRole('button', { name: m.form.save }));
    expect(await screen.findByTestId('crm-save-error')).toHaveTextContent(
      'На сервере не задан ключ шифрования доступов CRM',
    );
    expect(api.updateConnection).toHaveBeenCalledWith({
      organizationId: 'o1',
      baseUrl: 'https://demo.amocrm.ru',
      accessToken: 'x'.repeat(30),
    });
  });

  it('смена адреса без токена: подсказка до сохранения и уведомление после сброса токена', async () => {
    const user = userEvent.setup();
    api.getConnection
      .mockResolvedValueOnce(
        connection({
          status: 'CONFIGURED',
          hasCredentials: true,
          baseUrl: 'https://demo.amocrm.ru',
        }),
      )
      .mockResolvedValue(connection({ hasCredentials: false, baseUrl: 'https://new.amocrm.ru' }));
    api.updateConnection.mockResolvedValue(
      connection({ hasCredentials: false, baseUrl: 'https://new.amocrm.ru' }),
    );
    renderWithAuth('/settings/integrations', asUser(configure));
    const baseUrl = await screen.findByLabelText(m.form.baseUrl);
    await user.clear(baseUrl);
    await user.type(baseUrl, 'https://new.amocrm.ru');
    expect(screen.getByTestId('crm-baseurl-change-hint')).toHaveTextContent(
      m.form.baseUrlChangeHint,
    );
    await user.click(screen.getByRole('button', { name: m.form.save }));
    expect(await screen.findByTestId('crm-token-reset')).toHaveTextContent(
      'Адрес изменён — введите токен доступа заново',
    );
    expect(api.updateConnection).toHaveBeenCalledWith({
      organizationId: 'o1',
      baseUrl: 'https://new.amocrm.ru',
    });
  });

  it('включённая, но не подключённая интеграция поясняется', async () => {
    api.getConnection.mockResolvedValue(connection({ status: 'NOT_CONNECTED' }));
    renderWithAuth('/settings/integrations', asUser(configure));
    expect(await screen.findByTestId('crm-enabled-not-connected')).toHaveTextContent(
      m.form.enabledNotConnected,
    );
  });

  it('validates base URL host and token length on the client', async () => {
    const user = userEvent.setup();
    api.getConnection.mockResolvedValue(connection());
    renderWithAuth('/settings/integrations', asUser(configure));
    await user.type(await screen.findByLabelText(m.form.baseUrl), 'https://evil.example.com');
    await user.type(screen.getByLabelText(m.form.token), 'short');
    await user.click(screen.getByRole('button', { name: m.form.save }));
    expect(await screen.findByText(m.form.baseUrlInvalid)).toBeInTheDocument();
    expect(screen.getByText(m.form.tokenTooShort)).toBeInTheDocument();
    expect(api.updateConnection).not.toHaveBeenCalled();
  });

  it('reports the honest check result', async () => {
    const user = userEvent.setup();
    api.getConnection.mockResolvedValue(connection());
    api.check.mockResolvedValue({
      status: 'NOT_CONNECTED',
      statusLabel: 'Интеграция не подключена',
      ok: false,
      error: null,
      checkedAt: '2026-12-14T05:00:00.000Z',
    });
    renderWithAuth('/settings/integrations', asUser(configure));
    await user.click(await screen.findByRole('button', { name: m.check.action }));
    const result = await screen.findByTestId('crm-check-result');
    expect(result).toHaveTextContent('Интеграция не подключена');
    expect(result).not.toHaveTextContent(m.check.ok);
  });

  it('shows the webhook secret once and forgets it on close', async () => {
    const user = userEvent.setup();
    api.getConnection.mockResolvedValue(connection());
    api.rotateWebhookSecret.mockResolvedValue({
      secret: SECRET,
      webhookPath: '/api/v1/integrations/amocrm/webhook/x1',
    });
    renderWithAuth('/settings/integrations', asUser(configure));
    await user.click(await screen.findByRole('button', { name: m.webhook.issue }));
    const dialog = await screen.findByTestId('webhook-secret-dialog');
    expect(within(dialog).getByLabelText(m.webhook.secret)).toHaveValue(SECRET);
    expect(dialog).toHaveTextContent(m.webhook.dialogWarning);
    await user.click(within(dialog).getByRole('button', { name: m.webhook.close }));
    await waitFor(() => expect(screen.queryByTestId('webhook-secret-dialog')).toBeNull());
    expect(document.body.innerHTML).not.toContain(SECRET);
    expect(api.rotateWebhookSecret).toHaveBeenCalledTimes(1);
  });
});

describe('CRM journal', () => {
  const sent = event({ id: 'e-sent', status: 'SENT', statusLabel: 'Передано в CRM' });
  const failed = event({
    id: 'e-failed',
    kind: 'TRIAL_BOOKED',
    kindLabel: 'Запись на пробное',
    status: 'FAILED',
    statusLabel: 'Ошибка',
    lastError: 'Ребёнок не связан с лидом AmoCRM',
    attempts: 6,
  });
  const page = (items: CrmEventView[]) => ({
    items,
    meta: { page: 1, pageSize: 20, total: items.length, totalPages: 1 },
  });

  it('gates manual retry: SENT disabled, FAILED calls the retry endpoint', async () => {
    const user = userEvent.setup();
    api.events.mockResolvedValue(page([sent, failed]));
    api.retry.mockRejectedValue(
      new ApiError(409, 'CONFLICT', 'Событие сейчас обрабатывается или не подлежит повтору'),
    );
    renderWithAuth(
      '/settings/integrations/log?view=events',
      asUser(['integrations.crm.log.read', 'integrations.crm.retry']),
    );
    const sentBtn = await screen.findByRole('button', { name: `${m.journal.retry}: Позвонить` });
    expect(sentBtn).toBeDisabled();
    expect(screen.getByText('Ребёнок не связан с лидом AmoCRM')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: `${m.journal.retry}: Запись на пробное` }));
    await waitFor(() => expect(api.retry).toHaveBeenCalledWith('e-failed'));
  });

  it('hides retry without integrations.crm.retry', async () => {
    api.events.mockResolvedValue(page([failed]));
    renderWithAuth('/settings/integrations/log?view=events', asUser(['integrations.crm.log.read']));
    await screen.findByText('Ребёнок не связан с лидом AmoCRM');
    expect(screen.queryByRole('button', { name: new RegExp(`^${m.journal.retry}:`) })).toBeNull();
  });

  it('renders the empty log and passes filters to the API', async () => {
    api.log.mockResolvedValue({
      items: [],
      meta: { page: 1, pageSize: 20, total: 0, totalPages: 0 },
    });
    renderWithAuth(
      '/settings/integrations/log?status=FAILED&from=2026-12-01&to=2026-12-10',
      asUser(['integrations.crm.log.read']),
    );
    expect(await screen.findByText(m.journal.emptyLog)).toBeInTheDocument();
    expect(api.log).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'FAILED',
        from: '2026-12-01T00:00:00+05:00',
        to: '2026-12-10T23:59:59+05:00',
      }),
    );
  });
});

describe('CRM bulk reminders', () => {
  it('requires preview and explicit confirmation, then shows honest statuses', async () => {
    const user = userEvent.setup();
    childrenList.mockResolvedValue({
      items: [{ id: 'c1', fullName: 'Тестова Анна', code: 'C-001', branches: [] }],
      meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
    });
    const preview: CrmBulkPreview = {
      kind: 'PAYMENT_REMINDER',
      connections: [
        { organizationId: 'o1', status: 'NOT_CONNECTED', statusLabel: 'Интеграция не подключена' },
      ],
      recipients: [
        {
          childId: 'c1',
          childName: 'Тестова Анна',
          organizationId: 'o1',
          branchId: 'b1',
          eligible: true,
          reason: null,
        },
      ],
      eligibleCount: 1,
    };
    const result: CrmBulkResult = {
      kind: 'PAYMENT_REMINDER',
      created: 1,
      duplicates: 0,
      skipped: 0,
      connections: preview.connections,
      message: 'Интеграция не подключена — рассылка сохранена в журнале, сообщения не отправлены',
      events: [event({ kind: 'PAYMENT_REMINDER', kindLabel: 'Напоминание об оплате' })],
    };
    api.bulkPreview.mockResolvedValue(preview);
    api.bulkSend.mockResolvedValue(result);
    renderWithAuth('/settings/integrations/bulk', asUser(['client_work.bulk_reminders']));

    const previewBtn = await screen.findByRole('button', { name: m.bulk.preview });
    expect(previewBtn).toBeDisabled();
    await user.click(await screen.findByRole('button', { name: `${m.bulk.add}: Тестова Анна` }));
    await user.click(previewBtn);
    expect(await screen.findByText(m.bulk.notConnectedWarning)).toBeInTheDocument();
    const send = screen.getByRole('button', { name: m.bulk.send });
    expect(send).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: m.bulk.confirm }));
    expect(send).toBeEnabled();
    await user.click(send);
    expect(api.bulkSend).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'PAYMENT_REMINDER', childIds: ['c1'], confirm: true }),
    );
    expect(await screen.findByTestId('bulk-result-message')).toHaveTextContent(
      'сообщения не отправлены',
    );
    const list = screen.getByTestId('bulk-result-list');
    expect(list).toHaveTextContent('Интеграция не подключена');
    expect(list).not.toHaveTextContent('Передано в CRM');
  });

  it('invalidates the confirmation when recipients change after preview', async () => {
    const user = userEvent.setup();
    childrenList.mockResolvedValue({
      items: [
        { id: 'c1', fullName: 'Тестова Анна', code: 'C-001', branches: [] },
        { id: 'c2', fullName: 'Пример Мария', code: 'C-002', branches: [] },
      ],
      meta: { page: 1, pageSize: 20, total: 2, totalPages: 1 },
    });
    api.bulkPreview.mockResolvedValue({
      kind: 'PAYMENT_REMINDER',
      connections: [],
      recipients: [
        {
          childId: 'c1',
          childName: 'Тестова Анна',
          organizationId: 'o1',
          branchId: 'b1',
          eligible: true,
          reason: null,
        },
      ],
      eligibleCount: 1,
    });
    renderWithAuth('/settings/integrations/bulk', asUser(['client_work.bulk_reminders']));
    await user.click(await screen.findByRole('button', { name: `${m.bulk.add}: Тестова Анна` }));
    await user.click(screen.getByRole('button', { name: m.bulk.preview }));
    await user.click(await screen.findByRole('checkbox', { name: m.bulk.confirm }));
    await user.click(screen.getByRole('button', { name: `${m.bulk.add}: Пример Мария` }));
    expect(screen.getByTestId('bulk-preview-stale')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: m.bulk.send })).toBeDisabled();
  });
});

describe('CrmActionButtons', () => {
  function renderButtons() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={client}>
        <CrmActionButtons childId="c1" parents={[{ id: 'p1', fullName: 'Тестова Мать' }]} />
      </QueryClientProvider>,
    );
  }

  it('CRM не подключена: кнопки доступны и поясняют, что действие только запишется в журнал', async () => {
    api.status.mockResolvedValue({ status: 'NOT_CONNECTED' });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <CrmActionButtons childId="c1" organizationId="o1" />
      </QueryClientProvider>,
    );
    const hint = await screen.findByTestId('crm-actions-not-connected');
    expect(hint).toHaveTextContent(m.actions.notConnectedHint);
    const call = screen.getByRole('button', { name: m.actions.kinds.CALL });
    expect(call).toBeEnabled();
    expect(call).toHaveAccessibleDescription(m.actions.notConnectedHint);
  });

  it('shows the server status honestly and sends an idempotency key', async () => {
    const user = userEvent.setup();
    const res: CrmActionResult = {
      event: event(),
      duplicate: false,
      message: 'Интеграция не подключена — действие сохранено в журнале, в CRM не передано',
    };
    api.childAction.mockResolvedValue(res);
    renderButtons();
    await user.click(screen.getByRole('button', { name: m.actions.kinds.CALL }));
    await user.type(screen.getByLabelText(m.actions.comment), 'Повод');
    await user.click(screen.getByRole('button', { name: m.actions.submit }));
    const result = await screen.findByTestId('crm-action-result');
    expect(result).toHaveTextContent('Интеграция не подключена');
    expect(result).not.toHaveTextContent('Передано в CRM');
    const [childId, kind, body] = api.childAction.mock.calls[0] as [
      string,
      string,
      { requestKey: string; comment?: string },
    ];
    expect(childId).toBe('c1');
    expect(kind).toBe('CALL');
    expect(body.requestKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(body.comment).toBe('Повод');
  });

  it('keeps the same request key when retrying after an error', async () => {
    const user = userEvent.setup();
    api.childAction
      .mockRejectedValueOnce(new ApiError(0, 'NETWORK_ERROR', 'Сервер недоступен'))
      .mockResolvedValueOnce({ event: event(), duplicate: false, message: 'ok' });
    renderButtons();
    await user.click(screen.getByRole('button', { name: m.actions.kinds.MESSAGE }));
    await user.click(screen.getByRole('button', { name: m.actions.submit }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Сервер недоступен');
    await user.click(screen.getByRole('button', { name: m.actions.submit }));
    await screen.findByTestId('crm-action-result');
    const keys = api.childAction.mock.calls.map((c) => (c[2] as { requestKey: string }).requestKey);
    expect(keys[0]).toBe(keys[1]);
  });
});

describe('crm-logic', () => {
  const schema = crmFormSchema(m.form);
  it('accepts only https amocrm/kommo hosts', () => {
    const ok = { accessToken: '', enabled: true };
    expect(schema.safeParse({ ...ok, baseUrl: 'https://demo.amocrm.ru' }).success).toBe(true);
    expect(schema.safeParse({ ...ok, baseUrl: 'https://demo.kommo.com' }).success).toBe(true);
    expect(schema.safeParse({ ...ok, baseUrl: 'http://demo.amocrm.ru' }).success).toBe(false);
    expect(schema.safeParse({ ...ok, baseUrl: 'https://demo.amocrm.ru.evil.io' }).success).toBe(
      false,
    );
  });
  it('sends only changed fields and never an empty token', () => {
    const view = connection({ baseUrl: 'https://demo.amocrm.ru', hasCredentials: true });
    expect(buildCrmUpdate(view, initialCrmForm(view))).toBeNull();
    expect(buildCrmUpdate(view, { ...initialCrmForm(view), enabled: false })).toEqual({
      organizationId: 'o1',
      enabled: false,
    });
  });
});
