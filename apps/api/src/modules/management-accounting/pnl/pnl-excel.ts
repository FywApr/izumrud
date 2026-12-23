import ExcelJS from 'exceljs';
import type { PnlFigureSet, PnlReport, PnlRevenueReport, PnlRow } from '@izumrud/shared';
import { safeCell } from '../../payroll/reports.service.js';

const NUMERIC_KEYS = [
  'charged',
  'chargedQuestioned',
  'discounts',
  'recalculations',
  'otherAdjustments',
  'paid',
  'refunds',
  'writeOffs',
  'priorPeriodCorrections',
  'incomeAfterCorrections',
] as const;

export const REVENUE_EXCEL_HEADER_ROW = 5;

const cell = (v: string | null | undefined): string | number => {
  if (v === null || v === undefined) return '';
  const n = Number(v);
  return Number.isNaN(n) ? safeCell(v) : n;
};

function figureCells(f: PnlFigureSet): (string | number)[] {
  return NUMERIC_KEYS.map((k) =>
    k === 'chargedQuestioned' ? 'н/д' : cell(f[k as keyof PnlFigureSet]),
  );
}

function rowLabel(r: PnlRow): [string, string] {
  return r.level === 'BRANCH'
    ? [safeCell(r.branchName), 'Итого по филиалу']
    : [safeCell(r.branchName), safeCell(r.directionName ?? '')];
}

function addSheet(
  wb: ExcelJS.Workbook,
  name: string,
  report: PnlRevenueReport,
  pick: (r: PnlRow) => PnlFigureSet,
  totals: PnlFigureSet,
  subtitle: string,
) {
  const ws = wb.addWorksheet(name.slice(0, 31));
  ws.addRow([`Отчёт по выручке для ОПиУ — ${report.organizationName}`]).font = {
    bold: true,
    size: 13,
  };
  ws.addRow([`Месяц: ${report.month.slice(0, 7)} · ${subtitle}`]);
  ws.addRow([
    `Сформировано ${new Date(report.generatedAt).toLocaleString('ru-RU', { timeZone: 'Asia/Almaty' })}`,
  ]);
  ws.addRow([]);
  const header = ws.addRow(['Филиал', 'Направление', ...report.columns.map((c) => c.label)]);
  header.font = { bold: true };
  for (const r of report.rows) ws.addRow([...rowLabel(r), ...figureCells(pick(r))]);
  const t = ws.addRow(['Итого', '', ...figureCells(totals)]);
  t.font = { bold: true };
  ws.addRow([]);
  for (const u of report.unavailable) ws.addRow([safeCell(u.message)]);
  for (const w of report.warnings) ws.addRow([safeCell(w.message)]);
  ws.getColumn(1).width = 28;
  ws.getColumn(2).width = 24;
  for (let i = 3; i <= report.columns.length + 2; i++) {
    ws.getColumn(i).width = 20;
    ws.getColumn(i).numFmt = '#,##0.00';
  }
}

/**
 * Excel «Отчёт по выручке для ОПиУ» строится из того же `PnlRevenueReport`, что и JSON: значения совпадают
 * до тиына. Для зафиксированного месяца — три листа: итого, «На дату фиксации», «Корректировки после фиксации».
 */
