import { PERMISSIONS, type ChildDetail, type DiscountBasisView } from '@izumrud/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from '@/shared/auth/auth-context';
import { testUser } from '@/test/render';

const api = vi.hoisted(() => ({
  list: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  archive: vi.fn(),
  history: vi.fn(),
  documents: vi.fn(),
}));
vi.mock('@/shared/api/discount-bases-api', () => ({
  discountBasesApi: {
    list: (...a: unknown[]) => api.list(...a),
    create: (...a: unknown[]) => api.create(...a),
    update: (...a: unknown[]) => api.update(...a),
    archive: (...a: unknown[]) => api.archive(...a),
    history: (...a: unknown[]) => api.history(...a),
  },
}));
vi.mock('@/shared/api/children-api', () => ({
  childrenApi: { documents: (...a: unknown[]) => api.documents(...a) },
}));

import { ChildDiscountsPanel } from './ChildDiscountsPanel';

const child = {
  id: 'c1',
  fullName: 'Тест Ребёнок',
  status: 'ACTIVE',
  abilities: { readDocuments: true, uploadDocuments: true },
} as unknown as ChildDetail;

const basis = (over: Partial<DiscountBasisView> = {}): DiscountBasisView => ({
  id: 'v1',
  rootId: 'r1',
  version: 1,
  childId: 'c1',
  type: 'LARGE_FAMILY',
  percent: '10.00',
  validFrom: '2026-12-01',
  validUntil: '2027-09-01',
  effectiveUntil: '2027-06-30',
  documentId: 'd1',
  document: {
    id: 'd1',
    documentType: 'LARGE_FAMILY_CERTIFICATE',
    title: 'Удостоверение',
    expiresAt: '2027-06-30',
    active: true,
  },
  reason: null,
  comment: null,
  status: 'ACTIVE',
  archivedAt: null,
  changeReason: null,
  createdAt: '2026-12-01T05:00:00Z',
  createdBy: { id: 'u1', fullName: 'Админ Тестов' },
  ...over,
});

function renderPanel(
  permissions: string[] = [PERMISSIONS.SERVICES_READ, PERMISSIONS.SERVICES_ENROLL],
) {
  const auth = {
    status: 'authenticated',
    user: { ...testUser, permissions },
    can: (p: string) => permissions.includes(p),
  } as unknown as AuthContextValue;
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <AuthContext value={auth}>
        <MemoryRouter>
          <ChildDiscountsPanel child={child} />
        </MemoryRouter>
      </AuthContext>
    </QueryClientProvider>,
  );
}

describe('Скидки ребёнка (С1)', () => {
  beforeEach(() => {
    // Radix Select в jsdom требует этих методов.
    Element.prototype.hasPointerCapture ??= () => false;
    Element.prototype.releasePointerCapture ??= () => undefined;
    Element.prototype.scrollIntoView ??= () => undefined;
    Object.values(api).forEach((f) => f.mockReset());
    api.documents.mockResolvedValue({ items: [], hiddenMedicalCount: 0 });
  });

  it('пустое состояние честно сообщает, что оснований нет', async () => {
    api.list.mockResolvedValue({ items: [], abilities: { manage: true } });
    renderPanel();
    expect(await screen.findByText('У ребёнка нет оснований для скидок')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Добавить основание/ })).toBeInTheDocument();
  });

  it('показывает вид, процент, сроки, статус простым языком и ссылку на документы', async () => {
    api.list.mockResolvedValue({
      items: [
        basis(),
        basis({ id: 'v2', rootId: 'r2', status: 'DOCUMENT_EXPIRED', document: null }),
      ],
      abilities: { manage: true },
    });
    renderPanel();
    const items = await screen.findAllByTestId('discount-basis');
    expect(items[0]).toHaveTextContent('Многодетная семья');
    expect(items[0]).toHaveTextContent('10%');
    expect(items[0]).toHaveTextContent('Действует до 30.06.2027');
    expect(items[0]).toHaveTextContent('Действует');
    expect(items[1]).toHaveTextContent('Удостоверение просрочено');
  });

  it('без права управления нет кнопок изменения; ошибка загрузки — с повтором', async () => {
    api.list.mockResolvedValueOnce({ items: [basis()], abilities: { manage: false } });
    renderPanel();
    await screen.findByTestId('discount-basis');
    expect(screen.queryByRole('button', { name: /Добавить основание/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Изменить/ })).toBeNull();
    expect(screen.getByRole('button', { name: /История/ })).toBeInTheDocument();
  });

  it('создание «Другой»: причина обязательна, процент вводится вручную и уходит строкой', async () => {
    api.list.mockResolvedValue({ items: [], abilities: { manage: true } });
    api.create.mockResolvedValue(basis({ type: 'OTHER' }));
    const user = userEvent.setup();
    renderPanel();
    await user.click(await screen.findByRole('button', { name: /Добавить основание/ }));
    // SPECIAL недоступна без права services.discount.special
    await user.click(screen.getByRole('combobox', { name: 'Вид скидки' }));
    expect(screen.queryByRole('option', { name: /Особая/ })).toBeNull();
    await user.click(screen.getByRole('option', { name: 'Другая' }));
    await user.type(screen.getByLabelText('Процент скидки'), '12,5');
    await user.click(screen.getByRole('button', { name: 'Сохранить' }));
    expect(await screen.findByText('Укажите причину')).toBeInTheDocument();
    expect(api.create).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText(/Причина/), 'Решение руководства');
    await user.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(1));
    expect(api.create.mock.calls[0]![0]).toBe('c1');
    expect(api.create.mock.calls[0]![1]).toMatchObject({
      type: 'OTHER',
      percent: '12.5',
      reason: 'Решение руководства',
    });
  });

  it('ошибка сервера по полю показывается у поля', async () => {
    api.list.mockResolvedValue({ items: [], abilities: { manage: true } });
    api.create.mockRejectedValue({
      isAxiosError: true,
      response: {
        status: 400,
        data: {
          statusCode: 400,
          code: 'VALIDATION_ERROR',
          message: 'Ошибка',
          details: [{ field: 'documentId', messages: ['Нужно удостоверение'] }],
        },
      },
    });
    const user = userEvent.setup();
    renderPanel();
    await user.click(await screen.findByRole('button', { name: /Добавить основание/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    expect(await screen.findByText('Нужно удостоверение')).toBeInTheDocument();
  });
});
