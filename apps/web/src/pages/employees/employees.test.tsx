import type {
  CurrentUser,
  EmployeeDetailView,
  EmployeeDocumentsResponse,
  EmployeeSummaryView,
} from '@izumrud/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithAuth, testUser } from '@/test/render';
import { employeeFormSchema } from './employee-form-schema';
import { ApiError } from '@/shared/api/errors';
import { ru } from '@/shared/i18n';

const listMock = vi.fn();
const getMock = vi.fn();
const documentsMock = vi.fn();

vi.mock('@/shared/api/employees-api', () => ({
  employeesApi: {
    list: (...a: unknown[]) => listMock(...a),
    get: (...a: unknown[]) => getMock(...a),
    documents: (...a: unknown[]) => documentsMock(...a),
    departments: vi.fn().mockResolvedValue([]),
    positions: vi.fn().mockResolvedValue([]),
    assignments: vi.fn().mockResolvedValue([]),
    absences: vi.fn().mockResolvedValue([]),
    comments: vi.fn().mockResolvedValue([]),
    schedules: vi.fn().mockResolvedValue([]),
    achievements: vi.fn().mockResolvedValue([]),
  },
}));
vi.mock('@/shared/api/children-api', () => ({
  accessBranchesApi: {
    list: vi.fn().mockResolvedValue([
      { id: 'b1', name: 'Тестовый филиал', organization: { id: 'o1', name: 'Орг', type: 'OWN' } },
      { id: 'b2', name: 'Второй филиал', organization: { id: 'o1', name: 'Орг', type: 'OWN' } },
    ]),
  },
}));
vi.mock('@/shared/api/endpoints', () => ({
  healthApi: { ready: vi.fn() },
  auditApi: {},
  accessApi: { roles: vi.fn().mockResolvedValue([]) },
  authApi: {},
}));

const row: EmployeeSummaryView = {
  id: '00000000-0000-4000-8000-0000000000e1',
  personnelNumber: 'T-001',
  lastName: 'Тестов',
  firstName: 'Тест',
  middleName: null,
  fullName: 'Тестов Тест',
  hasPhoto: false,
  status: 'ACTIVE',
  workFormat: 'ON_SITE',
  hiredOn: '2026-01-10',
  dismissedOn: null,
  branch: { id: 'b1', name: 'Тестовый филиал' },
  department: { id: 'd1', name: 'Тренерский отдел' },
  position: { id: 'p1', name: 'Тренер' },
  manager: null,
  phone: null,
  email: null,
  contactsHidden: true,
  roles: [],
  rolesHidden: false,
  hasSystemAccess: false,
  isCoach: true,
  documentStatus: 'EXPIRING',
};

const detail: EmployeeDetailView = {
  ...row,
  birthDate: null,
  dismissalReason: null,
  dismissalReasonHidden: false,
  assignments: [],
  coach: { id: 'c1', categoryName: null },
  abilities: {
    manage: true,
    readContacts: false,
    readDocuments: true,
    readMedicalDocuments: true,
    manageDocuments: true,
    readAbsences: true,
    manageAbsences: true,
  },
  createdAt: '2026-01-10T00:00:00.000Z',
  updatedAt: '2026-01-10T00:00:00.000Z',
};

const withPerms = (permissions: string[]): CurrentUser => ({
  ...testUser,
  permissions: permissions as CurrentUser['permissions'],
});

const page = (items: EmployeeSummaryView[]) => ({
  items,
  meta: { page: 1, pageSize: 20, total: items.length, totalPages: 1 },
});

