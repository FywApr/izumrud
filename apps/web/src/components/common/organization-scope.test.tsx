import { PERMISSIONS } from '@izumrud/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from '@/shared/auth/auth-context';
import { testUser } from '@/test/render';
import { OrganizationSelect } from './OrganizationSelect';
import { useOrganizationScope } from './use-organization-scope';

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const listMock = vi.fn();
vi.mock('@/shared/api/organizations-api', () => ({
  organizationsApi: { accessible: (...a: unknown[]) => listMock(...a) },
}));

const org = (id: string, name: string) => ({ id, name, type: 'OWN' as const });

/** Тестовая страница: выбор организации + запрос к «API» с выбранной организацией. */
function Probe({ onRequest }: { onRequest: (organizationId: string | undefined) => void }) {
  const scope = useOrganizationScope(PERMISSIONS.EMPLOYEES_READ);
  if (!scope.isLoading) onRequest(scope.organizationParam);
  return (
    <div>
      <OrganizationSelect scope={scope} />
      <output aria-label="current">{scope.organizationId}</output>
    </div>
  );
}

function renderProbe(onRequest = vi.fn(), userId = testUser.id) {
  const value = {
    status: 'authenticated',
    user: { ...testUser, id: userId },
    can: () => true,
  } as unknown as AuthContextValue;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <AuthContext value={value}>
        <Probe onRequest={onRequest} />
      </AuthContext>
    </QueryClientProvider>,
  );
  return onRequest;
}

describe('useOrganizationScope / OrganizationSelect', () => {
  beforeEach(() => {
    listMock.mockReset();
    window.localStorage.clear();
  });

  it('одна организация: выбор скрыт, организация выбрана автоматически', async () => {
    listMock.mockResolvedValue([org('org-1', 'Сеть А')]);
    const onRequest = renderProbe();
    await waitFor(() => expect(screen.getByLabelText('current')).toHaveTextContent('org-1'));
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(onRequest).toHaveBeenLastCalledWith('org-1');
  });

  it('несколько организаций: показывает выбор, выбор передаётся в запрос и сохраняется', async () => {
    listMock.mockResolvedValue([org('org-1', 'Сеть А'), org('org-2', 'Сеть Б')]);
    const onRequest = renderProbe();
    const select = await screen.findByRole('combobox', { name: 'Организация' });
    expect(onRequest).toHaveBeenLastCalledWith('org-1');
    await userEvent.click(select);
    await userEvent.click(await screen.findByRole('option', { name: 'Сеть Б' }));
    await waitFor(() => expect(onRequest).toHaveBeenLastCalledWith('org-2'));
    expect(window.localStorage.getItem(`izumrud.org-scope.${testUser.id}`)).toBe('org-2');
  });

  it('восстанавливает сохранённый выбор пользователя и игнорирует чужой', async () => {
    listMock.mockResolvedValue([org('org-1', 'Сеть А'), org('org-2', 'Сеть Б')]);
    window.localStorage.setItem(`izumrud.org-scope.${testUser.id}`, 'org-2');
    window.localStorage.setItem('izumrud.org-scope.other-user', 'org-1');
    const onRequest = renderProbe();
    await screen.findByRole('combobox', { name: 'Организация' });
    expect(onRequest).toHaveBeenLastCalledWith('org-2');
  });

  it('нет организаций: параметр не передаётся', async () => {
    listMock.mockResolvedValue([]);
    const onRequest = renderProbe();
    await waitFor(() => expect(onRequest).toHaveBeenCalledWith(undefined));
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });
});
