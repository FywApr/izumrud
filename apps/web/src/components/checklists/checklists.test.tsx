import { CHECKLIST_SIGNATURE_NOTICE } from '@izumrud/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/shared/api/errors';
import { profile } from '@/components/franchise/launch/launch-test-helpers';
import { renderWithAuth, testUser } from '@/test/render';
import {
  ID1,
  ID2,
  ID3,
  answer,
  auth,
  draftVersion,
  facts,
  item,
  page,
  run,
  runListItem,
  template,
  type Perms,
} from './checklists-test-helpers';

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const api = {
  listTemplates: vi.fn(),
  getTemplate: vi.fn(),
  getVersion: vi.fn(),
  createTemplate: vi.fn(),
  saveDraft: vi.fn(),
  discardDraft: vi.fn(),
  publish: vi.fn(),
  setArchived: vi.fn(),
  listAssignments: vi.fn(),
  createAssignment: vi.fn(),
  employeeCandidates: vi.fn(),
  revokeAssignment: vi.fn(),
  listRuns: vi.fn(),
  getRun: vi.fn(),
  startRun: vi.fn(),
  setAnswer: vi.fn(),
  complete: vi.fn(),
  cancel: vi.fn(),
  uploadFile: vi.fn(),
  removeFile: vi.fn(),
  downloadFile: vi.fn(),
  createFinding: vi.fn(),
  updateFinding: vi.fn(),
  removeFinding: vi.fn(),
  listFindings: vi.fn(),
  setFindingStatus: vi.fn(),
  auditSummary: vi.fn(),
  listStandards: vi.fn(),
  getStandard: vi.fn(),
  createStandard: vi.fn(),
  addStandardVersion: vi.fn(),
  setStandardArchived: vi.fn(),
};
vi.mock('@/shared/api/checklists-api', () => ({
  checklistsApi: new Proxy(
    {},
    {
      get:
        (_t, k: string) =>
        (...a: unknown[]) =>
          api[k as keyof typeof api](...a),
    },
  ),
  runBase: (k: string) => (k === 'AUDIT' ? '/audits' : '/checklists/runs'),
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
  organizationsApi: {
    accessible: vi
      .fn()
      .mockResolvedValue([{ id: 'org-1', name: 'Изумруд Тест', type: 'FRANCHISE' }]),
  },
}));
vi.mock('@/shared/api/branches-api', () => ({
  branchesApi: {
    list: vi.fn().mockResolvedValue({
      items: [
        {
          id: 'br-1',
          name: 'Филиал Центральный',
          organization: { id: 'org-1', name: 'Изумруд Тест' },
        },
      ],
      meta: { page: 1, pageSize: 100, total: 1, totalPages: 1 },
    }),
  },
}));
vi.mock('@/shared/api/endpoints', () => ({
  healthApi: { ready: vi.fn() },
  auditApi: {},
  accessApi: { roles: vi.fn().mockResolvedValue([]) },
  authApi: {},
}));

const EXEC = ['checklists.read', 'checklists.execute'] as Perms;
const MANAGER = [
  'checklists.read',
  'checklists.execute',
  'checklists.templates.manage',
  'standards.read',
] as Perms;
const AUDITOR = ['audits.read', 'audits.conduct', 'tasks.read'] as unknown as Perms;

const apiError = (
  status: number,
  message: string,
  details?: { field: string; messages: string[] }[],
) =>
  new ApiError(
    status,
    status === 400 ? 'VALIDATION_ERROR' : 'FORBIDDEN',
    message,
    undefined,
    details,
  );

beforeEach(() => {
  for (const fn of [...Object.values(api), ...Object.values(fr)]) fn.mockReset();
  api.listAssignments.mockResolvedValue([]);
  fr.listOrganizations.mockResolvedValue(page([]));
  fr.getOrganization.mockResolvedValue(profile());
  fr.statusHistory.mockResolvedValue([]);
  fr.organizationPackage.mockResolvedValue({ current: null, history: [] });
  fr.listPackages.mockResolvedValue([]);
  fr.featureCatalog.mockResolvedValue([]);
  fr.responsibleCandidates.mockResolvedValue([]);
  URL.createObjectURL = vi.fn(() => 'blob:preview');
  URL.revokeObjectURL = vi.fn();
});

