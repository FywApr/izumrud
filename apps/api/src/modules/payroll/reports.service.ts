import { Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import {
  PAYOUT_STATUS_LABELS,
  PAYROLL_PAYOUT_AUDIT_ACTIONS,
  PAYROLL_PERIOD_STATUS_LABELS,
  PAY_TYPE_LABELS,
  PERMISSIONS,
  type PayrollExportKind,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { PayoutsService } from './payouts.service.js';
import { assertAnyPayrollAccess, assertPermission, canSeeAmounts } from './periods.service.js';
import { StatementsService, type StatementListQuery } from './statements.service.js';

const P = PERMISSIONS;
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Защита от формул Excel: строка, начинающаяся с = + - @ (или табуляции/CR), выводится как текст. */
export function safeCell(v: string | null | undefined): string {
  const s = v ?? '';
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

export type ExportQuery = Omit<StatementListQuery, 'page' | 'pageSize'>;

/**
 * Excel-выгрузки зарплаты (ТЗ 2.3.16). Данные берутся теми же методами, что и экран (фильтры, область,
 * сокрытие сумм без payroll.read), файл формируется на сервере и отдаётся только аутентифицированному
 * пользователю с правом payroll.export; публичных ссылок и хранения файлов нет.
 */
@Injectable()
export class PayrollReportsService {
  constructor(
    private readonly statements: StatementsService,
    private readonly payouts: PayoutsService,
    private readonly audit: AuditService,
  ) {}

  async export(
    ctx: AccessContext,
    user: RequestUser,
    kind: PayrollExportKind,
    q: ExportQuery,
    client: ClientInfo,
  ): Promise<{ buffer: Buffer; fileName: string; contentType: string }> {
    assertAnyPayrollAccess(ctx, q.organizationId);
    assertPermission(ctx, P.PAYROLL_EXPORT, q.organizationId);
    const wb = new ExcelJS.Workbook();
    wb.creator = 'IZUMRUD';
    let rowsCount: number;
    if (kind === 'statements') rowsCount = await this.statementsSheet(ctx, wb, q);
    else rowsCount = await this.payoutsSheet(ctx, wb, q);
    await this.audit.record({
      actorUserId: user.id,
      action: PAYROLL_PAYOUT_AUDIT_ACTIONS.EXPORTED,
      entityType: 'PayrollPeriod',
      organizationId: q.organizationId,
      data: {
        kind,
        month: q.month,
        rows: rowsCount,
        filters: {
          employeeId: q.employeeId ?? null,
          departmentId: q.departmentId ?? null,
          positionId: q.positionId ?? null,
          branchId: q.branchId ?? null,
          payType: q.payType ?? null,
          status: q.status ?? null,
          payoutStatus: q.payoutStatus ?? null,
          search: q.search ? true : false,
        },
      },
      client,
    });
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    return { buffer, fileName: `payroll-${kind}-${q.month.slice(0, 7)}.xlsx`, contentType: XLSX };
  }

  private async statementsSheet(ctx: AccessContext, wb: ExcelJS.Workbook, q: ExportQuery) {
    const { amounts, period, rows, assignOf, payout } = await this.statements.collect(ctx, q);
    const ws = wb.addWorksheet('Ведомости');
    ws.addRow([`Расчёт зарплаты за ${q.month.slice(0, 7)}`]).font = { bold: true, size: 13 };
    ws.addRow([`Статус периода: ${PAYROLL_PERIOD_STATUS_LABELS[period?.status ?? 'DRAFT']}`]);
    ws.addRow([]);
    const columns: { label: string; money?: boolean; width: number }[] = [
      { label: 'Сотрудник', width: 32 },
      { label: 'Табельный №', width: 14 },
      { label: 'Должность', width: 24 },
      { label: 'Подразделение', width: 24 },
      { label: 'Филиал', width: 24 },
      { label: 'Тип оплаты', width: 22 },
    ];
    if (amounts)
      columns.push(
        ...[
          'Начислено',
          'Налоги',
          'К выплате',
          'Итог по факту',
          'Итог, если все оплатили',
          'Разница',
          'Выплачено',
          'Остаток',
        ].map((label) => ({ label, money: true, width: 18 })),
      );
    columns.push({ label: 'Статус выплаты', width: 18 });
    ws.addRow(columns.map((c) => c.label)).font = { bold: true };
    for (const r of rows) {
      const a = assignOf.get(r.employeeId);
      const po = payout.get(r.id);
      const name = [r.employee.lastName, r.employee.firstName, r.employee.middleName]
        .filter(Boolean)
        .join(' ');
      const cells: (string | number)[] = [
        safeCell(name),
        safeCell(r.employee.personnelNumber),
        safeCell(a?.position.name),
        safeCell(a?.department?.name),
        safeCell(a?.branch.name),
        r.payType ? PAY_TYPE_LABELS[r.payType] : '',
      ];
      if (amounts)
        cells.push(
          ...[r.accrued, r.taxes, r.net, r.actualBasis, r.expectedIfAllPaid, r.difference].map(
            (v) => Number(v.toFixed(2)),
          ),
          po ? Number(po.paid) : '',
          po ? Number(po.remaining) : '',
        );
      cells.push(po ? PAYOUT_STATUS_LABELS[po.status] : '');
      ws.addRow(cells);
    }
    columns.forEach((c, i) => {
      const col = ws.getColumn(i + 1);
      col.width = c.width;
      if (c.money) col.numFmt = '#,##0.00';
    });
    return rows.length;
  }

  private async payoutsSheet(ctx: AccessContext, wb: ExcelJS.Workbook, q: ExportQuery) {
    if (!canSeeAmounts(ctx, q.organizationId)) throw AppException.forbidden();
    const items = await this.payouts.register(ctx, q.organizationId, q.month, q.employeeId);
    const ws = wb.addWorksheet('Выплаты');
    ws.addRow([`Реестр выплат за ${q.month.slice(0, 7)}`]).font = { bold: true, size: 13 };
    ws.addRow([]);
    const head = [
      'Сотрудник',
      'Табельный №',
      'Операция',
      'Сумма',
      'Дата',
      'Способ',
      'Реквизиты',
      'Автор',
      'Причина отмены',
    ];
    ws.addRow(head).font = { bold: true };
    for (const p of items)
      ws.addRow([
        safeCell(p.employeeName),
        safeCell(p.personnelNumber),
        p.kind === 'PAYOUT' ? (p.reversed ? 'Выплата (отменена)' : 'Выплата') : 'Отмена выплаты',
        Number(p.amount),
        p.paidOn,
        safeCell(p.method),
        safeCell(p.reference),
        safeCell(p.authorName),
        safeCell(p.reason),
      ]);
    ws.getColumn(4).numFmt = '#,##0.00';
    [32, 14, 20, 16, 12, 18, 22, 24, 30].forEach((w, i) => (ws.getColumn(i + 1).width = w));
    return items.length;
  }
}
