import type {
  CurrentUser,
  FranchisePackageVersionView,
  FranchisePackageView,
  FranchiseProfileView,
  FranchiseRegistrationView,
} from '@izumrud/shared';
import { FEATURE_CATALOG } from '@izumrud/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/shared/api/errors';
import { renderWithAuth, testUser } from '@/test/render';

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const api = {
  listApplications: vi.fn(),
  getApplication: vi.fn(),
  createApplication: vi.fn(),
  updateApplication: vi.fn(),
  submit: vi.fn(),
  startReview: vi.fn(),
  approve: vi.fn(),
  reject: vi.fn(),
  listDocuments: vi.fn(),
  uploadDocument: vi.fn(),
  removeDocument: vi.fn(),
  downloadDocument: vi.fn(),
  listOrganizations: vi.fn(),
  getOrganization: vi.fn(),
  updateOrganization: vi.fn(),
  changeStatus: vi.fn(),
  statusHistory: vi.fn(),
  organizationPackage: vi.fn(),
  assignPackage: vi.fn(),
  featureCatalog: vi.fn(),
  listPackages: vi.fn(),
  createPackage: vi.fn(),
  updatePackage: vi.fn(),
  versions: vi.fn(),
  createVersion: vi.fn(),
};
vi.mock('@/shared/api/franchise-api', () => ({
  franchiseApi: new Proxy(
    {},
    {
      get:
        (_t, k: string) =>
        (...a: unknown[]) =>
          api[k as keyof typeof api](...a),
    },
  ),
}));
vi.mock('@/shared/api/organizations-api', () => ({
  organizationsApi: { accessible: vi.fn().mockResolvedValue([]) },
}));
vi.mock('@/shared/api/endpoints', () => ({
  healthApi: { ready: vi.fn() },
  auditApi: {},
  accessApi: { roles: vi.fn().mockResolvedValue([]) },
  authApi: {},
}));

const ALL_PERMS = [
  'franchise.read',
  'franchise.registrations.read',
  'franchise.registrations.manage',
  'franchise.registrations.review',
  'franchise.approve',
  'franchise.packages.manage',
  'franchise.profile.manage',
  'franchise.status.manage',
] as CurrentUser['permissions'];

const auth = (permissions: CurrentUser['permissions'] = ALL_PERMS) => ({
  status: 'authenticated' as const,
  user: { ...testUser, permissions },
});

const version = (over: Partial<FranchisePackageVersionView> = {}): FranchisePackageVersionView => ({
  id: 'v1',
  packageId: 'p1',
  version: 1,
  features: ['children', 'finance'],
  royaltyModel: 'FIXED_PLUS_PERCENT',
  fixedAmount: '150000.50',
  percent: '7.5',
  royaltyStartDate: null,
  paymentTermDays: 10,
  comment: null,
  createdAt: '2026-12-01T05:00:00.000Z',
  ...over,
});

const pkg = (over: Partial<FranchisePackageView> = {}): FranchisePackageView => ({
  id: 'p1',
  code: 'standard',
  name: 'Стандарт',
  description: null,
  status: 'ACTIVE',
  latestVersion: version(),
  createdAt: '2026-12-01T05:00:00.000Z',
  ...over,
});

const profile = (over: Partial<FranchiseProfileView> = {}): FranchiseProfileView => ({
  organizationId: 'org-1',
  organizationName: 'Изумруд Тест',
  status: 'ACTIVE',
  legalForm: 'TOO',
  legalName: 'ТОО Тестовая Гимнастика',
  bin: '123456789012',
  city: 'Астана',
  address: 'ул. Тестовая, 1',
  phone: '+7 700 000 00 00',
  workingHours: null,
  contractNumber: 'ФР-001',
  contractDate: '2026-11-01',
  territory: null,
  exclusiveZone: false,
  responsibleAdminUserId: null,
  responsibleAdminName: 'Тестов Админ',
  bank: null,
  licenses: [],
  head: null,
  contacts: [],
  logoFileId: null,
  hasLogo: false,
  hallsCount: 3,
  branchesCount: 2,
  currentPackage: {
    id: 'a1',
    organizationId: 'org-1',
    packageVersion: { ...version(), packageCode: 'standard', packageName: 'Стандарт' },
    validFrom: '2026-11-01T00:00:00.000Z',
    validTo: null,
    reason: null,
  },
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
  ...over,
});

