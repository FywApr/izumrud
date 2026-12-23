import type {
  CurrentUser,
  FranchiseProfileView,
  FranchiseReportDetailView,
  FranchiseReportView,
  FranchiseRestrictionView,
} from '@izumrud/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithAuth, testUser } from '@/test/render';
import { almatyEndOfDayIso, parseReminderDays, periodLabel } from './report-utils';

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const rep = {
  listTypes: vi.fn(),
  getSettings: vi.fn(),
  updateSettings: vi.fn(),
  list: vi.fn(),
  get: vi.fn(),
  submit: vi.fn(),
  startReview: vi.fn(),
  returnForRevision: vi.fn(),
  accept: vi.fn(),
  restriction: vi.fn(),
  grantOverride: vi.fn(),
  revokeOverride: vi.fn(),
  comment: vi.fn(),
  uploadFile: vi.fn(),
  downloadFile: vi.fn(),
  removeFile: vi.fn(),
  summary: vi.fn(),
};
vi.mock('@/shared/api/franchise-reports-api', () => ({
  franchiseReportsApi: new Proxy(
    {},
    {
      get:
        (_t, k: string) =>
        (...a: unknown[]) =>
          rep[k as keyof typeof rep](...a),
    },
  ),
}));
const fr = {
  listOrganizations: vi.fn(),
  getOrganization: vi.fn(),
  statusHistory: vi.fn(),
  organizationPackage: vi.fn(),
  listPackages: vi.fn(),
  featureCatalog: vi.fn(),
  downloadLogo: vi.fn(),
  uploadLogo: vi.fn(),
  responsibleCandidates: vi.fn(),
};
vi.mock('@/shared/api/franchise-api', () => ({
  franchiseApi: new Proxy(
    {},
    {
      get:
        (_t, k: string) =>
        (...a: unknown[]) =>
          fr[k as keyof typeof fr](...a),
    },
  ),
}));
vi.mock('@/shared/api/organizations-api', () => ({
  organizationsApi: {
    accessible: vi
      .fn()
      .mockResolvedValue([{ id: 'org-1', name: 'Изумруд Тест', type: 'FRANCHISE' }]),
  },
}));
vi.mock('@/shared/api/endpoints', () => ({
  healthApi: { ready: vi.fn() },
  auditApi: {},
  accessApi: { roles: vi.fn().mockResolvedValue([]) },
  authApi: {},
}));

type Perms = CurrentUser['permissions'];
const HQ = [
  'franchise.read',
  'franchise.reports.read',
  'franchise.reports.review',
  'franchise.report_types.manage',
  'franchise.reports.settings.manage',
  'franchise.restrictions.manage',
] as Perms;
const FRANCHISEE = [
  'franchise.read',
  'franchise.reports.read',
  'franchise.reports.submit',
] as Perms;

const auth = (permissions: Perms, networkPermissions?: Perms) => ({
  status: 'authenticated' as const,
  user: { ...testUser, permissions, ...(networkPermissions ? { networkPermissions } : {}) },
});

const report = (over: Partial<FranchiseReportView> = {}): FranchiseReportView => ({
  id: 'rep-1',
  organizationId: 'org-1',
  organizationName: 'Изумруд Тест',
  typeId: 't1',
  typeName: 'Ежемесячный отчёт',
  periodicity: 'MONTHLY',
  mandatory: true,
  minFiles: 1,
  periodStart: '2026-11-01',
  periodEnd: '2026-11-30',
  status: 'SUBMITTED',
  responsibleUserId: null,
  responsibleName: 'Тестов Админ',
  dueAt: '2026-12-07T19:00:00.000Z',
  overdue: false,
  submittedAt: '2026-12-03T05:00:00.000Z',
  reviewDueAt: '2026-12-07T05:00:00.000Z',
  hqOverdue: false,
  returnedAt: null,
  acceptedAt: null,
  filesCount: 1,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-03T05:00:00.000Z',
  ...over,
});

const detail = (over: Partial<FranchiseReportDetailView> = {}): FranchiseReportDetailView => ({
  ...report(),
  files: [
    {
      id: 'f1',
      originalName: 'otchet.pdf',
      contentType: 'application/pdf',
      sizeBytes: 2048,
      createdAt: '2026-12-03T05:00:00.000Z',
    },
  ],
  history: [
    {
      id: 'e1',
      kind: 'SUBMITTED',
      fromStatus: 'DRAFT',
      toStatus: 'SUBMITTED',
      comment: null,
      dueAt: null,
      actorUserId: 'u1',
      actorName: 'Франчайзи Тест',
      createdAt: '2026-12-03T05:00:00.000Z',
    },
  ],
  actions: [],
  ...over,
});

