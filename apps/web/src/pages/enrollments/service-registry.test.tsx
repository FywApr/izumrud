import type { ServiceRegistryItem } from '@izumrud/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/shared/api/errors';
import { renderWithAuth, testUser } from '@/test/render';

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const api = vi.hoisted(() => ({ registry: vi.fn() }));

vi.mock('@/shared/api/enrollments-api', () => ({
  servicesApi: { registry: (...a: unknown[]) => api.registry(...a) },
  catalogApi: {
    groups: vi.fn().mockResolvedValue([{ id: 'g1', name: 'Начальная' }]),
    coaches: vi.fn().mockResolvedValue([{ id: 'k1', fullName: 'Анна Тренер' }]),
  },
  tariffsApi: { list: vi.fn().mockResolvedValue([]) },
}));
vi.mock('@/shared/api/children-api', () => ({
  accessBranchesApi: { list: vi.fn().mockResolvedValue([{ id: 'b1', name: 'Центр' }]) },
}));

const row = (over: Partial<ServiceRegistryItem> = {}): ServiceRegistryItem => ({
  serviceId: 'svc1',
  status: 'ACTIVE',
  child: { id: 'c1', fullName: 'Тестова Алина', code: 'C-1' },
  branch: { id: 'b1', name: 'Центр' },
  group: { id: 'g1', name: 'Начальная' },
  coach: { id: 'k1', fullName: 'Анна Тренер' },
  tariff: { id: 't1', name: 'Групповой 2 раза' },
  category: 'GROUP',
  paymentType: 'REGULAR',
  saleType: 'FIRST_SALE',
  startDate: '2026-12-01',
  plannedEndDate: '2026-12-31',
  endedOn: null,
  finalPrice: '30000.00',
  parentAmount: '30000.00',
  voucherFundingAmount: '0.00',
  ...over,
});

const page = (items: ServiceRegistryItem[], total = items.length) => ({
  items,
  meta: { page: 1, pageSize: 20, total, totalPages: Math.max(1, Math.ceil(total / 20)) },
});

const user = {
  ...testUser,
  permissions: ['services.read', 'children.read', 'tariffs.read'] as typeof testUser.permissions,
};

beforeEach(() => {
  api.registry.mockReset().mockResolvedValue(page([row()]));
});

describe('Реестр абонементов (Р3)', () => {
  it('по умолчанию — действующие; строка ведёт в карточку ребёнка и услугу', async () => {
    renderWithAuth('/enrollments/registry', { status: 'authenticated', user });
    const table = await screen.findByTestId('registry-table');
    expect(api.registry).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'ACTIVE', page: 1, pageSize: 20 }),
    );
    const line = within(table).getByTestId('registry-row');
    expect(line).toHaveTextContent('Тестова Алина');
    expect(line).toHaveTextContent('Групповой 2 раза');
    expect(line).toHaveTextContent('Обычная оплата');
    expect(within(line).getByRole('link', { name: 'Тестова Алина' })).toHaveAttribute(
      'href',
      '/children/c1?tab=services',
    );
    expect(within(line).getByRole('link', { name: /Открыть абонемент/ })).toHaveAttribute(
      'href',
      '/services/svc1',
    );
    expect(screen.getByTestId('registry-total')).toHaveTextContent('Найдено: 1');
  });

  it('фильтры из URL уходят на сервер: филиал, группа, тренер, тип оплаты, статус, «заканчиваются», поиск', async () => {
    renderWithAuth(
      '/enrollments/registry?branchId=b1&groupId=g1&coachId=k1&paymentType=VOUCHER&status=ENDED&ending=1&q=Алина&page=2',
      { status: 'authenticated', user },
    );
    await waitFor(() =>
      expect(api.registry).toHaveBeenCalledWith({
        branchId: 'b1',
        groupId: 'g1',
        coachId: 'k1',
        paymentType: 'VOUCHER',
        status: 'ENDED',
        endingThisMonth: true,
        search: 'Алина',
        page: 2,
        pageSize: 20,
      }),
    );
  });

  it('«Заканчиваются в этом месяце» переключается и сбрасывает страницу', async () => {
    const { router } = renderWithAuth('/enrollments/registry?page=3', {
      status: 'authenticated',
      user,
    });
    await screen.findByTestId('registry-table');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Заканчиваются в этом месяце' }));
    await waitFor(() =>
      expect(api.registry).toHaveBeenLastCalledWith(
        expect.objectContaining({ endingThisMonth: true, page: 1 }),
      ),
    );
    expect(router.state.location.search).toBe('?ending=1');
  });

  it('смена филиала сбрасывает группу и тренера', async () => {
    const { router } = renderWithAuth('/enrollments/registry?groupId=g1&coachId=k1', {
      status: 'authenticated',
      user,
    });
    await screen.findByTestId('registry-table');
    await userEvent.click(screen.getByRole('combobox', { name: 'Филиал' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Центр' }));
    await waitFor(() => expect(router.state.location.search).toBe('?branchId=b1'));
  });

  it('пусто: честный текст и сброс фильтров', async () => {
    api.registry.mockResolvedValue(page([]));
    renderWithAuth('/enrollments/registry?q=нет', { status: 'authenticated', user });
    expect(
      await screen.findByText('Абонементы по выбранным условиям не найдены'),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Сбросить фильтры' }).length).toBeGreaterThan(0);
  });

  it('ошибка: сообщение и повтор', async () => {
    api.registry.mockRejectedValue(new ApiError(500, 'INTERNAL_ERROR', 'Сбой'));
    renderWithAuth('/enrollments/registry', { status: 'authenticated', user });
    expect(await screen.findByText('Не удалось загрузить реестр абонементов')).toBeInTheDocument();
    api.registry.mockResolvedValue(page([row()]));
    await userEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByTestId('registry-table')).toBeInTheDocument();
  });

  it('суммы скрыты (null) без права на финансы — прочерк, а не 0', async () => {
    api.registry.mockResolvedValue(page([row({ finalPrice: null })]));
    renderWithAuth('/enrollments/registry', { status: 'authenticated', user });
    const line = await screen.findByTestId('registry-row');
    expect(line).not.toHaveTextContent('0,00');
    expect(line.querySelectorAll('td')[8]).toHaveTextContent('—');
  });

  it('без права services.read раздел недоступен', async () => {
    renderWithAuth('/enrollments/registry', {
      status: 'authenticated',
      user: { ...testUser, permissions: ['children.read'] as never },
    });
    await screen.findByText(/доступ/i);
    expect(api.registry).not.toHaveBeenCalled();
  });

  it('справочник тарифов остался рядом: переключатель разделов', async () => {
    renderWithAuth('/enrollments/registry', { status: 'authenticated', user });
    const nav = await screen.findByRole('navigation', { name: 'Зачисление и услуги' });
    expect(within(nav).getByRole('link', { name: 'Тарифы' })).toHaveAttribute(
      'href',
      '/enrollments/tariffs',
    );
    expect(within(nav).getByRole('link', { name: 'Реестр абонементов' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });
});
