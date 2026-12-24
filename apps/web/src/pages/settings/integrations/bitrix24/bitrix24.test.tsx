import type {
  Bitrix24ConnectionView,
  Bitrix24InboundItemView,
  Bitrix24PrimaryProviderView,
  PermissionCode,
} from '@izumrud/shared';
import { PERMISSIONS } from '@izumrud/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ru } from '@/shared/i18n';
import { renderWithAuth, testUser } from '@/test/render';
import { buildBitrix24Update, initialBitrix24Form, parseSample } from './bitrix24-logic';

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const api = vi.hoisted(() => ({
  getConnection: vi.fn(),
  updateConnection: vi.fn(),
  check: vi.fn(),
  rotateWebhookSecret: vi.fn(),
  getPrimary: vi.fn(),
  setPrimary: vi.fn(),
  dryRun: vi.fn(),
  events: vi.fn(),
  rerun: vi.fn(),
  journal: vi.fn(),
}));

vi.mock('@/shared/api/bitrix24-api', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/shared/api/bitrix24-api')>();
  return { ...original, bitrix24Api: api };
});
vi.mock('@/shared/api/children-api', () => ({
  accessBranchesApi: {
    list: vi
      .fn()
      .mockResolvedValue([
        { id: 'b1', name: 'Тестовый филиал', organization: { id: 'o1', name: 'Орг', type: 'OWN' } },
      ]),
  },
  childrenApi: { list: vi.fn() },
}));
vi.mock('@/shared/api/endpoints', () => ({
  healthApi: { ready: vi.fn() },
  auditApi: {},
  accessApi: { roles: vi.fn().mockResolvedValue([]) },
  authApi: {},
}));

const m = ru.bx;
const SECRET = 'whsec-test-value-0123456789abcdef';
const PATH = '/api/v1/integrations/bitrix24/webhook/o1';

function asUser(permissions: PermissionCode[]) {
  return { status: 'authenticated' as const, user: { ...testUser, permissions } };
}

const ALL_PERMS = [
  PERMISSIONS.INTEGRATIONS_CRM_CONFIGURE,
  PERMISSIONS.INTEGRATIONS_CRM_LOG_READ,
  PERMISSIONS.INTEGRATIONS_CRM_RETRY,
];

function connection(over: Partial<Bitrix24ConnectionView> = {}): Bitrix24ConnectionView {
  return {
    organizationId: 'o1',
    connectionId: null,
    primaryProvider: 'NONE',
    status: 'NOT_CONNECTED',
    statusLabel: 'Не подключено',
    portalUrl: null,
    hasRestWebhookUrl: false,
    hasApplicationToken: false,
    missing: ['restWebhookUrl', 'applicationToken', 'mapping'],
    webhookPath: null,
    settings: {
      version: 1,
      revision: 0,
      eventTypes: ['ONCRMLEADADD'],
      mapping: {
        childFullName: null,
        childLastName: null,
        childFirstName: null,
        childMiddleName: null,
        childBirthDate: null,
        childIin: null,
        parentFullName: null,
        parentLastName: null,
        parentFirstName: null,
        parentPhone: null,
        comment: null,
      },
      branch: { field: null, map: {}, defaultBranchId: null },
      childDefaultStatus: 'TRIAL',
    },
    settingsIssues: [],
    lastCheckedAt: null,
    lastSuccessAt: null,
    lastErrorAt: null,
    lastError: null,
    secretStorageAvailable: true,
    counters: { queued: 0, failed: 0, processed: 0 },
    ...over,
  };
}

function inbound(over: Partial<Bitrix24InboundItemView> = {}): Bitrix24InboundItemView {
  return {
    id: 'e1',
    organizationId: 'o1',
    eventType: 'ONCRMLEADADD',
    entityType: 'LEAD',
    entityExternalId: '101',
    status: 'FAILED',
    statusLabel: 'Ошибка, нужна проверка',
    attempts: 3,
    resultAction: null,
    resultLabel: null,
    childId: null,
    error: 'Не найден телефон родителя',
    receivedAt: '2026-12-10T05:00:00.000Z',
    lastAttemptAt: null,
    processedAt: null,
    canRerun: true,
    ...over,
  };
}

