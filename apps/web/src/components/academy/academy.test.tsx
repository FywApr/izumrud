import type {
  AcademyAssignmentDetailView,
  AcademyAssignmentView,
  AcademyCourseDetailView,
} from '@izumrud/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { auth, page, type Perms } from '@/components/checklists/checklists-test-helpers';
import { profile } from '@/components/franchise/launch/launch-test-helpers';
import { renderWithAuth } from '@/test/render';
import { ru } from '@/shared/i18n/ru';
import { editorSchema, emptyTest } from './course-schema';

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const { api, lib, fr, proxy } = vi.hoisted(() => {
  const api = {
    listCourses: vi.fn(),
    getCourse: vi.fn(),
    createCourse: vi.fn(),
    updateCourse: vi.fn(),
    publishCourse: vi.fn(),
    archiveCourse: vi.fn(),
    copyCourse: vi.fn(),
    assign: vi.fn(),
    listAssignments: vi.fn(),
    cancelAssignment: vi.fn(),
    myAssignments: vi.fn(),
    myAssignment: vi.fn(),
    completeItem: vi.fn(),
    downloadItem: vi.fn(),
    submitAttempt: vi.fn(),
    myCertificates: vi.fn(),
    myAttestations: vi.fn(),
    listCertificates: vi.fn(),
    certificatePdf: vi.fn(),
    createAttestation: vi.fn(),
    listAttestations: vi.fn(),
    summary: vi.fn(),
  };

  const proxy = (o: Record<string, (...a: never[]) => unknown>) =>
    new Proxy(
      {},
      {
        get:
          (_t, k: string) =>
          (...a: unknown[]) =>
            (o[k] as (...x: unknown[]) => unknown)(...a),
      },
    );

  const lib = { listMaterials: vi.fn() };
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

  return { api, lib, fr, proxy };
});
vi.mock('@/shared/api/academy-api', () => ({ academyApi: proxy(api) }));
vi.mock('@/shared/api/library-api', () => ({ libraryApi: proxy(lib) }));
vi.mock('@/shared/api/franchise-api', () => ({ franchiseApi: proxy(fr) }));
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
  organizationsApi: {
    accessible: vi
      .fn()
      .mockResolvedValue([{ id: 'org-1', name: 'Изумруд Тест', type: 'FRANCHISE' }]),
  },
}));
vi.mock('@/shared/api/employees-api', () => ({
  employeesApi: {
    list: vi.fn().mockResolvedValue({
      items: [{ id: 'e-1', fullName: 'Сотрудник Тестов', status: 'ACTIVE', branch: null }],
      meta: { page: 1, pageSize: 30, total: 1, totalPages: 1 },
    }),
  },
}));
vi.mock('@/shared/api/branches-api', () => ({
  branchesApi: {
    list: vi
      .fn()
      .mockResolvedValue({ items: [], meta: { page: 1, pageSize: 100, total: 0, totalPages: 0 } }),
  },
}));
vi.mock('@/shared/api/endpoints', () => ({
  healthApi: { ready: vi.fn() },
  auditApi: {},
  accessApi: { roles: vi.fn().mockResolvedValue([]) },
  authApi: {},
}));

const LEARNER = ['academy.read'] as Perms;
const ADMIN = ['academy.read', 'academy.manage', 'academy.assign'] as Perms;
const ATTESTER = ['academy.read', 'academy.assign', 'academy.attest'] as Perms;

const course = (over: Partial<AcademyCourseDetailView> = {}): AcademyCourseDetailView => ({
  id: 'c-1',
  organizationId: null,
  scope: 'NETWORK',
  title: 'Основы сервиса',
  description: null,
  status: 'DRAFT',
  publishedAt: null,
  itemsCount: 1,
  hasTest: false,
  passingPercent: null,
  createdAt: '2026-12-10T00:00:00.000Z',
  items: [
    {
      id: 'i-1',
      position: 0,
      material: {
        id: 'm-1',
        title: 'Регламент приёма',
        kind: 'REGULATION',
        archived: false,
        currentVersion: 2,
        updatedAt: '2026-12-10T00:00:00.000Z',
      },
    },
  ],
  test: null,
  ...over,
});

const assignmentView = (over: Partial<AcademyAssignmentView> = {}): AcademyAssignmentView => ({
  id: 'a-1',
  courseId: 'c-1',
  courseTitle: 'Основы сервиса',
  organizationId: 'org-1',
  branchId: null,
  employee: { id: 'e-1', fullName: 'Сотрудник Тестов' },
  source: 'EMPLOYEE',
  status: 'IN_PROGRESS',
  dueAt: null,
  overdue: false,
  assignedAt: '2026-12-10T00:00:00.000Z',
  startedAt: null,
  completedAt: null,
  cancelledAt: null,
  itemsTotal: 2,
  itemsCompleted: 1,
  hasTest: true,
  attemptsCount: 0,
  certificateId: null,
  ...over,
});

