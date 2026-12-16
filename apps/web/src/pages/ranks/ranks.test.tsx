import { PERMISSIONS } from '@izumrud/shared';
import type {
  RankApplicationActions,
  RankApplicationDetail,
  RankChildOption,
  RankItemView,
} from '@izumrud/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/shared/api/errors';
import { ru } from '@/shared/i18n';
import { renderWithAuth, testUser } from '@/test/render';
import { decisionSchema } from './rank-logic';

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const searchMock = vi.fn();
const getMock = vi.fn();
const listMock = vi.fn();
const createMock = vi.fn();
const updateMock = vi.fn();
const submitMock = vi.fn();
const generateMock = vi.fn();
const decideMock = vi.fn();

vi.mock('@/shared/api/ranks-api', () => ({
  ranksApi: {
    list: (...a: unknown[]) => listMock(...a),
    get: (...a: unknown[]) => getMock(...a),
    searchChildren: (...a: unknown[]) => searchMock(...a),
    create: (...a: unknown[]) => createMock(...a),
    update: (...a: unknown[]) => updateMock(...a),
    submit: (...a: unknown[]) => submitMock(...a),
    generate: (...a: unknown[]) => generateMock(...a),
    decide: (...a: unknown[]) => decideMock(...a),
    preview: vi.fn(),
    saveFields: vi.fn(),
  },
}));
vi.mock('@/shared/api/children-api', () => ({
  accessBranchesApi: {
    list: vi
      .fn()
      .mockResolvedValue([
        { id: 'b1', name: 'Тестовый филиал', organization: { id: 'o1', name: 'Орг', type: 'OWN' } },
      ]),
  },
}));
vi.mock('@/shared/api/endpoints', () => ({
  healthApi: { ready: vi.fn() },
  auditApi: {},
  accessApi: { roles: vi.fn().mockResolvedValue([]) },
  authApi: {},
}));

const m = ru.ranks;
const childA: RankChildOption = {
  id: 'c1',
  code: 'C-001',
  fullName: 'Тестова Анна',
  birthDate: '2015-03-04',
  branchNames: ['Тестовый филиал'],
  inOwnGroup: true,
};
const childB: RankChildOption = { ...childA, id: 'c2', code: 'C-002', fullName: 'Пример Мария' };

const noActions: RankApplicationActions = {
  edit: false,
  submit: false,
  startReview: false,
  returnToDraft: false,
  editOverrides: false,
  generateDocuments: false,
  file: false,
  decide: false,
};

function item(over: Partial<RankItemView> = {}): RankItemView {
  return {
    id: 'i1',
    childId: 'c1',
    childCode: 'C-001',
    childFullName: 'Тестова Анна',
    birthDate: '2015-03-04',
    competitionName: 'Тестовый турнир',
    competitionDate: null,
    result: '1 место',
    requestedRank: 'II юношеский',
    notes: null,
    overrides: {},
    applicationDocument: null,
    petitionDocument: null,
    outcome: 'PENDING',
    assignedRank: null,
    decidedOn: null,
    decidedAt: null,
    decisionComment: null,
    ...over,
  };
}

function app(
  over: Partial<RankApplicationDetail> = {},
  actions: Partial<RankApplicationActions> = {},
): RankApplicationDetail {
  return {
    id: 'a1',
    organizationId: 'o1',
    branchId: 'b1',
    branchName: 'Тестовый филиал',
    coach: { id: 'k1', fullName: 'Тренер Тестовый' },
    status: 'DRAFT',
    statusLabel: 'Черновик',
    note: null,
    overrides: {},
    itemCount: 1,
    decidedCount: 0,
    submittedAt: null,
    reviewStartedAt: null,
    filedAt: null,
    closedAt: null,
    returnCount: 0,
    createdAt: '2026-12-01T05:00:00.000Z',
    updatedAt: '2026-12-01T05:00:00.000Z',
    actions: { ...noActions, ...actions },
    items: [item()],
    events: [],
    ...over,
  };
}

const coach = {
  ...testUser,
  permissions: [PERMISSIONS.RANKS_APPLICATIONS_CREATE],
};
const manager = {
  ...testUser,
  permissions: [PERMISSIONS.RANKS_APPLICATIONS_PROCESS, PERMISSIONS.TEMPLATES_MANAGE],
};