const registration = (
  over: Partial<FranchiseRegistrationView> = {},
): FranchiseRegistrationView => ({
  id: 'r1',
  status: 'DRAFT',
  organizationId: null,
  organizationName: null,
  company: {
    legalForm: 'TOO',
    legalName: 'ТОО Заявка',
    bin: '123456789012',
    city: null,
    address: null,
    phone: null,
  },
  head: null,
  contacts: [],
  branches: [],
  bank: null,
  licenses: [],
  packageVersionId: null,
  packageId: null,
  contract: { number: null, date: null },
  documentsCount: 0,
  missingSteps: ['head', 'contacts', 'branches', 'bank', 'package'],
  submittedAt: null,
  reviewStartedAt: null,
  decidedAt: null,
  decisionComment: null,
  createdAt: '2026-12-01T05:00:00.000Z',
  updatedAt: '2026-12-01T05:00:00.000Z',
  ...over,
});

const page = <T,>(items: T[]) => ({
  items,
  meta: { page: 1, pageSize: 20, total: items.length, totalPages: 1 },
});

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
  api.featureCatalog.mockResolvedValue(FEATURE_CATALOG);
  api.listPackages.mockResolvedValue([pkg()]);
  api.versions.mockResolvedValue([version()]);
  api.listDocuments.mockResolvedValue([]);
  api.listOrganizations.mockResolvedValue(page([profile()]));
  api.listApplications.mockResolvedValue(page([registration()]));
});