describe('Сотрудники: список', () => {
  beforeEach(() => {
    listMock.mockReset().mockResolvedValue(page([row]));
  });

  it('показывает строки, скрывает контакты без права и бейдж статуса документов', async () => {
    renderWithAuth('/employees', {
      status: 'authenticated',
      user: withPerms(['employees.read', 'employees.documents.read']),
    });
    const link = await screen.findByRole('link', { name: 'Тестов Тест' });
    const tr = link.closest('tr') as HTMLElement;
    expect(within(tr).getAllByText('Скрыто')).toHaveLength(2);
    expect(within(tr).getByText('Истекает')).toBeInTheDocument();
    expect(within(tr).getByText('T-001')).toBeInTheDocument();
  });

  it('не показывает фильтр статуса обучения, а роль и документы — только по праву', async () => {
    renderWithAuth('/employees', { status: 'authenticated', user: withPerms(['employees.read']) });
    await screen.findByRole('link', { name: 'Тестов Тест' });
    expect(screen.queryByLabelText(/обучен/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(ru.emp.list.role)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(ru.emp.list.documents)).not.toBeInTheDocument();
    for (const label of [
      ru.emp.list.branch,
      ru.emp.list.department,
      ru.emp.list.position,
      ru.emp.list.manager,
      ru.emp.list.status,
      ru.emp.list.workFormat,
      ru.emp.list.schedule,
      ru.emp.list.access,
    ]) {
      expect(screen.getByLabelText(label)).toBeInTheDocument();
    }
  });

  it('передаёт фильтры из адреса в API и отбрасывает недопустимые значения', async () => {
    renderWithAuth(
      '/employees?status=ACTIVE&hasAccess=true&hasSchedule=false&workFormat=BAD&branchId=b1&page=2',
      { status: 'authenticated', user: withPerms(['employees.read']) },
    );
    await screen.findByRole('link', { name: 'Тестов Тест' });
    const call = listMock.mock.calls.find((c) => (c[0] as { page?: number }).page === 2)?.[0];
    expect(call).toMatchObject({
      status: 'ACTIVE',
      hasAccess: true,
      hasSchedule: false,
      branchId: 'b1',
      page: 2,
    });
    expect(call.workFormat).toBeUndefined();
  });

  it('кнопка приёма и сводки зависят от прав; состояние «пусто» и «ошибка»', async () => {
    listMock.mockResolvedValue(page([]));
    const { unmount } = renderWithAuth('/employees', {
      status: 'authenticated',
      user: withPerms(['employees.read']),
    });
    expect(await screen.findByText(ru.emp.list.empty)).toBeInTheDocument();
    expect(screen.queryByTestId('employee-create')).not.toBeInTheDocument();
    unmount();

    listMock.mockRejectedValue(new ApiError(500, 'INTERNAL_ERROR', 'Сбой сервера'));
    renderWithAuth('/employees', {
      status: 'authenticated',
      user: withPerms(['employees.read', 'employees.manage', 'employees.analytics.read']),
    });
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByTestId('employee-create')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: ru.emp.analyticsLink })).toBeInTheDocument();
  });

  it('форма приёма: кнопка доступна, попытка отправки показывает ошибки полей', async () => {
    const user = userEvent.setup();
    renderWithAuth('/employees', {
      status: 'authenticated',
      user: withPerms(['employees.read', 'employees.manage']),
    });
    await user.click(await screen.findByTestId('employee-create'));
    const dialog = await screen.findByRole('dialog');
    const submit = within(dialog).getByRole('button', { name: ru.emp.form.submitCreate });
    expect(submit).toBeEnabled();
    await user.type(within(dialog).getByLabelText(new RegExp(ru.emp.form.email)), 'не-почта');
    await user.type(within(dialog).getByLabelText(new RegExp(ru.emp.form.lastName)), '123');
    await user.click(submit);
    expect(await within(dialog).findByText(ru.emp.form.validation.email)).toBeInTheDocument();
    expect(await within(dialog).findByText(ru.emp.form.validation.name)).toBeInTheDocument();
    expect(within(dialog).getByText(ru.emp.form.fixErrors)).toBeInTheDocument();
  });
});

describe('Сотрудники: схема формы', () => {
  const schema = employeeFormSchema(ru, 'create');
  const valid = {
    lastName: 'Иванова',
    firstName: 'Анна',
    middleName: '',
    personnelNumber: '',
    phone: '',
    email: '',
    birthDate: '',
    workFormat: '' as const,
    hiredOn: '2026-12-01',
    branchId: 'b1',
    departmentId: '',
    positionId: 'p1',
    managerEmployeeId: '',
    status: 'ACTIVE' as const,
  };
  it('принимает корректные данные и требует филиал и должность', () => {
    expect(schema.safeParse(valid).success).toBe(true);
    expect(schema.safeParse({ ...valid, branchId: '' }).success).toBe(false);
    expect(schema.safeParse({ ...valid, positionId: '' }).success).toBe(false);
  });
  it('отклоняет телефон, email, дату рождения в будущем и табельный номер', () => {
    expect(schema.safeParse({ ...valid, phone: 'abc' }).success).toBe(false);
    expect(schema.safeParse({ ...valid, email: 'x@' }).success).toBe(false);
    expect(schema.safeParse({ ...valid, birthDate: '2999-01-01' }).success).toBe(false);
    expect(schema.safeParse({ ...valid, personnelNumber: '!!' }).success).toBe(false);
    expect(schema.safeParse({ ...valid, phone: '+7 701 000 00 00' }).success).toBe(true);
  });
});

