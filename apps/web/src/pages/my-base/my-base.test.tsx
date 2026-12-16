import type {
  CrmStatusView,
  MyBaseCounters,
  MyBaseEventView,
  MyBaseList,
  MyBaseRow,
  PermissionCode,
} from '@izumrud/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ru } from '@/shared/i18n';
import { renderWithAuth, testUser } from '@/test/render';
import { contactSchema, parseFilters } from './my-base-logic';

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const api = vi.hoisted(() => ({
  list: vi.fn(),
  counters: vi.fn(),
  events: vi.fn(),
  complete: vi.fn(),
  dismiss: vi.fn(),
  congratulate: vi.fn(),
  npsSurvey: vi.fn(),
  listNps: vi.fn(),
  recordNps: vi.fn(),
  careSettings: vi.fn(),
  updateCareSettings: vi.fn(),
  runEvents: vi.fn(),
}));
const crm = vi.hoisted(() => ({ status: vi.fn(), childAction: vi.fn(), childEvents: vi.fn() }));
const analytics = vi.hoisted(() => ({ clientWork: vi.fn() }));

vi.mock('@/shared/api/my-base-api', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/shared/api/my-base-api')>();
  return { ...original, myBaseApi: api };
});
vi.mock('@/shared/api/integrations-api', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/shared/api/integrations-api')>();
  return { ...original, integrationsApi: crm };
});
vi.mock('@/shared/api/analytics-api', () => ({ analyticsApi: analytics }));
vi.mock('@/shared/api/children-api', () => ({
  accessBranchesApi: {
    list: vi
      .fn()
      .mockResolvedValue([
        { id: 'b1', name: 'Тестовый филиал', organization: { id: 'o1', name: 'Орг', type: 'OWN' } },
      ]),
  },
  childrenApi: {
    addComment: vi.fn(),
    list: vi
      .fn()
      .mockResolvedValue({ items: [], meta: { page: 1, pageSize: 20, total: 0, totalPages: 0 } }),
  },
}));
vi.mock('@/shared/api/care-api', () => ({
  workStatusesApi: { list: vi.fn().mockResolvedValue([]) },
  clientWorkApi: { addContact: vi.fn(), setWorkStatus: vi.fn() },
  tasksApi: {},
  notificationsApi: {
    list: vi.fn().mockResolvedValue([]),
    unreadCount: vi.fn().mockResolvedValue({ count: 0 }),
  },
}));
vi.mock('@/shared/api/schedule-api', () => ({
  groupsRegistryApi: {
    list: vi.fn().mockResolvedValue({ items: [], meta: {}, abilities: { create: false } }),
  },
}));
vi.mock('@/shared/api/endpoints', () => ({
  healthApi: { ready: vi.fn() },
  auditApi: {},
  accessApi: { roles: vi.fn().mockResolvedValue([]) },
  authApi: {},
}));

const m = ru.mb;
const ADMIN = '00000000-0000-4000-8000-0000000000aa';
const scope = { organizationId: 'o1', adminId: testUser.id, canChooseAdmin: false };

function asUser(permissions: PermissionCode[]) {
  return { status: 'authenticated' as const, user: { ...testUser, permissions } };
}

const notConnected: CrmStatusView = {
  organizationId: 'o1',
  provider: 'AMOCRM',
  status: 'NOT_CONNECTED',
  statusLabel: 'Интеграция не подключена',
  lastSuccessAt: null,
  pendingCount: 0,
  failedCount: 0,
};

function counters(over: Partial<MyBaseCounters> = {}): MyBaseCounters {
  return {
    scope,
    total: 2,
    risks: 1,
    care: 1,
    positive: 1,
    followUp: 0,
    overdueActions: 1,
    byRiskReason: { UNPAID_CHARGES: 1, OVERDUE_TASK: 1 },
    ...over,
  };
}