describe('прохождение чек-листа', () => {
  it('всегда показывает пояснение: подпись — не электронная подпись', async () => {
    api.getRun.mockResolvedValue(run());
    renderWithAuth('/checklists/runs/run-1', auth(EXEC));
    const notice = await screen.findByTestId('signature-notice');
    expect(notice).toHaveTextContent(CHECKLIST_SIGNATURE_NOTICE);
    expect(notice).toHaveTextContent('Не является электронной цифровой подписью');
  });

  it('отметка пункта отправляет полный ответ с сохранением прочих полей', async () => {
    api.getRun.mockResolvedValue(
      run({
        sections: [
          {
            id: 's',
            title: 'Раздел',
            items: [
              item(ID1, 'CHECKBOX', {
                title: 'Проверить мат',
                answer: answer({ comment: 'ранее', valueBool: false }),
              }),
            ],
          },
        ],
      }),
    );
    api.setAnswer.mockResolvedValue(run());
    renderWithAuth('/checklists/runs/run-1', auth(EXEC));
    await userEvent.click(await screen.findByRole('checkbox', { name: /Проверить мат/ }));
    await waitFor(() => expect(api.setAnswer).toHaveBeenCalled());
    expect(api.setAnswer).toHaveBeenCalledWith('GENERAL', 'run-1', ID1, {
      valueBool: true,
      valueText: null,
      valueDate: null,
      valueOption: null,
      comment: 'ранее',
      verdict: null,
      signature: null,
    });
  });

  it('подпись-подтверждение отправляет ACKNOWLEDGEMENT', async () => {
    api.getRun.mockResolvedValue(run());
    api.setAnswer.mockResolvedValue(run());
    renderWithAuth('/checklists/runs/run-1', auth(EXEC));
    const sigItem = (await screen.findByText('Подпись ответственного')).closest('li')!;
    await userEvent.click(
      within(sigItem).getByRole('checkbox', { name: /Подпись ответственного/ }),
    );
    await waitFor(() => expect(api.setAnswer).toHaveBeenCalled());
    expect(api.setAnswer.mock.calls[0]?.[3]).toMatchObject({ signature: 'ACKNOWLEDGEMENT' });
  });

  it('ошибки обязательности с сервера показываются по пунктам', async () => {
    api.getRun.mockResolvedValue(run());
    api.complete.mockRejectedValue(
      apiError(400, 'Ошибка валидации входных данных', [
        { field: `items.${ID1}`, messages: ['Обязательный пункт не заполнен: Пункт 1'] },
        { field: `items.${ID2}`, messages: ['Обязательный пункт не заполнен: Пункт 2'] },
      ]),
    );
    renderWithAuth('/checklists/runs/run-1', auth(EXEC));
    await userEvent.click(await screen.findByTestId('run-complete'));
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Завершить' }),
    );
    const summary = await screen.findByTestId('complete-errors');
    expect(summary).toHaveTextContent('Нельзя завершить');
    const first = (await screen.findByText('Проверить мат', { selector: 'h3' })).closest('li')!;
    expect(within(first).getByText('Обязательный пункт не заполнен: Пункт 1')).toBeInTheDocument();
    const second = screen.getByText('Подпись ответственного', { selector: 'h3' }).closest('li')!;
    expect(within(second).getByText('Обязательный пункт не заполнен: Пункт 2')).toBeInTheDocument();
  });

  it('завершённое прохождение — только чтение', async () => {
    api.getRun.mockResolvedValue(
      run({
        status: 'COMPLETED',
        canEdit: false,
        canCancel: false,
        completedAt: '2026-12-17T09:00:00.000Z',
        sections: [
          {
            id: 's',
            title: 'Раздел',
            items: [
              item(ID1, 'CHECKBOX', {
                title: 'Проверить мат',
                answer: answer({ valueBool: true }),
              }),
            ],
          },
        ],
      }),
    );
    renderWithAuth('/checklists/runs/run-1', auth(EXEC));
    expect(await screen.findByText(/ответы доступны только для чтения/)).toBeInTheDocument();
    expect(screen.queryByTestId('run-complete')).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.getByText('Выполнено')).toBeInTheDocument();
  });

  it('фото: загрузка с видом PHOTO и превью через авторизованный blob', async () => {
    api.getRun.mockResolvedValue(
      run({
        files: [
          {
            id: 'f-1',
            kind: 'PHOTO',
            itemId: ID3,
            findingId: null,
            originalName: 'zal.png',
            contentType: 'image/png',
            sizeBytes: 2048,
            createdAt: '2026-12-17T08:00:00.000Z',
          },
        ],
      }),
    );
    api.downloadFile.mockResolvedValue(new Blob(['x'], { type: 'image/png' }));
    api.uploadFile.mockResolvedValue({});
    renderWithAuth('/checklists/runs/run-1', auth(EXEC));
    expect(await screen.findByRole('img', { name: 'zal.png' })).toHaveAttribute(
      'src',
      'blob:preview',
    );
    expect(api.downloadFile).toHaveBeenCalledWith('GENERAL', 'run-1', 'f-1');
    const file = new File(['abc'], 'new.png', { type: 'image/png' });
    await userEvent.upload(screen.getByTestId(`photo-input-${ID3}`), file);
    await waitFor(() => expect(api.uploadFile).toHaveBeenCalled());
    expect(api.uploadFile).toHaveBeenCalledWith('GENERAL', 'run-1', {
      file,
      kind: 'PHOTO',
      itemId: ID3,
    });
  });

  it('не изображение отклоняется на клиенте и не отправляется', async () => {
    api.getRun.mockResolvedValue(run());
    renderWithAuth('/checklists/runs/run-1', auth(EXEC));
    const input = await screen.findByTestId(`photo-input-${ID3}`);
    await userEvent.upload(input, new File(['x'], 'a.txt', { type: 'text/plain' }), {
      applyAccept: false,
    });
    expect(await screen.findByText('Можно приложить только изображение')).toBeInTheDocument();
    expect(api.uploadFile).not.toHaveBeenCalled();
  });

  it('отмена требует причину', async () => {
    api.getRun.mockResolvedValue(run());
    api.cancel.mockResolvedValue(run({ status: 'CANCELLED', canEdit: false, canCancel: false }));
    renderWithAuth('/checklists/runs/run-1', auth(EXEC));
    await userEvent.click(await screen.findByTestId('run-cancel'));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Отменить прохождение' }));
    expect(await within(dialog).findByText('Укажите причину')).toBeInTheDocument();
    expect(api.cancel).not.toHaveBeenCalled();
    await userEvent.type(
      within(dialog).getByRole('textbox', { name: /Причина отмены/ }),
      'Зал закрыт',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Отменить прохождение' }));
    await waitFor(() => expect(api.cancel).toHaveBeenCalledWith('GENERAL', 'run-1', 'Зал закрыт'));
  });

  it('ошибка загрузки с повтором', async () => {
    api.getRun.mockRejectedValueOnce(new Error('boom')).mockResolvedValue(run());
    renderWithAuth('/checklists/runs/run-1', auth(EXEC));
    await userEvent.click(await screen.findByRole('button', { name: /Повторить/ }));
    expect(await screen.findByTestId('signature-notice')).toBeInTheDocument();
  });
});

