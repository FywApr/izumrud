import type { TimeEntryView } from '@izumrud/shared';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { auth, page, type Perms } from '@/components/checklists/checklists-test-helpers';
import { ApiError } from '@/shared/api/errors';
import { renderWithAuth } from '@/test/render';
import { isoToLocalInput, localInputToIso } from './timesheet-utils';

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const { api } = vi.hoisted(() => ({
  api: {
    checkIn: vi.fn(),
    checkOut: vi.fn(),
    my: vi.fn(),
    report: vi.fn(),
    list: vi.fn(),
    get: vi.fn(),
    createManual: vi.fn(),
    correct: vi.fn(),
  },
}));
vi.mock('@/shared/api/timesheet-api', () => ({
  timesheetApi: new Proxy(
    {},
    {
      get:
        (_t, k: string) =>
        (...a: unknown[]) =>
          api[k as keyof typeof api](...a),
    },
  ),
}));
vi.mock('@/shared/api/branches-api', () => ({
  branchesApi: {
    list: vi.fn().mockResolvedValue({
      items: [{ id: 'br-1', name: 'Филиал Центральный' }],
      meta: { page: 1, pageSize: 100, total: 1, totalPages: 1 },
    }),
  },
}));
vi.mock('@/shared/api/employees-api', () => ({
  employeesApi: {
    list: vi.fn().mockResolvedValue({
      items: [{ id: 'e-1', fullName: 'Сотрудник Тестов', status: 'ACTIVE', branch: null }],
      meta: { page: 1, pageSize: 100, total: 1, totalPages: 1 },
    }),
  },
}));
vi.mock('@/shared/api/endpoints', () => ({
  healthApi: { ready: vi.fn() },
  auditApi: {},
  accessApi: { roles: vi.fn().mockResolvedValue([]) },
  authApi: {},
}));

const BR1 = { id: 'br-1', name: 'Филиал Центральный' };
const BR2 = { id: 'br-2', name: 'Филиал Северный' };
const SELF = ['timesheet.self'] as Perms;
const MANAGER = ['timesheet.read', 'timesheet.manage'] as Perms;

const entry = (over: Partial<TimeEntryView> = {}): TimeEntryView => ({
  id: 'te-1',
  organizationId: 'org-1',
  branchId: 'br-1',
  employee: { id: 'e-1', fullName: 'Сотрудник Тестов' },
  workDate: '2026-12-16',
  startedAt: '2026-12-16T04:00:00.000Z',
  endedAt: '2026-12-16T12:00:00.000Z',
  durationMinutes: 480,
  status: 'CLOSED',
  source: 'SELF',
  createdReason: null,
  correctionsCount: 0,
  createdAt: '2026-12-16T04:00:00.000Z',
  ...over,
});

const report = (over = {}) => ({
  employee: { id: 'e-1', fullName: 'Сотрудник Тестов' },
  from: '2026-12-15',
  to: '2026-12-16',
  hasSchedule: false,
  plannedMinutes: null,
  actualMinutes: 480,
  days: [
    {
      date: '2026-12-16',
      plannedMinutes: null,
      plannedIntervals: [],
      actualMinutes: 480,
      openEntry: false,
      entries: ['te-1'],
    },
  ],
  ...over,
});

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
  api.report.mockResolvedValue(report());
});

describe('время в зоне Asia/Almaty', () => {
  it('преобразует ISO в поле datetime-local и обратно', () => {
    expect(isoToLocalInput('2026-12-16T04:00:00.000Z')).toBe('2026-12-16T09:00');
    expect(localInputToIso('2026-12-16T09:00')).toBe('2026-12-16T09:00:00+05:00');
    expect(new Date(localInputToIso('2026-12-16T09:00')).toISOString()).toBe(
      '2026-12-16T04:00:00.000Z',
    );
  });
});

describe('учёт времени: сотрудник', () => {
  it('без привязки к сотруднику объясняет причину', async () => {
    api.my.mockRejectedValue(
      new ApiError(403, 'FORBIDDEN', 'Учётная запись не связана с сотрудником'),
    );
    renderWithAuth('/timesheet', auth(SELF));
    expect(await screen.findByText('Учётная запись не связана с сотрудником')).toBeInTheDocument();
    expect(screen.queryByTestId('check-in')).not.toBeInTheDocument();
  });

  it('отмечает приход и обновляет состояние', async () => {
    api.my.mockResolvedValue({ open: null, items: [], branches: [BR1] });
    api.checkIn.mockResolvedValue(entry({ status: 'OPEN', endedAt: null, durationMinutes: null }));
    renderWithAuth('/timesheet', auth(SELF));
    expect(await screen.findByText('Приход не отмечен')).toBeInTheDocument();
    api.my.mockResolvedValue({
      open: entry({ status: 'OPEN', endedAt: null, durationMinutes: null }),
      items: [entry({ status: 'OPEN', endedAt: null, durationMinutes: null })],
      branches: [BR1],
    });
    await userEvent.click(screen.getByTestId('check-in'));
    await waitFor(() => expect(api.checkIn).toHaveBeenCalledWith('br-1'));
    expect(await screen.findByTestId('check-out')).toBeInTheDocument();
  });

  it('при нескольких назначениях просит выбрать филиал и отправляет выбранный', async () => {
    api.my.mockResolvedValue({ open: null, items: [], branches: [BR1, BR2] });
    api.checkIn.mockResolvedValue(entry());
    renderWithAuth('/timesheet', auth(SELF));
    const select = await screen.findByRole('combobox', { name: 'Филиал отметки' });
    expect(screen.getByTestId('check-in')).toBeDisabled();
    await userEvent.click(select);
    await userEvent.click(await screen.findByRole('option', { name: 'Филиал Северный' }));
    await userEvent.click(screen.getByTestId('check-in'));
    await waitFor(() => expect(api.checkIn).toHaveBeenCalledWith('br-2'));
  });

  it('без действующих назначений отметка недоступна и объяснена', async () => {
    api.my.mockResolvedValue({ open: null, items: [], branches: [] });
    renderWithAuth('/timesheet', auth(SELF));
    expect(await screen.findByText('Нет действующего назначения')).toBeInTheDocument();
    expect(screen.getByTestId('check-in')).toBeDisabled();
    expect(screen.queryByRole('combobox', { name: 'Филиал отметки' })).not.toBeInTheDocument();
  });

  it('пустой список отметок и план «график не задан»', async () => {
    api.my.mockResolvedValue({ open: null, items: [], branches: [BR1] });
    renderWithAuth('/timesheet', auth(SELF));
    expect(await screen.findByText('Отметок пока нет')).toBeInTheDocument();
    const table = await screen.findByTestId('plan-fact');
    expect(within(table).getAllByText('график не задан').length).toBeGreaterThan(0);
    expect(within(table).getAllByText('8 ч 0 мин').length).toBeGreaterThan(0);
  });
});

