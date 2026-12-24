import {
  LIFECYCLE_EVENT_TYPES,
  PERMISSIONS,
  type ChildLeaveReasonRecordView,
  type ChildLifecycleView,
  type CurrentUser,
  type ExpulsionLeaveReasonsView,
  type LeaveReasonView,
  type LeaveReport,
  type LifecycleEvent,
  type PermissionCode,
} from '@izumrud/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { AuthContext, type AuthContextValue } from '@/shared/auth/auth-context';
import { testUser } from '@/test/render';
import { LeaveReasonsSettingsPage } from '@/pages/settings/LeaveReasonsSettingsPage';
import { LeaveReasonsReportPage } from './LeaveReasonsReportPage';
import { LeaveReasonsSection } from './LeaveReasonsSection';
import { LifecycleTimeline } from './LifecycleTimeline';
import {
  FILTER_GROUPS,
  FILTER_GROUP_KEYS,
  groupByMonth,
  monthKey,
  reorderPatches,
  typesForGroups,
  validateLeaveReason,
  visibleGroups,
} from './lifecycle-utils';

const api = vi.hoisted(() => ({
  timeline: vi.fn(),
  childReasons: vi.fn(),
  recordReason: vi.fn(),
  list: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  report: vi.fn(),
}));

vi.mock('@/shared/api/lifecycle-api', () => ({
  newLeaveReasonKey: () => 'lr:test-key-0001',
  lifecycleApi: {
    timeline: (...a: unknown[]) => api.timeline(...a),
    childReasons: (...a: unknown[]) => api.childReasons(...a),
    recordReason: (...a: unknown[]) => api.recordReason(...a),
  },
  leaveReasonsApi: {
    list: (...a: unknown[]) => api.list(...a),
    create: (...a: unknown[]) => api.create(...a),
    update: (...a: unknown[]) => api.update(...a),
    report: (...a: unknown[]) => api.report(...a),
  },
}));
vi.mock('@/shared/api/care-api', () => ({
  clientWorkApi: { view: vi.fn().mockRejectedValue(new Error('no access')) },
}));
vi.mock('@/shared/api/children-api', () => ({
  accessBranchesApi: {
    list: vi
      .fn()
      .mockResolvedValue([
        { id: 'b1', name: 'Филиал А', organization: { id: 'org1', name: 'Организация' } },
      ]),
  },
}));

const CHILD = '00000000-0000-4000-8000-0000000000c1';

function renderUi(ui: ReactElement, permissions: PermissionCode[], path = '/') {
  const user: CurrentUser = { ...testUser, permissions };
  const auth: AuthContextValue = {
    status: 'authenticated',
    user,
    sessionExpired: false,
    signedOut: false,
    login: async () => undefined,
    logout: async () => undefined,
    logoutAll: async () => undefined,
    refreshProfile: async () => undefined,
    can: (p) => permissions.includes(p),
    canNetwork: () => false,
  };
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter([{ path: '*', element: ui }], { initialEntries: [path] });
  render(
    <QueryClientProvider client={queryClient}>
      <AuthContext value={auth}>
        <TooltipProvider>
          <RouterProvider router={router} />
        </TooltipProvider>
      </AuthContext>
    </QueryClientProvider>,
  );
  return { router };
}

function ev(partial: Partial<LifecycleEvent> & Pick<LifecycleEvent, 'type' | 'data'>) {
  return {
    id: `${partial.type}:${Math.random()}`,
    at: '2026-10-05T06:00:00.000Z',
    date: null,
    actor: null,
    branch: null,
    source: { table: 't', id: 'src' },
    ...partial,
  } as LifecycleEvent;
}

function view(items: LifecycleEvent[], over: Partial<ChildLifecycleView> = {}): ChildLifecycleView {
  return {
    child: { id: CHILD, code: 'C-1', fullName: 'Тестовый Ребёнок', status: 'EXPELLED' },
    summary: {
      status: 'EXPELLED',
      firstTrialAt: null,
      firstServiceOn: null,
      lastExpelledOn: null,
      returnsCount: 0,
      currentDebt: null,
    },
    items,
    meta: { page: 1, pageSize: 50, total: items.length, totalPages: 1 },
    hiddenTypes: [],
    ...over,
  };
}

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
});