describe('аудит', () => {
  const auditRun = (over = {}) =>
    run({
      purpose: 'AUDIT',
      template: {
        id: 'tpl-a',
        title: 'Аудит филиала',
        version: 1,
        standard: null,
        standardVersion: null,
      },
      sections: [
        {
          id: 's',
          title: 'Санитария',
          items: [item(ID1, 'CHECKBOX', { title: 'Чистота зала', required: true })],
        },
      ],
      ...over,
    });

  it('результат «не соответствует» требует замечание: серьёзность обязательна', async () => {
    api.getRun.mockResolvedValue(
      auditRun({
        sections: [
          {
            id: 's',
            title: 'Санитария',
            items: [
              item(ID1, 'CHECKBOX', {
                title: 'Чистота зала',
                required: true,
                answer: answer({ verdict: 'FAIL' }),
              }),
            ],
          },
        ],
        facts: facts({ failed: 1 }),
      }),
    );
    api.createFinding.mockResolvedValue({ id: 'f-1' });
    renderWithAuth('/checklists/audits/run-1', auth(AUDITOR));
    expect(await screen.findByTestId('finding-required')).toBeInTheDocument();
    const itemCard = screen.getByTestId('run-item');
    await userEvent.click(within(itemCard).getByRole('button', { name: 'Добавить замечание' }));
    await userEvent.type(
      screen.getByRole('textbox', { name: /Описание нарушения/ }),
      'Грязный пол',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Добавить' }));
    expect(await screen.findByText('Выберите серьёзность')).toBeInTheDocument();
    expect(api.createFinding).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('combobox', { name: /Серьёзность/ }));
    await userEvent.click(await screen.findByRole('option', { name: 'Критическое' }));
    await userEvent.click(screen.getByRole('button', { name: 'Добавить' }));
    await waitFor(() =>
      expect(api.createFinding).toHaveBeenCalledWith('run-1', {
        severity: 'CRITICAL',
        description: 'Грязный пол',
        itemId: ID1,
      }),
    );
  });

  it('выбор результата сохраняет verdict', async () => {
    api.getRun.mockResolvedValue(auditRun());
    api.setAnswer.mockResolvedValue(auditRun());
    renderWithAuth('/checklists/audits/run-1', auth(AUDITOR));
    await userEvent.click(await screen.findByRole('radio', { name: 'Соответствует' }));
    await waitFor(() => expect(api.setAnswer).toHaveBeenCalled());
    expect(api.setAnswer.mock.calls[0]).toEqual([
      'AUDIT',
      'run-1',
      ID1,
      expect.objectContaining({ verdict: 'PASS' }),
    ]);
  });

  it('завершённый аудит: факты без рейтинга, ссылка на задачу, критические открытые', async () => {
    api.getRun.mockResolvedValue(
      auditRun({
        status: 'COMPLETED',
        canEdit: false,
        canCancel: false,
        sections: [
          {
            id: 's',
            title: 'Санитария',
            items: [
              item(ID1, 'CHECKBOX', { title: 'Чистота зала', answer: answer({ verdict: 'FAIL' }) }),
            ],
          },
        ],
        findings: [
          {
            id: 'fd-1',
            itemId: ID1,
            severity: 'CRITICAL',
            severityLabel: 'Критическое',
            description: 'Грязный пол',
            status: 'OPEN',
            resolvedAt: null,
            resolutionComment: null,
            task: { id: 'task-77', number: 'Z-000077', status: 'OPEN' },
            createdAt: '2026-12-17T08:00:00.000Z',
          },
        ],
        facts: facts({
          failed: 1,
          findingsTotal: 1,
          findingsBySeverity: { MINOR: 0, MAJOR: 0, CRITICAL: 1 },
          openFindings: 1,
          openCriticalFindings: 1,
          rating: { value: null, status: 'METHODOLOGY_PENDING', reason: 'x' },
        }),
      }),
    );
    renderWithAuth('/checklists/audits/run-1', auth(AUDITOR));
    expect(await screen.findByTestId('rating-note')).toHaveTextContent(
      'Рейтинг пока не рассчитывается: методика ещё не утверждена',
    );
    expect(screen.getByTestId('critical-open')).toHaveTextContent(
      'Открытые критические нарушения: 1',
    );
    const links = screen.getAllByRole('link', { name: 'Z-000077' });
    expect(links.length).toBeGreaterThan(0);
    for (const l of links) expect(l).toHaveAttribute('href', '/tasks/task-77');
    expect(screen.getByTestId('run-facts').textContent).not.toMatch(/%/);
    expect(screen.queryByTestId('finding-status-change')).not.toBeInTheDocument();
  });

  it('смена статуса нарушения — только с audits.manage', async () => {
    const completed = auditRun({
      status: 'COMPLETED',
      canEdit: false,
      canCancel: false,
      findings: [
        {
          id: 'fd-1',
          itemId: null,
          severity: 'MAJOR',
          severityLabel: 'Существенное',
          description: 'Нет журнала',
          status: 'OPEN',
          resolvedAt: null,
          resolutionComment: null,
          task: null,
          createdAt: '2026-12-17T08:00:00.000Z',
        },
      ],
    });
    api.getRun.mockResolvedValue(completed);
    api.setFindingStatus.mockResolvedValue({ id: 'fd-1', status: 'FIXED' });
    renderWithAuth('/checklists/audits/run-1', auth([...AUDITOR, 'audits.manage'] as Perms));
    await userEvent.click(await screen.findByTestId('finding-status-change'));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('combobox'));
    await userEvent.click(await screen.findByRole('option', { name: 'Исправлено' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }));
    await waitFor(() =>
      expect(api.setFindingStatus).toHaveBeenCalledWith('fd-1', 'FIXED', undefined),
    );
  });
});

