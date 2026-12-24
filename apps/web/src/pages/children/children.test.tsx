import type { ChildListItem } from '@izumrud/shared';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/shared/api/errors';
import { renderWithAuth, testUser } from '@/test/render';

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const listMock = vi.fn();
const iinMock = vi.fn();
const createMock = vi.fn();

vi.mock('@/shared/api/children-api', () => ({
  childrenApi: {
    list: (...a: unknown[]) => listMock(...a),
    searchByIin: (...a: unknown[]) => iinMock(...a),
    create: (...a: unknown[]) => createMock(...a),
    uploadPhoto: vi.fn(),
  },
  parentsApi: {
    list: vi
      .fn()
      .mockResolvedValue({ items: [], meta: { page: 1, pageSize: 10, total: 0, totalPages: 0 } }),
  },
  accessBranchesApi: {
    list: vi
      .fn()
      .mockResolvedValue([
        { id: 'b1', name: 'Тестовый филиал', organization: { id: 'o1', name: 'Орг', type: 'OWN' } },
      ]),
  },
  communicationsApi: {},
}));
vi.mock('@/shared/api/endpoints', () => ({
  healthApi: { ready: vi.fn() },
  auditApi: {},
  accessApi: {},
  authApi: {},
}));

const child: ChildListItem = {
  id: '00000000-0000-4000-8000-0000000000c1',
  code: 'C-000001',
  lastName: 'Тестов',
  firstName: 'Тимур',
  middleName: null,
  fullName: 'Тестов Тимур',
  birthDate: '2017-05-14',
  age: 9,
  status: 'TRIAL',
  hasIin: true,
  branches: [{ id: 'b1', name: 'Тестовый филиал' }],
  primaryParent: null,
  parentsCount: 0,
  medical: { status: 'NONE', validUntil: null },
  workStatus: null,
  integrations: {
    groups: { status: 'NOT_CONNECTED', module: 'groups' },
    coaches: { status: 'NOT_CONNECTED', module: 'groups' },
    services: { status: 'NOT_CONNECTED', module: 'enrollments' },
    finance: { status: 'NOT_CONNECTED', module: 'finance' },
  },
};

const user = {
  ...testUser,
  permissions: [
    'children.read',
    'children.create',
    'children.iin.search',
    'parents.read',
  ] as typeof testUser.permissions,
};