const primary: Bitrix24PrimaryProviderView = {
  organizationId: 'o1',
  primaryProvider: 'AMOCRM',
  primaryProviderLabel: 'AmoCRM',
  providers: [
    { provider: 'BITRIX24', status: 'NOT_CONNECTED', statusLabel: 'Не подключено' },
    { provider: 'AMOCRM', status: 'CONNECTED', statusLabel: 'Подключено' },
  ],
};

function setup(view: Bitrix24ConnectionView, permissions: PermissionCode[] = ALL_PERMS) {
  api.getConnection.mockResolvedValue(view);
  api.getPrimary.mockResolvedValue(primary);
  api.events.mockResolvedValue({
    items: [],
    meta: { page: 1, pageSize: 10, total: 0, totalPages: 1 },
  });
  api.journal.mockResolvedValue({
    items: [],
    meta: { page: 1, pageSize: 10, total: 0, totalPages: 1 },
  });
  return renderWithAuth('/settings/integrations/bitrix24', asUser(permissions));
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('Bitrix24: состояние подключения', () => {
  it('честно показывает «Не подключено» и чего не хватает', async () => {
    setup(connection());
    const card = await screen.findByTestId('bx-status');
    expect(within(card).getByText('Не подключено')).toBeInTheDocument();
    const missing = within(screen.getByTestId('bx-missing')).getAllByRole('listitem');
    expect(missing.map((li) => li.textContent)).toEqual([
      m.status.missing.restWebhookUrl,
      m.status.missing.applicationToken,
      m.status.missing.mapping,
    ]);
    expect(within(card).queryByText('Подключено')).toBeNull();
  });

  it('показывает «Настроено, не проверено» без списка недостающего', async () => {
    setup(
      connection({
        status: 'CONFIGURED',
        statusLabel: 'Настроено, не проверено',
        missing: [],
        hasRestWebhookUrl: true,
        hasApplicationToken: true,
      }),
    );
    const card = await screen.findByTestId('bx-status');
    expect(within(card).getByText('Настроено, не проверено')).toBeInTheDocument();
    expect(screen.queryByTestId('bx-missing')).toBeNull();
  });

  it('показывает ошибку загрузки с повтором', async () => {
    api.getConnection.mockRejectedValue(new Error('boom'));
    renderWithAuth('/settings/integrations/bitrix24', asUser(ALL_PERMS));
    expect(await screen.findByText(m.loadError)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: ru.common.retry })).toBeInTheDocument();
  });
});

describe('Bitrix24: секреты только на запись', () => {
  it('показывает «Задан», не подставляет значение и не отправляет пустые секреты', async () => {
    const user = userEvent.setup();
    setup(connection({ hasRestWebhookUrl: true, hasApplicationToken: true, status: 'CONFIGURED' }));
    const rest = await screen.findByLabelText(m.connection.restWebhookUrl);
    expect(rest).toHaveValue('');
    expect(rest).toHaveAttribute('type', 'password');
    expect(screen.getAllByText(m.connection.isSet).length).toBe(2);

    api.updateConnection.mockResolvedValue(connection());
    // Меняем только «включено»: секреты в тело не попадают.
    await user.click(screen.getByLabelText(m.connection.enabled));
    await user.click(screen.getByRole('button', { name: m.save.action }));
    await waitFor(() => expect(api.updateConnection).toHaveBeenCalledTimes(1));
    expect(api.updateConnection).toHaveBeenCalledWith({ organizationId: 'o1', enabled: false });
  });

  it('после сохранения очищает поле секрета', async () => {
    const user = userEvent.setup();
    setup(connection());
    api.updateConnection.mockResolvedValue(connection({ hasRestWebhookUrl: true }));
    const rest = await screen.findByLabelText(m.connection.restWebhookUrl);
    await user.type(rest, 'https://portal.bitrix24.kz/rest/1/abc123/');
    await user.click(screen.getByRole('button', { name: m.save.action }));
    await waitFor(() =>
      expect(api.updateConnection).toHaveBeenCalledWith(
        expect.objectContaining({ restWebhookUrl: 'https://portal.bitrix24.kz/rest/1/abc123/' }),
      ),
    );
    await waitFor(() => expect(screen.getByLabelText(m.connection.restWebhookUrl)).toHaveValue(''));
  });

  it('валидирует адрес REST-вебхука и не отправляет запрос', async () => {
    const user = userEvent.setup();
    setup(connection());
    await user.type(await screen.findByLabelText(m.connection.restWebhookUrl), 'не-адрес');
    await user.click(screen.getByRole('button', { name: m.save.action }));
    expect(await screen.findByText(m.connection.restWebhookInvalid)).toBeInTheDocument();
    expect(api.updateConnection).not.toHaveBeenCalled();
  });

  it('выпускает секрет вебхука один раз и показывает адрес обработчика', async () => {
    const user = userEvent.setup();
    setup(connection());
    api.rotateWebhookSecret.mockResolvedValue({ secret: SECRET, webhookPath: PATH });
    await user.click(await screen.findByRole('button', { name: m.webhook.issue }));
    const dialog = await screen.findByTestId('bx-secret-dialog');
    expect(within(dialog).getByLabelText(m.webhook.secret)).toHaveValue(SECRET);
    expect(within(dialog).getByLabelText(m.webhook.handlerUrl)).toHaveValue(
      `${window.location.origin}${PATH}?token=${SECRET}`,
    );
    expect(within(dialog).getByText(m.webhook.dialogWarning)).toBeInTheDocument();
    await user.click(within(dialog).getAllByRole('button', { name: m.webhook.close }).at(-1)!);
    await waitFor(() => expect(screen.queryByTestId('bx-secret-dialog')).toBeNull());
    expect(screen.queryByDisplayValue(SECRET)).toBeNull();
    expect(screen.queryByText(SECRET)).toBeNull();
  });
});

