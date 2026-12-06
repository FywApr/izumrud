import type { ChildDetail } from '@izumrud/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from '@/shared/auth/auth-context';
import { CreateTaskDialog } from './CreateTaskDialog';

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const create = vi.fn();
vi.mock('@/shared/api/care-api', () => ({
  tasksApi: {
    requestTypes: vi.fn().mockResolvedValue([
      {
        requestType: 'SICK_RECALC',
        label: 'Перерасчёт по болезни',
        fields: [],
        requiredFields: ['supportingDocument'],
      },
    ]),
    assignees: vi.fn().mockResolvedValue([]),
    suggestedAssignee: vi.fn().mockResolvedValue({
      user: { id: 'u1', fullName: 'Учётова Анна' },
      source: 'COACH_ASSIGNMENT',
      reason: null,
      message: null,
    }),
    create: (...a: unknown[]) => create(...a),
  },
}));
vi.mock('@/shared/api/children-api', () => ({
  childrenApi: {
    documents: vi.fn().mockResolvedValue({
      items: [
        {
          id: 'd1',
          documentType: 'SICK_NOTE',
          title: 'Справка 1',
          fileName: 'a.pdf',
        },
      ],
      hiddenMedicalCount: 0,
    }),
  },
}));
vi.mock('@/shared/api/enrollments-api', () => ({ enrollmentsApi: { childServices: vi.fn() } }));

const child = {
  id: 'c1',
  fullName: 'Тестов Тимур',
  branches: [{ id: 'b1', name: 'Филиал' }],
} as unknown as ChildDetail;

describe('Создание запроса в отдел учёта', () => {
  beforeEach(() => create.mockReset().mockResolvedValue({ id: 't1' }));

  it('подставляет ответственного и не даёт отправить без справки', async () => {
    const auth = { can: () => true } as unknown as AuthContextValue;
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <AuthContext value={auth}>
          <MemoryRouter>
            <CreateTaskDialog child={child} open onOpenChange={() => undefined} />
          </MemoryRouter>
        </AuthContext>
      </QueryClientProvider>,
    );
    expect(await screen.findByText(/Подставлен автоматически/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/Основание/), 'Болел');
    const submit = screen.getByRole('button', { name: 'Отправить' });
    await waitFor(() => expect(screen.getByTestId('missing-required')).toBeInTheDocument());
    expect(submit).toBeDisabled();
    await userEvent.click(screen.getByRole('combobox', { name: 'Выберите справку' }));
    await userEvent.click(await screen.findByRole('option', { name: /Справка 1/ }));
    expect(submit).toBeEnabled();
    await userEvent.click(submit);
    await waitFor(() =>
      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({ supportingChildDocumentId: 'd1', submit: true }),
        expect.anything(),
      ),
    );
    // Ответственный не выбирался вручную — сервер определяет его сам.
    expect(create.mock.calls[0]?.[0]).not.toHaveProperty('assigneeId');
  });
});