describe('Реестр детей', () => {
  beforeEach(() => {
    listMock.mockReset().mockResolvedValue({
      items: [child],
      meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
    });
    iinMock.mockReset().mockResolvedValue([child]);
  });

  it('показывает данные и «Нет данных» для будущих модулей вместо нулей', async () => {
    renderWithAuth('/children', { status: 'authenticated', user });
    const row = (await screen.findByRole('link', { name: 'Тестов Тимур' })).closest(
      'tr',
    ) as HTMLElement;
    expect(within(row).getByText('C-000001')).toBeInTheDocument();
    expect(within(row).getAllByText('Нет данных').length).toBeGreaterThanOrEqual(4);
    expect(within(row).queryByText(/0\s?₸/)).not.toBeInTheDocument();
  });

  it('вкладка «Должники» без права на финансы не раскрывает и не выдумывает долги', async () => {
    renderWithAuth('/children?tab=debtors', { status: 'authenticated', user });
    expect(await screen.findByText('Нет права на это действие')).toBeInTheDocument();
    // Запрашиваются только количества для KPI (pageSize=1); реестр должников не формируется.
    await waitFor(() => expect(listMock).toHaveBeenCalled());
    expect(
      listMock.mock.calls.every(([query]) => (query as { pageSize: number }).pageSize === 1),
    ).toBe(true);
    expect(screen.getByRole('region', { name: 'С задолженностью' })).toHaveTextContent(
      'Нет данных',
    );
  });

  it('фильтр статуса синхронизируется с URL и уходит на сервер', async () => {
    renderWithAuth('/children?status=COLD&ageFrom=5', { status: 'authenticated', user });
    await waitFor(() =>
      expect(listMock).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'COLD', ageFrom: 5 }),
      ),
    );
  });

  it('Д4: «Не записаны» отправляет trialWithoutBooking и виден только с правом trials.manage', async () => {
    const manager = {
      ...user,
      permissions: [...user.permissions, 'trials.manage'] as typeof testUser.permissions,
    };
    renderWithAuth('/children?trial=NOT_BOOKED', { status: 'authenticated', user: manager });
    await waitFor(() =>
      expect(listMock).toHaveBeenCalledWith(
        expect.objectContaining({ trialWithoutBooking: true, trial: undefined }),
      ),
    );
    await userEvent.click(await screen.findByRole('combobox', { name: 'Пробное занятие' }));
    expect(await screen.findByRole('option', { name: /Не записаны/ })).toBeInTheDocument();
  });

  it('Д4: без права trials.manage пункт «Не записаны» не предлагается', async () => {
    renderWithAuth('/children', { status: 'authenticated', user });
    await userEvent.click(await screen.findByRole('combobox', { name: 'Пробное занятие' }));
    await screen.findByRole('option', { name: 'Записан на пробное' });
    expect(screen.queryByRole('option', { name: /Не записаны/ })).toBeNull();
  });

  it('фильтр ответственного администратора из аналитики уходит на сервер и снимается', async () => {
    renderWithAuth('/children?responsibleAdminId=a1&status=ACTIVE', {
      status: 'authenticated',
      user,
    });
    await waitFor(() =>
      expect(listMock).toHaveBeenCalledWith(
        expect.objectContaining({ responsibleAdminId: 'a1', status: 'ACTIVE' }),
      ),
    );
    const remove = await screen.findByRole('button', {
      name: 'Снять фильтр по ответственному администратору',
    });
    listMock.mockClear();
    await userEvent.click(remove);
    await waitFor(() =>
      expect(listMock).toHaveBeenCalledWith(
        expect.objectContaining({ responsibleAdminId: undefined, status: 'ACTIVE' }),
      ),
    );
  });

  it('фильтр рабочего статуса уходит на сервер, а в строке виден цветной чип', async () => {
    listMock.mockResolvedValue({
      items: [{ ...child, workStatus: { id: 'ws1', name: 'Не ходит', color: '#dc2626' } }],
      meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
    });
    renderWithAuth('/children?workStatus=ws1', { status: 'authenticated', user });
    await waitFor(() =>
      expect(listMock).toHaveBeenCalledWith(expect.objectContaining({ workStatusId: 'ws1' })),
    );
    const row = (await screen.findByRole('link', { name: 'Тестов Тимур' })).closest(
      'tr',
    ) as HTMLElement;
    expect(within(row).getByText('Не ходит')).toBeInTheDocument();
  });

  it('ИИН ищется отдельным запросом и не попадает в URL', async () => {
    const { router } = renderWithAuth('/children', { status: 'authenticated', user });
    await userEvent.type(await screen.findByRole('searchbox'), '170514500001');
    await waitFor(() => expect(iinMock).toHaveBeenCalledWith('170514500001'));
    expect(router.state.location.search).not.toContain('170514500001');
    expect(listMock).not.toHaveBeenCalledWith(expect.objectContaining({ search: '170514500001' }));
  });
});