describe('списки и разделы', () => {
  it('страница без прав — «Недостаточно прав»', async () => {
    renderWithAuth('/checklists', auth([] as Perms));
    expect(await screen.findByText('Недостаточно прав')).toBeInTheDocument();
  });

  it('«Мои / Все»: фильтр исполнителя и статус', async () => {
    api.listRuns.mockResolvedValue(page([runListItem()]));
    renderWithAuth('/checklists?tab=runs', auth(EXEC));
    expect(await screen.findByRole('link', { name: 'Открытие зала' })).toHaveAttribute(
      'href',
      '/checklists/runs/run-1',
    );
    expect(api.listRuns.mock.calls.at(-1)?.[1]).toMatchObject({ page: 1 });
    expect(api.listRuns.mock.calls.at(-1)?.[1]).not.toHaveProperty('executorId');
    await userEvent.click(screen.getByTestId('scope-mine'));
    await waitFor(() =>
      expect(api.listRuns.mock.calls.at(-1)?.[1]).toMatchObject({ executorId: testUser.id }),
    );
  });

  it('пустой список прохождений и кнопка начала по праву', async () => {
    api.listRuns.mockResolvedValue(page([]));
    renderWithAuth('/checklists?tab=runs', auth(EXEC));
    expect(await screen.findByText('Прохождений нет')).toBeInTheDocument();
    expect(screen.getByTestId('run-start')).toBeInTheDocument();
  });

  it('без права исполнения кнопки начала нет, показаны только свои', async () => {
    api.listRuns.mockResolvedValue(page([]));
    renderWithAuth('/checklists?tab=runs', auth(['checklists.read'] as Perms));
    await screen.findByText('Прохождений нет');
    expect(screen.queryByTestId('run-start')).not.toBeInTheDocument();
  });

  it('запуск: сообщение сервера «не назначен» показывается в диалоге', async () => {
    api.listRuns.mockResolvedValue(page([]));
    api.listTemplates.mockResolvedValue(
      page([
        {
          id: 'tpl-1',
          organizationId: null,
          purpose: 'GENERAL',
          title: 'Открытие зала',
          standard: null,
          archived: false,
          publishedVersion: 1,
          hasDraft: false,
          activeAssignments: 1,
          canManage: false,
        },
      ]),
    );
    api.startRun.mockRejectedValue(apiError(403, 'Шаблон не назначен исполнителю в этом филиале'));
    renderWithAuth('/checklists?tab=runs', auth(EXEC));
    await userEvent.click(await screen.findByTestId('run-start'));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Шаблон' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Открытие зала' }));
    await userEvent.click(await within(dialog).findByRole('combobox', { name: 'Филиал' }));
    await userEvent.click(await screen.findByRole('option', { name: /Филиал Центральный/ }));
    await userEvent.click(within(dialog).getByTestId('start-submit'));
    expect(await within(dialog).findByTestId('start-error')).toHaveTextContent(
      'Шаблон не назначен исполнителю в этом филиале',
    );
  });

  it('реестр шаблонов: черновик, архив-фильтр и создание по праву', async () => {
    api.listTemplates.mockResolvedValue(
      page([
        {
          id: 'tpl-1',
          organizationId: null,
          purpose: 'GENERAL',
          title: 'Открытие зала',
          standard: null,
          archived: false,
          publishedVersion: 1,
          hasDraft: true,
          activeAssignments: 2,
          canManage: true,
        },
      ]),
    );
    renderWithAuth('/checklists?tab=templates', auth(MANAGER));
    const link = await screen.findByRole('link', { name: 'Открытие зала' });
    expect(link).toHaveAttribute('href', '/checklists/templates/tpl-1');
    expect(within(link.closest('tr')!).getByText('Черновик')).toBeInTheDocument();
    expect(screen.getByTestId('template-create')).toBeInTheDocument();
  });

  it('читатель шаблонов не видит создание', async () => {
    api.listTemplates.mockResolvedValue(page([]));
    renderWithAuth('/checklists?tab=templates', auth(['checklists.read'] as Perms));
    await screen.findByText('Шаблонов пока нет');
    expect(screen.queryByTestId('template-create')).not.toBeInTheDocument();
  });
});