const page = <T,>(items: T[]) => ({
  items,
  meta: { page: 1, pageSize: 20, total: items.length, totalPages: 1 },
});

const restricted = (over: Partial<FranchiseRestrictionView> = {}): FranchiseRestrictionView => ({
  organizationId: 'org-1',
  restricted: true,
  overdueReports: [
    {
      id: 'rep-9',
      typeName: 'Ежемесячный отчёт',
      periodStart: '2026-10-01',
      dueAt: '2026-11-05T19:00:00.000Z',
    },
  ],
  activeOverride: null,
  blocked: ['BRANCH_CREATE', 'PACKAGE_PROCESS_START'],
  events: [],
  ...over,
});

const profile = (): FranchiseProfileView => ({
  organizationId: 'org-1',
  organizationName: 'Изумруд Тест',
  status: 'ACTIVE',
  legalForm: 'TOO',
  legalName: 'ТОО Тестовая Гимнастика',
  bin: '123456789012',
  city: 'Астана',
  address: null,
  phone: null,
  workingHours: 'Пн–Пт 9:00–20:00',
  contractNumber: null,
  contractDate: null,
  territory: null,
  exclusiveZone: false,
  responsibleAdminUserId: null,
  responsibleAdminName: null,
  bank: null,
  licenses: [],
  head: null,
  contacts: [],
  logoFileId: null,
  hasLogo: false,
  hallsCount: 1,
  branchesCount: 1,
  currentPackage: null,
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
});

beforeEach(() => {
  for (const fn of [...Object.values(rep), ...Object.values(fr)]) fn.mockReset();
  rep.listTypes.mockResolvedValue([]);
  rep.list.mockResolvedValue(page([report()]));
  rep.restriction.mockResolvedValue(
    restricted({ restricted: false, overdueReports: [], blocked: [] }),
  );
  fr.listOrganizations.mockResolvedValue(page([]));
  fr.getOrganization.mockResolvedValue(profile());
  fr.statusHistory.mockResolvedValue([]);
  fr.organizationPackage.mockResolvedValue({ current: null, history: [] });
  fr.listPackages.mockResolvedValue([]);
  fr.featureCatalog.mockResolvedValue([]);
});

describe('утилиты отчётности', () => {
  it('подписи периодов и конец дня в Asia/Almaty', () => {
    expect(
      periodLabel({ periodicity: 'MONTHLY', periodStart: '2026-11-01', periodEnd: '2026-11-30' }),
    ).toBe('ноябрь 2026');
    expect(
      periodLabel({ periodicity: 'QUARTERLY', periodStart: '2026-10-01', periodEnd: '2026-12-31' }),
    ).toBe('4 кв. 2026');
    expect(almatyEndOfDayIso('2026-12-31')).toBe('2026-12-31T23:59:59+05:00');
  });
  it('напоминания: до 5 различных целых 1–60', () => {
    expect(parseReminderDays('3, 1')).toEqual([3, 1]);
    expect(parseReminderDays('3, 3')).toBeNull();
    expect(parseReminderDays('0')).toBeNull();
    expect(parseReminderDays('1,2,3,4,5,6')).toBeNull();
    expect(parseReminderDays('')).toBeNull();
  });
});

