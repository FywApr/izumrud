import type { ChildDetail, TaskDetail, WorkStatusDefinitionView } from '@izumrud/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithAuth, testUser } from '@/test/render';

// Radix Select в jsdom: недостающие методы указателя.
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const getTask = vi.fn();
const transition = vi.fn();
const listStatuses = vi.fn();
const setWorkStatus = vi.fn();
const clientWorkView = vi.fn();

vi.mock('@/shared/api/care-api', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/shared/api/care-api')>();
  return {
    ...original,
    tasksApi: {
      ...original.tasksApi,
      get: (...a: unknown[]) => getTask(...a),
      transition: (...a: unknown[]) => transition(...a),
      list: vi
        .fn()
        .mockResolvedValue({ items: [], meta: { page: 1, pageSize: 50, total: 0, totalPages: 0 } }),
    },
    workStatusesApi: { ...original.workStatusesApi, list: (...a: unknown[]) => listStatuses(...a) },
    clientWorkApi: {
      ...original.clientWorkApi,
      view: (...a: unknown[]) => clientWorkView(...a),
      setWorkStatus: (...a: unknown[]) => setWorkStatus(...a),
    },
    notificationsApi: {
      list: vi.fn().mockResolvedValue([]),
      unreadCount: vi.fn().mockResolvedValue({ count: 0 }),
    },
  };
});
vi.mock('@/shared/api/endpoints', () => ({
  healthApi: { ready: vi.fn() },
  auditApi: {},
  accessApi: {},
  authApi: {},
}));

const user = {
  ...testUser,
  permissions: ['tasks.read', 'tasks.process', 'children.read'] as typeof testUser.permissions,
};

const task = {
  id: '00000000-0000-4000-8000-0000000000a1',
  number: 'T-1',
  kind: 'ACCOUNTING_REQUEST',
  requestType: 'REFUND',
  title: 'Возврат',
  status: 'SUBMITTED',
  child: { id: 'c1', fullName: 'Тестов Тимур' },
  branch: { id: 'b1', name: 'Филиал' },
  author: null,
  assignee: null,
  dueAt: null,
  isOverdue: false,
  isPaused: false,
  financialOperationRef: null,
  updatedAt: '2026-12-01T00:00:00Z',
  canComment: false,
  canAttach: false,
  operationHint: {
    operation: 'REFUND',
    label: 'Возврат',
    adjustmentKind: null,
    taskId: '00000000-0000-4000-8000-0000000000a1',
    childId: 'c1',
    serviceId: null,
    periodFrom: null,
    periodTo: null,
    amount: '1000.00',
    paymentRef: null,
    debtRef: null,
    available: true,
  },
  organizationId: 'o1',
  basis: 'Основание',
  description: null,
  periodFrom: null,
  periodTo: null,
  amount: null,
  paymentRef: null,
  debtRef: null,
  service: null,
  requiredFields: [],
  attachments: [],
  actions: ['reject'],
  financeDependency: { required: false, connected: true, message: null },
  canAttach_: false,
  events: [
    {
      id: 'e1',
      action: 'submit',
      label: 'Отправлено',
      fromStatus: 'DRAFT',
      toStatus: 'SUBMITTED',
      comment: null,
      actor: null,
      createdAt: '2026-12-01T00:00:00Z',
    },
  ],
} as unknown as TaskDetail;

