import type { ChildDetail, ChildTrialItem, PermissionCode } from '@izumrud/shared';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithAuth, testUser } from '@/test/render';

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const api = vi.hoisted(() => ({
  get: vi.fn(),
  forChild: vi.fn(),
  slots: vi.fn(),
  book: vi.fn(),
  history: vi.fn(),
  timeline: vi.fn(),
}));

vi.mock('@/shared/api/children-api', () => ({
  childrenApi: {
    get: (...a: unknown[]) => api.get(...a),
    comments: vi.fn().mockResolvedValue([]),
    history: (...a: unknown[]) => api.history(...a),
  },
  accessBranchesApi: {
    list: vi
      .fn()
      .mockResolvedValue([
        { id: 'b1', name: 'Центр', organization: { id: 'o1', name: 'Орг', type: 'OWN' } },
      ]),
  },
}));
vi.mock('@/shared/api/care-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/shared/api/care-api')>()),
  clientWorkApi: { view: vi.fn().mockRejectedValue(new Error('no access')) },
  notificationsApi: {
    list: vi.fn().mockResolvedValue([]),
    unreadCount: vi.fn().mockResolvedValue({ count: 0 }),
  },
}));
vi.mock('@/shared/api/schedule-api', () => ({
  trialsApi: {
    forChild: (...a: unknown[]) => api.forChild(...a),
    slots: (...a: unknown[]) => api.slots(...a),
    book: (...a: unknown[]) => api.book(...a),
  },
  scheduleApi: { lessons: vi.fn().mockResolvedValue({ items: [] }) },
}));
vi.mock('@/shared/api/enrollments-api', () => ({
  tariffsApi: { list: vi.fn().mockResolvedValue([]) },
  catalogApi: {
    groups: vi.fn().mockResolvedValue([{ id: 'g1', name: 'Начальная' }]),
    coaches: vi.fn().mockResolvedValue([]),
    halls: vi.fn().mockResolvedValue([]),
  },
}));
vi.mock('@/shared/api/lifecycle-api', () => ({
  lifecycleApi: { timeline: (...a: unknown[]) => api.timeline(...a), childReasons: vi.fn() },
}));

const CHILD = '00000000-0000-4000-8000-0000000000c1';

function detail(over: Partial<ChildDetail> = {}): ChildDetail {
  return {
    id: CHILD,
    code: 'C-000001',
    lastName: 'Тестов',
    firstName: 'Тимур',
    middleName: null,
    fullName: 'Тестов Тимур',
    birthDate: '2017-05-14',
    age: 9,
    status: 'TRIAL',
    hasIin: false,
    branches: [{ id: 'b1', name: 'Центр' }],
    primaryParent: null,
    parentsCount: 0,
    medical: { status: 'NONE', validUntil: null },
    workStatus: null,
    organization: { id: 'o1', name: 'Орг' },
    notes: null,
    hasPhoto: false,
    parents: [],
    integrations: {
      groups: { status: 'AVAILABLE', data: [] },
      coaches: { status: 'AVAILABLE', data: [] },
      services: { status: 'AVAILABLE', data: [] },
      finance: { status: 'NOT_CONNECTED', module: 'finance' },
      attendance: { status: 'NOT_CONNECTED', module: 'attendance' },
      nextLesson: { status: 'AVAILABLE', data: null },
    },
    allowedStatusTransitions: [],
    abilities: {
      update: false,
      changeStatus: false,
      archive: false,
      viewIin: false,
      readHistory: false,
      readDocuments: false,
      readMedicalDocuments: false,
      uploadDocuments: false,
      readParentContacts: false,
      manageMedical: false,
      readTasks: false,
      createTasks: false,
      generateDocuments: false,
      assignResponsible: false,
      manageClientWork: false,
    },
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    archivedAt: null,
    ...over,
  } as ChildDetail;
}