describe('вкладка «Отчётность» сети', () => {
  it('ГО: реестр со статусом и отдельными признаками просрочки', async () => {
    rep.list.mockResolvedValue(
      page([report({ status: 'DRAFT', overdue: true, hqOverdue: false })]),
    );
    renderWithAuth('/franchise?tab=reports', auth(HQ));
    const row = (await screen.findByRole('link', { name: 'Изумруд Тест' })).closest('tr')!;
    expect(within(row).getByText('Черновик')).toBeInTheDocument();
    expect(within(row).getByText('Просрочен')).toBeInTheDocument();
    expect(screen.getByText(/не принимается автоматически/)).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Типы отчётов' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Сроки и SLA' })).toBeInTheDocument();
  });

  it('фильтры уходят в API', async () => {
    renderWithAuth('/franchise?tab=reports&status=IN_REVIEW&overdue=true&hqOverdue=true', auth(HQ));
    await screen.findByRole('link', { name: 'Изумруд Тест' });
    expect(rep.list).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'IN_REVIEW', overdue: true, hqOverdue: true }),
    );
  });

  it('пользователь без прав в области «Сеть» не видит вкладки «Пакеты» и «Отчётность»', async () => {
    renderWithAuth('/franchise', auth(HQ, [] as Perms));
    await screen.findByRole('tab', { name: 'Франчайзи' });
    expect(screen.queryByRole('tab', { name: 'Пакеты' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Отчётность' })).not.toBeInTheDocument();
  });

  it('пустой список и 403', async () => {
    rep.list.mockResolvedValue(page([]));
    const { unmount } = renderWithAuth('/franchise?tab=reports', auth(HQ));
    expect(await screen.findByText('Отчётов нет')).toBeInTheDocument();
    unmount();
    const { ApiError } = await import('@/shared/api/errors');
    rep.list.mockRejectedValue(new ApiError(403, 'FORBIDDEN', 'Нет прав'));
    renderWithAuth('/franchise?tab=reports', auth(HQ));
    expect(await screen.findByText('Нет доступа к отчётности')).toBeInTheDocument();
  });
});

describe('карточка отчёта', () => {
  it('ГО: «Начать проверку» вызывает API; возврат требует комментарий', async () => {
    rep.get.mockResolvedValue(detail({ actions: ['start_review', 'return', 'comment'] }));
    rep.startReview.mockResolvedValue(
      detail({ status: 'IN_REVIEW', actions: ['return', 'accept', 'comment'] }),
    );
    rep.returnForRevision.mockResolvedValue(detail({ status: 'NEEDS_REVISION' }));
    renderWithAuth('/franchise?tab=reports&report=rep-1', auth(HQ));
    await userEvent.click(await screen.findByTestId('report-start-review'));
    await waitFor(() => expect(rep.startReview).toHaveBeenCalledWith('rep-1'));
    await userEvent.click(await screen.findByTestId('report-return'));
    const dialog = await screen.findByRole('dialog', { name: 'Вернуть отчёт на доработку' });
    await userEvent.click(within(dialog).getByTestId('report-decision-confirm'));
    expect(await within(dialog).findByText('Укажите причину возврата')).toBeInTheDocument();
    expect(rep.returnForRevision).not.toHaveBeenCalled();
    await userEvent.type(within(dialog).getByRole('textbox'), 'Нет акта сверки');
    await userEvent.click(within(dialog).getByTestId('report-decision-confirm'));
    await waitFor(() =>
      expect(rep.returnForRevision).toHaveBeenCalledWith('rep-1', 'Нет акта сверки'),
    );
  });

  it('франчайзи: дата отправки, срок, статус, история; кнопок проверки и автопринятия нет', async () => {
    rep.get.mockResolvedValue(detail({ actions: ['comment'] }));
    renderWithAuth('/franchise/org-1?tab=reports&report=rep-1', auth(FRANCHISEE, [] as Perms));
    const history = await screen.findByTestId('report-history');
    expect(within(history).getByText('Отправлен в головной офис')).toBeInTheDocument();
    expect(screen.getByText('Дата отправки')).toBeInTheDocument();
    expect(screen.getByText('Срок ответа головного офиса')).toBeInTheDocument();
    expect(screen.getByText(/Ожидает решения головного офиса/)).toBeInTheDocument();
    expect(screen.queryByTestId('report-accept')).not.toBeInTheDocument();
    expect(screen.queryByTestId('report-start-review')).not.toBeInTheDocument();
    expect(screen.queryByText(/принят автоматически/i)).not.toBeInTheDocument();
  });

  it('франчайзи: отправка заблокирована без комплекта файлов, повторная отправка после доработки', async () => {
    rep.get.mockResolvedValue(
      detail({
        status: 'NEEDS_REVISION',
        filesCount: 0,
        files: [],
        actions: ['edit', 'submit', 'comment'],
      }),
    );
    renderWithAuth('/franchise/org-1?tab=reports&report=rep-1', auth(FRANCHISEE, [] as Perms));
    const btn = await screen.findByTestId('report-submit');
    expect(btn).toBeDisabled();
    expect(btn).toHaveTextContent('Отправить повторно');
    expect(screen.getByText(/нужно приложить не менее 1/)).toBeInTheDocument();
  });

  it('франчайзи с правом подачи отчётности сам выбирает ответственного из списка кандидатов', async () => {
    rep.get.mockResolvedValue(detail({ actions: ['edit', 'submit', 'comment'] }));
    fr.responsibleCandidates.mockResolvedValue([
      { userId: 'u-9', fullName: 'Сотрудник Кандидатов' },
    ]);
    renderWithAuth('/franchise/org-1?tab=reports&report=rep-1', auth(FRANCHISEE, [] as Perms));
    await userEvent.click(await screen.findByRole('button', { name: 'Сменить ответственного' }));
    await waitFor(() => expect(fr.responsibleCandidates).toHaveBeenCalledWith('org-1'));
    expect(screen.queryByText(/Сменить ответственного может сотрудник/)).not.toBeInTheDocument();
  });

  it('скачивание файла идёт через API', async () => {
    rep.get.mockResolvedValue(detail());
    rep.downloadFile.mockResolvedValue(new Blob(['x']));
    URL.createObjectURL = vi.fn(() => 'blob:x');
    renderWithAuth('/franchise?tab=reports&report=rep-1', auth(HQ));
    await userEvent.click(await screen.findByRole('button', { name: 'Скачать: otchet.pdf' }));
    await waitFor(() => expect(rep.downloadFile).toHaveBeenCalledWith('rep-1', 'f1'));
  });
});

describe('ограниченный режим', () => {
  it('карточка франчайзи: баннер с причиной-ссылкой, что заблокировано и что доступно', async () => {
    rep.restriction.mockResolvedValue(restricted());
    renderWithAuth('/franchise/org-1', auth(HQ));
    const banner = await screen.findByTestId('restriction-banner');
    expect(within(banner).getByText('Организация в ограниченном режиме')).toBeInTheDocument();
    expect(
      within(banner).getByRole('link', { name: /Ежемесячный отчёт за 01\.10\.2026/ }),
    ).toHaveAttribute('href', '/franchise/org-1?tab=reports&report=rep-9');
    expect(within(banner).getByText('Создание нового филиала')).toBeInTheDocument();
    expect(within(banner).getByText(/Работа с детьми и родителями/)).toBeInTheDocument();
  });

  it('без ограничения баннера нет', async () => {
    renderWithAuth('/franchise/org-1', auth(HQ));
    await screen.findByTestId('franchise-summary');
    expect(screen.queryByTestId('restriction-banner')).not.toBeInTheDocument();
  });

  it('ручное снятие: причина и срок обязательны; запрос уходит с концом дня Asia/Almaty', async () => {
    rep.restriction.mockResolvedValue(restricted());
    rep.grantOverride.mockResolvedValue({});
    renderWithAuth('/franchise/org-1?tab=reports', auth(HQ));
    await userEvent.click(await screen.findByTestId('restriction-grant'));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByTestId('restriction-grant-confirm'));
    expect(await within(dialog).findByText('Укажите причину')).toBeInTheDocument();
    expect(within(dialog).getByText('Укажите дату окончания')).toBeInTheDocument();
    expect(rep.grantOverride).not.toHaveBeenCalled();
    await userEvent.type(
      within(dialog).getByRole('textbox', { name: /Причина/ }),
      'Согласовано с руководством',
    );
    const date = within(dialog).getByLabelText(/Действует до/);
    await userEvent.type(date, '31.01.2099');
    await userEvent.click(within(dialog).getByTestId('restriction-grant-confirm'));
    await waitFor(() =>
      expect(rep.grantOverride).toHaveBeenCalledWith('org-1', {
        reason: 'Согласовано с руководством',
        validUntil: '2099-01-31T23:59:59+05:00',
      }),
    );
  });

  it('действующее снятие можно отозвать; без права кнопок нет', async () => {
    rep.restriction.mockResolvedValue(
      restricted({
        restricted: false,
        activeOverride: {
          id: 'ov-1',
          reason: 'Договорённость',
          validUntil: '2099-01-31T18:59:59.000Z',
          active: true,
          createdById: 'u1',
          createdByName: 'Руководитель',
          createdAt: '2026-12-10T00:00:00.000Z',
          revokedAt: null,
          revokeReason: null,
        },
      }),
    );
    const { unmount } = renderWithAuth('/franchise/org-1?tab=reports', auth(HQ));
    expect(await screen.findByTestId('restriction-revoke')).toBeInTheDocument();
    expect(screen.getByText(/Ограничение снято вручную до/)).toBeInTheDocument();
    unmount();
    renderWithAuth('/franchise/org-1?tab=reports', auth(FRANCHISEE, [] as Perms));
    await screen.findByText(/Ограничение снято вручную до/);
    expect(screen.queryByTestId('restriction-revoke')).not.toBeInTheDocument();
    expect(screen.queryByTestId('restriction-grant')).not.toBeInTheDocument();
  });
});