describe('Карточка запроса', () => {
  beforeEach(() => {
    getTask.mockReset().mockResolvedValue(task);
    transition.mockReset().mockResolvedValue(task);
  });

  it('задача этапа запуска франчайзи: без филиала, со ссылкой на путь запуска', async () => {
    getTask.mockResolvedValue({
      ...task,
      kind: 'FRANCHISE',
      requestType: null,
      child: null,
      branch: null,
      operationHint: null,
      actions: [],
    });
    renderWithAuth(`/tasks/${task.id}`, { status: 'authenticated', user });
    expect(await screen.findByText('Уровень организации')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Открыть путь запуска' })).toHaveAttribute(
      'href',
      '/franchise/o1?tab=launch',
    );
    expect(screen.getByText(/Задача этапа запуска франчайзи/)).toBeInTheDocument();
  });

  it('история показывает только e.label без стрелки и статуса', async () => {
    renderWithAuth(`/tasks/${task.id}`, { status: 'authenticated', user });
    const events = await screen.findByTestId('task-events');
    expect(within(events).getByText('Отправлено')).toBeInTheDocument();
    expect(events.textContent).not.toContain('→');
    expect(events.textContent).not.toContain('Отправлен →');
  });

  it('показывает кнопку «Выполнить операцию» с параметрами операции', async () => {
    const { router } = renderWithAuth(`/tasks/${task.id}`, { status: 'authenticated', user });
    await userEvent.click(await screen.findByRole('button', { name: /Выполнить операцию/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/children/c1'));
    expect(router.state.location.search).toContain('fromTask=');
    expect(router.state.location.search).toContain('amount=1000.00');
  });

  it('«Отклонить» не отправляется без причины', async () => {
    renderWithAuth(`/tasks/${task.id}`, { status: 'authenticated', user });
    await userEvent.click(await screen.findByRole('button', { name: 'Отклонить' }));
    const dialog = await screen.findByRole('dialog');
    const submit = within(dialog).getByRole('button', { name: 'Отклонить' });
    expect(submit).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText(/Причина отклонения/), 'Нет оснований');
    expect(submit).toBeEnabled();
    await userEvent.click(submit);
    await waitFor(() =>
      expect(transition).toHaveBeenCalledWith(task.id, 'reject', 'Нет оснований'),
    );
  });
});

const definitions: WorkStatusDefinitionView[] = [
  {
    id: 'ws-sick',
    name: 'Болеет',
    color: '#f59e0b',
    reasonRequired: true,
    commentRequired: false,
    countsAsRisk: false,
    active: true,
    sortOrder: 1,
    legacyCode: null,
  },
];

describe('Рабочий статус в карточке ребёнка', () => {
  const childId = '00000000-0000-4000-8000-0000000000c1';
  beforeEach(() => {
    listStatuses.mockReset().mockResolvedValue(definitions);
    setWorkStatus.mockReset();
    clientWorkView.mockReset().mockResolvedValue({
      responsible: [],
      responsibleHistory: [],
      workStatus: null,
      workStatusHistory: [
        {
          id: 'h1',
          definition: { id: 'old', name: 'В работе', color: '#64748b' },
          status: 'IN_PROGRESS',
          reason: null,
          branchId: null,
          task: null,
          comment: null,
          setBy: null,
          createdAt: '2026-11-01T00:00:00Z',
        },
      ],
      contacts: [],
      risk: {
        reasons: [{ reason: 'NO_MEDICAL_CLEARANCE', detail: null }],
        notConnected: [],
        disabled: [
          { reason: 'CONSECUTIVE_ABSENCES', why: 'THRESHOLD_NOT_SET', message: 'Порог не задан' },
        ],
        settings: {},
      },
      abilities: { assignResponsible: false, manage: true },
    });
  });

  it('обязательная причина блокирует сохранение; медицина не показывается как риск', async () => {
    const { ClientWorkCard } = await import('@/pages/children/detail/ClientWorkCard');
    const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
    const { render } = await import('@testing-library/react');
    const { MemoryRouter } = await import('react-router');
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter>
          <ClientWorkCard
            child={
              { id: childId, fullName: 'Тестов Тимур', branches: [] } as unknown as ChildDetail
            }
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByTestId('client-work')).toBeInTheDocument();
    // Устаревшая причина допуска не отображается как риск; выключенное правило — «Порог не задан».
    expect(screen.queryByTestId('risk-reasons')).not.toBeInTheDocument();
    expect(screen.getByTestId('risk-disabled')).toHaveTextContent('Порог не задан');
    // Прежняя запись истории — отдельным чипом с пометкой.
    expect(screen.getByTestId('work-status-history')).toHaveTextContent('прежний статус');

    await userEvent.click(screen.getByRole('button', { name: 'Изменить' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Рабочий статус' }));
    await userEvent.click(await screen.findByRole('option', { name: /Болеет/ }));
    const save = within(dialog).getByRole('button', { name: 'Сохранить' });
    expect(save).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText(/Причина/), 'ОРВИ');
    expect(save).toBeEnabled();
  });
});
