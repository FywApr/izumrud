import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithAuth } from '@/test/render';
import {
  auth,
  pathView,
  page,
  profile,
  stage,
  stageDetail,
  type Perms,
} from './launch-test-helpers';

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const api = {
  overview: vi.fn(),
  path: vi.fn(),
  start: vi.fn(),
  stage: vi.fn(),
  updateStage: vi.fn(),
  transition: vi.fn(),
  createTask: vi.fn(),
  uploadFile: vi.fn(),
  downloadFile: vi.fn(),
};
vi.mock('@/shared/api/franchise-launch-api', () => ({
  franchiseLaunchApi: new Proxy(
    {},
    {
      get:
        (_t, k: string) =>
        (...a: unknown[]) =>
          api[k as keyof typeof api](...a),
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
vi.mock('@/shared/api/franchise-reports-api', () => ({
  franchiseReportsApi: {
    restriction: vi.fn().mockResolvedValue({
      organizationId: 'org-1',
      restricted: false,
      overdueReports: [],
      activeOverride: null,
      blocked: [],
      events: [],
    }),
  },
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

const HQ = [
  'franchise.read',
  'franchise.launch.read',
  'franchise.launch.manage',
  'franchise.launch.approve',
] as Perms;
const FRANCHISEE = ['franchise.read', 'franchise.launch.read', 'franchise.launch.manage'] as Perms;

beforeEach(() => {
  for (const fn of [...Object.values(api), ...Object.values(fr)]) fn.mockReset();
  fr.listOrganizations.mockResolvedValue(page([]));
  fr.getOrganization.mockResolvedValue(profile());
  fr.statusHistory.mockResolvedValue([]);
  fr.organizationPackage.mockResolvedValue({ current: null, history: [] });
  fr.listPackages.mockResolvedValue([]);
  fr.featureCatalog.mockResolvedValue([]);
  fr.responsibleCandidates.mockResolvedValue([{ userId: 'u-1', fullName: 'Исполнитель Тестов' }]);
});

describe('список «Запуск франчайзи» (ГО)', () => {
  it('показывает прогресс и ссылку на путь запуска', async () => {
    api.overview.mockResolvedValue(
      page([
        {
          organizationId: 'org-1',
          organizationName: 'Изумруд Тест',
          started: true,
          launched: false,
          completedStages: 3,
          totalStages: 7,
        },
        {
          organizationId: 'org-2',
          organizationName: 'Изумруд Два',
          started: false,
          launched: false,
          completedStages: 0,
          totalStages: 0,
        },
      ]),
    );
    renderWithAuth('/franchise?tab=launch', auth(HQ));
    const link = await screen.findByRole('link', { name: 'Изумруд Тест' });
    expect(link).toHaveAttribute('href', '/franchise/org-1?tab=launch');
    const row = link.closest('tr')!;
    expect(within(row).getByText('3 из 7')).toBeInTheDocument();
    expect(within(row).getByText('Запуск в процессе')).toBeInTheDocument();
    expect(screen.getByText('Путь не начат')).toBeInTheDocument();
  });

  it('пустой список и ошибка с повтором', async () => {
    api.overview.mockResolvedValueOnce(page([]));
    const { unmount } = renderWithAuth('/franchise?tab=launch', auth(HQ));
    expect(await screen.findByText('Франчайзи в вашей области нет')).toBeInTheDocument();
    unmount();
    api.overview.mockRejectedValueOnce(new Error('boom')).mockResolvedValue(page([]));
    renderWithAuth('/franchise?tab=launch', auth(HQ));
    await userEvent.click(await screen.findByRole('button', { name: /Повторить/ }));
    expect(await screen.findByText('Франчайзи в вашей области нет')).toBeInTheDocument();
  });

  it('вкладка скрыта без права в области «Сеть»', async () => {
    api.overview.mockResolvedValue(page([]));
    renderWithAuth('/franchise', auth(FRANCHISEE, [] as Perms));
    await screen.findByRole('tab', { name: 'Франчайзи' });
    expect(screen.queryByRole('tab', { name: 'Запуск франчайзи' })).not.toBeInTheDocument();
  });
});

describe('вкладка «Запуск» карточки', () => {
  it('семь этапов; кнопки только из actions сервера; причина недоступности «Запуска»', async () => {
    const path = pathView();
    path.stages = path.stages.map((s) =>
      s.code === 'DOCUMENTS'
        ? stage('DOCUMENTS', {
            status: 'IN_REVIEW',
            actions: ['agree', 'return'],
            responsibleName: 'Ответственный Тестов',
            plannedDate: '2026-12-31',
          })
        : s.code === 'LAUNCH'
          ? stage('LAUNCH', { blockedBy: ['CONTRACT_PACKAGE', 'DOCUMENTS'] })
          : s,
    );
    api.path.mockResolvedValue(path);
    renderWithAuth('/franchise/org-1?tab=launch', auth(HQ));
    const items = await screen.findAllByRole('listitem', { name: /./ });
    expect(items.length).toBeGreaterThanOrEqual(7);
    const docs = screen.getByTestId('stage-DOCUMENTS');
    expect(within(docs).getByText('На проверке')).toBeInTheDocument();
    expect(within(docs).getByText('Ответственный Тестов')).toBeInTheDocument();
    expect(within(docs).getByRole('button', { name: 'Согласовать' })).toBeInTheDocument();
    expect(within(docs).getByRole('button', { name: 'Вернуть в работу' })).toBeInTheDocument();
    expect(within(docs).queryByRole('button', { name: 'Завершить этап' })).not.toBeInTheDocument();
    expect(
      within(screen.getByTestId('stage-TRAINING')).queryByTestId('stage-action-start'),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('launch-blocked')).toHaveTextContent(
      'Запуск недоступен: не завершены обязательные этапы «Договор и пакет», «Документы»',
    );
  });

  it('возврат в работу требует комментарий и вызывает API', async () => {
    const path = pathView();
    path.stages = path.stages.map((s) =>
      s.code === 'DOCUMENTS' ? stage('DOCUMENTS', { status: 'IN_REVIEW', actions: ['return'] }) : s,
    );
    api.path.mockResolvedValue(path);
    api.transition.mockResolvedValue(stageDetail('DOCUMENTS', { status: 'IN_PROGRESS' }));
    renderWithAuth('/franchise/org-1?tab=launch', auth(HQ));
    await userEvent.click(await screen.findByTestId('stage-action-return'));
    await userEvent.click(await screen.findByTestId('transition-confirm'));
    expect(await screen.findByText(/при возврате в работу он обязателен/)).toBeInTheDocument();
    expect(api.transition).not.toHaveBeenCalled();
    await userEvent.type(
      screen.getByRole('textbox', { name: /Комментарий/ }),
      'Нет скана договора',
    );
    await userEvent.click(screen.getByTestId('transition-confirm'));
    await waitFor(() =>
      expect(api.transition).toHaveBeenCalledWith('st-DOCUMENTS', 'return', 'Нет скана договора'),
    );
  });

  it('путь не начат: кнопка «Начать»; 409 FRANCHISE_RESTRICTED объясняется', async () => {
    api.path.mockResolvedValue(pathView({ started: false, stages: [] }));
    const { ApiError } = await import('@/shared/api/errors');
    api.start.mockRejectedValue(
      new ApiError(409, 'FRANCHISE_RESTRICTED', 'Действие недоступно: ограниченный режим'),
    );
    renderWithAuth('/franchise/org-1?tab=launch', auth(FRANCHISEE, [] as Perms));
    await userEvent.click(await screen.findByTestId('launch-start'));
    const alert = await screen.findByTestId('restricted-error');
    expect(alert).toHaveTextContent('ограниченном режиме');
    expect(within(alert).getByRole('link', { name: 'Перейти к отчётности' })).toHaveAttribute(
      'href',
      '/franchise/org-1?tab=reports',
    );
  });

  it('без права управления кнопки «Начать» нет', async () => {
    api.path.mockResolvedValue(pathView({ started: false, stages: [] }));
    renderWithAuth(
      '/franchise/org-1?tab=launch',
      auth(['franchise.read', 'franchise.launch.read'] as Perms),
    );
    expect(await screen.findByText('Путь запуска не начат')).toBeInTheDocument();
    expect(screen.queryByTestId('launch-start')).not.toBeInTheDocument();
  });

  it('403 на путь: нет доступа', async () => {
    const { ApiError } = await import('@/shared/api/errors');
    api.path.mockRejectedValue(new ApiError(403, 'FORBIDDEN', 'Нет прав'));
    renderWithAuth('/franchise/org-1?tab=launch', auth(HQ));
    expect(await screen.findByText('Нет доступа к пути запуска')).toBeInTheDocument();
  });

  it('вкладка «Запуск» отсутствует без права launch.read', async () => {
    renderWithAuth('/franchise/org-1', auth(['franchise.read'] as Perms));
    await screen.findByRole('heading', { name: 'Изумруд Тест', level: 2 });
    expect(screen.queryByRole('tab', { name: 'Запуск' })).not.toBeInTheDocument();
  });
});

describe('этап: задачи, файлы, история', () => {
  const open = async (perms = HQ) => {
    api.path.mockResolvedValue(
      pathView({
        stages: pathView().stages.map((s) =>
          s.code === 'TRAINING' ? stage('TRAINING', { status: 'IN_PROGRESS' }) : s,
        ),
      }),
    );
    api.stage.mockResolvedValue(
      stageDetail('TRAINING', {
        status: 'IN_PROGRESS',
        tasks: [
          {
            id: 'task-1',
            number: 'T-100',
            title: 'Провести обучение',
            status: 'NEW',
            dueAt: '2026-12-25T10:00:00.000Z',
            assigneeName: 'Исполнитель Тестов',
          },
        ],
        files: [
          {
            id: 'file-1',
            originalName: 'akt.pdf',
            contentType: 'application/pdf',
            sizeBytes: 2048,
            createdAt: '2026-12-10T10:00:00.000Z',
          },
        ],
        events: [
          {
            id: 'e-1',
            kind: 'RETURNED',
            fromStatus: 'IN_REVIEW',
            toStatus: 'IN_PROGRESS',
            comment: 'Дополните',
            actorName: 'Админ Тестов',
            createdAt: '2026-12-11T10:00:00.000Z',
          },
        ],
      }),
    );
    renderWithAuth('/franchise/org-1?tab=launch', auth(perms));
    await userEvent.click(await screen.findByTestId('stage-open-TRAINING'));
    return await screen.findByRole('dialog');
  };

  it('показывает задачу со ссылкой, файл и историю с комментарием', async () => {
    const dlg = await open();
    expect(await within(dlg).findByRole('link', { name: 'Открыть задачу T-100' })).toHaveAttribute(
      'href',
      '/tasks/task-1',
    );
    expect(within(dlg).getByText('akt.pdf', { exact: false })).toBeInTheDocument();
    expect(within(dlg).getByText('Возвращён в работу')).toBeInTheDocument();
    expect(within(dlg).getByText(/Дополните/)).toBeInTheDocument();
  });

  it('создание задачи: исполнитель и срок обязательны', async () => {
    api.createTask.mockResolvedValue({ id: 'task-2' });
    const dlg = await open();
    await userEvent.click(await within(dlg).findByTestId('stage-task-create'));
    await userEvent.click(await screen.findByTestId('stage-task-submit'));
    expect((await screen.findAllByText('Обязательное поле')).length).toBeGreaterThan(0);
    expect(api.createTask).not.toHaveBeenCalled();
    await userEvent.type(screen.getByRole('textbox', { name: /Название/ }), 'Провести вебинар');
    await userEvent.click(screen.getByRole('combobox', { name: 'Исполнитель' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Исполнитель Тестов' }));
    await userEvent.type(screen.getByLabelText(/Срок/), '15.01.2099');
    await userEvent.click(screen.getByTestId('stage-task-submit'));
    await waitFor(() =>
      expect(api.createTask).toHaveBeenCalledWith('st-TRAINING', {
        title: 'Провести вебинар',
        assigneeId: 'u-1',
        dueDate: '2099-01-15',
      }),
    );
  });

  it('без права управления нет кнопок создания задачи и загрузки файла', async () => {
    const dlg = await open(['franchise.read', 'franchise.launch.read'] as Perms);
    await within(dlg).findByText('Провести обучение', { exact: false });
    expect(within(dlg).queryByTestId('stage-task-create')).not.toBeInTheDocument();
    expect(within(dlg).queryByTestId('stage-file-input')).not.toBeInTheDocument();
  });

  it('загрузка файла отклоняет недопустимый тип', async () => {
    const dlg = await open();
    const input = await within(dlg).findByTestId('stage-file-input');
    await userEvent.upload(input, new File(['x'], 'a.exe', { type: 'application/x-msdownload' }), {
      applyAccept: false,
    });
    expect(
      await within(dlg).findByText('Допустимы только PDF, JPEG, PNG и WebP'),
    ).toBeInTheDocument();
    expect(api.uploadFile).not.toHaveBeenCalled();
  });
});