function trial(over: Partial<ChildTrialItem> = {}): ChildTrialItem {
  return {
    bookingId: 'bk1',
    status: 'ATTENDED',
    attempt: 1,
    date: '2026-12-21',
    startsAt: '2026-12-21T11:00:00Z',
    lessonId: 'l1',
    branch: { id: 'b1', name: 'Центр' },
    group: { id: 'g1', name: 'Начальная' },
    coach: { id: 'c1', fullName: 'Анна Тренер' },
    feedback: {
      comment: 'Хорошая растяжка',
      recommendations: null,
      version: 1,
      createdAt: '2026-12-21T13:00:00Z',
    },
    ...over,
  };
}

function open(permissions: PermissionCode[], path = `/children/${CHILD}`) {
  return renderWithAuth(path, {
    status: 'authenticated',
    user: { ...testUser, permissions },
  });
}

const READ: PermissionCode[] = ['children.read', 'trials.read'];

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
  api.get.mockResolvedValue(detail());
  api.forChild.mockResolvedValue([]);
  api.slots.mockResolvedValue([]);
});

describe('Шапка карточки: быстрые действия (К4)', () => {
  it('кнопки видны только при правах trials.manage / services.enroll', async () => {
    open(READ);
    await screen.findByRole('heading', { name: 'Тестов Тимур' });
    expect(screen.queryByTestId('child-book-trial')).toBeNull();
    expect(screen.queryByTestId('child-enroll')).toBeNull();
  });

  it('обе кнопки показываются при наличии прав', async () => {
    open([...READ, 'trials.manage', 'services.enroll']);
    expect(await screen.findByTestId('child-book-trial')).toHaveTextContent('Записать на пробное');
    expect(screen.getByTestId('child-enroll')).toHaveTextContent('Оформить абонемент');
  });

  it('архивной карточке действия не предлагаются', async () => {
    api.get.mockResolvedValue(detail({ status: 'ARCHIVED' }));
    open([...READ, 'trials.manage', 'services.enroll']);
    await screen.findByRole('heading', { name: 'Тестов Тимур' });
    expect(screen.queryByTestId('child-book-trial')).toBeNull();
  });

  it('«Записать на пробное»: ребёнок и филиал подставлены, занятия — из /trials/slots', async () => {
    api.slots.mockResolvedValue([
      {
        lessonId: 'l9',
        date: '2026-12-25',
        startTime: '17:00',
        endTime: '18:00',
        startsAt: '2026-12-25T12:00:00Z',
        group: { id: 'g1', name: 'Начальная' },
        coach: { id: 'c1', fullName: 'Анна Тренер' },
        hall: { id: 'h1', name: 'Большой зал' },
        capacity: 10,
        occupied: 4,
        freeSeats: 6,
      },
    ]);
    open([...READ, 'trials.manage']);
    await userEvent.click(await screen.findByTestId('child-book-trial'));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByTestId('trial-child')).toHaveTextContent('Тестов Тимур');
    // Поиск ребёнка не показывается — выбирать повторно не нужно.
    expect(within(dialog).queryByLabelText('Поиск ребёнка по ФИО')).toBeNull();
    await waitFor(() =>
      expect(api.slots).toHaveBeenCalledWith(expect.objectContaining({ branchId: 'b1' })),
    );
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Занятие группы' }));
    await userEvent.click(await screen.findByRole('option', { name: /Начальная.*Анна Тренер/ }));
    expect(within(dialog).getByTestId('trial-slot-info')).toHaveTextContent('Большой зал');
    api.book.mockResolvedValue({});
    await userEvent.click(within(dialog).getByTestId('trial-submit'));
    await waitFor(() =>
      expect(api.book).toHaveBeenCalledWith(
        expect.objectContaining({ childId: CHILD, lessonId: 'l9' }),
      ),
    );
  });

  it('праздничный день: сообщение сервера 400 показывается в окне', async () => {
    const { ApiError } = await import('@/shared/api/errors');
    api.slots.mockResolvedValue([
      {
        lessonId: 'l9',
        date: '2027-01-01',
        startTime: '17:00',
        endTime: '18:00',
        startsAt: '2027-01-01T12:00:00Z',
        group: { id: 'g1', name: 'Начальная' },
        coach: { id: 'c1', fullName: 'Анна Тренер' },
        hall: { id: 'h1', name: 'Зал' },
        capacity: 10,
        occupied: 0,
        freeSeats: 10,
      },
    ]);
    api.book.mockRejectedValue(
      new ApiError(
        400,
        'VALIDATION_ERROR',
        '01.01.2027 — праздничный день («Новый год»): запись на пробное невозможна',
      ),
    );
    open([...READ, 'trials.manage']);
    await userEvent.click(await screen.findByTestId('child-book-trial'));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(await within(dialog).findByRole('combobox', { name: 'Занятие группы' }));
    await userEvent.click(await screen.findByRole('option', { name: /Начальная/ }));
    await userEvent.click(within(dialog).getByTestId('trial-submit'));
    expect(await within(dialog).findByTestId('conflicts')).toHaveTextContent('праздничный день');
  });
});