describe('типы отчётов и настройки', () => {
  it('настройки: значения с сервера, валидация и сохранение', async () => {
    rep.getSettings.mockResolvedValue({
      defaultMonthlyDueDay: 5,
      revisionWorkingDays: 2,
      hqAnswerWorkingDays: 2,
      hqEscalationWorkingDays: 1,
      reminderDaysBefore: [3, 1],
      hqDefaultResponsibleUserId: null,
      hqEscalationUserId: null,
      updatedAt: '2026-12-01T00:00:00.000Z',
    });
    rep.updateSettings.mockResolvedValue({
      defaultMonthlyDueDay: 7,
      revisionWorkingDays: 2,
      hqAnswerWorkingDays: 2,
      hqEscalationWorkingDays: 1,
      reminderDaysBefore: [3, 1],
      hqDefaultResponsibleUserId: null,
      hqEscalationUserId: null,
      updatedAt: '2026-12-02T00:00:00.000Z',
    });
    renderWithAuth('/franchise?tab=reports&rsec=settings', auth(HQ));
    const due = await screen.findByLabelText(/Срок ежемесячного отчёта/);
    expect(due).toHaveValue('5');
    expect(screen.getByLabelText(/Напоминания за N дней/)).toHaveValue('3, 1');
    await userEvent.clear(due);
    await userEvent.type(due, '30');
    await userEvent.click(screen.getByTestId('report-settings-save'));
    expect(await screen.findByText('Число от 1 до 28')).toBeInTheDocument();
    expect(rep.updateSettings).not.toHaveBeenCalled();
    await userEvent.clear(due);
    await userEvent.type(due, '7');
    await userEvent.click(screen.getByTestId('report-settings-save'));
    await waitFor(() =>
      expect(rep.updateSettings).toHaveBeenCalledWith(
        expect.objectContaining({ defaultMonthlyDueDay: 7, reminderDaysBefore: [3, 1] }),
      ),
    );
  });

  it('типы: список и создание по праву report_types.manage', async () => {
    rep.listTypes.mockResolvedValue([
      {
        id: 't1',
        name: 'Ежемесячный отчёт',
        description: null,
        periodicity: 'MONTHLY',
        dueDay: 5,
        mandatory: true,
        minFiles: 1,
        active: true,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
    ]);
    renderWithAuth('/franchise?tab=reports&rsec=types', auth(HQ));
    expect(await screen.findByText('5-е число следующего месяца')).toBeInTheDocument();
    expect(screen.getByTestId('report-type-create')).toBeInTheDocument();
  });
});

describe('пробелы карточки франчайзи', () => {
  it('шапка показывает часы работы; история статусов — автора изменения', async () => {
    fr.statusHistory.mockResolvedValue([
      {
        id: 'h1',
        fromStatus: 'ACTIVE',
        toStatus: 'SUSPENDED',
        reason: 'Проверка',
        changedById: 'u1',
        changedByName: 'Иванов Тест',
        changedAt: '2026-12-01T05:00:00.000Z',
      },
    ]);
    renderWithAuth('/franchise/org-1?tab=history', auth(HQ));
    const summary = await screen.findByTestId('franchise-summary');
    expect(within(summary).getByText('Пн–Пт 9:00–20:00')).toBeInTheDocument();
    expect(await screen.findByText('Иванов Тест')).toBeInTheDocument();
  });

  it('логотип: только JPEG/PNG/WebP, загрузка через API; без права управления профилем кнопки нет', async () => {
    const uploadLogo = vi.fn().mockResolvedValue({ ...profile(), hasLogo: true });
    fr.uploadLogo.mockImplementation(uploadLogo);
    const { unmount } = renderWithAuth(
      '/franchise/org-1',
      auth([...HQ, 'franchise.profile.manage'] as Perms),
    );
    const input = (await screen.findByTestId('logo-input')) as HTMLInputElement;
    await userEvent.upload(input, new File(['x'], 'doc.pdf', { type: 'application/pdf' }), {
      applyAccept: false,
    });
    expect(await screen.findByText('Допустимы JPEG, PNG и WebP')).toBeInTheDocument();
    expect(uploadLogo).not.toHaveBeenCalled();
    await userEvent.upload(input, new File(['x'], 'logo.png', { type: 'image/png' }));
    await waitFor(() => expect(uploadLogo).toHaveBeenCalledWith('org-1', expect.any(File)));
    unmount();
    renderWithAuth('/franchise/org-1', auth(HQ));
    await screen.findByTestId('franchise-summary');
    expect(screen.queryByTestId('logo-input')).not.toBeInTheDocument();
  });
});
