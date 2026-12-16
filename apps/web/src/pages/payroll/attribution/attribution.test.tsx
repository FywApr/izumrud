import type {
  AttributionCoachReport,
  AttributionReconciliation,
  CurrentUser,
} from '@izumrud/shared';
import { PERMISSIONS } from '@izumrud/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/shared/api/errors';
import { ru } from '@/shared/i18n';
import { renderWithAuth, testUser } from '@/test/render';

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const listMock = vi.fn();
const coachMock = vi.fn();
const mineMock = vi.fn();
const reconMock = vi.fn();

vi.mock('@/shared/api/payroll-attribution-api', () => ({
  payrollAttributionApi: {
    list: (...a: unknown[]) => listMock(...a),
    coach: (...a: unknown[]) => coachMock(...a),
    mine: (...a: unknown[]) => mineMock(...a),
    reconciliation: (...a: unknown[]) => reconMock(...a),
  },
}));
vi.mock('@/shared/api/children-api', () => ({
  accessBranchesApi: {
    list: vi
      .fn()
      .mockResolvedValue([
        { id: 'b1', name: 'Филиал Один', organization: { id: 'org1', name: 'Организация' } },
      ]),
  },
  childrenApi: {},
}));
vi.mock('@/shared/api/payroll-api', () => ({ payrollApi: {} }));

const m = ru.pay.attr;
const authFor = (permissions: string[]) => ({
  status: 'authenticated' as const,
  user: { ...testUser, permissions: permissions as CurrentUser['permissions'] },
});

const summary = {
  coachId: '11111111-1111-4111-8111-111111111111',
  coachName: 'Тренер Тестов',
  branches: [{ id: 'b1', name: 'Филиал Тест' }],
  expected: '100000.50',
  actual: '70000.25',
  difference: '30000.25',
  actualFromBalance: '5000.00',
  unpaidChildren: 2,
};
const report: AttributionCoachReport = {
  month: '2026-12',
  cutoff: '2026-12-12T00:00:00Z',
  summary,
  children: [
    {
      chargeId: 'c1',
      chargeNumber: 'N-1',
      childId: 'ch1',
      childName: 'Ребёнок Первый',
      serviceId: null,
      serviceName: 'Группа А',
      chargePeriod: '2026-12',
      charged: '20000.00',
      paid: '5000.00',
      debt: '15000.00',
    },
  ],
};
const recon = (over: Partial<AttributionReconciliation> = {}): AttributionReconciliation => ({
  month: '2026-12',
  cutoff: '2026-12-12T00:00:00Z',
  allocationsTotal: '100.00',
  attributed: '100.00',
  unattributable: '0.00',
  excludedTrial: '0.00',
  allocationsDelta: '0.00',
  expectedNet: '100.00',
  expectedAttributed: '100.00',
  expectedUnattributable: '0.00',
  expectedExcludedTrial: '0.00',
  attributedFromBalance: '0.00',
  refundsDoneInfo: '0.00',
  uncertainHistoryGroupIds: [],
  unattributedItems: [],
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  listMock.mockResolvedValue({ month: '2026-12', cutoff: 'x', coaches: [summary] });
  coachMock.mockResolvedValue(report);
  reconMock.mockResolvedValue(recon());
});

