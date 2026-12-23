import type { LibraryMaterialDetailView, LibraryMaterialView } from '@izumrud/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/shared/api/errors';
import { renderWithAuth } from '@/test/render';
import { auth, page, type Perms } from '@/components/checklists/checklists-test-helpers';

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const api = {
  listCategories: vi.fn(),
  createCategory: vi.fn(),
  archiveCategory: vi.fn(),
  restoreCategory: vi.fn(),
  listMaterials: vi.fn(),
  getMaterial: vi.fn(),
  createMaterial: vi.fn(),
  updateMaterial: vi.fn(),
  setArchived: vi.fn(),
  publishVersion: vi.fn(),
  download: vi.fn(),
};
vi.mock('@/shared/api/library-api', () => ({
  libraryApi: new Proxy(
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

const READER = ['library.read'] as Perms;
const MANAGER = ['library.read', 'library.manage'] as Perms;

const version = (over = {}) => ({
  id: 'v-1',
  version: 1,
  contentType: 'FILE' as const,
  externalUrl: null,
  file: { originalName: 'regulation.pdf', contentType: 'application/pdf', sizeBytes: 2048 },
  changeNote: null,
  publishedAt: '2026-12-10T05:00:00.000Z',
  ...over,
});

const material = (over: Partial<LibraryMaterialView> = {}): LibraryMaterialView => ({
  id: 'm-1',
  organizationId: null,
  scope: 'NETWORK',
  category: { id: 'c-1', title: 'Регламенты' },
  kind: 'REGULATION',
  title: 'Регламент приёма',
  description: 'Как принимать детей',
  audiences: ['COACHES', 'ADMINS'],
  archived: false,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-10T05:00:00.000Z',
  currentVersion: version(),
  versionsCount: 1,
  ...over,
});
const detail = (over: Partial<LibraryMaterialDetailView> = {}): LibraryMaterialDetailView => ({
  ...material(),
  versions: [version()],
  ...over,
});

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
  api.listCategories.mockResolvedValue([
    {
      id: 'c-1',
      organizationId: null,
      title: 'Регламенты',
      sortOrder: 0,
      archived: false,
      materialsCount: 1,
    },
  ]);
  URL.createObjectURL = vi.fn(() => 'blob:preview');
  URL.revokeObjectURL = vi.fn();
});

describe('библиотека: список', () => {
  it('показывает карточки с бейджами аудитории и текущей версией', async () => {
    api.listMaterials.mockResolvedValue(page([material()]));
    renderWithAuth('/library', auth(READER));
    const card = await screen.findByTestId('material-card');
    expect(within(card).getByRole('link', { name: 'Регламент приёма' })).toHaveAttribute(
      'href',
      '/library/m-1',
    );
    expect(within(card).getByText('Тренеры')).toBeInTheDocument();
    expect(within(card).getByText('Администраторы')).toBeInTheDocument();
    expect(within(card).getByText(/Версия 1/)).toBeInTheDocument();
    expect(screen.queryByTestId('material-create')).not.toBeInTheDocument();
  });

  it('поиск передаётся на сервер', async () => {
    api.listMaterials.mockResolvedValue(page([material()]));
    renderWithAuth('/library', auth(READER));
    await screen.findByTestId('material-card');
    await userEvent.type(screen.getByRole('searchbox'), 'приём');
    await waitFor(() =>
      expect(api.listMaterials).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'приём' })),
    );
  });

  it('пустой список и ошибка с повтором', async () => {
    api.listMaterials.mockResolvedValueOnce(page([]));
    renderWithAuth('/library', auth(READER));
    expect(await screen.findByText('Материалов пока нет')).toBeInTheDocument();
  });

  it('ошибка загрузки показывает повтор', async () => {
    api.listMaterials.mockRejectedValueOnce(new ApiError(500, 'INTERNAL_ERROR', 'Сбой'));
    api.listMaterials.mockResolvedValue(page([material()]));
    renderWithAuth('/library', auth(READER));
    await userEvent.click(await screen.findByRole('button', { name: 'Повторить' }));
    expect(await screen.findByTestId('material-card')).toBeInTheDocument();
  });

  it('управляющему доступно добавление материала', async () => {
    api.listMaterials.mockResolvedValue(page([]));
    renderWithAuth('/library', auth(MANAGER));
    expect(await screen.findByTestId('material-create')).toBeInTheDocument();
  });
});

