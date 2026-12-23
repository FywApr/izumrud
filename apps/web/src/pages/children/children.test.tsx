import type { ChildListItem } from '@izumrud/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithAuth, testUser } from '@/test/render';

const listMock = vi.fn();
const iinMock = vi.fn();

vi.mock('@/shared/api/children-api', () => ({
  childrenApi: {
    list: (...a: unknown[]) => listMock(...a),
    searchByIin: (...a: unknown[]) => iinMock(...a),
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
  it('кнопка сохранения неактивна, пока форма невалидна', async () => {
    renderWithAuth('/children/new', { status: 'authenticated', user });
    const submit = await screen.findByTestId('child-submit');
    expect(submit).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/Фамилия/), 'Тестов');
    await userEvent.type(screen.getByLabelText(/^Имя/), 'Тимур');
    expect(submit).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/Дата рождения/), '14.05.2017');
    await waitFor(() => expect(submit).toBeEnabled());
  });
});
