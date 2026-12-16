import type {
  AccessAssignmentListView,
  CurrentUser,
  EmployeeAbsenceView,
  EmployeeDetailView,
} from '@izumrud/shared';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/shared/api/errors';
import { ru } from '@/shared/i18n';
import { renderWithAuth, testUser } from '@/test/render';

const getMock = vi.fn();
const absencesMock = vi.fn();
const commentsMock = vi.fn();
const accountMock = vi.fn();
const resetMock = vi.fn();
const createMock = vi.fn();
const assignmentsMock = vi.fn();

vi.mock('@/shared/api/employees-api', () => ({
  employeesApi: {
    get: (...a: unknown[]) => getMock(...a),
    absences: (...a: unknown[]) => absencesMock(...a),
    comments: (...a: unknown[]) => commentsMock(...a),
    dismiss: vi.fn(),
  },
}));
vi.mock('@/shared/api/access-admin-api', () => ({
  accessAdminApi: {
    employeeAccount: (...a: unknown[]) => accountMock(...a),
    resetPassword: (...a: unknown[]) => resetMock(...a),
    createAccount: (...a: unknown[]) => createMock(...a),
    assignments: (...a: unknown[]) => assignmentsMock(...a),
    searchUsers: vi.fn().mockResolvedValue({ items: [], meta: {} }),
  },
}));
vi.mock('@/shared/api/children-api', () => ({
  accessBranchesApi: { list: vi.fn().mockResolvedValue([]) },
}));
vi.mock('@/shared/api/endpoints', () => ({
  healthApi: { ready: vi.fn() },
  auditApi: {},
  accessApi: { roles: vi.fn().mockResolvedValue([]) },
  authApi: {},
}));

const EID = '00000000-0000-4000-8000-0000000000e1';
const UID = '00000000-0000-4000-8000-0000000000a1';

const detail = {
  id: EID,
  fullName: 'Тестов Тест',
  personnelNumber: 'T-001',
  status: 'ACTIVE',
  hiredOn: '2026-01-10',
  dismissedOn: null,
  dismissalReason: null,
  dismissalReasonHidden: false,
  contactsHidden: true,
  email: null,
  phone: null,
  hasPhoto: false,
  hasSystemAccess: false,
  isCoach: false,
  roles: [],
  rolesHidden: false,
  assignments: [],
  branch: null,
  department: null,
  position: null,
  manager: null,
  coach: null,
  abilities: {
    manage: true,
    readContacts: false,
    readDocuments: true,
    readMedicalDocuments: false,
    manageDocuments: true,
    readAbsences: true,
    manageAbsences: true,
  },
  updatedAt: '2026-01-10T00:00:00.000Z',
} as unknown as EmployeeDetailView;

const account = {
  id: UID,
  email: 'worker@example.test',
  fullName: 'Тестов Тест',
  status: 'ACTIVE' as const,
  lastLoginAt: null,
  passwordChangedAt: null,
  passwordChangeRequired: true,
  employee: { id: EID, fullName: 'Тестов Тест', organizationId: 'o1' },
};

const withPerms = (permissions: string[]): CurrentUser => ({
  ...testUser,
  permissions: permissions as CurrentUser['permissions'],
});
const FULL = ['employees.read', 'users.read', 'users.manage', 'access.manage'];
const t = ru.emp.access;

const assignmentsView: AccessAssignmentListView = {
  hasOutOfScope: true,
  items: [
    {
      id: 'as1',
      userId: UID,
      role: { code: 'BRANCH_MANAGER', name: 'Управляющий филиала' },
      scopeType: 'BRANCH',
      organization: { id: 'o1', name: 'Орг', type: 'OWN' },
      branch: { id: 'b1', name: 'Филиал 1' },
      validFrom: '2026-01-01T00:00:00.000Z',
      validTo: null,
      isActive: true,
      createdById: null,
      createdAt: '2026-01-01T00:00:00.000Z',
    },
  ],
};