describe('Bitrix24: проверка маппинга', () => {
  it('отправляет НЕсохранённые настройки формы и показывает вердикт по-русски', async () => {
    const user = userEvent.setup();
    setup(connection());
    api.dryRun.mockResolvedValue({
      verdict: 'NEEDS_REVIEW',
      reason: 'x',
      reasonCode: 'POSSIBLE_DUPLICATE',
      card: null,
      matchedBy: 'IIN',
      matchedChildId: 'c1',
      written: false,
    });
    const field = await screen.findByLabelText(m.mapping.labels.childFullName!);
    await user.type(field, 'UF_CRM_TEST');
    await user.click(screen.getByRole('button', { name: m.dryRun.run }));
    await waitFor(() => expect(api.dryRun).toHaveBeenCalledTimes(1));
    const body = api.dryRun.mock.calls[0]![0] as {
      settings: { mapping: Record<string, string | null> };
      sample: { fields: Record<string, unknown> };
      entityType: string;
    };
    expect(body.settings.mapping.childFullName).toBe('UF_CRM_TEST');
    expect(body.settings.mapping.parentPhone).toBeNull();
    expect(body.sample.fields).toHaveProperty('LAST_NAME');
    expect(body.entityType).toBe('LEAD');
    const result = await screen.findByTestId('bx-dry-result');
    expect(within(result).getByText(m.dryRun.verdicts.NEEDS_REVIEW!)).toBeInTheDocument();
    expect(within(result).getByText(/возможный дубль/)).toBeInTheDocument();
    expect(api.updateConnection).not.toHaveBeenCalled();
  });

  it('сообщает о некорректном JSON и не вызывает API', async () => {
    const user = userEvent.setup();
    setup(connection());
    const sample = await screen.findByLabelText(m.dryRun.sample);
    await user.clear(sample);
    await user.type(sample, 'не json');
    await user.click(screen.getByRole('button', { name: m.dryRun.run }));
    expect(await screen.findByText(m.dryRun.invalidJson)).toBeInTheDocument();
    expect(api.dryRun).not.toHaveBeenCalled();
  });

  it('parseSample принимает fields/contact и отклоняет остальное', () => {
    expect(parseSample('{"fields":{"A":1},"contact":{"B":2}}').ok).toBe(true);
    expect(parseSample('[]')).toEqual({ ok: false, error: 'shape' });
    expect(parseSample('{"fields":5}')).toEqual({ ok: false, error: 'shape' });
    expect(parseSample('{')).toEqual({ ok: false, error: 'json' });
  });
});

