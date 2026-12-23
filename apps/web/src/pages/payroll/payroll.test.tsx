import type {
  CurrentUser,
  MotivationPreview,
  MotivationTemplateView,
  PayrollItemTypeView,
} from '@izumrud/shared';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/shared/api/errors';
import { ru } from '@/shared/i18n';
import { formatMoney } from '@/shared/lib/format';
import { renderWithAuth, testUser } from '@/test/render';
import { decimalError, isDecimal, sumEnabledWeights } from './settings/payroll-validation';

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const templatesMock = vi.fn();
const addVersionMock = vi.fn();
const previewMock = vi.fn();
const itemTypesMock = vi.fn();
const approvalMock = vi.fn();

vi.mock('@/shared/api/payroll-api', () => ({
  payrollApi: {
    templates: (...a: unknown[]) => templatesMock(...a),
    addTemplateVersion: (...a: unknown[]) => addVersionMock(...a),
    preview: (...a: unknown[]) => previewMock(...a),
    itemTypes: (...a: unknown[]) => itemTypesMock(...a),
    taxRules: vi.fn().mockResolvedValue([]),
    setItemApproval: (...a: unknown[]) => approvalMock(...a),
    createTemplate: vi.fn(),
    updateTemplate: vi.fn(),
  },
}));
vi.mock('@/shared/api/children-api', () => ({
  accessBranchesApi: {
    list: vi
      .fn()
      .mockResolvedValue([
        { id: 'b1', name: 'Филиал', organization: { id: 'org1', name: 'Организация' } },
      ]),
  },
  childrenApi: {},
}));
vi.mock('@/shared/api/employees-api', () => ({
  employeesApi: {
    positions: vi.fn().mockResolvedValue([]),
    departments: vi.fn().mockResolvedValue([]),
    list: vi.fn().mockResolvedValue({ items: [], meta: {} }),
  },
}));

const withPerms = (permissions: string[]): CurrentUser => ({
  ...testUser,
  permissions: permissions as CurrentUser['permissions'],
});
const kpiRows = ['RETENTION', 'RENEWAL', 'TIMELY_PAYMENT', 'RETURNING_CLIENTS', 'TASKS'].map(
  (kpi, i) => ({
    kpi,
    enabled: i < 2,
    plan: '10.0000',
    weightPercent: i === 0 ? '60.00' : i === 1 ? '40.00' : '0.00',
    fund: '1000.00',
  }),
);
const template = {
  id: 't1',
  organizationId: 'org1',
  name: 'Шаблон администратора',
  positionId: null,
  roleCode: null,
  status: 'ACTIVE',
  versions: [
    {
      id: 'v1',
      templateId: 't1',
      versionNo: 1,
      validFrom: '2026-01-01',
      validTo: null,
      baseSalary: '100000.00',
      plannedWorkHours: '160.00',
      percentBonusRate: '1.5000',
      voucherChildBonus: '500.00',
      salaryForTaxMode: 'NONE',
      salaryForTaxValue: null,
      kpi: kpiRows,
      reason: null,
      createdById: null,
      createdAt: '2026-01-01T00:00:00Z',
    },
  ],
} as unknown as MotivationTemplateView;

describe('валидация чисел', () => {
  it('деньги: не более 2 знаков, неотрицательные, запятая допустима', () => {
    expect(isDecimal('100', 'money')).toBe(true);
    expect(isDecimal('100,25', 'money')).toBe(true);
    expect(isDecimal('100.255', 'money')).toBe(false);
    expect(isDecimal('-1', 'money')).toBe(false);
    expect(isDecimal('abc', 'money')).toBe(false);
    expect(decimalError('', 'money', ru.pay.validation, true)).toBe(ru.pay.validation.required);
    expect(decimalError('', 'money', ru.pay.validation)).toBeNull();
  });
  it('проценты: 0..100, не более 4 знаков', () => {
    expect(isDecimal('100', 'percent')).toBe(true);
    expect(isDecimal('100.0000', 'percent')).toBe(true);
    expect(isDecimal('100.0001', 'percent')).toBe(false);
    expect(isDecimal('12.34567', 'percent')).toBe(false);
  });
  it('если ни один KPI не включён, правило суммы весов не применяется', () => {
    expect(sumEnabledWeights([{ enabled: false, weightPercent: '0' }]).ok).toBe(true);
  });
  it('сумма весов включённых KPI считается точно и должна быть равна 100', () => {
    expect(
      sumEnabledWeights([
        { enabled: true, weightPercent: '33.33' },
        { enabled: true, weightPercent: '33.33' },
        { enabled: true, weightPercent: '33.34' },
        { enabled: false, weightPercent: '50' },
      ]),
    ).toEqual({ total: '100', ok: true });
    expect(
      sumEnabledWeights([
        { enabled: true, weightPercent: '60' },
        { enabled: true, weightPercent: '39.9' },
      ]),
    ).toEqual({ total: '99.9', ok: false });
  });
});