describe('Сотрудник: доступы и учётные записи', () => {
  beforeEach(() => {
    getMock.mockReset().mockResolvedValue(detail);
    accountMock.mockReset().mockResolvedValue({ employeeId: EID, account });
    resetMock.mockReset();
    createMock.mockReset();
    assignmentsMock.mockReset().mockResolvedValue(assignmentsView);
    absencesMock.mockReset().mockResolvedValue([]);
    commentsMock.mockReset().mockResolvedValue([]);
  });

  it('показывает статус записи, назначения и заметку про область (hasOutOfScope)', async () => {
    renderWithAuth(`/employees/${EID}?tab=access`, {
      status: 'authenticated',
      user: withPerms(FULL),
    });
    expect(await screen.findByText('worker@example.test')).toBeInTheDocument();
    expect(screen.getByText(t.statusActive)).toBeInTheDocument();
    expect(screen.getByText(t.tempPending)).toBeInTheDocument();
    expect(await screen.findByText('Управляющий филиала')).toBeInTheDocument();
    expect(screen.getByText(t.assignStatus.active)).toBeInTheDocument();
    expect(screen.getByTestId('out-of-scope-note')).toHaveTextContent(t.outOfScope);
    await userEvent.click(screen.getByLabelText(t.showClosed));
    expect(assignmentsMock).toHaveBeenLastCalledWith(UID, true);
  });

  it('без users.manage и access.manage действия скрыты', async () => {
    renderWithAuth(`/employees/${EID}?tab=access`, {
      status: 'authenticated',
      user: withPerms(['employees.read', 'users.read']),
    });
    await screen.findByText('worker@example.test');
    expect(screen.queryByRole('button', { name: t.reset })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t.block })).not.toBeInTheDocument();
    expect(assignmentsMock).not.toHaveBeenCalled();
  });

  it('сброс пароля показывает одноразовый пароль, копирование, и очищает его при закрытии', async () => {
    resetMock.mockResolvedValue({ account, temporaryPassword: 'Tmp-Secret-Pass-123' });
    const u = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText');
    const { queryClient } = renderWithAuth(`/employees/${EID}?tab=access`, {
      status: 'authenticated',
      user: withPerms(FULL),
    });
    await u.click(await screen.findByRole('button', { name: t.reset }));
    await u.click(
      await screen
        .findByRole('button', { name: t.reset, hidden: false })
        .then(() => within(screen.getByRole('alertdialog')).getByRole('button', { name: t.reset })),
    );
    const dialog = await screen.findByRole('dialog', { name: t.tempDialogTitle });
    expect(within(dialog).getByTestId('temporary-password')).toHaveTextContent(
      'Tmp-Secret-Pass-123',
    );
    expect(within(dialog).getByRole('alert')).toHaveTextContent(t.tempWarning);
    await u.click(within(dialog).getByRole('button', { name: t.copy }));
    expect(writeText).toHaveBeenCalledWith('Tmp-Secret-Pass-123');
    // Пароль нигде не в кэше запросов.
    expect(
      JSON.stringify(
        queryClient
          .getQueryCache()
          .getAll()
          .map((q) => q.state.data),
      ),
    ).not.toContain('Tmp-Secret-Pass-123');
    await u.click(within(dialog).getByRole('button', { name: t.tempClose }));
    expect(screen.queryByText('Tmp-Secret-Pass-123')).not.toBeInTheDocument();
    expect(JSON.stringify(localStorage)).not.toContain('Tmp-Secret-Pass-123');
  });

  it('создание учётной записи без записи: email и одноразовый пароль', async () => {
    accountMock.mockResolvedValue({ employeeId: EID, account: null });
    createMock.mockResolvedValue({
      employeeId: EID,
      account,
      temporaryPassword: 'Another-Temp-Pass-9',
    });
    const u = userEvent.setup();
    renderWithAuth(`/employees/${EID}?tab=access`, {
      status: 'authenticated',
      user: withPerms(FULL),
    });
    await u.click(await screen.findByRole('button', { name: t.create }));
    const dialog = await screen.findByRole('dialog', { name: t.createTitle });
    await u.type(within(dialog).getByLabelText(new RegExp(t.emailLabel)), 'new@example.test');
    await u.click(within(dialog).getByRole('button', { name: t.create }));
    expect(createMock).toHaveBeenCalledWith(EID, { email: 'new@example.test' });
    expect(await screen.findByTestId('temporary-password')).toHaveTextContent(
      'Another-Temp-Pass-9',
    );
  });

  it('403 на чтение учётной записи показывает ошибку доступа', async () => {
    accountMock.mockRejectedValue(new ApiError(403, 'FORBIDDEN', 'Недостаточно прав'));
    renderWithAuth(`/employees/${EID}?tab=access`, {
      status: 'authenticated',
      user: withPerms(FULL),
    });
    expect((await screen.findAllByText('Недостаточно прав')).length).toBeGreaterThan(0);
  });
});

describe('Сотрудник: адаптация F1', () => {
  beforeEach(() => {
    getMock.mockReset().mockResolvedValue(detail);
    absencesMock.mockReset();
    commentsMock.mockReset().mockResolvedValue([]);
  });

  it('скрытый больничный показывается без дат и действий', async () => {
    const hidden: EmployeeAbsenceView = {
      id: 'ab1',
      kind: 'OTHER',
      dateFrom: null,
      dateTo: null,
      basis: null,
      comment: null,
      status: 'APPROVED',
      hasDocument: false,
      documentFileName: null,
      sensitiveHidden: true,
      decisions: [],
      createdBy: null,
      createdAt: '2026-02-01T00:00:00.000Z',
    };
    absencesMock.mockResolvedValue([hidden]);
    renderWithAuth(`/employees/${EID}?tab=absences`, {
      status: 'authenticated',
      user: withPerms(['employees.read']),
    });
    const row = await screen.findByTestId('absence-hidden');
    expect(row).toHaveTextContent(ru.emp.absences.hiddenTitle);
    expect(within(row).queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByText(ru.emp.absenceKind.OTHER)).not.toBeInTheDocument();
  });

  it('комментарии: 403 — состояние «нет доступа», без формы', async () => {
    commentsMock.mockRejectedValue(new ApiError(403, 'FORBIDDEN', 'Нет прав'));
    renderWithAuth(`/employees/${EID}?tab=comments`, {
      status: 'authenticated',
      user: withPerms(['employees.read']),
    });
    expect(await screen.findByText(ru.emp.comments.noAccess)).toBeInTheDocument();
    expect(screen.queryByLabelText(ru.emp.comments.label)).not.toBeInTheDocument();
  });

  it('увольнение предупреждает о блокировке учётной записи', async () => {
    const u = userEvent.setup();
    renderWithAuth(`/employees/${EID}`, {
      status: 'authenticated',
      user: withPerms(['employees.read']),
    });
    await u.click(await screen.findByRole('button', { name: ru.emp.dismiss.action }));
    expect(await screen.findByTestId('dismiss-account-warning')).toHaveTextContent(
      ru.emp.dismiss.accountWarning,
    );
  });
});
