import type { FulfillmentDeliveryView, FulfillmentItemRow } from '@izumrud/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithAuth } from '@/test/render';
import { auth, page, profile, type Perms } from '../launch/launch-test-helpers';

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const api = {
  packageItems: vi.fn(),
  fulfillment: vi.fn(),
  deliveries: vi.fn(),
  createDelivery: vi.fn(),
  confirmDelivery: vi.fn(),
  voidDelivery: vi.fn(),
  changes: vi.fn(),
  addChange: vi.fn(),
  acts: vi.fn(),
  createAct: vi.fn(),
  downloadAct: vi.fn(),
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
const saveBlob = vi.fn();
vi.mock('@/shared/lib/files', async (orig) => ({
  ...(await orig<typeof import('@/shared/lib/files')>()),
  saveBlob: (...a: unknown[]) => saveBlob(...a),
}));
const fr = {
  listOrganizations: vi.fn(),
  getOrganization: vi.fn(),
  statusHistory: vi.fn(),
  organizationPackage: vi.fn(),
  listPackages: vi.fn(),
  featureCatalog: vi.fn(),
  downloadLogo: vi.fn(),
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
  'franchise.packages.manage',
  'franchise.fulfillment.read',
  'franchise.fulfillment.manage',
  'franchise.fulfillment.confirm',
] as Perms;
const FRANCHISEE = [
  'franchise.read',
  'franchise.fulfillment.read',
  'franchise.fulfillment.confirm',
] as Perms;

const row = (over: Partial<FulfillmentItemRow> = {}): FulfillmentItemRow => ({
  id: 'item-1',
  position: 1,
  kind: 'MATERIAL',
  name: 'Методические пособия',
  unit: 'шт.',
  quantity: '10.000',
  dueOffsetDays: 30,
  responsible: 'Методист',
  dueDate: '2027-01-15',
  entitled: '10.000',
  delivered: '4.000',
  received: '3.000',
  remaining: '7.000',
  fromPreviousVersion: false,
  ...over,
});

const delivery = (over: Partial<FulfillmentDeliveryView> = {}): FulfillmentDeliveryView => ({
  id: 'd-1',
  itemId: 'item-1',
  itemName: 'Методические пособия',
  itemKind: 'MATERIAL',
  unit: 'шт.',
  quantity: '4.000',
  deliveredOn: '2026-12-10',
  senderName: 'Склад Тестов',
  recipientName: 'Получатель Тестов',
  basis: 'Накладная 1',
  confirmed: false,
  confirmedAt: null,
  confirmedByName: null,
  confirmationComment: null,
  voided: false,
  voidReason: null,
  createdAt: '2026-12-10T10:00:00.000Z',
  createdByName: 'Админ Тестов',
  ...over,
});

const setup = (
  items: FulfillmentItemRow[] = [row()],
  deliveries: FulfillmentDeliveryView[] = [delivery()],
) => {
  api.fulfillment.mockResolvedValue({
    organizationId: 'org-1',
    organizationName: 'Изумруд Тест',
    packageVersionId: 'v-1',
    items,
  });
  api.deliveries.mockResolvedValue(page(deliveries));
  api.changes.mockResolvedValue([]);
  api.acts.mockResolvedValue([]);
};

beforeEach(() => {
  for (const fn of [...Object.values(api), ...Object.values(fr), saveBlob]) fn.mockReset();
  fr.listOrganizations.mockResolvedValue(page([]));
  fr.getOrganization.mockResolvedValue(profile());
  fr.statusHistory.mockResolvedValue([]);
  fr.organizationPackage.mockResolvedValue({ current: null, history: [] });
  fr.listPackages.mockResolvedValue([]);
  fr.featureCatalog.mockResolvedValue([]);
});

const URL = '/franchise/org-1?tab=fulfillment';

describe('исполнение пакета', () => {
  it('таблица: положено / передано / получено / остаток, срок и статусы передач', async () => {
    setup();
    renderWithAuth(URL, auth(HQ));
    const name = (await screen.findAllByText('Методические пособия'))[0]!;
    const tr = name.closest('tr')!;
    for (const v of ['10.000', '4.000', '3.000', '7.000'])
      expect(within(tr).getByText(v)).toBeInTheDocument();
    expect(await screen.findByText('Ожидает подтверждения')).toBeInTheDocument();
    expect(screen.getByText(/Форма акта не утверждена/)).toBeInTheDocument();
  });

  it('пустые состояния: пакет не назначен; нет прав', async () => {
    api.fulfillment.mockResolvedValue({
      organizationId: 'org-1',
      organizationName: 'Тест',
      packageVersionId: null,
      items: [],
    });
    const { unmount } = renderWithAuth(URL, auth(HQ));
    expect(await screen.findByText('Пакет не назначен')).toBeInTheDocument();
    unmount();
    renderWithAuth('/franchise/org-1', auth(['franchise.read'] as Perms));
    await screen.findByRole('heading', { name: 'Изумруд Тест', level: 2 });
    expect(screen.queryByRole('tab', { name: 'Исполнение пакета' })).not.toBeInTheDocument();
  });

  it('передача: валидация, количество строкой и один requestKey на диалог', async () => {
    setup();
    const { ApiError } = await import('@/shared/api/errors');
    api.createDelivery.mockRejectedValueOnce(
      new ApiError(409, 'CONFLICT', 'Сверх положенного передать нельзя'),
    );
    api.createDelivery.mockResolvedValueOnce(delivery());
    renderWithAuth(URL, auth(HQ));
    await userEvent.click(await screen.findByTestId('delivery-register'));
    await userEvent.click(await screen.findByTestId('delivery-submit'));
    expect((await screen.findAllByText('Обязательное поле')).length).toBeGreaterThan(0);
    expect(api.createDelivery).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('combobox', { name: 'Позиция' }));
    await userEvent.click(await screen.findByRole('option', { name: /Методические пособия/ }));
    await userEvent.type(screen.getByRole('textbox', { name: /Количество/ }), '2,5');
    await userEvent.type(screen.getByRole('textbox', { name: /Кто передал/ }), 'Склад Тестов');
    await userEvent.type(screen.getByRole('textbox', { name: /Кто получил/ }), 'Получатель Тестов');
    await userEvent.type(screen.getByRole('textbox', { name: /Основание/ }), 'Накладная 2');
    await userEvent.click(screen.getByTestId('delivery-submit'));
    expect(await screen.findByText('Сверх положенного передать нельзя')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('delivery-submit'));
    await waitFor(() => expect(api.createDelivery).toHaveBeenCalledTimes(2));
    const [orgId, first] = api.createDelivery.mock.calls[0] as [string, Record<string, string>];
    const second = api.createDelivery.mock.calls[1]![1] as Record<string, string>;
    expect(orgId).toBe('org-1');
    expect(first).toMatchObject({
      itemId: 'item-1',
      quantity: '2.5',
      senderName: 'Склад Тестов',
      recipientName: 'Получатель Тестов',
      basis: 'Накладная 2',
    });
    expect(first.requestKey).toBeTruthy();
    expect(second.requestKey).toBe(first.requestKey);
  });

  it('цифровой доступ: подтверждение активации обязательно', async () => {
    setup(
      [
        row({
          id: 'item-2',
          kind: 'DIGITAL_ACCESS',
          name: 'Доступ к платформе',
          unit: 'лиц.',
          entitled: '1.000',
          delivered: '1.000',
          received: '0.000',
          remaining: '1.000',
        }),
      ],
      [
        delivery({
          id: 'd-2',
          itemId: 'item-2',
          itemName: 'Доступ к платформе',
          itemKind: 'DIGITAL_ACCESS',
          quantity: '1.000',
          unit: 'лиц.',
        }),
      ],
    );
    api.confirmDelivery.mockResolvedValue(delivery({ id: 'd-2', confirmed: true }));
    renderWithAuth(URL, auth(FRANCHISEE, [] as Perms));
    await userEvent.click(
      await screen.findByRole('button', { name: 'Подтвердить получение: Доступ к платформе' }),
    );
    await userEvent.click(await screen.findByTestId('confirm-submit'));
    expect(await screen.findByText('Подтвердите активацию доступа')).toBeInTheDocument();
    expect(api.confirmDelivery).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('checkbox', { name: /Доступ активирован/ }));
    await userEvent.click(screen.getByTestId('confirm-submit'));
    await waitFor(() =>
      expect(api.confirmDelivery).toHaveBeenCalledWith('d-2', { activationConfirmed: true }),
    );
  });

  it('франчайзи не видит кнопок записи передач, аннулирования и актов', async () => {
    setup();
    renderWithAuth(URL, auth(FRANCHISEE, [] as Perms));
    await screen.findByText('Ожидает подтверждения');
    expect(screen.queryByTestId('delivery-register')).not.toBeInTheDocument();
    expect(screen.queryByTestId('change-register')).not.toBeInTheDocument();
    expect(screen.queryByTestId('act-create')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Аннулировать/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Подтвердить получение/ })).toBeInTheDocument();
  });

  it('аннулирование требует причину; подтверждённая передача без кнопок', async () => {
    setup(
      [row()],
      [
        delivery(),
        delivery({
          id: 'd-3',
          confirmed: true,
          confirmedAt: '2026-12-11T10:00:00.000Z',
          confirmedByName: 'Получатель Тестов',
        }),
      ],
    );
    api.voidDelivery.mockResolvedValue(delivery({ voided: true }));
    renderWithAuth(URL, auth(HQ));
    await screen.findByText('Получение подтверждено');
    const voidButtons = await screen.findAllByRole('button', { name: /Аннулировать передачу/ });
    expect(voidButtons).toHaveLength(1);
    await userEvent.click(voidButtons[0]!);
    await userEvent.click(await screen.findByTestId('void-submit'));
    expect(await screen.findByText('Укажите причину')).toBeInTheDocument();
    await userEvent.type(screen.getByRole('textbox', { name: /Причина/ }), 'Ошибка ввода');
    await userEvent.click(screen.getByTestId('void-submit'));
    await waitFor(() => expect(api.voidDelivery).toHaveBeenCalledWith('d-1', 'Ошибка ввода'));
  });

  it('изменение положенного: ноль не допускается, дельта строкой со знаком', async () => {
    setup();
    api.addChange.mockResolvedValue([]);
    renderWithAuth(URL, auth(HQ));
    await userEvent.click(await screen.findByTestId('change-register'));
    await userEvent.click(await screen.findByRole('combobox', { name: 'Позиция' }));
    await userEvent.click(await screen.findByRole('option', { name: /Методические пособия/ }));
    await userEvent.type(screen.getByRole('textbox', { name: /Изменение/ }), '0');
    await userEvent.type(screen.getByRole('textbox', { name: /Причина/ }), 'Корректировка');
    await userEvent.click(screen.getByTestId('change-submit'));
    expect(await screen.findByText('Изменение не может быть нулевым')).toBeInTheDocument();
    await userEvent.clear(screen.getByRole('textbox', { name: /Изменение/ }));
    await userEvent.type(screen.getByRole('textbox', { name: /Изменение/ }), '-2,5');
    await userEvent.click(screen.getByTestId('change-submit'));
    await waitFor(() =>
      expect(api.addChange).toHaveBeenCalledWith('org-1', {
        itemId: 'item-1',
        delta: '-2.5',
        reason: 'Корректировка',
      }),
    );
  });

  it('акт: формируется по отмеченным передачам и скачивается PDF', async () => {
    setup();
    api.acts.mockResolvedValue([
      {
        id: 'act-1',
        number: 'АКТ-1',
        organizationId: 'org-1',
        deliveryIds: ['d-1'],
        fileName: 'act-1.pdf',
        createdAt: '2026-12-12T10:00:00.000Z',
        generatedByName: 'Админ Тестов',
      },
    ]);
    api.createAct.mockResolvedValue({ id: 'act-2' });
    api.downloadAct.mockResolvedValue(new Blob(['pdf']));
    renderWithAuth(URL, auth(HQ));
    const create = await screen.findByTestId('act-create');
    expect(create).toBeDisabled();
    await userEvent.click(
      await screen.findByRole('checkbox', { name: 'Включить в акт: Методические пособия' }),
    );
    await userEvent.click(screen.getByTestId('act-create'));
    await waitFor(() =>
      expect(api.createAct).toHaveBeenCalledWith('org-1', ['d-1'], expect.any(String)),
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Скачать акт АКТ-1' }));
    await waitFor(() => expect(saveBlob).toHaveBeenCalledWith(expect.any(Blob), 'act-1.pdf'));
  });
});