function row(over: Partial<MyBaseRow> = {}): MyBaseRow {
  return {
    child: { id: 'c1', fullName: 'Тестова Дочь', code: 'C-1', status: 'ACTIVE' },
    branches: [{ id: 'b1', name: 'Тестовый филиал' }],
    responsible: [{ id: testUser.id, fullName: testUser.fullName }],
    groups: [{ id: 'g1', name: 'Группа А' }],
    services: [{ id: 's1', name: 'Абонемент', category: 'GROUP', groupName: 'Группа А' }],
    debt: '1500.00',
    attendance: { present: 3, total: 4, percent: '75.0', windowDays: 30 },
    medical: { status: 'CLEARED', validUntil: null },
    lastContact: null,
    nextAction: {
      title: 'Перезвонить',
      dueOn: '2026-12-01',
      source: 'CONTACT',
      eventId: null,
      overdue: true,
    },
    riskReasons: [
      { reason: 'UNPAID_CHARGES', detail: '1500.00 ₸' },
      { reason: 'OVERDUE_TASK', detail: null },
    ],
    workStatus: null,
    openEvents: { care: 0, positive: 0, followUp: 0 },
    ...over,
  };
}

function list(items: MyBaseRow[] = [row()]): MyBaseList {
  return {
    items,
    meta: { page: 1, pageSize: 20, total: items.length, totalPages: 1 },
    scope,
    disabledRiskRules: [
      { reason: 'LOW_ATTENDANCE', message: 'Правило выключено настройкой организации' },
    ],
  };
}

function event(over: Partial<MyBaseEventView> = {}): MyBaseEventView {
  return {
    id: '00000000-0000-4000-8000-0000000000e1',
    section: 'POSITIVE',
    type: 'POSITIVE_BIRTHDAY',
    typeLabel: 'День рождения',
    child: { id: 'c1', fullName: 'Тестова Дочь' },
    branch: { id: 'b1', name: 'Тестовый филиал' },
    responsible: { id: testUser.id, fullName: testUser.fullName },
    reason: 'День рождения',
    riskReasons: [],
    occasionOn: '2026-12-14',
    dueOn: '2026-12-16',
    overdue: false,
    priority: 'LOW',
    lastContact: null,
    recommendedAction: 'Поздравить с днём рождения',
    status: 'OPEN',
    task: null,
    crmEvent: null,
    sourceNote: null,
    ...over,
  };
}

const eventList = (items: MyBaseEventView[]) => ({
  items,
  meta: { page: 1, pageSize: 20, total: items.length, totalPages: 1 },
  scope,
});

beforeEach(() => {
  vi.clearAllMocks();
  crm.status.mockResolvedValue(notConnected);
  api.counters.mockResolvedValue(counters());
  api.list.mockResolvedValue(list());
  api.events.mockResolvedValue(eventList([event()]));
  api.listNps.mockResolvedValue([]);
  analytics.clientWork.mockResolvedValue({
    byAdmin: [{ admin: { id: ADMIN, fullName: 'Админ Тестовый' }, branch: null }],
  });
});