describe('После создания ребёнка (К4)', () => {
  it('?next=1 предлагает пробное, абонемент или карточку', async () => {
    const { router } = open(
      ['children.read', 'trials.manage', 'services.enroll'],
      `/children/${CHILD}?next=1`,
    );
    const dialog = await screen.findByTestId('next-step-dialog');
    expect(within(dialog).getByTestId('next-trial')).toBeInTheDocument();
    expect(within(dialog).getByTestId('next-enroll')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByTestId('next-open'));
    await waitFor(() => expect(screen.queryByTestId('next-step-dialog')).toBeNull());
    expect(router.state.location.search).toBe('');
  });

  it('«Оформить абонемент» без права читать пробные ведёт сразу в форму с ребёнком', async () => {
    const { router } = open(['children.read', 'services.enroll'], `/children/${CHILD}?next=1`);
    await userEvent.click(await screen.findByTestId('next-enroll'));
    await waitFor(() => expect(router.state.location.pathname).toBe('/enrollments/new'));
    expect(router.state.location.search).toBe(`?childId=${CHILD}`);
  });
});

describe('Пробные в карточке (П3)', () => {
  it('список пробных: дата, группа, тренер, обратная связь; кнопка ведёт в форму с trialId', async () => {
    api.forChild.mockResolvedValue([trial()]);
    const { router } = open([...READ, 'services.enroll']);
    const row = await screen.findByTestId('child-trial-row');
    expect(row).toHaveTextContent('Начальная');
    expect(row).toHaveTextContent('Анна Тренер');
    expect(row).toHaveTextContent('Хорошая растяжка');
    await userEvent.click(within(row).getByRole('button', { name: /Оформить абонемент/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/enrollments/new'));
    expect(router.state.location.search).toBe(`?childId=${CHILD}&trialId=bk1`);
  });

  it('пусто и ошибка — честные состояния', async () => {
    open(READ);
    expect(await screen.findByTestId('child-trials-empty')).toBeInTheDocument();
  });

  it('ошибка загрузки показывает повтор', async () => {
    api.forChild.mockRejectedValue(new Error('boom'));
    open(READ);
    expect(await screen.findByText('Не удалось загрузить пробные занятия')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Повторить' })).toBeInTheDocument();
  });

  it('из шапки: выбор пробного или «Другая группа»', async () => {
    api.forChild.mockResolvedValue([trial()]);
    const { router } = open([...READ, 'services.enroll']);
    await userEvent.click(await screen.findByTestId('child-enroll'));
    const chooser = await screen.findByTestId('enroll-chooser');
    expect(
      within(chooser).getByRole('button', { name: /Пробное от .*Начальная/ }),
    ).toBeInTheDocument();
    await userEvent.click(within(chooser).getByRole('button', { name: /Другая группа/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/enrollments/new'));
    expect(router.state.location.search).toBe(`?childId=${CHILD}`);
  });

  it('без пробных выбор пропускается и открывается форма', async () => {
    const { router } = open([...READ, 'services.enroll']);
    await userEvent.click(await screen.findByTestId('child-enroll'));
    await waitFor(() => expect(router.state.location.pathname).toBe('/enrollments/new'));
  });
});

describe('Ближайшее занятие (К5)', () => {
  it('показывает пробное или занятие с группой и тренером', async () => {
    api.get.mockResolvedValue(
      detail({
        integrations: {
          ...detail().integrations,
          nextLesson: {
            status: 'AVAILABLE',
            data: {
              startsAt: '2026-12-25T12:00:00Z',
              title: 'Пробное',
              kind: 'TRIAL',
              lessonId: 'l1',
              group: { id: 'g1', name: 'Начальная' },
              coach: { id: 'c1', fullName: 'Анна Тренер' },
              branch: { id: 'b1', name: 'Центр' },
            },
          },
        },
      }),
    );
    open(READ);
    const el = await screen.findByTestId('next-lesson');
    expect(el).toHaveTextContent('Пробное:');
    expect(el).toHaveTextContent('Начальная');
    expect(el).toHaveTextContent('Анна Тренер');
  });

  it('нет данных — честный пустой текст', async () => {
    open(READ);
    expect(await screen.findByTestId('next-lesson')).toHaveTextContent('Ближайших занятий нет');
  });
});

describe('Единая «История» (Д3)', () => {
  const events = {
    child: { id: CHILD, code: 'C', fullName: 'Тестов Тимур', status: 'TRIAL' },
    summary: {
      status: 'TRIAL',
      firstTrialAt: null,
      firstServiceOn: null,
      lastExpelledOn: null,
      returnsCount: 0,
      currentDebt: null,
    },
    items: [
      {
        id: 'CARD_CHANGED:1',
        type: 'CARD_CHANGED',
        at: '2026-12-05T06:00:00Z',
        date: null,
        actor: null,
        branch: null,
        source: { table: 'audit_logs', id: '1' },
        data: {
          action: 'children.updated',
          title: 'Изменены данные ребёнка',
          fields: [{ field: 'lastName', label: 'Фамилия', from: 'Иванов', to: 'Петров' }],
        },
      },
    ],
    meta: { page: 1, pageSize: 50, total: 1, totalPages: 1 },
    hiddenTypes: [],
  };

  it('одна вкладка «История» с лентой; вкладки «Жизненный цикл» нет, старая ссылка работает', async () => {
    api.timeline.mockResolvedValue(events);
    open([...READ, 'children.lifecycle.read'], `/children/${CHILD}?tab=lifecycle`);
    expect(await screen.findByTestId('lifecycle-timeline')).toHaveTextContent(
      'Фамилия: Иванов → Петров',
    );
    const tabs = screen.getAllByRole('tab').map((t) => t.textContent);
    expect(tabs).toContain('История');
    expect(tabs).not.toContain('Жизненный цикл');
  });

  it('без права на жизненный цикл остаётся журнал изменений с читаемыми полями, без токенов', async () => {
    api.get.mockResolvedValue(detail({ abilities: { ...detail().abilities, readHistory: true } }));
    api.history.mockResolvedValue({
      items: [
        {
          id: 'h1',
          action: 'child.parent.linked',
          title: 'Привязан родитель',
          actor: { id: 'u1', fullName: 'Админ' },
          changes: { relationshipType: 'MOTHER', automatic: true },
          fields: [{ field: 'relationshipType', label: 'Кем приходится', from: null, to: 'Мать' }],
          createdAt: '2026-12-05T06:00:00Z',
        },
      ],
      meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
    });
    open(READ, `/children/${CHILD}?tab=history`);
    const title = await screen.findByText('Привязан родитель');
    const item = title.closest('li')!;
    expect(item).toHaveTextContent('Кем приходится: Мать');
    expect(item).not.toHaveTextContent('MOTHER');
    expect(item).not.toHaveTextContent('automatic');
    fireEvent.click(screen.getByRole('tab', { name: 'История' }));
  });
});