beforeEach(() => {
  vi.clearAllMocks();
  searchMock.mockResolvedValue([childA, childB]);
});

describe('создание заявки', () => {
  it('считает выбранных детей, убирает одного и очищает список', async () => {
    const user = userEvent.setup();
    renderWithAuth('/ranks/new', { status: 'authenticated', user: coach });
    await screen.findByText(childA.fullName);
    expect(screen.getByText(m.form.selectedCount(0))).toBeInTheDocument();
    expect(searchMock).toHaveBeenCalledWith(expect.objectContaining({ scope: 'own' }));

    await user.click(screen.getByRole('button', { name: `${m.form.add}: ${childA.fullName}` }));
    await user.click(screen.getByRole('button', { name: `${m.form.add}: ${childB.fullName}` }));
    expect(screen.getByText(m.form.selectedCount(2))).toBeInTheDocument();
    expect(screen.getAllByTestId('rank-birth-date')[0]).toHaveTextContent('04.03.2015');

    await user.click(screen.getByRole('button', { name: m.form.remove(childA.fullName) }));
    expect(screen.getByText(m.form.selectedCount(1))).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: m.form.clear }));
    expect(screen.getByText(m.form.selectedCount(0))).toBeInTheDocument();
  });

  it('учётная запись без тренера: сообщение сервера и заблокированные кнопки', async () => {
    searchMock.mockRejectedValue(
      new ApiError(403, 'FORBIDDEN', 'Учётная запись не связана с тренером'),
    );
    renderWithAuth('/ranks/new', { status: 'authenticated', user: coach });
    expect(
      (await screen.findAllByText(/Учётная запись не связана с тренером/)).length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText('Проверьте подключение и повторите попытку.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Отправить на разряды' })).toBeDisabled();
  });

  it('переключатель «Показать всех детей» запрашивает scope=all', async () => {
    const user = userEvent.setup();
    renderWithAuth('/ranks/new', { status: 'authenticated', user: coach });
    await screen.findByText(childA.fullName);
    await user.click(screen.getByRole('checkbox', { name: m.form.scopeAll }));
    await waitFor(() =>
      expect(searchMock).toHaveBeenCalledWith(expect.objectContaining({ scope: 'all' })),
    );
  });

  it('не открывает подтверждение, пока не заполнены обязательные поля', async () => {
    const user = userEvent.setup();
    renderWithAuth('/ranks/new', { status: 'authenticated', user: coach });
    await screen.findByText(childA.fullName);
    await user.click(screen.getByRole('button', { name: `${m.form.add}: ${childA.fullName}` }));
    await user.click(screen.getByRole('button', { name: m.form.submit }));
    expect(screen.queryByText(m.submitDialog.warning)).not.toBeInTheDocument();
    expect(screen.getAllByText(m.form.needFields).length).toBeGreaterThan(0);
    expect(submitMock).not.toHaveBeenCalled();
  });
});

describe('отправка', () => {
  it('показывает точный текст предупреждения и отправляет только после подтверждения', async () => {
    const user = userEvent.setup();
    const draft = app({}, { edit: true, submit: true });
    getMock.mockResolvedValue(draft);
    updateMock.mockResolvedValue(draft);
    submitMock.mockResolvedValue(app({ status: 'SUBMITTED' }));
    renderWithAuth('/ranks/a1', { status: 'authenticated', user: coach });
    await screen.findByText(m.form.selectedCount(1));
    await user.click(screen.getByRole('button', { name: m.form.submit }));

    const dialog = await screen.findByRole('alertdialog');
    expect(
      within(dialog).getByText(
        'Проверьте корректность результатов перед отправкой. После отправки изменения будут возможны только по запросу администратора.',
      ),
    ).toBeInTheDocument();
    expect(submitMock).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Отправить на разряды' }));
    await waitFor(() => expect(submitMock).toHaveBeenCalledWith('a1'));
    expect(updateMock).toHaveBeenCalled();
  });

  it('после отправки автор видит заявку только для чтения', async () => {
    getMock.mockResolvedValue(app({ status: 'SUBMITTED' }));
    renderWithAuth('/ranks/a1', { status: 'authenticated', user: coach });
    await screen.findByText(m.form.readOnlyHint);
    expect(screen.queryByRole('button', { name: m.form.submit })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: m.form.saveDraft })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(new RegExp(m.form.competition))).not.toBeInTheDocument();
  });
});