describe('Создание ребёнка', () => {
  const creator = {
    ...user,
    permissions: [...user.permissions, 'parents.create'] as typeof testUser.permissions,
  };

  const field = (name: string) =>
    document.querySelector(`input[name="${name}"]`) as HTMLInputElement;
  async function fillChild() {
    await waitFor(() => expect(field('lastName')).not.toBeNull(), { timeout: 10_000 });
    fireEvent.change(field('lastName'), { target: { value: 'Тестов' } });
    fireEvent.change(field('firstName'), { target: { value: 'Тимур' } });
    fireEvent.change(screen.getByLabelText(/Дата рождения/), { target: { value: '14.05.2017' } });
  }
  function fillParent(phone: string) {
    fireEvent.change(field('parent.lastName'), { target: { value: 'Родителев' } });
    fireEvent.change(field('parent.firstName'), { target: { value: 'Пётр' } });
    fireEvent.change(field('parent.phone'), { target: { value: phone } });
  }

  beforeEach(() => {
    createMock.mockReset();
  });

  it(
    'родитель обязателен: варианта «Добавить позже» нет, кнопка активна только с родителем',
    { timeout: 30_000 },
    async () => {
      renderWithAuth('/children/new', { status: 'authenticated', user: creator });
      const submit = await screen.findByTestId('child-submit');
      expect(submit).toBeDisabled();
      expect(screen.queryByText('Добавить позже')).toBeNull();
      await fillChild();
      expect(submit).toBeDisabled();
      fillParent('701123');
      expect(submit).toBeDisabled();
      fireEvent.change(field('parent.phone'), { target: { value: '7011234567' } });
      await waitFor(() => expect(submit).toBeEnabled());
      expect(field('parent.phone')).toHaveValue('+7 (701) 123-45-67');
    },
  );

  it('статусы создания: пробное, холодная база, «Новый, оформляется»', async () => {
    renderWithAuth('/children/new', { status: 'authenticated', user: creator });
    await userEvent.click(await screen.findByRole('combobox', { name: 'Статус' }));
    expect(await screen.findByRole('option', { name: 'Новый, оформляется' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Холодная база' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Пробное занятие' })).toBeInTheDocument();
  });

  it(
    'отправляет телефон как +7XXXXXXXXXX и открывает карточку с предложением следующего шага',
    { timeout: 30_000 },
    async () => {
      createMock.mockResolvedValue({ id: 'new-child' });
      const { router } = renderWithAuth('/children/new', {
        status: 'authenticated',
        user: creator,
      });
      await fillChild();
      fillParent('7011234567');
      await userEvent.click(await screen.findByTestId('child-submit'));
      await waitFor(() => expect(createMock).toHaveBeenCalled());
      const body = createMock.mock.calls[0]![0] as {
        newParent: { parent: { phone: string } };
        existingParent?: unknown;
      };
      expect(body.newParent.parent.phone).toBe('+77011234567');
      expect(body.existingParent).toBeUndefined();
      await waitFor(() => expect(router.state.location.pathname).toBe('/children/new-child'));
      expect(router.state.location.search).toBe('?next=1');
    },
  );

  it('ошибка сервера по телефону показывается у поля телефона', { timeout: 30_000 }, async () => {
    createMock.mockRejectedValue(
      new ApiError(400, 'VALIDATION_ERROR', 'Ошибка проверки данных', undefined, [
        { field: 'phone', messages: ['Телефон должен быть в формате +7XXXXXXXXXX'] },
      ]),
    );
    renderWithAuth('/children/new', { status: 'authenticated', user: creator });
    await fillChild();
    fillParent('7011234567');
    await userEvent.click(await screen.findByTestId('child-submit'));
    expect(
      await screen.findAllByText('Телефон должен быть в формате +7XXXXXXXXXX'),
    ).not.toHaveLength(0);
  });

  it(
    'дубль ИИН: ссылка на существующую карточку, «в архиве», без кнопки «Всё равно создать»',
    { timeout: 30_000 },
    async () => {
      createMock.mockRejectedValue(
        new ApiError(409, 'CONFLICT', 'Ребёнок с таким ИИН уже есть', undefined, undefined, [
          { id: 'old-child', label: 'Старов Сергей', description: 'C-000009, в архиве' },
        ]),
      );
      renderWithAuth('/children/new', { status: 'authenticated', user: creator });
      await fillChild();
      fillParent('7011234567');
      await userEvent.click(await screen.findByTestId('child-submit'));
      const box = await screen.findByTestId('iin-conflict');
      expect(within(box).getByRole('link', { name: 'Старов Сергей' })).toHaveAttribute(
        'href',
        '/children/old-child',
      );
      expect(box).toHaveTextContent('в архиве');
      expect(screen.queryByText('Всё равно создать')).toBeNull();
    },
  );
});