describe('Шаблоны мотивации', () => {
  const user = withPerms(['payroll.settings.read', 'payroll.settings.manage']);
  beforeEach(() => {
    templatesMock.mockReset().mockResolvedValue([template]);
    addVersionMock.mockReset();
    previewMock.mockReset();
  });

  it('без payroll.read/payroll.export вкладки «Выплаты» и «Отчёты» скрыты (заглушек нет)', async () => {
    renderWithAuth('/payroll?tab=payouts', { status: 'authenticated', user });
    expect(await screen.findByRole('tab', { name: ru.pay.tabs.templates })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: ru.pay.tabs.payouts })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: ru.pay.tabs.reports })).not.toBeInTheDocument();
    expect(screen.getAllByRole('tab', { selected: false }).length).toBeGreaterThan(0);
    expect(screen.queryByText(ru.pay.pending.title)).not.toBeInTheDocument();
  });

  it('история версий, «параметр не утверждён», нет ввода сумм без валидации', async () => {
    renderWithAuth('/payroll?tab=templates&template=t1', { status: 'authenticated', user });
    const history = await screen.findByTestId('version-history');
    expect(within(history).getByText('Версия 1')).toBeInTheDocument();
    expect(
      within(history).getByText(ru.pay.templates.version.voucherNotApproved),
    ).toBeInTheDocument();
  });

  it('блокирует отправку новой версии, если Σ весов не равна 100 %', async () => {
    const u = userEvent.setup();
    renderWithAuth('/payroll?tab=templates&template=t1', { status: 'authenticated', user });
    await u.click(await screen.findByRole('button', { name: ru.pay.templates.detail.newVersion }));
    const weight = await screen.findByLabelText('Удержание: Вес, %');
    await u.clear(weight);
    await u.type(weight, '50');
    expect(await screen.findByTestId('weights-error')).toHaveTextContent('90');
    await u.click(screen.getByRole('button', { name: ru.pay.templates.version.saveVersion }));
    expect(addVersionMock).not.toHaveBeenCalled();
  });

  it('показывает ответ сервера 409 при конфликте версий', async () => {
    const u = userEvent.setup();
    addVersionMock.mockRejectedValue(
      new ApiError(409, 'CONFLICT', 'Период действия пересекается с существующей версией'),
    );
    renderWithAuth('/payroll?tab=templates&template=t1', { status: 'authenticated', user });
    await u.click(await screen.findByRole('button', { name: ru.pay.templates.detail.newVersion }));
    await u.click(
      await screen.findByRole('button', { name: ru.pay.templates.version.saveVersion }),
    );
    const alert = await screen.findByTestId('server-conflict');
    expect(alert).toHaveTextContent(ru.pay.common.conflictTitle);
    expect(alert).toHaveTextContent('Период действия пересекается');
    expect(addVersionMock).toHaveBeenCalledTimes(1);
  });

  it('клиентская проверка: новая версия должна начинаться позже последней', async () => {
    const u = userEvent.setup();
    renderWithAuth('/payroll?tab=templates&template=t1', { status: 'authenticated', user });
    await u.click(await screen.findByRole('button', { name: ru.pay.templates.detail.newVersion }));
    const dialog = await screen.findByRole('dialog', {
      name: ru.pay.templates.detail.newVersionTitle,
    });
    const monthGroup = within(dialog).getByRole('group', { name: /Действует с месяца/ });
    fireEvent.change(within(monthGroup).getByLabelText(/: месяц$/), { target: { value: '1' } });
    fireEvent.change(within(monthGroup).getByLabelText(/: год$/), { target: { value: '2026' } });
    await u.click(
      within(dialog).getByRole('button', { name: ru.pay.templates.version.saveVersion }),
    );
    expect(
      await within(dialog).findByText(ru.pay.validation.afterLast('2026-01')),
    ).toBeInTheDocument();
    expect(addVersionMock).not.toHaveBeenCalled();
  });

  it('предпросмотр выводит компоненты и итог строками ответа сервера', async () => {
    const u = userEvent.setup();
    const result: MotivationPreview = {
      inputs: { mainServicePayments: '0.00', refunds: '0.00', voucherChildren: 0 },
      salary: '100000.00',
      kpi: [
        {
          kpi: 'RETENTION',
          status: 'INCLUDED',
          plan: '10.0000',
          fact: '8.0000',
          weightPercent: '60.00',
          fund: '1000.00',
          achievement: '0.800000',
          bonus: '480.00',
        },
      ],
      kpiBonusTotal: '480.00',
      percentBonus: { rate: '1.5000', base: '0.00', bonus: '0.00' },
      voucherBonus: { perChild: '500.00', children: 0, bonus: '0.00' },
      subtotal: '100480.00',
      salaryForTax: { mode: 'NONE', value: null },
      notes: [],
    };
    previewMock.mockResolvedValue(result);
    renderWithAuth('/payroll?tab=templates&template=t1', { status: 'authenticated', user });
    const fact = await screen.findByLabelText(/Факт: Удержание/);
    await u.type(fact, '8');
    await u.click(screen.getByRole('button', { name: ru.pay.templates.preview.run }));
    const row = await screen.findByTestId('preview-kpi-RETENTION');
    expect(row.textContent).toContain(formatMoney('480.00'));
    expect(within(row).getByText('0.800000')).toBeInTheDocument();
    expect(screen.getByTestId('preview-totals').textContent).toContain(formatMoney('100480.00'));
    expect(previewMock).toHaveBeenCalledWith(
      expect.objectContaining({ templateId: 't1', kpiFacts: { RETENTION: { fact: '8' } } }),
    );
  });
});