describe('конструктор шаблона', () => {
  it('опубликованная версия — только чтение; «Редактировать» создаёт новую версию из опубликованной', async () => {
    api.getTemplate.mockResolvedValue(template());
    api.saveDraft.mockResolvedValue(template({ draft: draftVersion() }));
    renderWithAuth('/checklists/templates/tpl-1', auth(MANAGER));
    expect(await screen.findByTestId('published-note')).toBeInTheDocument();
    expect(screen.queryByTestId('template-editor')).not.toBeInTheDocument();
    await userEvent.click(screen.getByTestId('template-edit'));
    await waitFor(() => expect(api.saveDraft).toHaveBeenCalled());
    const [id, body] = api.saveDraft.mock.calls[0]!;
    expect(id).toBe('tpl-1');
    expect(body.sections[0].items[0]).toMatchObject({ weight: '2.50', required: true });
    expect(body.sections[0].items[1]).toMatchObject({ options: ['Да', 'Нет'] });
    expect(await screen.findByTestId('template-editor')).toBeInTheDocument();
  });

  it('без права управления нет кнопок редактирования, архива и добавления назначений', async () => {
    api.getTemplate.mockResolvedValue(template({ canManage: false }));
    renderWithAuth('/checklists/templates/tpl-1', auth(EXEC));
    await screen.findByTestId('published-note');
    expect(screen.queryByTestId('template-edit')).not.toBeInTheDocument();
    expect(screen.queryByTestId('template-archive')).not.toBeInTheDocument();
    expect(screen.queryByTestId('assignment-add')).not.toBeInTheDocument();
    expect(screen.getByTestId('template-start')).toBeInTheDocument();
  });

  it('назначение сотруднику: поиск кандидатов на сервере и отправка userId', async () => {
    api.getTemplate.mockResolvedValue(template());
    api.employeeCandidates.mockImplementation(async (query: { q?: string }) =>
      query.q
        ? [{ userId: 'u-2', name: 'Петров Тест', position: 'Тренер' }]
        : [{ userId: 'u-1', name: 'Иванов Тест', position: null }],
    );
    api.createAssignment.mockResolvedValue({});
    renderWithAuth('/checklists/templates/tpl-1', auth(MANAGER));
    await userEvent.click(await screen.findByTestId('assignment-add'));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Кому назначить' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Сотруднику' }));
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Организация' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Изумруд Тест' }));
    await waitFor(() =>
      expect(api.employeeCandidates).toHaveBeenCalledWith({
        organizationId: 'org-1',
        q: undefined,
      }),
    );
    await userEvent.type(within(dialog).getByRole('searchbox'), 'Петр');
    await waitFor(() =>
      expect(api.employeeCandidates).toHaveBeenCalledWith({ organizationId: 'org-1', q: 'Петр' }),
    );
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Сотрудник' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Петров Тест · Тренер' }));
    await userEvent.click(screen.getByTestId('assignment-submit'));
    await waitFor(() =>
      expect(api.createAssignment).toHaveBeenCalledWith('tpl-1', {
        targetType: 'EMPLOYEE',
        organizationId: 'org-1',
        userId: 'u-2',
      }),
    );
  });

  it('порядок пунктов меняется кнопками «выше/ниже» и уходит в сохранение', async () => {
    api.getTemplate.mockResolvedValue(template({ draft: draftVersion() }));
    api.saveDraft.mockResolvedValue(template({ draft: draftVersion() }));
    renderWithAuth('/checklists/templates/tpl-1', auth(MANAGER));
    const down = await screen.findByRole('button', { name: 'Переместить пункт ниже 1.1' });
    expect(screen.getByRole('button', { name: 'Переместить пункт выше 1.1' })).toBeDisabled();
    down.focus();
    await userEvent.keyboard('{Enter}');
    await userEvent.click(screen.getByTestId('editor-save'));
    await waitFor(() => expect(api.saveDraft).toHaveBeenCalled());
    const body = api.saveDraft.mock.calls[0]![1];
    expect(body.sections[0].items.map((i: { title: string }) => i.title)).toEqual([
      'Второй пункт',
      'Первый пункт',
    ]);
  });

  it('валидация: пустое название пункта и варианты выбора', async () => {
    api.getTemplate.mockResolvedValue(template({ draft: draftVersion() }));
    renderWithAuth('/checklists/templates/tpl-1', auth(MANAGER));
    await userEvent.click(await screen.findByRole('button', { name: 'Добавить пункт' }));
    await userEvent.clear(screen.getByRole('textbox', { name: /Варианты ответа 1\.2/ }));
    await userEvent.type(screen.getByRole('textbox', { name: /Варианты ответа 1\.2/ }), 'Один');
    await userEvent.click(screen.getByTestId('editor-publish'));
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Опубликовать' }),
    );
    expect(await screen.findByText('Введите название пункта')).toBeInTheDocument();
    expect(screen.getByText('Нужно минимум два варианта')).toBeInTheDocument();
    expect(api.publish).not.toHaveBeenCalled();
    expect(api.saveDraft).not.toHaveBeenCalled();
  });

  it('публикация сохраняет правки и публикует', async () => {
    api.getTemplate.mockResolvedValue(template({ draft: draftVersion() }));
    api.publish.mockResolvedValue(template());
    renderWithAuth('/checklists/templates/tpl-1', auth(MANAGER));
    await screen.findByTestId('template-editor');
    await userEvent.click(screen.getByTestId('editor-publish'));
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Опубликовать' }),
    );
    await waitFor(() => expect(api.publish).toHaveBeenCalledWith('tpl-1'));
    expect(api.saveDraft).not.toHaveBeenCalled();
  });

  it('назначения: список и отзыв', async () => {
    api.getTemplate.mockResolvedValue(template());
    api.listAssignments.mockResolvedValue([
      {
        id: 'as-1',
        targetType: 'BRANCH',
        organizationId: 'org-1',
        branchId: 'br-1',
        branchName: 'Филиал Центральный',
        role: null,
        user: null,
        createdAt: '2026-12-01T00:00:00.000Z',
      },
    ]);
    api.revokeAssignment.mockResolvedValue(undefined);
    renderWithAuth('/checklists/templates/tpl-1', auth(MANAGER));
    expect(await screen.findByText('Филиал: Филиал Центральный')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Снять: Филиал/ }));
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Снять' }),
    );
    await waitFor(() => expect(api.revokeAssignment).toHaveBeenCalledWith('tpl-1', 'as-1'));
  });
});

