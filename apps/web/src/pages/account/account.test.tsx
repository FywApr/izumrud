import type { CurrentUser } from '@izumrud/shared';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/shared/api/errors';
import { ru } from '@/shared/i18n';
import { renderWithAuth, testUser } from '@/test/render';

const changeMock = vi.fn();

vi.mock('@/shared/api/endpoints', () => ({
  healthApi: { ready: vi.fn() },
  auditApi: {},
  accessApi: { roles: vi.fn().mockResolvedValue([]) },
  authApi: { changePassword: (...a: unknown[]) => changeMock(...a) },
}));

const t = ru.account;
const user = (passwordChangeRequired: boolean): CurrentUser => ({
  ...testUser,
  passwordChangeRequired,
});

describe('Смена пароля', () => {
  beforeEach(() => {
    changeMock.mockReset().mockResolvedValue(undefined);
  });

  it('валидирует: минимум 12 символов, отличие от текущего, совпадение подтверждения', async () => {
    const u = userEvent.setup();
    renderWithAuth('/account/password', { status: 'authenticated', user: user(false) });
    await u.type(await screen.findByLabelText(new RegExp(t.currentPassword)), 'old-password-1');
    await u.type(screen.getByLabelText(new RegExp(`^${t.newPassword}`)), 'short');
    await u.type(screen.getByLabelText(new RegExp(t.confirmPassword)), 'other');
    await u.click(screen.getByRole('button', { name: t.submit }));
    expect(await screen.findAllByText(t.newMin)).not.toHaveLength(0);
    expect(screen.getByText(t.confirmMismatch)).toBeInTheDocument();
    expect(changeMock).not.toHaveBeenCalled();

    await u.clear(screen.getByLabelText(new RegExp(`^${t.newPassword}`)));
    await u.type(screen.getByLabelText(new RegExp(`^${t.newPassword}`)), 'old-password-1');
    await u.clear(screen.getByLabelText(new RegExp(t.confirmPassword)));
    await u.type(screen.getByLabelText(new RegExp(t.confirmPassword)), 'old-password-1');
    await u.click(screen.getByRole('button', { name: t.submit }));
    expect(await screen.findByText(t.newDiffers)).toBeInTheDocument();
    expect(changeMock).not.toHaveBeenCalled();
  });

  it('отправляет форму, обновляет профиль и уходит на главную', async () => {
    const u = userEvent.setup();
    const refreshProfile = vi.fn().mockResolvedValue(undefined);
    const { router } = renderWithAuth('/account/password', {
      status: 'authenticated',
      user: user(false),
      refreshProfile,
    });
    await u.type(await screen.findByLabelText(new RegExp(t.currentPassword)), 'temp-password-1');
    await u.type(screen.getByLabelText(new RegExp(`^${t.newPassword}`)), 'brand-new-password');
    await u.type(screen.getByLabelText(new RegExp(t.confirmPassword)), 'brand-new-password');
    await u.click(screen.getByRole('button', { name: t.submit }));
    await waitFor(() =>
      expect(changeMock).toHaveBeenCalledWith({
        currentPassword: 'temp-password-1',
        newPassword: 'brand-new-password',
      }),
    );
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(refreshProfile).toHaveBeenCalled();
  });

  it('показывает ошибку сервера у текущего пароля', async () => {
    const u = userEvent.setup();
    changeMock.mockRejectedValue(
      new ApiError(422, 'VALIDATION_ERROR', 'Ошибка', undefined, [
        { field: 'currentPassword', messages: ['Неверный текущий пароль'] },
      ]),
    );
    renderWithAuth('/account/password', { status: 'authenticated', user: user(false) });
    await u.type(await screen.findByLabelText(new RegExp(t.currentPassword)), 'wrong-password');
    await u.type(screen.getByLabelText(new RegExp(`^${t.newPassword}`)), 'brand-new-password');
    await u.type(screen.getByLabelText(new RegExp(t.confirmPassword)), 'brand-new-password');
    await u.click(screen.getByRole('button', { name: t.submit }));
    expect(await screen.findByText('Неверный текущий пароль')).toBeInTheDocument();
  });

  it('при временном пароле любой маршрут перенаправляет на смену пароля', async () => {
    const { router } = renderWithAuth('/employees', {
      status: 'authenticated',
      user: user(true),
    });
    await waitFor(() => expect(router.state.location.pathname).toBe('/account/password'));
    expect(await screen.findByText(t.passwordRequiredNote)).toBeInTheDocument();
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });
});