describe('Справочники: утверждение', () => {
  const item = {
    id: 'i1',
    organizationId: 'org1',
    kind: 'BONUS',
    name: 'Премия квартальная',
    status: 'ACTIVE',
    valueMode: 'FIXED',
    amountValue: '1000.00',
    percentValue: null,
    baseRef: null,
    approved: false,
    approvedAt: null,
    approvedById: null,
  } as PayrollItemTypeView;
  beforeEach(() => {
    itemTypesMock.mockReset().mockResolvedValue([item]);
    approvalMock.mockReset().mockResolvedValue({ ...item, approved: true });
  });

  it('без payroll.taxes.approve кнопок утверждения нет, предупреждение и статус показаны', async () => {
    renderWithAuth('/payroll?tab=templates&section=dictionaries', {
      status: 'authenticated',
      user: withPerms(['payroll.settings.read', 'payroll.settings.manage']),
    });
    expect(await screen.findByText(ru.pay.dict.notApproved)).toBeInTheDocument();
    expect(screen.getByText(ru.pay.dict.warning)).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: ru.pay.dict.approveItemAria(item.name) }),
    ).toBeNull();
  });

  it('с payroll.taxes.approve кнопка утверждения вызывает API', async () => {
    const u = userEvent.setup();
    renderWithAuth('/payroll?tab=templates&section=dictionaries', {
      status: 'authenticated',
      user: withPerms(['payroll.settings.read', 'payroll.taxes.approve']),
    });
    await u.click(
      await screen.findByRole('button', { name: ru.pay.dict.approveItemAria(item.name) }),
    );
    await waitFor(() => expect(approvalMock).toHaveBeenCalledWith('i1', true));
  });
});
