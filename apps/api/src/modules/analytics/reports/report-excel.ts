import ExcelJS from 'exceljs';
import type { ReportResult } from '@izumrud/shared';
import { safeCell } from '../../payroll/reports.service.js';

/** Позиции листа: заголовок таблицы — строка 4 (после названия, периода и пустой строки). */
export const EXCEL_HEADER_ROW = 4;

const NUMERIC = new Set(['money', 'int', 'decimal', 'percent']);

/**
 * Excel строится из ТОГО ЖЕ `ReportResult`, что и JSON-ответ: значения и итоги совпадают до тиына;
 * строки защищены от формул (`safeCell`). Суммы — числами для формул Excel (формат `#,##0.00`).
 */
export async function buildReportWorkbook(result: ReportResult): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'IZUMRUD';
  const ws = wb.addWorksheet(result.title.replace(/[\\/*?:[\]]/g, ' ').slice(0, 31) || 'Отчёт');
  ws.addRow([result.title]).font = { bold: true, size: 13 };
  ws.addRow([
    `${result.period ? `Период: ${result.period.from} — ${result.period.to} · ` : ''}сформировано ${new Date(
      result.generatedAt,
    ).toLocaleString('ru-RU', { timeZone: 'Asia/Almaty' })}`,
  ]);
  ws.addRow([]);
  const header = ws.addRow(result.columns.map((c) => safeCell(c.label)));
  header.font = { bold: true };

  const toCell = (type: string, v: string | number | null | undefined): string | number => {
    if (v === null || v === undefined) return '';
    if (NUMERIC.has(type)) {
      const n = Number(v);
      return Number.isNaN(n) ? safeCell(String(v)) : n;
    }
    return safeCell(String(v));
  };

  for (const row of result.rows)
    ws.addRow(result.columns.map((c) => toCell(c.type, row.values[c.key])));

  if (result.totals) {
    const totals = result.totals;
    const firstDim = result.columns.find((c) => c.role === 'dimension');
    const r = ws.addRow(
      result.columns.map((c, i) => {
        if (c.role === 'dimension') return i === 0 || c.key === firstDim?.key ? 'Итого' : '';
        return toCell(c.type, totals[c.key]);
      }),
    );
    r.font = { bold: true };
  }
  if (result.notes.length) {
    ws.addRow([]);
    for (const n of result.notes) ws.addRow([safeCell(n)]);
  }

  result.columns.forEach((c, i) => {
    const col = ws.getColumn(i + 1);
    col.width = c.type === 'money' ? 18 : 24;
    if (c.type === 'money') col.numFmt = '#,##0.00';
  });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export function exportFileName(result: ReportResult): string {
  const period = result.period ? `${result.period.from}_${result.period.to}` : 'now';
  return `report-${result.dataset}-${period}.xlsx`;
}