describe('«Моя база»: список и счётчики', () => {
  it('работает без CRM: индикатор «не подключена», база и кнопки CRM доступны', async () => {
    renderWithAuth('/my-base', asUser(['client_work.manage']));
    expect(await screen.findByText('Тестова Дочь')).toBeInTheDocument();
    expect(await screen.findByTestId('crm-status')).toHaveAttribute('data-status', 'NOT_CONNECTED');
    expect(screen.getByTestId('crm-not-connected-note')).toHaveTextContent(m.crmNotConnectedNote);
    const call = screen.getByRole('button', { name: /Позвонить/ });
    expect(call).toBeEnabled();
    // «Поздравить» в строке ребёнка не показывается — только для позитивного повода.
    expect(screen.queryByRole('button', { name: /^Поздравить/ })).not.toBeInTheDocument();
  });

  it('причины риска — отдельные отметки; отключённые правила только в легенде', async () => {
    renderWithAuth('/my-base', asUser(['client_work.manage']));
    const badges = await screen.findByTestId('risk-badges');
    const items = within(badges).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Неоплаченные начисления');
    expect(items[1]).toHaveTextContent('Просроченная задача');
    expect(within(badges).queryByText(/Низкая посещаемость/)).not.toBeInTheDocument();
    const legend = screen.getByTestId('disabled-rules-legend');
    expect(legend).toHaveTextContent(`Низкая посещаемость — ${m.legend.disabled}`);
    expect(legend).toHaveTextContent(m.legend.hint);
  });

  it('просроченное следующее действие подсвечено и подписано', async () => {
    api.list.mockResolvedValue(
      list([
        row(),
        row({
          child: { id: 'c2', fullName: 'Второва Дочь', code: 'C-2', status: 'ACTIVE' },
          nextAction: {
            title: 'Напомнить',
            dueOn: '2027-01-10',
            source: 'CONTACT',
            eventId: null,
            overdue: false,
          },
        }),
      ]),
    );
    renderWithAuth('/my-base', asUser(['client_work.manage']));
    await screen.findByText('Второва Дочь');
    const cells = screen.getAllByTestId('next-action');
    expect(cells[0]).toHaveAttribute('data-overdue', 'true');
    expect(within(cells[0]!).getByText(m.table.overdue)).toBeInTheDocument();
    expect(cells[1]).toHaveAttribute('data-overdue', 'false');
    expect(within(cells[1]!).queryByText(m.table.overdue)).not.toBeInTheDocument();
  });

  it('клик по счётчику переключает раздел; «Просрочено» включает фильтр', async () => {
    const user = userEvent.setup();
    const { router } = renderWithAuth('/my-base', asUser(['client_work.manage']));
    await screen.findByText('Тестова Дочь');
    expect(screen.getByTestId('risk-breakdown')).toHaveTextContent('Неоплаченные начисления');

    await user.click(screen.getByTestId('counter-RISK'));
    await waitFor(() => expect(router.state.location.search).toContain('section=RISK'));
    await waitFor(() =>
      expect(api.events).toHaveBeenCalledWith(expect.objectContaining({ section: 'RISK' })),
    );
    expect(screen.getByRole('tab', { name: m.tabs.RISK })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('counter-RISK')).toHaveAttribute('aria-pressed', 'true');

    await user.click(screen.getByTestId('counter-CARE'));
    await waitFor(() =>
      expect(api.events).toHaveBeenCalledWith(
        expect.objectContaining({ section: 'CARE', status: 'OPEN' }),
      ),
    );

    await user.click(screen.getByTestId('counter-OVERDUE'));
    await waitFor(() =>
      expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ overdueAction: true })),
    );
    expect(router.state.location.search).not.toContain('section=');
  });

  it('выбор администратора — только с client_work.analytics.read', async () => {
    const { unmount } = renderWithAuth(`/my-base?adminId=${ADMIN}`, asUser(['client_work.manage']));
    await screen.findByText('Тестова Дочь');
    expect(screen.queryByRole('combobox', { name: m.filters.admin })).not.toBeInTheDocument();
    // Параметр из URL без права не уходит на сервер.
    expect(api.list).toHaveBeenCalledWith(expect.objectContaining({ adminId: undefined }));
    expect(analytics.clientWork).not.toHaveBeenCalled();
    unmount();

    renderWithAuth(
      `/my-base?adminId=${ADMIN}`,
      asUser(['client_work.manage', 'client_work.analytics.read']),
    );
    expect(await screen.findByRole('combobox', { name: m.filters.admin })).toBeInTheDocument();
    await waitFor(() =>
      expect(api.list).toHaveBeenCalledWith(expect.objectContaining({ adminId: ADMIN })),
    );
  });

  it('пустая база — понятное пустое состояние', async () => {
    api.list.mockResolvedValue(list([]));
    renderWithAuth('/my-base', asUser(['client_work.manage']));
    expect(await screen.findByText(m.table.empty)).toBeInTheDocument();
  });

  it('ошибка счётчиков — состояние ошибки с повтором', async () => {
    api.counters.mockRejectedValue(new Error('boom'));
    renderWithAuth('/my-base', asUser(['client_work.manage']));
    expect(await screen.findByText(m.loadError)).toBeInTheDocument();
  });
});

