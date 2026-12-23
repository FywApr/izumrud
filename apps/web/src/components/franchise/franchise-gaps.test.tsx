import { PERMISSIONS, type RoleView } from '@izumrud/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/shared/api/errors';
import { renderWithAuth, testUser } from '@/test/render';

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const access = {
  roles: vi.fn(),
  permissionCatalog: vi.fn(),
  createRole: vi.fn(),
  updateRole: vi.fn(),
  setRolePermissions: vi.fn(),
  deleteRole: vi.fn(),
};
vi.mock('@/shared/api/endpoints', async (orig) => ({
  ...(await orig<typeof import('@/shared/api/endpoints')>()),
  accessApi: new Proxy(
    {},
    {
      get:
        (_t, k: string) =>
        (...a: unknown[]) =>
          access[k as keyof typeof access](...a),
    },
  ),
}));

const launch = { actTemplate: vi.fn(), saveActTemplate: vi.fn(), setActTemplateApproval: vi.fn() };
vi.mock('@/shared/api/franchise-launch-api', async (orig) => ({
  ...(await orig<typeof import('@/shared/api/franchise-launch-api')>()),
  franchiseLaunchApi: new Proxy(
    {},
    {
      get:
        (_t, k: string) =>
        (...a: unknown[]) =>
          launch[k as keyof typeof launch](...a),
    },
  ),
}));

const auth = (permissions: string[]) => ({
  status: 'authenticated' as const,
  user: { ...testUser, permissions: permissions as never },
});

const role = (over: Partial<RoleView> = {}): RoleView => ({
  id: 'r1',
  code: 'custom_role',
  name: 'Своя роль',
  description: null,
  isSystem: false,
  permissions: [],
  ...over,
});

const catalog = {
  groups: [
    {
      module: 'franchise',
      feature: 'FRANCHISE',
      featureLabel: 'Франчайзинг',
      permissions: [
        { code: 'franchise.read', description: 'Просмотр франчайзи' },
        { code: 'franchise.profile.manage', description: 'Управление профилем' },
      ],
    },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  access.permissionCatalog.mockResolvedValue(catalog);
});

describe('редактор ролей', () => {
  it('сохраняет матрицу: выбор группы целиком и отправка PUT permissions', async () => {
    access.roles.mockResolvedValue([role()]);
    access.setRolePermissions.mockResolvedValue(
      role({ permissions: ['franchise.read', 'franchise.profile.manage'] as never }),
    );
    renderWithAuth('/settings/roles', auth([PERMISSIONS.ACCESS_READ, PERMISSIONS.ACCESS_MANAGE]));
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Своя роль/ }));
    expect(await screen.findByTestId('role-effect-warning')).toBeInTheDocument();
    await user.click(
      await screen.findByRole('checkbox', { name: /Выбрать все разрешения модуля «franchise»/ }),
    );
    await user.click(screen.getByTestId('role-save-permissions'));
    await waitFor(() =>
      expect(access.setRolePermissions).toHaveBeenCalledWith('r1', [
        'franchise.read',
        'franchise.profile.manage',
      ]),
    );
  });

  it('системная роль доступна только для чтения, ошибка сервера показывается', async () => {
    access.roles.mockResolvedValue([
      role({ id: 's1', code: 'system_admin', name: 'Админ', isSystem: true }),
      role(),
    ]);
    access.setRolePermissions.mockRejectedValue(
      new ApiError(403, 'FORBIDDEN', 'Нельзя выдать права, которых нет у вас'),
    );
    renderWithAuth('/settings/roles', auth([PERMISSIONS.ACCESS_READ, PERMISSIONS.ACCESS_MANAGE]));
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Админ/ }));
    expect(await screen.findByTestId('role-system-note')).toBeInTheDocument();
    expect(screen.queryByTestId('role-save-permissions')).not.toBeInTheDocument();
    expect(screen.queryByTestId('role-delete')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Своя роль/ }));
    await user.click(await screen.findByRole('checkbox', { name: /Выбрать все разрешения/ }));
    await user.click(screen.getByTestId('role-save-permissions'));
    expect(await screen.findByTestId('role-error')).toHaveTextContent(
      'Нельзя выдать права, которых нет у вас',
    );
  });

  it('без права управления нет кнопки создания и матрица заблокирована', async () => {
    access.roles.mockResolvedValue([role({ permissions: ['franchise.read'] as never })]);
    renderWithAuth('/settings/roles', auth([PERMISSIONS.ACCESS_READ]));
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Своя роль/ }));
    expect(screen.queryByTestId('role-create')).not.toBeInTheDocument();
    // модули свёрнуты по умолчанию
    expect(screen.queryByRole('checkbox', { name: /franchise\.read/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Модуль «franchise»/ }));
    const box = await screen.findByRole('checkbox', { name: /franchise\.read/ });
    expect(box).toBeDisabled();
    expect(screen.getByText('Просмотр франчайзи')).toBeInTheDocument();
  });

  it('поиск раскрывает совпавшие модули, «Развернуть все» показывает все разрешения', async () => {
    access.roles.mockResolvedValue([role()]);
    renderWithAuth('/settings/roles', auth([PERMISSIONS.ACCESS_READ, PERMISSIONS.ACCESS_MANAGE]));
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Своя роль/ }));
    const group = await screen.findByTestId('perm-group-franchise');
    expect(within(group).getByText('0 из 2')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Поиск разрешения'), 'профилем');
    expect(
      await screen.findByRole('checkbox', { name: /franchise\.profile\.manage/ }),
    ).toBeVisible();
    expect(screen.queryByRole('checkbox', { name: /franchise\.read/ })).not.toBeInTheDocument();
    await user.clear(screen.getByLabelText('Поиск разрешения'));
    expect(screen.queryByRole('checkbox', { name: /franchise\.read/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Развернуть все' }));
    expect(await screen.findByRole('checkbox', { name: /franchise\.read/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Свернуть все' }));
    expect(screen.queryByRole('checkbox', { name: /franchise\.read/ })).not.toBeInTheDocument();
  });

  it('при несохранённых изменениях переключение роли требует подтверждения', async () => {
    access.roles.mockResolvedValue([
      role(),
      role({ id: 'r2', code: 'other_role', name: 'Другая роль' }),
    ]);
    renderWithAuth('/settings/roles', auth([PERMISSIONS.ACCESS_READ, PERMISSIONS.ACCESS_MANAGE]));
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Своя роль/ }));
    expect(await screen.findByText('Нет изменений')).toBeInTheDocument();
    await user.click(
      await screen.findByRole('checkbox', { name: /Выбрать все разрешения модуля «franchise»/ }),
    );
    expect(screen.getAllByText('Есть несохранённые изменения').length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: /Другая роль/ }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Остаться' }));
    expect(screen.getByRole('heading', { name: 'Своя роль' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Другая роль/ }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Перейти, не сохраняя',
      }),
    );
    expect(await screen.findByRole('heading', { name: 'Другая роль' })).toBeInTheDocument();
  });
});