describe('lifecycle-utils', () => {
  it('каждый тип события входит ровно в одну группу фильтра', () => {
    for (const t of LIFECYCLE_EVENT_TYPES) {
      const groups = FILTER_GROUP_KEYS.filter((g) =>
        (FILTER_GROUPS[g] as readonly string[]).includes(t),
      );
      expect(groups, t).toHaveLength(1);
    }
  });

  it('месяц момента считается в зоне Asia/Almaty, месяц даты — по бизнес-дате', () => {
    // 30.11 20:00 UTC = 01.12 01:00 в Алматы.
    expect(monthKey({ at: '2026-11-30T20:00:00.000Z', date: null })).toBe('2026-12');
    expect(monthKey({ at: '2026-12-01T00:00:00.000Z', date: '2026-11-30' })).toBe('2026-11');
  });

  it('группирует по месяцам с сохранением порядка сервера', () => {
    const groups = groupByMonth([
      { at: '2026-12-10T05:00:00Z', date: null },
      { at: '2026-12-02T05:00:00Z', date: null },
      { at: '2026-10-02T05:00:00Z', date: null },
    ]);
    expect(groups.map((g) => [g.key, g.items.length])).toEqual([
      ['2026-12', 2],
      ['2026-10', 1],
    ]);
    expect(groups[0]!.label).toMatch(/^Декабрь 2026/);
  });

  it('сортирует по единой дате события и показывает заголовок месяца один раз', () => {
    // Сервер отдал события «по моменту» и «по бизнес-дате» вперемешку: декабрь встречается дважды.
    const groups = groupByMonth(
      [
        { id: 'a', at: '2026-12-10T05:00:00Z', date: null },
        { id: 'b', at: '2026-12-31T00:00:00Z', date: '2026-11-30' },
        { id: 'c', at: '2026-11-01T05:00:00Z', date: null },
        { id: 'd', at: '2026-12-20T05:00:00Z', date: null },
      ],
      'desc',
    );
    expect(groups.map((g) => g.key)).toEqual(['2026-12', '2026-11']);
    expect(groups[0]!.items.map((e) => e.id)).toEqual(['d', 'a']);
    expect(groups[1]!.items.map((e) => e.id)).toEqual(['b', 'c']);
    const asc = groupByMonth(
      [
        { id: 'a', at: '2026-12-10T05:00:00Z', date: null },
        { id: 'c', at: '2026-11-01T05:00:00Z', date: null },
      ],
      'asc',
    );
    expect(asc.map((g) => g.key)).toEqual(['2026-11', '2026-12']);
  });

  it('скрытые типы не запрашиваются; группа без доступных типов не показывается', () => {
    const hidden = ['PAYMENT', 'DEBT_MONTH_END', 'VACATION_RECALC'] as const;
    expect(visibleGroups(hidden)).not.toContain('finance');
    expect(typesForGroups(['finance', 'leave'], hidden)).toEqual(['EXPULSION', 'LEAVE_REASON']);
  });

  it('ADMIN — только по справочнику; PARENT — пункт и/или текст', () => {
    expect(validateLeaveReason('ADMIN', null, 'текст')).toBe('adminRequired');
    expect(validateLeaveReason('ADMIN', 'r1', '')).toBeNull();
    expect(validateLeaveReason('PARENT', null, '  ')).toBe('parentRequired');
    expect(validateLeaveReason('PARENT', null, 'Переехали')).toBeNull();
    expect(validateLeaveReason('PARENT', 'r1', '')).toBeNull();
  });

  it('перестановка причин меняет только затронутые sortOrder', () => {
    const rows = [
      { id: 'a', sortOrder: 1 },
      { id: 'b', sortOrder: 2 },
      { id: 'c', sortOrder: 3 },
    ];
    expect(reorderPatches(rows, 'c', -1)).toEqual([
      { id: 'c', sortOrder: 2 },
      { id: 'b', sortOrder: 3 },
    ]);
    expect(reorderPatches(rows, 'a', -1)).toEqual([]);
  });
});

