import type { ChildDetail } from '@izumrud/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/shared/api/children-api', () => ({ childrenApi: {} }));

import { UploadDialog } from './ChildDocumentsTab';

const child = { id: 'c1', abilities: { readMedicalDocuments: false } } as unknown as ChildDetail;

function renderDialog(fixedType?: 'LARGE_FAMILY_CERTIFICATE' | 'BIRTH_CERTIFICATE') {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <UploadDialog child={child} open onOpenChange={() => undefined} fixedType={fixedType} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Загрузка удостоверения многодетной семьи (С1)', () => {
  it('срок действия обязателен: без него загрузка недоступна, поле помечено ошибкой', async () => {
    renderDialog('LARGE_FAMILY_CERTIFICATE');
    const file = new File(['x'], 'cert.pdf', { type: 'application/pdf' });
    await userEvent.upload(screen.getByLabelText(/Файл/), file);
    expect(screen.getByRole('button', { name: /Загрузить/ })).toBeDisabled();
    expect(screen.getByLabelText(/Действует до/)).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Для этого типа документа срок действия обязателен')).toBeVisible();
  });

  it('для других типов срок остаётся необязательным', async () => {
    renderDialog('BIRTH_CERTIFICATE');
    await userEvent.upload(
      screen.getByLabelText(/Файл/),
      new File(['x'], 'cert.pdf', { type: 'application/pdf' }),
    );
    expect(screen.getByRole('button', { name: /Загрузить/ })).toBeEnabled();
  });
});