describe('Обзор атрибуции', () => {
  it('показывает строки сервера без клиентской арифметики и расшифровку по клику', async () => {
    renderWithAuth('/payroll?tab=overview', authFor([PERMISSIONS.PAYROLL_ATTRIBUTION_READ]));
    const btn = await screen.findByRole('button', { name: /Тренер Тестов/ });
    const tr = btn.closest('tr')!;
    expect(within(tr).getByText(/100\s?000,5/)).toBeInTheDocument();
    expect(within(tr).getByText(/70\s?000,25/)).toBeInTheDocument();
    expect(within(tr).getByText(/30\s?000,25/)).toBeInTheDocument();
    expect(screen.getByTestId('attribution-note')).toHaveTextContent(m.note);
    await userEvent.click(btn);
    expect(await screen.findByText('Ребёнок Первый')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ребёнок Первый' })).toHaveAttribute(
      'href',
      '/children/ch1',
    );
    expect(screen.getByTestId('from-balance-hint')).toBeInTheDocument();
    expect(coachMock).toHaveBeenCalledWith(summary.coachId, expect.any(String));
  });

  it('пустой список — «Нет данных»', async () => {
    listMock.mockResolvedValue({ month: '2026-12', cutoff: 'x', coaches: [] });
    renderWithAuth('/payroll?tab=overview', authFor([PERMISSIONS.PAYROLL_ATTRIBUTION_READ]));
    expect(await screen.findByText(m.empty)).toBeInTheDocument();
  });

  it('сверка свёрнута; без расхождений — «Расхождений нет»', async () => {
    renderWithAuth('/payroll?tab=overview', authFor([PERMISSIONS.PAYROLL_ATTRIBUTION_READ]));
    await screen.findByRole('button', { name: /Тренер Тестов/ });
    expect(reconMock).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: m.reconciliation.show }));
    expect(await screen.findByTestId('reconciliation-ok')).toHaveTextContent(m.reconciliation.ok);
  });

  it('сверка с расхождением и неатрибутируемыми позициями', async () => {
    reconMock.mockResolvedValue(
      recon({
        allocationsDelta: '12.00',
        uncertainHistoryGroupIds: ['aaaaaaaa-0000-4000-8000-000000000000'],
        unattributedItems: [
          {
            kind: 'ALLOCATION',
            sourceId: 's1',
            chargeId: 'c9',
            chargeNumber: 'N-9',
            childId: 'ch9',
            amount: '12.00',
            reason: 'NO_COACH',
          },
        ],
      }),
    );
    renderWithAuth('/payroll?tab=overview', authFor([PERMISSIONS.PAYROLL_ATTRIBUTION_READ]));
    await screen.findByRole('button', { name: /Тренер Тестов/ });
    await userEvent.click(screen.getByRole('button', { name: m.reconciliation.show }));
    expect(await screen.findByTestId('reconciliation-mismatch')).toBeInTheDocument();
    expect(screen.getByText(m.reconciliation.itemReason.NO_COACH)).toBeInTheDocument();
    expect(screen.getByTestId('uncertain-groups')).toBeInTheDocument();
  });

  it('без права attribution.read вкладка «Обзор» показывает «Нет доступа»', async () => {
    renderWithAuth('/payroll?tab=overview', authFor([PERMISSIONS.PAYROLL_SETTINGS_READ]));
    expect(await screen.findByText(ru.pay.attr.overviewForbidden)).toBeInTheDocument();
    expect(screen.getByText(ru.pay.noAccessTitle)).toBeInTheDocument();
    expect(listMock).not.toHaveBeenCalled();
  });
});

describe('Мой заработок (база)', () => {
  it('показывает сводку и детей текущего тренера', async () => {
    mineMock.mockResolvedValue(report);
    renderWithAuth('/me/earnings-basis', authFor([PERMISSIONS.PAYROLL_ATTRIBUTION_READ_OWN]));
    expect(await screen.findByText('Ребёнок Первый')).toBeInTheDocument();
  });

  it('аккаунт не связан с тренером (404) — честное пустое состояние', async () => {
    mineMock.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'Профиль тренера не найден'));
    renderWithAuth('/me/earnings-basis', authFor([PERMISSIONS.PAYROLL_ATTRIBUTION_READ_OWN]));
    expect(await screen.findByTestId('not-linked')).toHaveTextContent(m.notLinkedTitle);
  });

  it('без права read.own маршрут закрыт', async () => {
    renderWithAuth('/me/earnings-basis', authFor([]));
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    expect(mineMock).not.toHaveBeenCalled();
  });
});