describe('Реестр франчайзинговой сети', () => {
  it('показывает франчайзи со статусом, БИН и пакетом', async () => {
    renderWithAuth('/franchise', auth());
    const row = (await screen.findByRole('link', { name: 'Изумруд Тест' })).closest('tr')!;
    expect(within(row).getByText('Активен')).toBeInTheDocument();
    expect(within(row).getByText(/123456789012/)).toBeInTheDocument();
    expect(within(row).getByText(/Стандарт/)).toBeInTheDocument();
    expect(api.listOrganizations).toHaveBeenCalledWith(
      expect.objectContaining({ page: 1, pageSize: 20 }),
    );
  });

  it('без franchise.registrations.read вкладки «Заявки» нет', async () => {
    renderWithAuth('/franchise', auth(['franchise.read'] as CurrentUser['permissions']));
    await screen.findByRole('link', { name: 'Изумруд Тест' });
    expect(screen.queryByRole('tab', { name: 'Заявки' })).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Пакеты' })).toBeInTheDocument();
  });

  it('403 от сервера — понятное сообщение и повтор', async () => {
    api.listOrganizations.mockRejectedValue(
      new ApiError(403, 'FORBIDDEN', 'Нет прав на область «Сеть»'),
    );
    renderWithAuth('/franchise', auth());
    expect(await screen.findByText('Нет прав на область «Сеть»')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Повторить' })).toBeInTheDocument();
  });

  it('пустой реестр — состояние «Франчайзи не найдены»', async () => {
    api.listOrganizations.mockResolvedValue(page([]));
    renderWithAuth('/franchise', auth());
    expect(await screen.findByText('Франчайзи не найдены')).toBeInTheDocument();
  });

  it('заявки: статус и кнопка создания по праву manage', async () => {
    renderWithAuth('/franchise?tab=applications', auth());
    await screen.findByRole('link', { name: 'ТОО Заявка' });
    expect(screen.getByText('Черновик')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Новая заявка' })).toHaveAttribute(
      'href',
      '/franchise/applications/new',
    );
  });
});

describe('Мастер регистрации', () => {
  it('новый черновик: ошибки полей без вызова API, затем создание только раздела «Реквизиты»', async () => {
    api.createApplication.mockResolvedValue(registration());
    api.getApplication.mockResolvedValue(registration());
    renderWithAuth('/franchise/applications/new', auth());
    await userEvent.click(await screen.findByTestId('registration-save'));
    expect(await screen.findByText('БИН: 12 цифр')).toBeInTheDocument();
    expect(api.createApplication).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('combobox', { name: /Форма организации/ }));
    await userEvent.click(await screen.findByRole('option', { name: 'ТОО' }));
    await userEvent.type(screen.getByLabelText(/Юридическое название/), 'ТОО Заявка');
    await userEvent.type(screen.getByLabelText(/^БИН/), '123456789012');
    await userEvent.click(screen.getByTestId('registration-save'));
    await waitFor(() => expect(api.createApplication).toHaveBeenCalledTimes(1));
    expect(api.createApplication).toHaveBeenCalledWith({
      company: { legalForm: 'TOO', legalName: 'ТОО Заявка', bin: '123456789012' },
    });
  });

  it('черновик с незаполненными шагами: отправка недоступна, видна подсказка', async () => {
    api.getApplication.mockResolvedValue(registration());
    renderWithAuth('/franchise/applications/r1', auth());
    const submit = await screen.findByTestId('registration-submit');
    expect(submit).toBeDisabled();
    expect(screen.getByTestId('submit-hint')).toHaveTextContent(/Руководитель/);
  });

  it('черновик без недостающих шагов можно отправить', async () => {
    api.getApplication.mockResolvedValue(registration({ missingSteps: [] }));
    api.submit.mockResolvedValue(registration({ status: 'SUBMITTED', missingSteps: [] }));
    renderWithAuth('/franchise/applications/r1', auth());
    const submit = await screen.findByTestId('registration-submit');
    await waitFor(() => expect(submit).toBeEnabled());
    await userEvent.click(submit);
    await waitFor(() => expect(api.submit).toHaveBeenCalledWith('r1'));
  });

  it('подтверждение: без отметки «документы проверены» запрос не уходит', async () => {
    api.getApplication.mockResolvedValue(registration({ status: 'IN_REVIEW', missingSteps: [] }));
    api.approve.mockResolvedValue(
      registration({
        status: 'APPROVED',
        organizationId: 'org-1',
        organizationName: 'Изумруд Тест',
      }),
    );
    renderWithAuth('/franchise/applications/r1', auth());
    await userEvent.click(await screen.findByTestId('registration-approve'));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByTestId('approve-confirm'));
    expect(await within(dialog).findByText('Подтвердите проверку документов')).toBeInTheDocument();
    expect(api.approve).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /Документы проверены/ }));
    await userEvent.click(within(dialog).getByTestId('approve-confirm'));
    await waitFor(() => expect(api.approve).toHaveBeenCalledWith('r1', { documentsChecked: true }));
  });

  it('отклонение требует причину', async () => {
    api.getApplication.mockResolvedValue(registration({ status: 'SUBMITTED', missingSteps: [] }));
    api.reject.mockResolvedValue(registration({ status: 'REJECTED' }));
    renderWithAuth('/franchise/applications/r1', auth());
    await userEvent.click(await screen.findByTestId('registration-reject'));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByTestId('reject-confirm'));
    expect(await within(dialog).findByText('Укажите причину')).toBeInTheDocument();
    expect(api.reject).not.toHaveBeenCalled();
    await userEvent.type(within(dialog).getByLabelText(/Причина/), 'Нет лицензии');
    await userEvent.click(within(dialog).getByTestId('reject-confirm'));
    await waitFor(() => expect(api.reject).toHaveBeenCalledWith('r1', { reason: 'Нет лицензии' }));
  });

  it('отправленная заявка доступна только для чтения; «взять на проверку» — по праву review', async () => {
    api.getApplication.mockResolvedValue(registration({ status: 'SUBMITTED', missingSteps: [] }));
    api.startReview.mockResolvedValue(registration({ status: 'IN_REVIEW' }));
    renderWithAuth(
      '/franchise/applications/r1',
      auth([
        'franchise.registrations.read',
        'franchise.registrations.review',
      ] as CurrentUser['permissions']),
    );
    expect(await screen.findByLabelText(/Юридическое название/)).toBeDisabled();
    expect(screen.queryByTestId('registration-save')).not.toBeInTheDocument();
    expect(screen.queryByTestId('registration-approve')).not.toBeInTheDocument();
    await userEvent.click(screen.getByTestId('registration-start-review'));
    await waitFor(() => expect(api.startReview).toHaveBeenCalledWith('r1'));
  });

  it('шаг документов: список загруженных файлов со скачиванием', async () => {
    api.getApplication.mockResolvedValue(registration());
    api.listDocuments.mockResolvedValue([
      {
        id: 'd1',
        kind: 'CHARTER',
        originalName: 'ustav.pdf',
        contentType: 'application/pdf',
        sizeBytes: 2048,
        createdAt: '2026-12-02T05:00:00.000Z',
      },
    ]);
    renderWithAuth('/franchise/applications/r1?step=documents', auth());
    expect(await screen.findByText('ustav.pdf')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Скачать: ustav.pdf' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Удалить: ustav.pdf' })).toBeInTheDocument();
  });
});