describe('Bitrix24: основной CRM-провайдер', () => {
  it('меняется только после явного подтверждения (confirm: true)', async () => {
    const user = userEvent.setup();
    setup(connection());
    api.setPrimary.mockResolvedValue({ ...primary, primaryProvider: 'BITRIX24' });
    const change = await screen.findByRole('button', { name: m.primary.change });
    expect(change).toBeDisabled();
    await user.click(await screen.findByRole('radio', { name: /Битрикс24/ }));
    await user.click(screen.getByRole('button', { name: m.primary.change }));
    const dialog = await screen.findByRole('alertdialog');
    expect(api.setPrimary).not.toHaveBeenCalled();
    expect(within(dialog).getByText(/«AmoCRM» на «Битрикс24»/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: m.primary.confirmAction }));
    await waitFor(() =>
      expect(api.setPrimary).toHaveBeenCalledWith({
        organizationId: 'o1',
        provider: 'BITRIX24',
        confirm: true,
      }),
    );
  });

  it('отмена в диалоге ничего не меняет', async () => {
    const user = userEvent.setup();
    setup(connection());
    await user.click(await screen.findByRole('radio', { name: /Не используется/ }));
    await user.click(screen.getByRole('button', { name: m.primary.change }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: ru.common.cancel }));
    expect(api.setPrimary).not.toHaveBeenCalled();
  });
});

describe('Bitrix24: входящие события', () => {
  const page = (items: Bitrix24InboundItemView[]) => ({
    items,
    meta: { page: 1, pageSize: 10, total: items.length, totalPages: 1 },
  });

  it('кнопка повтора видна только при canRerun и праве retry', async () => {
    setup(connection());
    api.events.mockResolvedValue(
      page([inbound(), inbound({ id: 'e2', canRerun: false, status: 'PROCESSED' })]),
    );
    const first = await screen.findByTestId('bx-event-e1');
    expect(within(first).getByRole('button', { name: m.inbound.rerun })).toBeInTheDocument();
    const second = await screen.findByTestId('bx-event-e2');
    expect(within(second).queryByRole('button', { name: m.inbound.rerun })).toBeNull();
  });

  it('без права retry повтора нет даже при canRerun', async () => {
    setup(connection(), [
      PERMISSIONS.INTEGRATIONS_CRM_CONFIGURE,
      PERMISSIONS.INTEGRATIONS_CRM_LOG_READ,
    ]);
    api.events.mockResolvedValue(page([inbound()]));
    const item = await screen.findByTestId('bx-event-e1');
    expect(within(item).queryByRole('button', { name: m.inbound.rerun })).toBeNull();
  });

  it('без права log.read секции событий и журнала скрыты', async () => {
    setup(connection(), [PERMISSIONS.INTEGRATIONS_CRM_CONFIGURE]);
    await screen.findByTestId('bx-status');
    expect(screen.queryByRole('heading', { name: m.inbound.title })).toBeNull();
    expect(screen.queryByRole('heading', { name: m.journal.title })).toBeNull();
    expect(api.events).not.toHaveBeenCalled();
  });

  it('повтор вызывает API и ссылка на карточку ведёт к ребёнку', async () => {
    const user = userEvent.setup();
    setup(connection());
    api.events.mockResolvedValue(page([inbound({ childId: 'c9' })]));
    api.rerun.mockResolvedValue(inbound({ status: 'RECEIVED', canRerun: false }));
    const item = await screen.findByTestId('bx-event-e1');
    expect(within(item).getByRole('link', { name: m.inbound.openChild })).toHaveAttribute(
      'href',
      '/children/c9',
    );
    await user.click(within(item).getByRole('button', { name: m.inbound.rerun }));
    await waitFor(() => expect(api.rerun).toHaveBeenCalledWith('e1'));
  });

  it('показывает пустое состояние', async () => {
    setup(connection());
    expect(await screen.findByText(m.inbound.empty)).toBeInTheDocument();
  });
});

describe('bitrix24-logic', () => {
  it('buildBitrix24Update: без изменений — null; секреты только введённые', () => {
    const view = connection({ hasApplicationToken: true });
    const values = initialBitrix24Form(view);
    expect(buildBitrix24Update(view, values)).toBeNull();
    const token = 'a'.repeat(40);
    expect(buildBitrix24Update(view, { ...values, applicationToken: token })).toEqual({
      organizationId: 'o1',
      applicationToken: token,
    });
  });
});