describe('Сотрудники: карточка', () => {
  const id = row.id;
  const docs: EmployeeDocumentsResponse = {
    expiringDays: 30,
    items: [
      {
        id: 'doc1',
        type: 'TB_CERT',
        isSensitive: true,
        title: null,
        issuedOn: '2026-01-01',
        validUntil: '2026-12-20',
        status: 'EXPIRING',
        fileName: 'tb.pdf',
        contentType: 'application/pdf',
        sizeBytes: 2048,
        verificationStatus: 'VERIFIED',
        verifiedAt: null,
        verifiedBy: null,
        archivedAt: null,
        uploadedBy: null,
        createdAt: '2026-01-02T00:00:00.000Z',
      },
    ],
    coachCertificates: [
      {
        type: 'PSYCHONEURO_CERT',
        status: 'VALID',
        documentId: 'x',
        issuedOn: null,
        validUntil: null,
      },
      { type: 'TB_CERT', status: 'EXPIRING', documentId: 'doc1', issuedOn: null, validUntil: null },
      { type: 'NARCO_CERT', status: 'EXPIRED', documentId: 'y', issuedOn: null, validUntil: null },
    ],
  };
  const user = withPerms(['employees.read', 'employees.manage']);

  beforeEach(() => {
    getMock.mockReset().mockResolvedValue(detail);
    documentsMock.mockReset().mockResolvedValue(docs);
  });

  it('показывает 14 вкладок (заглушки в конце), скрытые контакты, «Нет доступа» и KPI-подсказку', async () => {
    const u = userEvent.setup();
    renderWithAuth(`/employees/${id}`, { status: 'authenticated', user });
    const summary = await screen.findByTestId('employee-summary');
    expect(within(summary).getAllByText(ru.emp.card.contactsHidden)).toHaveLength(2);
    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(14);
    expect(tabs.slice(-4).map((t) => t.textContent)).toEqual([
      ru.emp.tabs.training,
      ru.emp.tabs.duties,
      ru.emp.tabs.liability,
      ru.emp.tabs.tasks,
    ]);
    await u.click(screen.getByRole('tab', { name: ru.emp.tabs.payroll }));
    expect(await screen.findByText(ru.pay.employeeTab.noAccessTitle)).toBeInTheDocument();
    await u.click(screen.getByRole('tab', { name: ru.emp.tabs.kpi }));
    expect(await screen.findByText(ru.emp.kpiTab.text)).toBeInTheDocument();
    await u.click(screen.getByRole('tab', { name: ru.emp.tabs.training }));
    expect(await screen.findByText(ru.emp.pending.title)).toBeInTheDocument();
  });

  it('вкладка «Документы»: статусы-бейджи и 4 справки тренера, отсутствующая — «Отсутствует»', async () => {
    renderWithAuth(`/employees/${id}?tab=documents`, { status: 'authenticated', user });
    const block = await screen.findByTestId('coach-certificates');
    const items = within(block).getAllByRole('listitem');
    expect(items).toHaveLength(4);
    expect(within(items[0]!).getByText('Действует')).toBeInTheDocument();
    expect(within(items[1]!).getByText('Истекает')).toBeInTheDocument();
    expect(within(items[2]!).getByText('Истёк')).toBeInTheDocument();
    expect(within(items[3]!).getByText('Отсутствует')).toBeInTheDocument();
  });

  it('без права на чувствительные документы блок справок тренера скрыт', async () => {
    documentsMock.mockResolvedValue({ ...docs, items: [], coachCertificates: null });
    renderWithAuth(`/employees/${id}?tab=documents`, { status: 'authenticated', user });
    expect(await screen.findByText(ru.emp.documents.coachCertificatesHidden)).toBeInTheDocument();
    expect(screen.queryByTestId('coach-certificates')).not.toBeInTheDocument();
  });

  it('403 по документам показывается как отсутствие прав, а не пустой список', async () => {
    documentsMock.mockRejectedValue(new ApiError(403, 'FORBIDDEN', 'Нет права'));
    renderWithAuth(`/employees/${id}?tab=documents`, { status: 'authenticated', user });
    await waitFor(() => expect(screen.getByText(ru.common.forbiddenTitle)).toBeInTheDocument());
  });

  it('без employees.read карточка недоступна', async () => {
    renderWithAuth(`/employees/${id}`, { status: 'authenticated', user: withPerms([]) });
    expect(await screen.findByText(ru.common.forbiddenTitle)).toBeInTheDocument();
    expect(getMock).not.toHaveBeenCalled();
  });
});