describe('стандарты', () => {
  const standard = {
    id: 'st-1',
    code: 'STD-1',
    title: 'Безопасность зала',
    description: null,
    archived: false,
    currentVersion: {
      id: 'sv-1',
      version: 2,
      body: 'Текст стандарта',
      changeNote: null,
      effectiveFrom: '2026-12-01',
      publishedAt: '2026-12-01T00:00:00.000Z',
    },
    versionsCount: 2,
  };

  it('франчайзи видит реестр только для чтения', async () => {
    api.listStandards.mockResolvedValue(page([standard]));
    renderWithAuth('/checklists?tab=standards', auth(['standards.read'] as Perms, [] as Perms));
    expect(await screen.findByText('Безопасность зала')).toBeInTheDocument();
    expect(screen.getByTestId('standards-readonly')).toBeInTheDocument();
    expect(screen.queryByTestId('standard-create')).not.toBeInTheDocument();
  });

  it('ГО создаёт новую версию, не затирая прежние', async () => {
    api.listStandards.mockResolvedValue(page([standard]));
    api.getStandard.mockResolvedValue({
      ...standard,
      versions: [
        standard.currentVersion,
        { ...standard.currentVersion, id: 'sv-0', version: 1, body: 'Старый текст' },
      ],
    });
    api.addStandardVersion.mockResolvedValue({});
    renderWithAuth(
      '/checklists?tab=standards',
      auth(['standards.read', 'standards.manage'] as Perms),
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Безопасность зала' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Текст стандарта')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'v1' }));
    expect(within(dialog).getByText('Старый текст')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByTestId('standard-add-version'));
    await userEvent.type(
      within(dialog).getByRole('textbox', { name: /Текст новой версии/ }),
      'Новая редакция',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Опубликовать версию' }));
    await waitFor(() =>
      expect(api.addStandardVersion).toHaveBeenCalledWith('st-1', { body: 'Новая редакция' }),
    );
  });
});