describe('учёт времени: руководитель', () => {
  it('табель: записи и ручная запись требует причину', async () => {
    api.list.mockResolvedValue(page([entry({ correctionsCount: 1, status: 'CORRECTED' })]));
    renderWithAuth('/timesheet', auth(MANAGER));
    expect((await screen.findAllByText('Сотрудник Тестов')).length).toBeGreaterThan(0);
    await userEvent.click(screen.getByTestId('manual-open'));
    const form = await screen.findByTestId('manual-form');
    await userEvent.click(within(form).getByRole('button', { name: 'Сохранить запись' }));
    expect((await within(form).findAllByText('Обязательное поле')).length).toBeGreaterThanOrEqual(
      3,
    );
    expect(api.createManual).not.toHaveBeenCalled();
  });

  it('исправление: без причины не отправляется, с причиной — отправляет только изменённое время', async () => {
    api.list.mockResolvedValue(page([entry()]));
    api.correct.mockResolvedValue({ ...entry(), corrections: [] });
    renderWithAuth('/timesheet', auth(MANAGER));
    await userEvent.click(await screen.findByRole('button', { name: /Исправить/ }));
    const form = await screen.findByTestId('correction-form');
    await userEvent.click(within(form).getByRole('button', { name: 'Сохранить исправление' }));
    expect(await within(form).findByText('Измените приход или уход')).toBeInTheDocument();
    const [startDate, startTime] = within(form).getAllByLabelText(/Приход/);
    await userEvent.clear(startDate!);
    await userEvent.type(startDate!, '16122026');
    fireEvent.change(startTime!, { target: { value: '09:30' } });
    await userEvent.click(within(form).getByRole('button', { name: 'Сохранить исправление' }));
    expect(await within(form).findByText('Обязательное поле')).toBeInTheDocument();
    expect(api.correct).not.toHaveBeenCalled();
    await userEvent.type(within(form).getByLabelText(/Причина исправления/), 'Забыл отметиться');
    await userEvent.click(within(form).getByRole('button', { name: 'Сохранить исправление' }));
    await waitFor(() =>
      expect(api.correct).toHaveBeenCalledWith('te-1', {
        startedAt: '2026-12-16T09:30:00+05:00',
        reason: 'Забыл отметиться',
      }),
    );
  });

  it('история исправлений показывает было/стало и автора', async () => {
    api.list.mockResolvedValue(page([entry({ correctionsCount: 1, status: 'CORRECTED' })]));
    api.get.mockResolvedValue({
      ...entry({ correctionsCount: 1, status: 'CORRECTED' }),
      corrections: [
        {
          id: 'c-1',
          seq: 1,
          prevStartedAt: '2026-12-16T04:00:00.000Z',
          prevEndedAt: '2026-12-16T12:00:00.000Z',
          newStartedAt: '2026-12-16T04:30:00.000Z',
          newEndedAt: '2026-12-16T12:00:00.000Z',
          reason: 'Забыл отметиться',
          author: { id: 'u-2', fullName: 'Руководитель Тестов' },
          createdAt: '2026-12-17T03:00:00.000Z',
        },
      ],
    });
    renderWithAuth('/timesheet', auth(MANAGER));
    await userEvent.click(await screen.findByRole('button', { name: /История/ }));
    const list = await screen.findByTestId('corrections');
    expect(within(list).getByText('Забыл отметиться')).toBeInTheDocument();
    expect(within(list).getByText(/Руководитель Тестов/)).toBeInTheDocument();
  });

  it('ошибка загрузки табеля показывает повтор', async () => {
    api.list.mockRejectedValueOnce(new ApiError(500, 'INTERNAL_ERROR', 'Сбой'));
    api.list.mockResolvedValue(page([entry()]));
    renderWithAuth('/timesheet', auth(MANAGER));
    await userEvent.click(await screen.findByRole('button', { name: 'Повторить' }));
    expect((await screen.findAllByText('Сотрудник Тестов')).length).toBeGreaterThan(0);
  });

  it('только чтение: кнопок ручного ввода и исправления нет', async () => {
    api.list.mockResolvedValue(page([entry()]));
    renderWithAuth('/timesheet', auth(['timesheet.read'] as Perms));
    await screen.findAllByText('Сотрудник Тестов');
    expect(screen.queryByTestId('manual-open')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Исправить/ })).not.toBeInTheDocument();
  });
});
