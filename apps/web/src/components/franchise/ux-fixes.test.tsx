import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { CompleteAuditDialog } from '@/components/checklists/CompleteAuditDialog';
import { LaunchDefaultsDialog } from './launch/LaunchDefaultsDialog';

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

vi.mock('@/shared/api/franchise-launch-api', () => ({
  franchiseLaunchApi: {
    launchSettings: vi.fn().mockResolvedValue({
      stages: [
        {
          code: 'DOCUMENTS',
          label: 'Документы',
          mandatory: true,
          explicit: false,
          updatedAt: null,
          updatedByName: null,
        },
        {
          code: 'LAUNCH',
          label: 'Запуск',
          mandatory: true,
          explicit: false,
          updatedAt: null,
          updatedByName: null,
        },
      ],
    }),
  },
}));
vi.mock('@/shared/api/checklists-api', () => ({
  checklistsApi: {
    employeeCandidates: vi
      .fn()
      .mockResolvedValue([{ userId: 'u1', name: 'Сотрудник Один', position: null }]),
  },
}));

const wrap = (ui: ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    {ui}
  </QueryClientProvider>
);

describe('диалог настроек этапов запуска', () => {
  it('показывает описания этапов и связывает заблокированный чекбокс с пояснением', async () => {
    render(wrap(<LaunchDefaultsDialog onOpenChange={() => undefined} />));
    const box = await screen.findByRole('checkbox', { name: /Обязательный этап: Запуск/ });
    expect(box).toBeDisabled();
    const note = document.getElementById(box.getAttribute('aria-describedby') ?? '');
    expect(note).toHaveTextContent('Этап «Запуск» всегда обязателен');
    expect(screen.getByText('Подготовка и сбор документов франчайзи.')).toBeInTheDocument();
    expect(screen.getByTestId('launch-overrides-note')).toHaveTextContent(
      'Договор и деньги → Запуск',
    );
  });
});

describe('завершение аудита', () => {
  it('показывает счётчик назначений и необязательность полей', async () => {
    const finding = (id: string) => ({
      id,
      status: 'OPEN',
      severityLabel: 'Среднее',
      description: `Замечание ${id}`,
    });
    render(
      wrap(
        <CompleteAuditDialog
          organizationId="org-1"
          findings={[finding('f1'), finding('f2')] as never}
          onSubmit={async () => undefined}
          onOpenChange={() => undefined}
        />,
      ),
    );
    expect(screen.getByTestId('correction-counter')).toHaveTextContent('Назначено 0 из 2');
    expect(screen.getByText(/Исполнитель и срок необязательны/)).toBeInTheDocument();
    const user = userEvent.setup();
    await screen.findAllByText('Сотрудник Один');
    await user.selectOptions(screen.getByLabelText('Исполнитель замечания 1'), 'u1');
    expect(screen.getByTestId('correction-counter')).toHaveTextContent('Назначено 1 из 2');
  });
});