describe('нарушения', () => {
  const row = {
    id: 'fd-1',
    auditId: 'run-9',
    organizationId: 'org-1',
    organizationName: 'Изумруд Тест',
    branchId: 'br-1',
    branchName: 'Филиал Центральный',
    severity: 'CRITICAL' as const,
    severityLabel: 'Критическое',
    status: 'OPEN' as const,
    description: 'Нет огнетушителя',
    auditDate: '2026-12-10',
    task: { id: 'task-5', number: 'Z-000005', status: 'OPEN' },
    createdAt: '2026-12-10T08:00:00.000Z',
  };

  it('фильтры серьёзности/статуса из адреса и ссылка на задачу; смена статуса только с audits.manage', async () => {
    api.listFindings.mockResolvedValue(page([row]));
    renderWithAuth(
      '/checklists?tab=findings&severity=CRITICAL&fstatus=OPEN',
      auth(['audits.read'] as Perms),
    );
    expect(await screen.findByText('Нет огнетушителя')).toBeInTheDocument();
    expect(api.listFindings.mock.calls.at(-1)?.[0]).toMatchObject({
      severity: 'CRITICAL',
      status: 'OPEN',
    });
    expect(screen.getByRole('link', { name: 'Z-000005' })).toHaveAttribute('href', '/tasks/task-5');
    expect(screen.queryByRole('button', { name: /Изменить статус/ })).not.toBeInTheDocument();
  });

  it('аудитор с audits.manage меняет статус', async () => {
    api.listFindings.mockResolvedValue(page([row]));
    api.setFindingStatus.mockResolvedValue({ id: 'fd-1', status: 'ACCEPTED' });
    renderWithAuth('/checklists?tab=findings', auth(['audits.read', 'audits.manage'] as Perms));
    await userEvent.click(await screen.findByRole('button', { name: /Изменить статус/ }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('combobox'));
    await userEvent.click(await screen.findByRole('option', { name: 'Принято' }));
    await userEvent.type(within(dialog).getByRole('textbox'), 'Согласовано');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }));
    await waitFor(() =>
      expect(api.setFindingStatus).toHaveBeenCalledWith('fd-1', 'ACCEPTED', 'Согласовано'),
    );
  });

  it('вкладка «Аудиты»: баннер открытых критических и рейтинг без чисел', async () => {
    api.auditSummary.mockResolvedValue({
      totals: {
        auditsCompleted: 4,
        auditsInProgress: 1,
        auditsCancelled: 0,
        findingsTotal: 5,
        findingsBySeverity: { MINOR: 1, MAJOR: 2, CRITICAL: 2 },
        openFindings: 3,
        openCriticalFindings: 2,
      },
      byOrganization: [
        {
          organizationId: 'org-1',
          organizationName: 'Изумруд Тест',
          auditsCompleted: 4,
          auditsInProgress: 1,
          auditsCancelled: 0,
          findingsTotal: 5,
          findingsBySeverity: { MINOR: 1, MAJOR: 2, CRITICAL: 2 },
          openFindings: 3,
          openCriticalFindings: 2,
          lastAuditOn: '2026-12-10',
          branchesAudited: 1,
        },
      ],
      byBranch: [],
      rating: { value: null, status: 'METHODOLOGY_PENDING', reason: 'x' },
    });
    api.listRuns.mockResolvedValue(page([]));
    renderWithAuth('/checklists?tab=audits', auth(['audits.read', 'audits.conduct'] as Perms));
    const banner = await screen.findByTestId('critical-banner');
    expect(banner).toHaveTextContent('Открытые критические нарушения: 2');
    expect(screen.getByRole('link', { name: 'Изумруд Тест' })).toHaveAttribute(
      'href',
      '/franchise/org-1?tab=audits',
    );
    expect(screen.getByTestId('rating-note')).toHaveTextContent(
      'Рейтинг пока не рассчитывается: методика ещё не утверждена',
    );
  });
});