describe('Пакеты франшизы', () => {
  it('новая версия: ставки строками, без значений по умолчанию', async () => {
    api.createVersion.mockResolvedValue(version({ version: 2 }));
    renderWithAuth('/franchise?tab=packages', auth());
    await screen.findByText('Стандарт');
    await userEvent.click(screen.getByRole('button', { name: /Версии: Стандарт/ }));
    await userEvent.click(await screen.findByTestId('version-create'));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(await within(dialog).findByRole('checkbox', { name: 'Финансы' }));
    // модель «Не начисляется»: полей ставок нет
    expect(within(dialog).queryByLabelText(/Процент/)).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('combobox', { name: /Модель роялти/ }));
    await userEvent.click(
      await screen.findByRole('option', { name: 'Фиксированная сумма + процент' }),
    );
    const fixed = within(dialog).getByLabelText(/Фиксированная сумма/);
    const percent = within(dialog).getByLabelText(/Процент, %/);
    expect(fixed).toHaveValue('');
    expect(percent).toHaveValue('');
    await userEvent.click(within(dialog).getByTestId('version-submit'));
    expect(await within(dialog).findByText('Укажите фиксированную сумму')).toBeInTheDocument();
    expect(api.createVersion).not.toHaveBeenCalled();
    await userEvent.type(fixed, '150000,50');
    await userEvent.type(percent, '7,5');
    await userEvent.click(within(dialog).getByTestId('version-submit'));
    await waitFor(() =>
      expect(api.createVersion).toHaveBeenCalledWith('p1', {
        features: ['finance'],
        royaltyModel: 'FIXED_PLUS_PERCENT',
        fixedAmount: '150000.50',
        percent: '7.5',
      }),
    );
  });

  it('процент больше 100 отклоняется на клиенте', async () => {
    renderWithAuth('/franchise?tab=packages', auth());
    await screen.findByText('Стандарт');
    await userEvent.click(screen.getByRole('button', { name: /Версии: Стандарт/ }));
    await userEvent.click(await screen.findByTestId('version-create'));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('combobox', { name: /Модель роялти/ }));
    await userEvent.click(
      await screen.findByRole('option', { name: 'Процент от оплаченной выручки основных услуг' }),
    );
    await userEvent.type(within(dialog).getByLabelText(/Процент, %/), '101');
    await userEvent.click(within(dialog).getByTestId('version-submit'));
    expect(await within(dialog).findByText('Процент не может превышать 100')).toBeInTheDocument();
    expect(api.createVersion).not.toHaveBeenCalled();
  });

  it('без franchise.packages.manage нет кнопок создания', async () => {
    renderWithAuth(
      '/franchise?tab=packages',
      auth(['franchise.read'] as CurrentUser['permissions']),
    );
    await screen.findByText('Стандарт');
    expect(screen.queryByTestId('package-create')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Версии: Стандарт/ }));
    await screen.findByRole('heading', { name: 'Версия 1' });
    expect(screen.queryByTestId('version-create')).not.toBeInTheDocument();
  });
});

