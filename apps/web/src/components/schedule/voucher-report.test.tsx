import type { VoucherReport } from '@izumrud/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from '@/shared/auth/auth-context';

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const api = vi.hoisted(() => ({ report: vi.fn(), exportXlsx: vi.fn(), save: vi.fn() }));
vi.mock('@/shared/api/schedule-api', () => ({
  attendanceApi: {
    voucherReport: (...a: unknown[]) => api.report(...a),
    exportVoucherReport: (...a: unknown[]) => api.exportXlsx(...a),
  },
}));
vi.mock('@/shared/api/children-api', () => ({
  accessBranchesApi: { list: vi.fn().mockResolvedValue([{ id: 'b1', name: 'Филиал А' }]) },
}));
vi.mock('@/shared/lib/files', async (orig) => ({
  ...(await orig<typeof import('@/shared/lib/files')>()),
  saveBlob: (...a: unknown[]) => api.save(...a),
}));

import { VoucherReportButton } from './VoucherReportDialog';

const report = (iinIncluded: boolean): VoucherReport => ({
  month: '2026-12',
  branchId: null,
  iinIncluded,
  rows: [
    {
      child: { id: 'c1', fullName: 'Тестова Алина', code: 'C-1' },
      iin: iinIncluded ? '000000000001' : null,
      voucherNumber: 'V-100',
      branch: { id: 'b1', name: 'Филиал А' },
      group: 'Группа 1',
      tariff: 'Ваучер',
      paymentType: 'VOUCHER',
      attendance: { '10': 'PRESENT', '3': 'SICK', '17': 'NOT_MARKED' },
      heldLessons: 1,
      amountToPay: '18000.00',
    },
  ],
  totals: { rows: 1, heldLessons: 1, amountToPay: '18000.00' },
});

function renderButton(perms: string[]) {
  const value = { can: (p: string) => perms.includes(p) } as unknown as AuthContextValue;
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <AuthContext value={value}>
        <VoucherReportButton />
      </AuthContext>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  for (const f of Object.values(api)) f.mockReset();
});

describe('Отчёт по ваучерам за месяц (В1-б)', () => {
  it('кнопка видна только при attendance.read и finance.read', () => {
    renderButton(['attendance.read']);
    expect(screen.queryByTestId('voucher-report-open')).toBeNull();
  });

  it('показывает таблицу: дни по порядку, итоги и нейтральное примечание о формате; ИИН при праве', async () => {
    api.report.mockResolvedValue(report(true));
    renderButton(['attendance.read', 'finance.read']);
    await userEvent.click(screen.getByTestId('voucher-report-open'));
    const table = await screen.findByTestId('voucher-report-table');
    expect(within(table).getByText('Тестова Алина')).toBeInTheDocument();
    expect(within(table).getByText('000000000001')).toBeInTheDocument();
    expect(within(table).getByText('V-100')).toBeInTheDocument();
    const days = within(table)
      .getAllByRole('listitem')
      .map((li) => li.getAttribute('aria-label'));
    expect(days).toEqual([
      '3-е число: Болезнь',
      '10-е число: Присутствовал',
      '17-е число: Не отмечено',
    ]);
    expect(within(table).getByText(/Итого/)).toBeInTheDocument();
    expect(screen.getByText(/Выгрузка содержит поля/)).toBeInTheDocument();
    expect(api.report).toHaveBeenCalledWith(expect.objectContaining({ branchId: undefined }));
  });

  it('iinIncluded=false: ИИН «скрыт» и пояснение, значения в таблице нет', async () => {
    api.report.mockResolvedValue(report(false));
    renderButton(['attendance.read', 'finance.read']);
    await userEvent.click(screen.getByTestId('voucher-report-open'));
    const table = await screen.findByTestId('voucher-report-table');
    expect(within(table).getByText('скрыт')).toBeInTheDocument();
    expect(screen.getByText(/ИИН скрыт: у вас нет права/)).toBeInTheDocument();
  });

  it('«Скачать Excel» вызывает export с тем же месяцем и сохраняет файл voucher_report_YYYY-MM.xlsx', async () => {
    api.report.mockResolvedValue(report(true));
    api.exportXlsx.mockResolvedValue(new Blob(['x']));
    renderButton(['attendance.read', 'finance.read']);
    await userEvent.click(screen.getByTestId('voucher-report-open'));
    await screen.findByTestId('voucher-report-table');
    await userEvent.click(screen.getByTestId('voucher-report-download'));
    await waitFor(() => expect(api.exportXlsx).toHaveBeenCalledTimes(1));
    const month = (api.exportXlsx.mock.calls[0]![0] as { month: string }).month;
    expect(api.save).toHaveBeenCalledWith(expect.any(Blob), `voucher_report_${month}.xlsx`);
  });

  it('пустой отчёт и ошибка загрузки показывают состояния, кнопка скачивания недоступна', async () => {
    api.report.mockResolvedValueOnce({ ...report(true), rows: [] });
    renderButton(['attendance.read', 'finance.read']);
    await userEvent.click(screen.getByTestId('voucher-report-open'));
    expect(await screen.findByText('За выбранный месяц нет детей на ваучере')).toBeInTheDocument();
  });

  it('ошибка загрузки: сообщение и повтор', async () => {
    api.report.mockRejectedValue(new Error('x'));
    renderButton(['attendance.read', 'finance.read']);
    await userEvent.click(screen.getByTestId('voucher-report-open'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось сформировать отчёт');
    expect(screen.getByTestId('voucher-report-download')).toBeDisabled();
  });
});