describe('«Моя база»: события', () => {
  it('«Поздравить» без CRM: честный статус, повод остаётся открытым', async () => {
    const user = userEvent.setup();
    api.congratulate.mockResolvedValue({
      event: event({ crmEvent: { id: 'x1', status: 'NOT_CONNECTED' } }),
      message: 'Интеграция не подключена — поздравление не отправлено',
    });
    renderWithAuth('/my-base?section=POSITIVE', asUser(['client_work.manage']));
    await user.click(await screen.findByRole('button', { name: /Поздравить: Тестова Дочь/ }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: m.congratulate.submit }));
    const result = await within(dialog).findByTestId('event-crm-result');
    expect(result).toHaveTextContent('Интеграция не подключена — поздравление не отправлено');
    expect(within(dialog).getByTestId('event-open-state')).toHaveTextContent(
      m.congratulate.stillOpen,
    );
    expect(result).not.toHaveTextContent(m.congratulate.closed);
    expect(api.congratulate).toHaveBeenCalledWith(
      event().id,
      expect.objectContaining({ requestKey: expect.any(String) }),
    );
  });

  it('NPS: оценка обязательна и только 0–10', async () => {
    const user = userEvent.setup();
    api.events.mockResolvedValue(
      eventList([
        event({
          section: 'CARE',
          type: 'CARE_DAY3',
          typeLabel: 'Контакт на 3-й день обучения',
          status: 'DONE',
          priority: 'NORMAL',
        }),
      ]),
    );
    api.recordNps.mockResolvedValue({ id: 'n1' });
    renderWithAuth('/my-base?section=CARE&eventStatus=DONE', asUser(['client_work.manage']));
    await user.click(await screen.findByRole('button', { name: /Внести NPS: Тестова Дочь/ }));
    const dialog = await screen.findByRole('dialog');
    const radios = within(within(dialog).getByTestId('nps-scores')).getAllByRole('radio');
    expect(radios).toHaveLength(11);
    expect(radios[0]).toHaveAccessibleName('0');
    expect(radios[10]).toHaveAccessibleName('10');

    await user.click(within(dialog).getByRole('button', { name: m.nps.save }));
    expect(await within(dialog).findByText(m.nps.scoreRequired)).toBeInTheDocument();
    expect(api.recordNps).not.toHaveBeenCalled();

    await user.click(radios[10]!);
    await user.type(within(dialog).getByLabelText(m.nps.comment), 'Всё отлично');
    await user.click(within(dialog).getByRole('button', { name: m.nps.save }));
    await waitFor(() =>
      expect(api.recordNps).toHaveBeenCalledWith(
        'c1',
        expect.objectContaining({
          score: 10,
          comment: 'Всё отлично',
          eventId: event().id,
          requestKey: expect.any(String),
        }),
      ),
    );
  });

  it('«Выполнить» требует результат контакта и закрывает событие', async () => {
    const user = userEvent.setup();
    api.events.mockResolvedValue(
      eventList([event({ section: 'CARE', type: 'CARE_DAY3', typeLabel: 'Контакт на 3-й день' })]),
    );
    api.complete.mockResolvedValue({ event: event({ status: 'DONE' }), message: null });
    renderWithAuth('/my-base?section=CARE', asUser(['client_work.manage']));
    await user.click(await screen.findByRole('button', { name: /Выполнить: Тестова Дочь/ }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: m.contact.save }));
    expect(await within(dialog).findByText(m.contact.resultRequired)).toBeInTheDocument();
    expect(api.complete).not.toHaveBeenCalled();
    await user.type(within(dialog).getByLabelText(/Результат/), 'Всё хорошо');
    await user.click(within(dialog).getByRole('button', { name: m.contact.save }));
    await waitFor(() =>
      expect(api.complete).toHaveBeenCalledWith(
        event().id,
        expect.objectContaining({ type: 'CALL', result: 'Всё хорошо' }),
      ),
    );
  });

  it('без client_work.manage действия событий не показываются', async () => {
    renderWithAuth('/my-base?section=POSITIVE', asUser(['client_work.analytics.read']));
    expect(await screen.findByText('Тестова Дочь')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Поздравить/ })).not.toBeInTheDocument();
  });
});

describe('Рассылки CRM: получатели из «Моей базы»', () => {
  it('источник «Моя база» доступен с client_work.manage и ищет по закреплённым детям', async () => {
    const user = userEvent.setup();
    renderWithAuth(
      '/settings/integrations/bulk',
      asUser(['client_work.bulk_reminders', 'client_work.manage']),
    );
    const source = await screen.findByTestId('bulk-source');
    await user.click(within(source).getByRole('radio', { name: m.bulkSource.myBase }));
    await user.click(screen.getByRole('checkbox', { name: m.bulkSource.onlyRisk }));
    await waitFor(() =>
      expect(api.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ organizationId: 'o1', riskReason: 'ANY', pageSize: 20 }),
      ),
    );
    // Получатель добавляется пользователем вручную (Q-CRM-09).
    await user.click(await screen.findByRole('button', { name: 'Добавить: Тестова Дочь' }));
    expect(within(screen.getByTestId('bulk-selected')).getByText('Тестова Дочь')).toBeVisible();
  });

  it('без client_work.manage переключателя источника нет', async () => {
    renderWithAuth('/settings/integrations/bulk', asUser(['client_work.bulk_reminders']));
    expect(await screen.findByLabelText(ru.crm.bulk.search)).toBeInTheDocument();
    expect(screen.queryByTestId('bulk-source')).not.toBeInTheDocument();
  });
});