describe('позиции в версии пакета', () => {
  it('создание версии с позициями отправляет items строками', async () => {
    fr.listPackages.mockResolvedValue([
      {
        id: 'p-1',
        code: 'start',
        name: 'Старт',
        description: null,
        status: 'ACTIVE',
        latestVersion: null,
        createdAt: '2026-11-01T00:00:00.000Z',
      },
    ]);
    fr.versions.mockResolvedValue([]);
    fr.createVersion.mockResolvedValue({ id: 'v-2' });
    renderWithAuth('/franchise?tab=packages', auth(HQ));
    await userEvent.click(await screen.findByRole('button', { name: /Версии/ }));
    await userEvent.click(await screen.findByTestId('version-create'));
    await userEvent.click(await screen.findByTestId('package-item-add'));
    await userEvent.click(screen.getByTestId('version-submit'));
    expect((await screen.findAllByText('Обязательное поле')).length).toBeGreaterThan(0);
    expect(fr.createVersion).not.toHaveBeenCalled();
    await userEvent.type(screen.getByRole('textbox', { name: /Название/ }), 'Форма');
    await userEvent.type(screen.getByRole('textbox', { name: /Количество/ }), '12,5');
    await userEvent.type(screen.getByRole('textbox', { name: /Срок, дней/ }), '30');
    await userEvent.click(screen.getByTestId('version-submit'));
    await waitFor(() => expect(fr.createVersion).toHaveBeenCalled());
    const body = fr.createVersion.mock.calls[0]![1] as { items: unknown[] };
    expect(body.items).toEqual([
      { kind: 'MATERIAL', name: 'Форма', unit: 'шт.', quantity: '12.5', dueOffsetDays: 30 },
    ]);
  });

  it('просмотр версии показывает позиции', async () => {
    fr.listPackages.mockResolvedValue([
      {
        id: 'p-1',
        code: 'start',
        name: 'Старт',
        description: null,
        status: 'ACTIVE',
        latestVersion: null,
        createdAt: '2026-11-01T00:00:00.000Z',
      },
    ]);
    fr.versions.mockResolvedValue([
      {
        id: 'v-1',
        packageId: 'p-1',
        version: 1,
        features: [],
        royaltyModel: 'NONE',
        fixedAmount: null,
        percent: null,
        royaltyStartDate: null,
        paymentTermDays: null,
        comment: null,
        createdAt: '2026-11-02T00:00:00.000Z',
      },
    ]);
    api.packageItems.mockResolvedValue([
      {
        id: 'i-1',
        position: 1,
        kind: 'EQUIPMENT',
        name: 'Ковёр',
        unit: 'шт.',
        quantity: '2.000',
        dueOffsetDays: 14,
        responsible: 'Снабжение',
      },
    ]);
    renderWithAuth('/franchise?tab=packages', auth(HQ));
    await userEvent.click(await screen.findByRole('button', { name: /Версии/ }));
    const items = await screen.findByTestId('version-items');
    expect(within(items).getByText('Ковёр')).toBeInTheDocument();
    expect(api.packageItems).toHaveBeenCalledWith('v-1');
  });
});