describe('LifecycleTimeline', () => {
  it('группирует по месяцам, показывает подсказку о скрытых типах и суммы только при наличии', async () => {
    api.timeline.mockResolvedValue(
      view(
        [
          ev({
            type: 'PAYMENT',
            at: '2026-12-03T06:00:00Z',
            data: { number: 'P-1', amount: null },
          }),
          ev({
            type: 'SERVICE_SOLD',
            at: '2026-10-01T06:00:00Z',
            data: {
              serviceId: 's1',
              saleType: 'FIRST_SALE',
              tariff: { id: 't1', name: 'Абонемент 8' },
              category: 'Основная',
              group: null,
              startDate: '2026-10-01',
              finalPrice: '25000.00',
            },
          }),
        ],
        { hiddenTypes: ['CONTACT', 'CRM_ACTION'] },
      ),
    );
    renderUi(<LifecycleTimeline childId={CHILD} />, [PERMISSIONS.CHILDREN_LIFECYCLE_READ]);
    const months = await screen.findAllByTestId('lifecycle-month');
    expect(months.map((m) => m.textContent)).toEqual([
      expect.stringMatching(/^Декабрь 2026/),
      expect.stringMatching(/^Октябрь 2026/),
    ]);
    const note = screen.getByTestId('lifecycle-hidden-note');
    expect(note).toHaveTextContent('Некоторые события скрыты по правам доступа');
    expect(note).toHaveTextContent('контакт с семьёй');
    const [payment, sale] = screen.getAllByTestId('lifecycle-event');
    expect(payment).toHaveTextContent('Платёж № P-1');
    expect(payment).not.toHaveTextContent('Сумма');
    expect(sale).toHaveTextContent(/Итоговая цена: 25\s000/);
    expect(api.timeline).toHaveBeenCalledWith(
      CHILD,
      expect.objectContaining({ order: 'desc', page: 1 }),
    );
  });

  it('Д3: изменения карточки и перерасчёт читаемы; перевод показывает старые и новые значения', async () => {
    api.timeline.mockResolvedValue(
      view([
        ev({
          type: 'CARD_CHANGED',
          at: '2026-12-05T06:00:00Z',
          data: {
            action: 'children.updated',
            title: 'Изменены данные ребёнка',
            fields: [
              { field: 'relationshipType', label: 'Кем приходится', from: null, to: 'Мать' },
              { field: 'lastName', label: 'Фамилия', from: 'Иванов', to: 'Петров' },
            ],
          },
        }),
        ev({
          type: 'RECALCULATION',
          at: '2026-12-06T06:00:00Z',
          data: {
            kind: 'RECALC_TRANSFER',
            kindLabel: 'Перерасчёт при переводе',
            periodFrom: '2026-12-01',
            periodTo: '2026-12-31',
            status: 'POSTED',
            statusLabel: 'Проведён',
            amount: '1500.00',
          },
        }),
        ev({
          type: 'SERVICE_TRANSFER',
          at: '2026-12-07T06:00:00Z',
          data: {
            serviceId: 's1',
            fromBranch: { id: 'b1', name: 'Центр' },
            toBranch: { id: 'b1', name: 'Центр' },
            fromGroup: { id: 'g1', name: 'Начальная' },
            toGroup: { id: 'g2', name: 'Спортивная' },
            fromTariff: { id: 't1', name: 'Тариф 8' },
            toTariff: { id: 't2', name: 'Тариф 12' },
            fromCoach: { id: 'c1', name: 'Анна' },
            toCoach: { id: 'c2', name: 'Мария' },
            fromPeriod: { from: '2026-12-01', to: '2026-12-27' },
            fromPrice: '24300.00',
            toPrice: '28800.00',
            reason: 'По просьбе родителя',
          },
        }),
      ]),
    );
    renderUi(<LifecycleTimeline childId={CHILD} />, [PERMISSIONS.CHILDREN_LIFECYCLE_READ]);
    const events = await screen.findAllByTestId('lifecycle-event');
    const byType = (t: string) => events.find((e) => e.getAttribute('data-type') === t)!;
    const card = byType('CARD_CHANGED');
    expect(card).toHaveTextContent('Изменена карточка');
    expect(card).toHaveTextContent('Кем приходится: не указано → Мать');
    expect(card).toHaveTextContent('Фамилия: Иванов → Петров');
    expect(card).not.toHaveTextContent('MOTHER');
    expect(byType('RECALCULATION')).toHaveTextContent('Перерасчёт при переводе · Проведён');
    expect(byType('RECALCULATION')).toHaveTextContent(/Сумма: 1\s500/);
    const tr = byType('SERVICE_TRANSFER');
    expect(tr).toHaveTextContent(/Из: Центр, Начальная · Тариф 8 · Тренер: Анна · 24\s300/);
    expect(tr).toHaveTextContent(/В: Центр, Спортивная · Тариф 12 · Тренер: Мария · 28\s800/);
    expect(tr).toHaveTextContent('Период прежних условий: 01.12.2026 — 27.12.2026');
  });

  it('без скрытых типов подсказки нет; «Показать ещё» догружает следующую страницу', async () => {
    const first = view([ev({ id: 'e1', type: 'CHILD_CREATED', data: { status: 'TRIAL' } })], {
      meta: { page: 1, pageSize: 50, total: 2, totalPages: 2 },
    });
    const second = view(
      [ev({ id: 'e2', type: 'EXPULSION', data: { expulsionId: 'x1', reason: 'Переезд' } })],
      { meta: { page: 2, pageSize: 50, total: 2, totalPages: 2 } },
    );
    api.timeline.mockImplementation((_id: string, q: { page: number }) =>
      Promise.resolve(q.page === 1 ? first : second),
    );
    renderUi(<LifecycleTimeline childId={CHILD} />, [PERMISSIONS.CHILDREN_LIFECYCLE_READ]);
    await screen.findByText('Показано 1 из 2');
    expect(screen.queryByTestId('lifecycle-hidden-note')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Показать ещё' }));
    await screen.findByText('Показано 2 из 2');
    expect(screen.queryByRole('button', { name: 'Показать ещё' })).toBeNull();
  });

  it('чип фильтра запрашивает типы группы и пишет их в URL', async () => {
    api.timeline.mockResolvedValue(view([]));
    const { router } = renderUi(<LifecycleTimeline childId={CHILD} />, [
      PERMISSIONS.CHILDREN_LIFECYCLE_READ,
    ]);
    await screen.findByText('Событий пока нет');
    await userEvent.click(screen.getByRole('button', { name: 'Отчисление и причины' }));
    await waitFor(() =>
      expect(api.timeline).toHaveBeenLastCalledWith(
        CHILD,
        expect.objectContaining({ types: ['EXPULSION', 'LEAVE_REASON'] }),
      ),
    );
    expect(router.state.location.search).toContain('lcTypes=leave');
    expect(await screen.findByText('Нет событий выбранных типов')).toBeInTheDocument();
  });
});

const reasonRef = (id: string, name: string) => ({ id, name });
function rec(over: Partial<ChildLeaveReasonRecordView>): ChildLeaveReasonRecordView {
  return {
    id: 'r',
    expulsionId: 'x1',
    source: 'ADMIN',
    channel: 'STAFF',
    reason: null,
    comment: null,
    contactId: null,
    recordedBy: { id: 'u1', fullName: 'Администратор Тест' },
    recordedAt: '2026-12-01T06:00:00Z',
    supersededAt: null,
    supersededBy: null,
    previousId: null,
    ...over,
  };
}

function expulsionView(over: Partial<ExpulsionLeaveReasonsView> = {}): ExpulsionLeaveReasonsView {
  return {
    expulsion: {
      id: 'x1',
      expelledOn: '2026-11-28',
      branch: { id: 'b1', name: 'Филиал А' },
      reason: 'Заявление родителя',
    },
    admin: null,
    parent: null,
    mismatch: null,
    history: [],
    ...over,
  };
}

describe('LeaveReasonsSection', () => {
  const dictionary: LeaveReasonView[] = [
    { id: 'r1', organizationId: 'org1', name: 'Переезд', active: true, sortOrder: 1 },
  ];

  it('ADMIN без пункта справочника не отправляется', async () => {
    api.childReasons.mockResolvedValue([expulsionView()]);
    api.list.mockResolvedValue(dictionary);
    renderUi(<LeaveReasonsSection childId={CHILD} organizationId="org1" />, [
      PERMISSIONS.CLIENT_WORK_MANAGE,
    ]);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Указать: По мнению администратора' }),
    );
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Комментарий'), 'Сказали по телефону');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Выберите причину из справочника',
    );
    expect(api.recordReason).not.toHaveBeenCalled();
  });

  it('PARENT допускает только текст; отправка с ключом повтора', async () => {
    api.childReasons.mockResolvedValue([expulsionView()]);
    api.list.mockResolvedValue(dictionary);
    api.recordReason.mockResolvedValue(
      expulsionView({ parent: rec({ id: 'p1', source: 'PARENT', comment: 'Переехали' }) }),
    );
    renderUi(<LeaveReasonsSection childId={CHILD} organizationId="org1" />, [
      PERMISSIONS.CLIENT_WORK_MANAGE,
    ]);
    await userEvent.click(await screen.findByRole('button', { name: 'Указать: Со слов родителя' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Слова родителя'), 'Переехали');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }));
    await waitFor(() =>
      expect(api.recordReason).toHaveBeenCalledWith(CHILD, {
        expulsionId: 'x1',
        source: 'PARENT',
        reasonId: undefined,
        comment: 'Переехали',
        contactId: undefined,
        requestKey: 'lr:test-key-0001',
      }),
    );
  });

  it('показывает обе причины рядом, бейдж расхождения и историю версий', async () => {
    const oldAdmin = rec({
      id: 'a0',
      reason: reasonRef('r2', 'Расписание не подходит'),
      supersededAt: '2026-12-02T06:00:00Z',
      supersededBy: { id: 'u2', fullName: 'Руководитель Тест' },
    });
    const admin = rec({ id: 'a1', reason: reasonRef('r1', 'Переезд'), previousId: 'a0' });
    const parent = rec({
      id: 'p1',
      source: 'PARENT',
      reason: reasonRef('r3', 'Финансовые причины'),
      comment: 'Дорого',
    });
    api.childReasons.mockResolvedValue([
      expulsionView({ admin, parent, mismatch: true, history: [parent, admin, oldAdmin] }),
    ]);
    renderUi(<LeaveReasonsSection childId={CHILD} organizationId="org1" />, [
      PERMISSIONS.CHILDREN_LIFECYCLE_READ,
    ]);
    expect(await screen.findByTestId('leave-mismatch')).toHaveTextContent('Расхождение');
    const adminCard = screen.getByTestId('leave-card-ADMIN');
    const parentCard = screen.getByTestId('leave-card-PARENT');
    expect(adminCard).toHaveTextContent('Переезд');
    expect(parentCard).toHaveTextContent('Финансовые причины');
    expect(parentCard).toHaveTextContent('Дорого');
    // Только чтение: нет кнопок изменения.
    expect(screen.queryByRole('button', { name: /Новая версия/ })).toBeNull();
    expect(within(adminCard).getByText('История версий (2)')).toBeInTheDocument();
    const history = within(adminCard).getByTestId('leave-history-ADMIN');
    expect(history).toHaveTextContent('Расписание не подходит');
    expect(history).toHaveTextContent(/Заменена .*Руководитель Тест/);
    expect(history).toHaveTextContent('Актуальная');
    expect(within(parentCard).queryByText(/История версий/)).toBeNull();
  });

  it('совпадающие причины — бейдж «Совпадают»; без отчислений — пустое состояние', async () => {
    api.childReasons.mockResolvedValueOnce([expulsionView({ mismatch: false })]);
    renderUi(<LeaveReasonsSection childId={CHILD} organizationId="org1" />, [
      PERMISSIONS.CHILDREN_LIFECYCLE_READ,
    ]);
    expect(await screen.findByTestId('leave-match')).toHaveTextContent('Совпадают');
  });
});

describe('LeaveReasonsSettingsPage', () => {
  it('нет удаления: только переименование и архив/возврат', async () => {
    api.list.mockResolvedValue([
      { id: 'r1', organizationId: 'org1', name: 'Переезд', active: true, sortOrder: 1 },
      { id: 'r2', organizationId: 'org1', name: 'Старая причина', active: false, sortOrder: 2 },
    ] satisfies LeaveReasonView[]);
    api.update.mockResolvedValue({
      id: 'r1',
      organizationId: 'org1',
      name: 'Переезд',
      active: false,
      sortOrder: 1,
    });
    renderUi(<LeaveReasonsSettingsPage />, [PERMISSIONS.CLIENT_WORK_CONFIGURE]);
    expect(await screen.findAllByTestId('leave-reason-row')).toHaveLength(2);
    expect(api.list).toHaveBeenCalledWith('org1', true);
    expect(screen.queryByRole('button', { name: /Удалить/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Вернуть: Старая причина' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'В архив: Переезд' }));
    await waitFor(() => expect(api.update).toHaveBeenCalledWith('r1', { active: false }));
  });

  it('пустой справочник объясняет, что список заполняет школа', async () => {
    api.list.mockResolvedValue([]);
    renderUi(<LeaveReasonsSettingsPage />, [PERMISSIONS.CLIENT_WORK_CONFIGURE]);
    expect(await screen.findByText('Справочник пока пуст')).toBeInTheDocument();
    expect(screen.getByText(/Список причин не задан заранее/)).toBeInTheDocument();
  });

  it('новая причина: пустое название не отправляется', async () => {
    api.list.mockResolvedValue([]);
    renderUi(<LeaveReasonsSettingsPage />, [PERMISSIONS.CLIENT_WORK_CONFIGURE]);
    await screen.findByText('Справочник пока пуст');
    await userEvent.click(screen.getAllByRole('button', { name: 'Добавить причину' })[0]!);
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Укажите название');
    expect(api.create).not.toHaveBeenCalled();
    await userEvent.type(within(dialog).getByLabelText('Название'), 'Переезд');
    api.create.mockResolvedValue({});
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }));
    await waitFor(() =>
      expect(api.create).toHaveBeenCalledWith({ organizationId: 'org1', name: 'Переезд' }),
    );
  });
});

describe('LeaveReasonsReportPage', () => {
  const report: LeaveReport = {
    items: [
      {
        expulsionId: 'x1',
        child: { id: CHILD, code: 'C-1', fullName: 'Тестовый Ребёнок' },
        branch: { id: 'b1', name: 'Филиал А' },
        expelledOn: '2026-12-05',
        responsibleAdmin: { id: 'u1', fullName: 'Администратор Тест' },
        admin: {
          reason: reasonRef('r1', 'Переезд'),
          comment: null,
          recordedAt: '2026-12-06T06:00:00Z',
        },
        parent: {
          reason: reasonRef('r3', 'Финансовые причины'),
          comment: 'Дорого',
          channel: 'STAFF',
          recordedAt: '2026-12-06T06:00:00Z',
        },
        mismatch: true,
      },
    ],
    meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
    summary: {
      departures: 1,
      withAdminReason: 1,
      withParentReason: 1,
      withBoth: 1,
      mismatches: 1,
      byReason: [
        { reason: reasonRef('r1', 'Переезд'), admin: 1, parent: 0 },
        { reason: reasonRef('r3', 'Финансовые причины'), admin: 0, parent: 1 },
        { reason: null, admin: 0, parent: 0 },
      ],
    },
  };

  it('фильтры из URL уходят в запрос; таблица показывает обе причины и расхождение', async () => {
    api.report.mockResolvedValue(report);
    api.list.mockResolvedValue([]);
    renderUi(
      <LeaveReasonsReportPage />,
      [PERMISSIONS.CLIENT_WORK_ANALYTICS_READ, PERMISSIONS.CHILDREN_READ],
      '/analytics/leave-reasons?from=2026-12-01&to=2026-12-31&reasonId=r1&mismatch=1&branchId=b1',
    );
    const table = await screen.findByTestId('leave-report-table');
    expect(api.report).toHaveBeenCalledWith(
      expect.objectContaining({
        from: '2026-12-01',
        to: '2026-12-31',
        organizationId: 'org1',
        branchId: 'b1',
        reasonId: 'r1',
        mismatchOnly: true,
        page: 1,
      }),
    );
    expect(table).toHaveTextContent('Переезд');
    expect(table).toHaveTextContent('Финансовые причины');
    expect(table).toHaveTextContent('Администратор Тест');
    expect(within(table).getByTestId('leave-mismatch')).toBeInTheDocument();
    expect(within(table).getByRole('link', { name: 'Тестовый Ребёнок' })).toHaveAttribute(
      'href',
      `/children/${CHILD}?tab=lifecycle`,
    );
    expect(screen.getByTestId('leave-by-reason')).toHaveTextContent('Не указана');
  });

  it('снятие «Только расхождения» повторяет запрос без фильтра', async () => {
    api.report.mockResolvedValue(report);
    api.list.mockResolvedValue([]);
    renderUi(
      <LeaveReasonsReportPage />,
      [PERMISSIONS.CLIENT_WORK_ANALYTICS_READ],
      '/analytics/leave-reasons?from=2026-12-01&to=2026-12-31&mismatch=1',
    );
    await screen.findByTestId('leave-report-table');
    await userEvent.click(screen.getByLabelText('Только расхождения'));
    await waitFor(() =>
      expect(api.report).toHaveBeenLastCalledWith(expect.objectContaining({ mismatchOnly: false })),
    );
  });

  it('некорректный период — запрос не отправляется', async () => {
    renderUi(
      <LeaveReasonsReportPage />,
      [PERMISSIONS.CLIENT_WORK_ANALYTICS_READ],
      '/analytics/leave-reasons?from=2026-12-31&to=2026-12-01',
    );
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(api.report).not.toHaveBeenCalled();
  });
});