describe('библиотека: материал', () => {
  it('внешняя ссылка открывается в новой вкладке с noopener', async () => {
    const link = version({
      contentType: 'LINK',
      externalUrl: 'https://video.example.test/lesson',
      file: null,
    });
    api.getMaterial.mockResolvedValue(detail({ currentVersion: link, versions: [link] }));
    renderWithAuth('/library/m-1', auth(READER));
    const a = await screen.findByRole('link', { name: /Открыть ссылку/ });
    expect(a).toHaveAttribute('href', 'https://video.example.test/lesson');
    expect(a).toHaveAttribute('target', '_blank');
    expect(a.getAttribute('rel')).toContain('noopener');
  });

  it('PDF показывается через авторизованный blob', async () => {
    api.getMaterial.mockResolvedValue(detail());
    api.download.mockResolvedValue(new Blob(['%PDF'], { type: 'application/pdf' }));
    renderWithAuth('/library/m-1', auth(READER));
    await userEvent.click(await screen.findByRole('button', { name: /Просмотр/ }));
    const frame = await screen.findByTitle('Просмотр PDF: regulation.pdf');
    expect(frame).toHaveAttribute('src', 'blob:preview');
    expect(api.download).toHaveBeenCalledWith('m-1', 1);
  });

  it('сетевой материал не редактируется без области «Сеть»', async () => {
    api.getMaterial.mockResolvedValue(detail());
    renderWithAuth('/library/m-1', auth(MANAGER, []));
    await screen.findByText('Текущая версия', { exact: false });
    expect(screen.queryByTestId('version-upload')).not.toBeInTheDocument();
    expect(screen.getByText(/редактировать может только головной офис/)).toBeInTheDocument();
  });

  it('новая версия: нужно ровно одно содержимое, ссылка только https', async () => {
    api.getMaterial.mockResolvedValue(detail());
    api.publishVersion.mockResolvedValue(detail());
    renderWithAuth('/library/m-1', auth(MANAGER));
    await userEvent.click(await screen.findByTestId('version-upload'));
    const form = await screen.findByTestId('version-form');
    await userEvent.click(within(form).getByRole('button', { name: 'Опубликовать версию' }));
    expect(await within(form).findByText('Выберите файл')).toBeInTheDocument();
    expect(api.publishVersion).not.toHaveBeenCalled();

    await userEvent.click(within(form).getByRole('radio', { name: 'Ссылка https' }));
    const input = within(form).getByLabelText(/Ссылка на материал/);
    await userEvent.type(input, 'http://insecure.example.test/a');
    await userEvent.click(within(form).getByRole('button', { name: 'Опубликовать версию' }));
    expect(await within(form).findByText(/должна начинаться с https/)).toBeInTheDocument();
    expect(api.publishVersion).not.toHaveBeenCalled();

    await userEvent.clear(input);
    await userEvent.type(input, 'https://video.example.test/a');
    await userEvent.click(within(form).getByRole('button', { name: 'Опубликовать версию' }));
    await waitFor(() =>
      expect(api.publishVersion).toHaveBeenCalledWith('m-1', {
        externalUrl: 'https://video.example.test/a',
      }),
    );
  });

  it('файл больше 20 МБ отклоняется до отправки', async () => {
    api.getMaterial.mockResolvedValue(detail());
    renderWithAuth('/library/m-1', auth(MANAGER));
    await userEvent.click(await screen.findByTestId('version-upload'));
    const form = await screen.findByTestId('version-form');
    const big = new File(['x'], 'big.pdf', { type: 'application/pdf' });
    Object.defineProperty(big, 'size', { value: 21 * 1024 * 1024 });
    await userEvent.upload(within(form).getByLabelText(/Файл материала/), big);
    await userEvent.click(within(form).getByRole('button', { name: 'Опубликовать версию' }));
    expect(await within(form).findByText('Файл больше 20 МБ')).toBeInTheDocument();
    expect(api.publishVersion).not.toHaveBeenCalled();
  });

  it('403 при загрузке материала показывает «нет доступа»', async () => {
    api.getMaterial.mockRejectedValue(new ApiError(403, 'FORBIDDEN', 'Недостаточно прав'));
    renderWithAuth('/library/m-1', auth(READER));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });
});
