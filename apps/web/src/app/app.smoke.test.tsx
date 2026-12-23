import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithAuth, testUser } from '@/test/render';

vi.mock('@/shared/api/endpoints', () => ({
  healthApi: {
    ready: vi.fn().mockResolvedValue({ status: 'ok', details: { database: { status: 'up' } } }),
  },
  auditApi: { list: vi.fn() },
  accessApi: { roles: vi.fn().mockResolvedValue([]) },
  authApi: {},
}));

describe('App smoke', () => {
  it('анонимный пользователь перенаправляется на экран входа с returnTo', async () => {
    const { router } = renderWithAuth('/settings', { status: 'anonymous' });
    expect(await screen.findByRole('heading', { name: 'Вход в систему' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
    expect(router.state.location.search).toBe('?returnTo=%2Fsettings');
  });

  it('форма входа валидирует обязательные поля на клиенте', async () => {
    const login = vi.fn();
    renderWithAuth('/login', { status: 'anonymous', login });
    await userEvent.click(await screen.findByRole('button', { name: 'Войти' }));
    expect(await screen.findByText('Укажите корректный email')).toBeInTheDocument();
    expect(screen.getByText('Введите пароль')).toBeInTheDocument();
    expect(login).not.toHaveBeenCalled();
  });

  it('форма входа передаёт данные и показывает ошибку неверных учётных данных', async () => {
    const { ApiError } = await import('@/shared/api/errors');
    const login = vi.fn().mockRejectedValue(new ApiError(401, 'INVALID_CREDENTIALS', 'x'));
    renderWithAuth('/login', { status: 'anonymous', login });
    await userEvent.type(await screen.findByLabelText(/Email/), 'user@example.test');
    await userEvent.type(screen.getByLabelText(/Пароль/, { selector: 'input' }), 'some-password');
    await userEvent.click(screen.getByRole('button', { name: 'Войти' }));
    expect(login).toHaveBeenCalledWith({ email: 'user@example.test', password: 'some-password' });
    expect(await screen.findByTestId('login-error')).toHaveTextContent('Неверный email или пароль');
  });

  it('аутентифицированный пользователь видит каркас приложения и все разделы', async () => {
    renderWithAuth('/', { status: 'authenticated', user: testUser });
    const nav = await screen.findByRole('navigation', { name: 'Разделы' });
    for (const label of [
      'Главная',
      'Дети и родители',
      'Зачисление и услуги',
      'Филиалы',
      'Группы и залы',
      'Настройки',
    ]) {
      expect(within(nav).getByRole('link', { name: label })).toBeInTheDocument();
    }
    expect(
      await screen.findByRole('heading', { name: /Здравствуйте, Тестовый Пользователь/ }),
    ).toBeInTheDocument();
    // Расписание, посещаемость и пробные видны только при правах (в т. ч. «своих» для тренера).
    for (const label of ['Расписание', 'Посещаемость', 'Пробные занятия'])
      expect(within(nav).queryByRole('link', { name: label })).not.toBeInTheDocument();
  });

  it('тренер с правами «свои занятия» видит расписание и посещаемость', async () => {
    renderWithAuth('/', {
      status: 'authenticated',
      user: { ...testUser, permissions: ['schedule.read.own', 'attendance.mark.own'] },
    });
    const nav = await screen.findByRole('navigation', { name: 'Разделы' });
    expect(within(nav).getByRole('link', { name: 'Расписание' })).toBeInTheDocument();
    expect(within(nav).getByRole('link', { name: 'Посещаемость' })).toBeInTheDocument();
    expect(within(nav).queryByRole('link', { name: 'Пробные занятия' })).not.toBeInTheDocument();
  });

  it('раздел «Филиалы» без разрешения показывает отказ без данных и кнопок', async () => {
    renderWithAuth('/branches', { status: 'authenticated', user: testUser });
    expect(await screen.findByText('Недостаточно прав')).toBeInTheDocument();
    const main = screen.getByRole('main');
    expect(within(main).queryByRole('table')).not.toBeInTheDocument();
    expect(within(main).queryByRole('button', { name: /Добавить филиал/ })).not.toBeInTheDocument();
  });

  it('вкладки настроек без разрешений скрыты, прямой переход показывает отказ', async () => {
    renderWithAuth('/settings/audit', { status: 'authenticated', user: testUser });
    expect(await screen.findByText('Недостаточно прав')).toBeInTheDocument();
    const tabs = screen.getByRole('navigation', { name: 'Разделы настроек' });
    expect(within(tabs).queryByRole('link', { name: 'Журнал аудита' })).not.toBeInTheDocument();
  });

  it('с разрешением audit.read вкладка журнала доступна', async () => {
    renderWithAuth('/settings', {
      status: 'authenticated',
      user: { ...testUser, permissions: ['audit.read'] },
    });
    const tabs = await screen.findByRole('navigation', { name: 'Разделы настроек' });
    await waitFor(() =>
      expect(within(tabs).getByRole('link', { name: 'Журнал аудита' })).toBeInTheDocument(),
    );
  });
});