describe('обработка менеджером', () => {
  const inReview = () =>
    app(
      { status: 'IN_REVIEW' },
      { generateDocuments: true, editOverrides: true, returnToDraft: true },
    );

  it('409 «Шаблон не загружен» показывает ссылку на настройки шаблонов', async () => {
    const user = userEvent.setup();
    getMock.mockResolvedValue(inReview());
    generateMock.mockRejectedValue(
      new ApiError(
        409,
        'TEMPLATE_NOT_UPLOADED',
        'Шаблон не загружен: «Заявление на разряд». Загрузите шаблон.',
      ),
    );
    renderWithAuth('/ranks/a1', { status: 'authenticated', user: manager });
    await user.click(await screen.findByRole('button', { name: m.review.generate }));
    const link = await screen.findByRole('link', { name: m.review.templatesLink });
    expect(link).toHaveAttribute('href', '/settings/templates');
    expect(screen.getByText(m.review.templateMissingTitle)).toBeInTheDocument();
  });

  it('400 с незаполненными полями предлагает формирование с пустыми полями (allowMissing)', async () => {
    const user = userEvent.setup();
    getMock.mockResolvedValue(inReview());
    generateMock.mockRejectedValueOnce(
      new ApiError(400, 'VALIDATION_ERROR', 'Ошибка валидации', undefined, [
        { field: 'fields', messages: ['Не заполнены поля: Адресат.'] },
      ]),
    );
    generateMock.mockResolvedValueOnce(inReview());
    renderWithAuth('/ranks/a1', { status: 'authenticated', user: manager });
    await user.click(await screen.findByRole('button', { name: m.review.generate }));
    await user.click(await screen.findByRole('button', { name: m.review.generateAllowMissing }));
    await waitFor(() => expect(generateMock).toHaveBeenCalledTimes(2));
    expect(generateMock.mock.calls[1]![2]).toMatchObject({ allowMissing: true });
  });

  it('форма решения: для отказа причина обязательна', async () => {
    const user = userEvent.setup();
    getMock.mockResolvedValue(app({ status: 'FILED' }, { decide: true }));
    decideMock.mockResolvedValue(app({ status: 'FILED' }));
    renderWithAuth('/ranks/a1', { status: 'authenticated', user: manager });
    const form = await screen.findByRole('form', { name: /Решение по ребёнку/ });
    await user.click(within(form).getByRole('radio', { name: m.decision.rejected }));
    await user.click(within(form).getByRole('button', { name: m.decision.submit }));
    expect(await within(form).findByText(m.decision.commentRequired)).toBeInTheDocument();
    expect(decideMock).not.toHaveBeenCalled();
    await user.type(
      within(form).getByLabelText(new RegExp(m.decision.comment)),
      'Нет подтверждения',
    );
    await user.click(within(form).getByRole('button', { name: m.decision.submit }));
    await waitFor(() =>
      expect(decideMock).toHaveBeenCalledWith('a1', 'i1', {
        outcome: 'REJECTED',
        comment: 'Нет подтверждения',
      }),
    );
  });

  it('схема решения: «Разряд присвоен» требует разряд и дату', () => {
    const schema = decisionSchema(m.decision);
    const bad = schema.safeParse({
      outcome: 'RANK_ASSIGNED',
      assignedRank: '',
      decidedOn: '',
      comment: '',
    });
    expect(bad.success).toBe(false);
    const ok = schema.safeParse({
      outcome: 'RANK_ASSIGNED',
      assignedRank: 'II юношеский',
      decidedOn: '2026-12-11',
      comment: '',
    });
    expect(ok.success).toBe(true);
  });
});

describe('список', () => {
  it('показывает пустое состояние', async () => {
    listMock.mockResolvedValue({
      items: [],
      meta: { page: 1, pageSize: 20, total: 0, totalPages: 1 },
    });
    renderWithAuth('/ranks', { status: 'authenticated', user: coach });
    expect(await screen.findByText(m.empty)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: new RegExp(m.create) })).toBeInTheDocument();
  });

  it('показывает ошибку с повтором', async () => {
    listMock.mockRejectedValue(new ApiError(500, 'INTERNAL_ERROR', 'Сбой'));
    renderWithAuth('/ranks', { status: 'authenticated', user: manager });
    expect(await screen.findByRole('button', { name: ru.common.retry })).toBeInTheDocument();
  });
});