export async function buildRevenueWorkbook(report: PnlRevenueReport): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'IZUMRUD';
  addSheet(
    wb,
    'Итого с учётом корректировок',
    report,
    (r) => r.figures,
    report.totals,
    report.fixation ? 'итого с учётом корректировок' : 'по текущим данным',
  );
  if (report.fixation && report.totalsFixation) {
    const tf = report.totalsFixation;
    addSheet(
      wb,
      'На дату фиксации',
      report,
      (r) => r.fixation?.atFixation ?? r.figures,
      tf.atFixation,
      `на дату фиксации ${report.fixation.fixedAt}`,
    );
    addSheet(
      wb,
      'Корректировки после фиксации',
      report,
      (r) => r.fixation?.afterFixation ?? r.figures,
      tf.afterFixation,
      'корректировки после фиксации',
    );
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

// ---------------------------------------------------------------------------
// Полный ОПиУ (ТЗ 2.5.16)
// ---------------------------------------------------------------------------

/** Строки отчёта: группа, подпись, ключ показателя. Порядок — как в `PnlFigureSet` (одна формула, без пересчёта). */
const PNL_LINES: { key: keyof PnlFigureSet; label: string; bold?: boolean; ref?: boolean }[] = [
  { key: 'charged', label: 'Доход: начислено за оказанные услуги' },
  { key: 'recalculations', label: 'Перерасчёты (уменьшают доход)' },
  { key: 'otherAdjustments', label: 'Прочие корректировки' },
  { key: 'incomeAfterCorrections', label: 'Доход после корректировок', bold: true },
  { key: 'expensesRegistry', label: 'Расходы реестра' },
  { key: 'expensesPayrollManual', label: 'Зарплата (ручной ввод)' },
  { key: 'expensesNetworkWide', label: 'Общесетевые расходы (не распределены)' },
  { key: 'expensesFot', label: 'ФОТ проведённого расчёта' },
  { key: 'expensesAllocatedNetwork', label: 'Распределённая доля общесетевых расходов' },
  { key: 'expensesTotal', label: 'Расходы всего', bold: true },
  {
    key: 'financialResult',
    label: 'Финансовый результат (предварительный)',
    bold: true,
  },
  { key: 'voucherFunding', label: 'Справочно: ваучерное финансирование', ref: true },
  { key: 'discounts', label: 'Справочно: скидки (уже учтены в начислено)', ref: true },
  { key: 'writeOffs', label: 'Справочно: списания долгов', ref: true },
  { key: 'debt', label: 'Справочно: задолженность по начислениям месяца', ref: true },
  { key: 'paid', label: 'Справочно: оплаты месяца (деньги)', ref: true },
  { key: 'refunds', label: 'Справочно: возвраты месяца (деньги)', ref: true },
  { key: 'priorPeriodCorrections', label: 'Справочно: корректировки прошлых периодов', ref: true },
];

function pnlSheet(
  wb: ExcelJS.Workbook,
  name: string,
  report: PnlReport,
  subtitle: string,
  total: PnlFigureSet,
  pick: (r: PnlRow) => PnlFigureSet,
) {
  const ws = wb.addWorksheet(name.slice(0, 31));
  ws.addRow([`Отчёт о прибылях и убытках — ${safeCell(report.organizationName)}`]).font = {
    bold: true,
    size: 13,
  };
  ws.addRow([
    `Месяц: ${report.month.slice(0, 7)} · ${subtitle} · методика ${report.methodologyVersion}`,
  ]);
  ws.addRow([
    `Сформировано ${new Date(report.generatedAt).toLocaleString('ru-RU', { timeZone: 'Asia/Almaty' })}`,
  ]);
  ws.addRow([]);
  const branches = report.rows.filter((r) => r.level === 'BRANCH');
  ws.addRow([
    'Показатель',
    report.scope.orgLevel ? 'Итого по организации' : 'Итого по доступным филиалам',
    ...branches.map((b) => safeCell(b.branchName)),
  ]).font = { bold: true };
  for (const line of PNL_LINES) {
    const row = ws.addRow([
      line.label,
      cellOrNd(total[line.key]),
      ...branches.map((b) => cellOrNd(pick(b)[line.key])),
    ]);
    if (line.bold) row.font = { bold: true };
    if (line.ref) row.font = { italic: true, color: { argb: 'FF666666' } };
  }
  ws.addRow([]);
  ws.addRow([
    'Результат филиала — до общесетевых расходов и ФОТ (они не распределены по филиалам).',
  ]);
  ws.getColumn(1).width = 58;
  for (let i = 2; i <= branches.length + 2; i++) {
    ws.getColumn(i).width = 22;
    ws.getColumn(i).numFmt = '#,##0.00';
  }
  ws.views = [{ state: 'frozen', xSplit: 1, ySplit: 5 }];
  return ws;
}

/** `null` — «н/д» (величина недоступна по правам, области или методике), не 0. */
function cellOrNd(v: string | null | undefined): string | number {
  if (v === null || v === undefined) return 'н/д';
  const n = Number(v);
  return Number.isNaN(n) ? safeCell(v) : n;
}

/**
 * Excel полного ОПиУ строится из того же `PnlReport`, что и JSON (`GET /pnl`): значения совпадают до тиына,
 * второй формулы нет. Для зафиксированного месяца — листы «На дату фиксации», «Корректировки после фиксации»,
 * «Итого» (ТЗ 2.5.16); справочные листы: направления, ФОТ, предупреждения и недоступные показатели.
 */
export async function buildPnlWorkbook(report: PnlReport): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'IZUMRUD';
  if (report.fixation && report.totalsFixation) {
    const tf = report.totalsFixation;
    pnlSheet(
      wb,
      'На дату фиксации',
      report,
      `на дату фиксации ${report.fixation.fixedAt}`,
      tf.atFixation,
      (r) => r.fixation?.atFixation ?? r.figures,
    );
    pnlSheet(
      wb,
      'Корректировки после фиксации',
      report,
      'корректировки после фиксации',
      tf.afterFixation,
      (r) => r.fixation?.afterFixation ?? r.figures,
    );
    pnlSheet(
      wb,
      'Итого',
      report,
      'итого с учётом корректировок',
      tf.total,
      (r) => r.fixation?.total ?? r.figures,
    );
  } else {
    pnlSheet(
      wb,
      'ОПиУ',
      report,
      'по текущим данным (месяц не зафиксирован)',
      report.totals,
      (r) => r.figures,
    );
  }

  const dir = wb.addWorksheet('По направлениям');
  dir.addRow([
    'Филиал',
    'Направление',
    'Начислено',
    'Перерасчёты',
    'Прочие корректировки',
    'Доход после корректировок',
  ]).font = { bold: true };
  for (const r of report.rows.filter((x) => x.level === 'DIRECTION')) {
    const f = r.figures;
    dir.addRow([
      safeCell(r.branchName),
      safeCell(r.directionName ?? 'Без направления'),
      cellOrNd(f.charged),
      cellOrNd(f.recalculations),
      cellOrNd(f.otherAdjustments),
      cellOrNd(f.incomeAfterCorrections),
    ]);
  }
  dir.getColumn(1).width = 28;
  dir.getColumn(2).width = 26;
  for (let i = 3; i <= 6; i++) {
    dir.getColumn(i).width = 22;
    dir.getColumn(i).numFmt = '#,##0.00';
  }

  const info = wb.addWorksheet('ФОТ и примечания');
  if (report.fot) {
    const fotLabel =
      report.fot.status === 'POSTED'
        ? 'Проведён'
        : report.fot.status === 'NOT_POSTED'
          ? 'Зарплата не проведена'
          : 'Расчёта нет';
    info.addRow(['ФОТ', fotLabel]).font = { bold: true };
    info.addRow(['Начислено по ведомостям', cellOrNd(report.fot.accrued)]);
    info.addRow(['Налоги работодателя', cellOrNd(report.fot.employerTaxes)]);
    info.addRow(['ФОТ всего', cellOrNd(report.fot.total)]);
  } else {
    info.addRow(['ФОТ', 'н/д (нет права на просмотр зарплаты и ФОТ)']);
  }
  if (report.positiveBalances !== null)
    info.addRow([
      'Положительные остатки лицевых счетов (не доход)',
      cellOrNd(report.positiveBalances),
    ]);
  info.addRow([]);
  for (const w of report.warnings) info.addRow([safeCell(w.message)]);
  for (const u of report.unavailable) info.addRow([safeCell(u.message)]);
  info.getColumn(1).width = 60;
  info.getColumn(2).width = 28;
  return Buffer.from(await wb.xlsx.writeBuffer());
}