describe('Настройки плановой заботы', () => {
  const settings = {
    organizationId: 'o1',
    day3Enabled: true,
    day3Day: 3,
    week2Enabled: true,
    week2Day: 8,
    beforeRenewalEnabled: true,
    beforeRenewalDays: 7,
    paymentReminderEnabled: true,
    paymentReminderDays: 3,
    quarterlyEnabled: true,
    npsPositiveThreshold: 9,
  };

  it('проверяет диапазоны, выключенный NPS-порог уходит как null', async () => {
    const user = userEvent.setup();
    api.careSettings.mockResolvedValue(settings);
    api.updateCareSettings.mockImplementation((_o: string, body: object) =>
      Promise.resolve({ ...settings, ...body }),
    );
    renderWithAuth('/my-base/settings', asUser(['client_work.configure']));
    expect(await screen.findByTestId('care-settings-proposal')).toHaveTextContent(
      'подтверждения руководства',
    );
    const day = await screen.findByLabelText(m.settings.day3Field);
    await user.clear(day);
    await user.type(day, '9');
    await user.click(screen.getByRole('button', { name: m.settings.save }));
    expect(await screen.findByText('Целое число от 1 до 7')).toBeInTheDocument();
    expect(api.updateCareSettings).not.toHaveBeenCalled();

    await user.clear(day);
    await user.type(day, '5');
    await user.click(screen.getByRole('checkbox', { name: m.settings.npsEnabled }));
    expect(screen.getByLabelText(m.settings.npsField)).toBeDisabled();
    await user.click(screen.getByRole('button', { name: m.settings.save }));
    await waitFor(() =>
      expect(api.updateCareSettings).toHaveBeenCalledWith(
        'o1',
        expect.objectContaining({ day3Day: 5, npsPositiveThreshold: null }),
      ),
    );
  });
});

describe('логика «Моей базы»', () => {
  it('parseFilters отбрасывает неизвестные значения', () => {
    const f = parseFilters(
      new URLSearchParams('section=FOO&riskReason=BAD&adminId=x&childStatus=ACTIVE&page=0'),
    );
    expect(f.tab).toBe('CHILDREN');
    expect(f.riskReason).toBeUndefined();
    expect(f.adminId).toBeUndefined();
    expect(f.childStatus).toBe('ACTIVE');
    expect(f.page).toBe(1);
    expect(parseFilters(new URLSearchParams('adminId=all&riskReason=ANY')).adminId).toBe('all');
  });

  it('contactSchema: дата контакта не в будущем, следующая дата не в прошлом и с действием', () => {
    const now = () => new Date('2026-12-14T10:00:00Z'); // 15:00 Алматы
    const schema = contactSchema(ru.mb.contact, now);
    const base = {
      type: 'CALL' as const,
      contactedAt: '2026-12-14T14:00',
      result: 'ok',
      nextAction: '',
      nextActionAt: '',
      comment: '',
    };
    expect(schema.safeParse(base).success).toBe(true);
    const future = schema.safeParse({ ...base, contactedAt: '2026-12-14T18:00' });
    expect(future.error?.issues[0]?.message).toBe(ru.mb.contact.contactedAtFuture);
    const past = schema.safeParse({ ...base, nextActionAt: '2026-12-13', nextAction: 'x' });
    expect(past.error?.issues[0]?.message).toBe(ru.mb.contact.nextActionAtPast);
    const noTitle = schema.safeParse({ ...base, nextActionAt: '2026-12-20' });
    expect(noTitle.error?.issues[0]?.message).toBe(ru.mb.contact.nextActionNeedsTitle);
  });
});
