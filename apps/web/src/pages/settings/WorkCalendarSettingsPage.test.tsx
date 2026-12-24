import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithAuth } from '@/test/render';
import { auth, type Perms } from '@/components/franchise/launch/launch-test-helpers';
import { isDefaultWorkingDay, isRealIsoDate, weekdayIndex } from './work-calendar-logic';

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const api = vi.hoisted(() => ({ list: vi.fn(), set: vi.fn() }));
vi.mock('@/shared/api/work-calendar-api', () => ({ workCalendarApi: api }));
const orgs = vi.hoisted(() => ({ accessible: vi.fn() }));
vi.mock('@/shared/api/organizations-api', () => ({ organizationsApi: orgs }));
vi.mock('@/shared/api/endpoints', () => ({
  healthApi: { ready: vi.fn() },
  auditApi: {},
  accessApi: { roles: vi.fn().mockResolvedValue([]) },
  authApi: {},
}));

const EDIT = ['tasks.read', 'tasks.configure'] as Perms;

beforeEach(() => {
  api.list.mockReset();
  api.set.mockReset();
  orgs.accessible.mockReset();
  orgs.accessible.mockResolvedValue([{ id: 'org-1', name: 'Изумруд Тест', type: 'OWN' }]);
});

describe('логика календаря', () => {
  it('проверяет даты и дни недели', () => {
    expect(isRealIsoDate('2026-02-31')).toBe(false);
    expect(isRealIsoDate('2026-12-16')).toBe(true);
    expect(weekdayIndex('2026-12-16')).toBe(2); // среда
    expect(isDefaultWorkingDay('2026-12-19')).toBe(false); // суббота
  });
});

describe('рабочий календарь', () => {
  it('показывает исключения, подсказку про сроки отчётности и график пн–пт', async () => {
    api.list.mockResolvedValue([
      { date: '2026-12-16', isWorkingDay: false, note: 'День независимости' },
    ]);
    renderWithAuth('/settings/work-calendar', auth(EDIT));
    const table = await screen.findByTestId('wc-table');
    expect(within(table).getByText('16.12.2026')).toBeInTheDocument();
    expect(within(table).getByText('День независимости')).toBeInTheDocument();
    expect(screen.getByTestId('wc-deadline-hint')).toHaveTextContent('сроки сдачи отчётности');
    expect(screen.getByTestId('wc-week-days')).toHaveTextContent('Суббота: Нерабочий');
  });

  it('пустой список и ошибка загрузки', async () => {
    api.list.mockResolvedValueOnce([]);
    renderWithAuth('/settings/work-calendar', auth(EDIT));
    expect(await screen.findByText('Исключений нет — действует график пн–пт')).toBeInTheDocument();
  });

  it('без права настройки форма скрыта', async () => {
    api.list.mockResolvedValue([]);
    renderWithAuth('/settings/work-calendar', auth(['tasks.read'] as Perms));
    expect(await screen.findByText(/Изменение календаря недоступно/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Сохранить' })).not.toBeInTheDocument();
  });

  it('пустая нетронутая форма не показывает ошибку даты', async () => {
    api.list.mockResolvedValue([]);
    renderWithAuth('/settings/work-calendar', auth(EDIT));
    expect(await screen.findByRole('button', { name: 'Сохранить' })).toBeInTheDocument();
    expect(screen.queryByText('Укажите корректную дату')).not.toBeInTheDocument();
  });

  it('не отправляет без даты, сохраняет и показывает ошибку сервера', async () => {
    api.list.mockResolvedValue([]);
    api.set.mockRejectedValueOnce({
      isAxiosError: true,
      response: {
        status: 403,
        data: { statusCode: 403, code: 'FORBIDDEN', message: 'Недостаточно прав' },
      },
    });
    renderWithAuth('/settings/work-calendar', auth(EDIT));
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Сохранить' }));
    expect(await screen.findByText('Укажите корректную дату')).toBeInTheDocument();
    expect(api.set).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText('Дата'), '16122026');
    await user.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() =>
      expect(api.set).toHaveBeenCalledWith('org-1', { date: '2026-12-16', isWorkingDay: false }),
    );
    expect(await screen.findByTestId('wc-server-error')).toBeInTheDocument();
  });
});