describe('карточка франчайзи', () => {
  it('вкладки «Стандарты» и «Аудиты» по правам; данные аудитов фильтруются по организации', async () => {
    api.listStandards.mockResolvedValue(page([]));
    api.auditSummary.mockResolvedValue({
      totals: {
        auditsCompleted: 0,
        auditsInProgress: 0,
        auditsCancelled: 0,
        findingsTotal: 0,
        findingsBySeverity: { MINOR: 0, MAJOR: 0, CRITICAL: 0 },
        openFindings: 0,
        openCriticalFindings: 0,
      },
      byOrganization: [],
      byBranch: [],
      rating: { value: null, status: 'NOT_DEFINED', reason: 'x' },
    });
    api.listRuns.mockResolvedValue(page([]));
    api.listFindings.mockResolvedValue(page([]));
    renderWithAuth(
      '/franchise/org-1?tab=audits',
      auth(['franchise.read', 'audits.read', 'standards.read'] as Perms),
    );
    expect(await screen.findByRole('tab', { name: 'Стандарты' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Аудиты' })).toBeInTheDocument();
    await waitFor(() => expect(api.auditSummary).toHaveBeenCalledWith({ organizationId: 'org-1' }));
    await waitFor(() =>
      expect(api.listRuns.mock.calls.at(-1)).toEqual([
        'AUDIT',
        expect.objectContaining({ organizationId: 'org-1' }),
      ]),
    );
    await waitFor(() =>
      expect(api.listFindings.mock.calls.at(-1)?.[0]).toMatchObject({ organizationId: 'org-1' }),
    );
  });

  it('без прав вкладок нет', async () => {
    renderWithAuth('/franchise/org-1', auth(['franchise.read'] as Perms));
    await screen.findByRole('tab', { name: 'Обзор' });
    expect(screen.queryByRole('tab', { name: 'Стандарты' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Аудиты' })).not.toBeInTheDocument();
  });
});