const test = {
  id: 't-1',
  title: 'Итоговый тест',
  passingPercent: null,
  maxAttempts: null,
  questions: [
    {
      id: 'q-1',
      position: 0,
      text: 'Сколько зон в зале?',
      kind: 'SINGLE' as const,
      options: [
        { id: 'o-1', text: 'Две' },
        { id: 'o-2', text: 'Три' },
      ],
    },
  ],
};
const detailView = (
  over: Partial<AcademyAssignmentDetailView> = {},
): AcademyAssignmentDetailView => ({
  ...assignmentView(),
  items: [
    {
      id: 'i-1',
      position: 0,
      material: {
        id: 'm-1',
        title: 'Регламент приёма',
        kind: 'REGULATION',
        archived: false,
        currentVersion: 1,
        updatedAt: '2026-12-10T00:00:00.000Z',
      },
      completedAt: null,
      contentType: 'LINK',
      externalUrl: 'https://video.example.test/a',
    },
  ],
  test,
  attempts: [],
  ...over,
});

beforeEach(() => {
  for (const fn of [...Object.values(api), ...Object.values(lib), ...Object.values(fr)])
    fn.mockReset();
  api.listCourses.mockResolvedValue(page([]));
  api.myCertificates.mockResolvedValue([]);
  api.myAttestations.mockResolvedValue([]);
  fr.getOrganization.mockResolvedValue(profile());
  fr.statusHistory.mockResolvedValue([]);
  fr.organizationPackage.mockResolvedValue({ current: null, history: [] });
  fr.listPackages.mockResolvedValue([]);
  fr.featureCatalog.mockResolvedValue([]);
  fr.responsibleCandidates.mockResolvedValue([]);
});