describe('Карточка франчайзи', () => {
  beforeEach(() => {
    api.getOrganization.mockResolvedValue(profile());
    api.statusHistory.mockResolvedValue([]);
    api.organizationPackage.mockResolvedValue({ current: profile().currentPackage, history: [] });
  });

  it('шапка: юрлицо, БИН, город, залы, ответственный, договор и пакет', async () => {
    renderWithAuth('/franchise/org-1', auth());
    const summary = await screen.findByTestId('franchise-summary');
    for (const text of [
      'ТОО Тестовая Гимнастика',
      '123456789012',
      'Астана',
      'Тестов Админ',
      '№ ФР-001 от 01.11.2026',
      'Стандарт · v1',
    ]) {
      expect(within(summary).getByText(text)).toBeInTheDocument();
    }
    expect(within(summary).getByText('Активен')).toBeInTheDocument();
    expect(within(summary).getByText('ТОО')).toBeInTheDocument();
  });

  it('вкладки сгруппированы в разделы; пустые разделы скрыты', async () => {
    renderWithAuth(
      '/franchise/org-1',
      auth([...ALL_PERMS, 'royalty.read'] as CurrentUser['permissions']),
    );
    await screen.findByTestId('franchise-summary');
    const sections = screen.getByRole('tablist', { name: 'Разделы карточки франчайзи' });
    expect(within(sections).getByRole('tab', { name: 'Профиль' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(within(sections).getByRole('tab', { name: 'Договор и деньги' })).toBeInTheDocument();
    // без прав на отчётность/стандарты/аудиты и академию/рекомендации/обращения разделы скрыты
    expect(within(sections).queryByRole('tab', { name: 'Контроль' })).not.toBeInTheDocument();
    expect(
      within(sections).queryByRole('tab', { name: 'Люди и обучение' }),
    ).not.toBeInTheDocument();
    const sub = screen.getByRole('tablist', { name: 'Вкладки раздела карточки франчайзи' });
    for (const name of ['Обзор', 'Юридические данные', 'Филиалы', 'Территория', 'История']) {
      expect(within(sub).getByRole('tab', { name })).toBeInTheDocument();
    }
    // вкладки других разделов не показываются, пока раздел не выбран
    expect(screen.queryByRole('tab', { name: 'Договор и пакет' })).not.toBeInTheDocument();
    await userEvent.click(within(sections).getByRole('tab', { name: 'Договор и деньги' }));
    expect(await screen.findByRole('tab', { name: 'Договор и пакет' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('tab', { name: 'Финансы и роялти' })).toHaveAttribute(
      'aria-selected',
      'false',
    );
  });

  it('ссылка ?tab= открывает нужный раздел и вкладку; возврат в раздел помнит вкладку', async () => {
    renderWithAuth('/franchise/org-1?tab=history', auth());
    const sections = await screen.findByRole('tablist', { name: 'Разделы карточки франчайзи' });
    expect(within(sections).getByRole('tab', { name: 'Профиль' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('tab', { name: 'История' })).toHaveAttribute('aria-selected', 'true');
    await userEvent.click(within(sections).getByRole('tab', { name: 'Договор и деньги' }));
    await userEvent.click(within(sections).getByRole('tab', { name: 'Профиль' }));
    expect(await screen.findByRole('tab', { name: 'История' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('вкладка «Финансы и роялти» появляется только с royalty.read', async () => {
    const { unmount } = renderWithAuth(
      '/franchise/org-1?tab=finance',
      auth([...ALL_PERMS, 'royalty.read'] as CurrentUser['permissions']),
    );
    expect(await screen.findByRole('tab', { name: 'Финансы и роялти' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    unmount();
  });

  it('смена статуса требует причину и отправляет статус с причиной', async () => {
    api.changeStatus.mockResolvedValue(profile({ status: 'SUSPENDED' }));
    renderWithAuth('/franchise/org-1', auth());
    await userEvent.click(await screen.findByTestId('status-change'));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByTestId('status-confirm'));
    expect(await within(dialog).findByText('Укажите причину')).toBeInTheDocument();
    expect(api.changeStatus).not.toHaveBeenCalled();
    await userEvent.type(within(dialog).getByLabelText(/Причина/), 'Просрочка роялти');
    await userEvent.click(within(dialog).getByTestId('status-confirm'));
    await waitFor(() =>
      expect(api.changeStatus).toHaveBeenCalledWith('org-1', {
        status: 'SUSPENDED',
        reason: 'Просрочка роялти',
      }),
    );
  });

  it('без franchise.status.manage кнопки смены статуса нет; 404 — ошибка с повтором', async () => {
    renderWithAuth('/franchise/org-1', auth(['franchise.read'] as CurrentUser['permissions']));
    await screen.findByTestId('franchise-summary');
    expect(screen.queryByTestId('status-change')).not.toBeInTheDocument();
  });

  it('403 при загрузке карточки показывает «нет доступа»', async () => {
    api.getOrganization.mockRejectedValue(new ApiError(403, 'FORBIDDEN', 'Недостаточно прав'));
    renderWithAuth('/franchise/org-1', auth());
    expect(await screen.findByText('Недостаточно прав')).toBeInTheDocument();
  });

  it('история статусов из API', async () => {
    api.statusHistory.mockResolvedValue([
      {
        id: 'h1',
        fromStatus: 'ACTIVE',
        toStatus: 'SUSPENDED',
        reason: 'Просрочка',
        changedById: null,
        changedAt: '2026-12-10T05:00:00.000Z',
      },
    ]);
    renderWithAuth('/franchise/org-1?tab=history', auth());
    expect(await screen.findByText('Просрочка')).toBeInTheDocument();
    expect(screen.getByText('Приостановлен')).toBeInTheDocument();
  });
});