describe('шаблон акта передачи', () => {
  const tpl = (over = {}) => ({
    id: 't1',
    name: 'Акт',
    isOfficial: false,
    currentVersion: 1,
    content: 'Акт № {{act.number}}',
    signatureLabel: null,
    versions: [
      {
        version: 1,
        signatureLabel: null,
        comment: null,
        createdByName: 'Сеть',
        createdAt: '2026-12-01T00:00:00.000Z',
      },
    ],
    placeholders: [{ key: 'act.number', label: 'Номер акта' }],
    markers: [{ marker: '[[таблица позиций]]', label: 'Таблица позиций' }],
    sampleMark: 'Примерная форма, не утверждена заказчиком',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...over,
  });

  it('показывает пометку «примерная форма», подтверждение утверждения вызывает API', async () => {
    launch.actTemplate.mockResolvedValue(tpl());
    launch.setActTemplateApproval.mockResolvedValue(tpl({ isOfficial: true }));
    renderWithAuth(
      '/settings/act-template',
      auth([PERMISSIONS.FRANCHISE_FULFILLMENT_READ, PERMISSIONS.FRANCHISE_FULFILLMENT_MANAGE]),
    );
    expect(await screen.findByTestId('act-sample-banner')).toHaveTextContent(
      'Примерная форма, не утверждена заказчиком',
    );
    const user = userEvent.setup();
    await user.click(screen.getByTestId('act-approval-toggle'));
    const dialog = await screen.findByRole('alertdialog');
    expect(launch.setActTemplateApproval).not.toHaveBeenCalled();
    await user.click(
      within(dialog).getByRole('button', { name: 'Отметить утверждённой заказчиком' }),
    );
    await waitFor(() => expect(launch.setActTemplateApproval).toHaveBeenCalledWith(true));
    expect(await screen.findByText(/Форма утверждена заказчиком/)).toBeInTheDocument();
  });

  it('без права управления сохранение недоступно', async () => {
    launch.actTemplate.mockResolvedValue(tpl());
    renderWithAuth('/settings/act-template', auth([PERMISSIONS.FRANCHISE_FULFILLMENT_READ]));
    expect(await screen.findByTestId('act-sample-banner')).toBeInTheDocument();
    expect(screen.queryByTestId('act-template-save')).not.toBeInTheDocument();
    expect(screen.queryByTestId('act-approval-toggle')).not.toBeInTheDocument();
  });

  it('объясняет, почему «Сохранить» недоступно, и ловит неизвестные подстановки', async () => {
    launch.actTemplate.mockResolvedValue(tpl());
    renderWithAuth(
      '/settings/act-template',
      auth([PERMISSIONS.FRANCHISE_FULFILLMENT_READ, PERMISSIONS.FRANCHISE_FULFILLMENT_MANAGE]),
    );
    const save = await screen.findByTestId('act-template-save');
    expect(save).toBeDisabled();
    expect(screen.getByTestId('act-save-hint')).toHaveTextContent('Нет изменений');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Вставить подстановку act\.number/ }));
    expect(save).toBeEnabled();
    await user.type(screen.getByLabelText('Текст акта'), ' {{{{bad.key}}');
    expect(await screen.findByTestId('act-unknown-placeholders')).toHaveTextContent('bad.key');
    expect(save).toBeDisabled();
  });
});