describe('академия: редактор курса', () => {
  it('порог по умолчанию не задан: тест сохраняется как информационный', async () => {
    api.getCourse.mockResolvedValue(course());
    api.updateCourse.mockImplementation(async (_id: string, body: { test: unknown }) =>
      course({ hasTest: body.test !== null }),
    );
    renderWithAuth('/academy/courses/c-1', auth(ADMIN));
    await userEvent.click(await screen.findByRole('button', { name: 'Добавить тест' }));
    expect(screen.getByLabelText(/Порог прохождения/)).toHaveValue('');
    await userEvent.type(screen.getByLabelText(/Название теста/), 'Итоговый');
    await userEvent.type(screen.getByLabelText(/Текст вопроса 1/), 'Вопрос?');
    await userEvent.type(screen.getByLabelText('Вопрос 1, вариант 1'), 'А');
    await userEvent.type(screen.getByLabelText('Вопрос 1, вариант 2'), 'Б');
    await userEvent.click(screen.getByLabelText('Вопрос 1: вариант 1 верный'));
    await userEvent.click(screen.getByTestId('course-save'));
    await waitFor(() => expect(api.updateCourse).toHaveBeenCalled());
    const body = api.updateCourse.mock.calls[0]![1] as {
      materialIds: string[];
      test: { passingPercent: number | null; questions: { options: { isCorrect: boolean }[] }[] };
    };
    expect(body.materialIds).toEqual(['m-1']);
    expect(body.test.passingPercent).toBeNull();
    expect(body.test.questions[0]!.options.map((o) => o.isCorrect)).toEqual([true, false]);
  });

  it('вопрос без верного ответа не сохраняется', async () => {
    api.getCourse.mockResolvedValue(course());
    renderWithAuth('/academy/courses/c-1', auth(ADMIN));
    await userEvent.click(await screen.findByRole('button', { name: 'Добавить тест' }));
    await userEvent.type(screen.getByLabelText(/Название теста/), 'Итоговый');
    await userEvent.type(screen.getByLabelText(/Текст вопроса 1/), 'Вопрос?');
    await userEvent.type(screen.getByLabelText('Вопрос 1, вариант 1'), 'А');
    await userEvent.type(screen.getByLabelText('Вопрос 1, вариант 2'), 'Б');
    await userEvent.click(screen.getByTestId('course-save'));
    expect(await screen.findByText('Отметьте ровно один верный вариант')).toBeInTheDocument();
    expect(api.updateCourse).not.toHaveBeenCalled();
  });

  it('публикация недоступна при несохранённых изменениях', async () => {
    api.getCourse.mockResolvedValue(course());
    renderWithAuth('/academy/courses/c-1', auth(ADMIN));
    const publish = await screen.findByTestId('course-publish');
    expect(publish).toBeEnabled();
    await userEvent.type(screen.getByLabelText(/^Название/), '!');
    expect(publish).toBeDisabled();
  });

  it('опубликованный курс только для чтения, правка — через копию', async () => {
    api.getCourse.mockResolvedValue(course({ status: 'PUBLISHED' }));
    api.copyCourse.mockResolvedValue(course({ id: 'c-2' }));
    renderWithAuth('/academy/courses/c-1', auth(ADMIN));
    expect(await screen.findByTestId('course-readonly')).toBeInTheDocument();
    expect(screen.queryByTestId('course-editor')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Создать копию для правки' }));
    await waitFor(() => expect(api.copyCourse).toHaveBeenCalledWith('c-1'));
  });

  it('сетевой курс не редактируется без области «Сеть»', async () => {
    api.getCourse.mockResolvedValue(course());
    renderWithAuth('/academy/courses/c-1', auth(ADMIN, []));
    expect(await screen.findByTestId('course-readonly')).toBeInTheDocument();
    expect(screen.getByText(/редактировать может только головной офис/)).toBeInTheDocument();
  });
});

describe('академия: обучающийся', () => {
  it('без порога результат теста информационный, а не «сдал»', async () => {
    api.myAssignment.mockResolvedValue(detailView());
    api.submitAttempt.mockResolvedValue({
      attempt: {
        id: 'at-1',
        attemptNo: 1,
        submittedAt: '2026-12-17T05:00:00.000Z',
        correctCount: 1,
        totalCount: 1,
        scorePercent: '100.00',
        passed: null,
      },
      assignment: assignmentView(),
    });
    renderWithAuth('/academy/my/a-1', auth(LEARNER));
    expect(
      await screen.findByText('Тест информационный, порог не задан', { selector: 'p' }),
    ).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('radio', { name: 'Две' }));
    await userEvent.click(screen.getByTestId('test-submit'));
    const result = await screen.findByTestId('test-result');
    expect(within(result).getByText('Тест информационный, порог не задан')).toBeInTheDocument();
    expect(within(result).queryByText('Тест сдан')).not.toBeInTheDocument();
    expect(api.submitAttempt).toHaveBeenCalledWith('a-1', [
      { questionId: 'q-1', optionIds: ['o-1'] },
    ]);
  });

  it('нельзя отправить тест без ответов', async () => {
    api.myAssignment.mockResolvedValue(detailView());
    renderWithAuth('/academy/my/a-1', auth(LEARNER));
    await userEvent.click(await screen.findByTestId('test-submit'));
    expect(await screen.findByText(/Выберите ответ хотя бы на один вариант/)).toBeInTheDocument();
    expect(api.submitAttempt).not.toHaveBeenCalled();
  });

  it('сертификат скачивается только у завершённого курса', async () => {
    api.myAssignment.mockResolvedValue(detailView());
    const { unmount } = renderWithAuth('/academy/my/a-1', auth(LEARNER));
    await screen.findByTestId('test-runner');
    expect(screen.queryByRole('button', { name: /Скачать сертификат/ })).not.toBeInTheDocument();
    expect(screen.getByText('Сертификат доступен после завершения курса.')).toBeInTheDocument();
    unmount();

    api.myAssignment.mockResolvedValue(
      detailView({
        status: 'COMPLETED',
        certificateId: 'cert-1',
        completedAt: '2026-12-17T05:00:00.000Z',
      }),
    );
    api.certificatePdf.mockResolvedValue(new Blob(['%PDF'], { type: 'application/pdf' }));
    URL.createObjectURL = vi.fn(() => 'blob:cert');
    URL.revokeObjectURL = vi.fn();
    renderWithAuth('/academy/my/a-1', auth(LEARNER));
    await userEvent.click(await screen.findByRole('button', { name: /Скачать сертификат/ }));
    await waitFor(() => expect(api.certificatePdf).toHaveBeenCalledWith('cert-1'));
  });

  it('материал отмечается изученным через API', async () => {
    api.myAssignment.mockResolvedValue(detailView());
    api.completeItem.mockResolvedValue(detailView());
    renderWithAuth('/academy/my/a-1', auth(LEARNER));
    await userEvent.click(await screen.findByRole('button', { name: /Отметить изученным/ }));
    await waitFor(() => expect(api.completeItem).toHaveBeenCalledWith('a-1', 'i-1'));
  });

  it('«Моё обучение»: пустое состояние', async () => {
    api.myAssignments.mockResolvedValue([]);
    renderWithAuth('/academy', auth(LEARNER));
    expect(await screen.findByText('Вам пока не назначено ни одного курса')).toBeInTheDocument();
  });

  it('«Моё обучение»: список с прогрессом и просрочкой', async () => {
    api.myAssignments.mockResolvedValue([assignmentView({ overdue: true })]);
    renderWithAuth('/academy', auth(LEARNER));
    const card = await screen.findByTestId('my-assignment');
    expect(within(card).getByText('Просрочено')).toBeInTheDocument();
    expect(within(card).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50');
  });
});

describe('академия: руководитель', () => {
  it('таблица назначений показывает просроченные и отмену', async () => {
    api.listAssignments.mockResolvedValue(page([assignmentView({ overdue: true })]));
    renderWithAuth('/academy?tab=assignments', auth(ADMIN));
    expect(await screen.findByRole('button', { name: /Отменить/ })).toBeInTheDocument();
    expect(screen.getByText('Сотрудник Тестов')).toBeInTheDocument();
    expect(screen.getAllByText('Просрочено').length).toBeGreaterThan(1);
  });

  it('назначение по сотрудникам отправляет выбранных', async () => {
    api.listAssignments.mockResolvedValue(page([]));
    api.listCourses.mockResolvedValue(page([{ ...course(), status: 'PUBLISHED' as const }]));
    api.assign.mockResolvedValue({ created: 1, skipped: 0, total: 1 });
    renderWithAuth('/academy?tab=assignments', auth(ADMIN));
    await userEvent.click(await screen.findByTestId('assign-open'));
    const form = await screen.findByTestId('assign-form');
    await userEvent.click(within(form).getByRole('button', { name: 'Назначить' }));
    expect(await within(form).findByText('Выберите курс')).toBeInTheDocument();
    await userEvent.click(within(form).getByRole('combobox', { name: 'Курс' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Основы сервиса' }));
    await userEvent.click(await within(form).findByRole('checkbox', { name: /Сотрудник Тестов/ }));
    await userEvent.click(within(form).getByRole('button', { name: 'Назначить' }));
    await waitFor(() =>
      expect(api.assign).toHaveBeenCalledWith(
        expect.objectContaining({ courseId: 'c-1', targetType: 'EMPLOYEE', employeeIds: ['e-1'] }),
      ),
    );
  });

  it('аттестацию записывает только область «Сеть»', async () => {
    api.listAttestations.mockResolvedValue(page([]));
    const { unmount } = renderWithAuth('/academy?tab=attestations', auth(ATTESTER, []));
    expect(await screen.findByText('Записей об аттестации нет')).toBeInTheDocument();
    expect(screen.queryByTestId('attest-open')).not.toBeInTheDocument();
    unmount();
    renderWithAuth('/academy?tab=attestations', auth(ATTESTER));
    expect(await screen.findByTestId('attest-open')).toBeInTheDocument();
  });

  it('403 при загрузке назначений показывает «нет доступа»', async () => {
    const { ApiError } = await import('@/shared/api/errors');
    api.listAssignments.mockRejectedValue(new ApiError(403, 'FORBIDDEN', 'Недостаточно прав'));
    renderWithAuth('/academy?tab=assignments', auth(ADMIN));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });
});

describe('карточка франчайзи: вкладка «Академия»', () => {
  it('показывает сводку организации (запрос с фильтром по организации)', async () => {
    api.summary.mockResolvedValue({
      generatedAt: '2026-12-17T05:00:00.000Z',
      totals: { assignments: 3, notStarted: 1, inProgress: 1, completed: 1, overdue: 1 },
      rows: [
        {
          organizationId: 'org-1',
          organizationName: 'Изумруд Тест',
          branchId: 'br-1',
          branchName: 'Филиал Центральный',
          assignments: 3,
          notStarted: 1,
          inProgress: 1,
          completed: 1,
          overdue: 1,
        },
      ],
    });
    renderWithAuth(
      '/franchise/org-1?tab=academy',
      auth(['franchise.read', 'academy.read'] as Perms),
    );
    expect(await screen.findByText('Филиал Центральный')).toBeInTheDocument();
    expect(api.summary).toHaveBeenCalledWith({ organizationId: expect.any(String) });
  });
});

describe('схема редактора курса', () => {
  const schema = editorSchema(ru.acad.editor, ru.acad.course);
  const base = { title: 'Курс', description: '', materials: [], test: emptyTest() };

  it('курс без теста сохраняется, несмотря на пустой черновик вопроса', () => {
    expect(schema.safeParse({ ...base, hasTest: false }).success).toBe(true);
  });

  it('при включённом тесте пустой вопрос не проходит проверку', () => {
    const r = schema.safeParse({ ...base, hasTest: true, test: { ...emptyTest(), title: 'Тест' } });
    expect(r.success).toBe(false);
  });
});
