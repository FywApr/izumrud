import { Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import {
  PERMISSIONS,
  VOUCHER_CATEGORIES,
  VOUCHER_REPORT_COLUMNS,
  type TimesheetCellStatus,
  type VoucherReport,
  type VoucherReportCell,
  type VoucherReportRow,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { dateOnly, fullName, parseDateOnly } from '../children-parents/shared/normalize.js';
import { PiiCryptoService } from '../children-parents/shared/pii-crypto.service.js';
import { D, ZERO, money } from '../finance/domain/money.js';
import { AttendanceService } from './attendance.service.js';
import { addDays } from './schedule-time.js';
import type { TimesheetQueryDto, VoucherReportQueryDto } from './schedule.dto.js';

const SYMBOL: Record<VoucherReportCell, string> = {
  PRESENT: '+',
  ABSENT: 'н',
  SICK: 'Б',
  VACATION: 'О',
  NOT_ADMITTED: 'Д',
  NOT_MARKED: '?',
};
const CELL_PRIORITY: VoucherReportCell[] = [
  'PRESENT',
  'SICK',
  'VACATION',
  'ABSENT',
  'NOT_ADMITTED',
  'NOT_MARKED',
];

function monthBounds(month: string) {
  const from = `${month}-01`;
  const next = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1));
  const to = addDays(next.toISOString().slice(0, 10), -1);
  return { from, to };
}

/**
 * «Отчёт по ваучерам за месяц» (Доработки 17.12.2026, В1-б): универсальная выгрузка по полям из
 * текста заказчика до получения формы оператора (Q-FB17-17). Посещаемость и «проведено» — те же,
 * что в табеле (ПО1); сумма к оплате — ваучерное финансирование начислений месяца; «номер ваучера» —
 * номер заявки по ваучеру. ИИН — только при праве `children.iin.read` (иначе столбец пуст);
 * обращение журналируется без значений ИИН.
 */
@Injectable()
export class VoucherReportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly attendance: AttendanceService,
    private readonly audit: AuditService,
    private readonly crypto: PiiCryptoService,
  ) {}

  async preview(
    ctx: AccessContext,
    user: RequestUser,
    q: VoucherReportQueryDto,
    client: ClientInfo,
  ): Promise<VoucherReport> {
    const report = await this.build(ctx, q);
    await this.record(user, 'attendance.voucher_report_viewed', report, client);
    return report;
  }

  async export(
    ctx: AccessContext,
    user: RequestUser,
    q: VoucherReportQueryDto,
    client: ClientInfo,
  ): Promise<Buffer> {
    const report = await this.build(ctx, q);
    const { from, to } = monthBounds(q.month);
    const days = Number(to.slice(8, 10));
    const wb = new ExcelJS.Workbook();
    wb.creator = 'IZUMRUD';
    const ws = wb.addWorksheet('Ваучеры');
    ws.columns = [
      { header: '№', key: 'n', width: 5 },
      { header: VOUCHER_REPORT_COLUMNS.child, key: 'child', width: 32 },
      { header: VOUCHER_REPORT_COLUMNS.iin, key: 'iin', width: 16 },
      { header: VOUCHER_REPORT_COLUMNS.voucherNumber, key: 'voucher', width: 24 },
      { header: 'Филиал', key: 'branch', width: 22 },
      { header: 'Группа', key: 'group', width: 24 },
      ...Array.from({ length: days }, (_, i) => ({
        header: String(i + 1),
        key: `d${i + 1}`,
        width: 4,
      })),
      { header: VOUCHER_REPORT_COLUMNS.heldLessons, key: 'held', width: 12 },
      { header: VOUCHER_REPORT_COLUMNS.amountToPay, key: 'amount', width: 16 },
    ];
    ws.getRow(1).font = { bold: true };
    report.rows.forEach((r, i) => {
      const row: Record<string, string | number> = {
        n: i + 1,
        child: r.child.fullName,
        iin: r.iin ?? '',
        voucher: r.voucherNumber ?? '',
        branch: r.branch.name,
        group: r.group ?? '',
        held: r.heldLessons,
        amount: Number(r.amountToPay),
      };
      for (let d = 1; d <= days; d++) {
        const cell = r.attendance[String(d)];
        row[`d${d}`] = cell ? SYMBOL[cell] : '';
      }
      ws.addRow(row);
    });
    const totals = ws.addRow({
      child: 'Итого',
      held: report.totals.heldLessons,
      amount: Number(report.totals.amountToPay),
    });
    totals.font = { bold: true };
    ws.getColumn('amount').numFmt = '#,##0.00';
    ws.views = [{ state: 'frozen', ySplit: 1, xSplit: 2 }];
    ws.addRow({});
    ws.addRow({
      child: `Обозначения: + присутствовал, н пропуск, Б болезнь, О отпуск, Д не допущен, ? не отмечено. Период ${from} — ${to}.`,
    });
    await this.record(user, 'attendance.voucher_report_exported', report, client);
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  private async build(ctx: AccessContext, q: VoucherReportQueryDto): Promise<VoucherReport> {
    if (
      !ctx.has(PERMISSIONS.ATTENDANCE_READ) ||
      (!ctx.has(PERMISSIONS.FINANCE_READ) && !ctx.has(PERMISSIONS.FINANCE_CHARGES_READ))
    )
      throw AppException.forbidden();
    const { from, to } = monthBounds(q.month);
    const services = await this.prisma.childService.findMany({
      where: {
        OR: [
          { paymentType: { in: ['VOUCHER', 'VOUCHER_WITH_SURCHARGE'] } },
          { category: { in: [...VOUCHER_CATEGORIES] } },
        ],
        startDate: { lte: parseDateOnly(to) },
        AND: [{ OR: [{ endedOn: null }, { endedOn: { gte: parseDateOnly(from) } }] }],
        ...(q.branchId ? { branchId: q.branchId } : {}),
      },
      orderBy: [{ branchId: 'asc' }, { createdAt: 'asc' }],
      select: {
        id: true,
        organizationId: true,
        branchId: true,
        childId: true,
        groupId: true,
        category: true,
        paymentType: true,
        startDate: true,
        endedOn: true,
        voucherApplicationNumber: true,
        tariff: { select: { name: true } },
        group: { select: { name: true } },
        branch: { select: { id: true, name: true } },
        child: {
          select: {
            id: true,
            code: true,
            lastName: true,
            firstName: true,
            middleName: true,
            iinEncrypted: true,
            iinKeyVersion: true,
          },
        },
      },
    });
    const allowed = services.filter(
      (s) =>
        ctx.canAccess(PERMISSIONS.ATTENDANCE_READ, s) &&
        (ctx.canAccess(PERMISSIONS.FINANCE_READ, s) ||
          ctx.canAccess(PERMISSIONS.FINANCE_CHARGES_READ, s)),
    );
    if (q.branchId && services.length > 0 && allowed.length === 0) throw AppException.forbidden();
    const funding = await this.prisma.charge.groupBy({
      by: ['serviceId'],
      where: {
        serviceId: { in: allowed.map((s) => s.id) },
        period: parseDateOnly(from),
      },
      _sum: { voucherFundingAmount: true },
    });
    const fundingBy = new Map(funding.map((f) => [f.serviceId, f._sum.voucherFundingAmount]));

    // Отметки — из табеля (одна реализация), по филиалам услуг.
    const branchIds = [...new Set(allowed.map((s) => s.branchId))];
    const sheet = (
      await Promise.all(
        branchIds.map((branchId) =>
          this.attendance.timesheetRowsDetailed(ctx, {
            from,
            to,
            branchId,
            page: 1,
            pageSize: 50,
          } as TimesheetQueryDto),
        ),
      )
    ).flat();
    const byChild = new Map<string, typeof sheet>();
    for (const r of sheet) byChild.set(r.child.id, [...(byChild.get(r.child.id) ?? []), r]);

    let iinIncluded = false;
    let totalHeld = 0;
    let totalAmount = ZERO;
    const rows: VoucherReportRow[] = allowed.map((s) => {
      const start = dateOnly(s.startDate);
      const end = s.endedOn ? dateOnly(s.endedOn) : null;
      const lessons = (byChild.get(s.childId) ?? []).filter(
        (r) =>
          r.date >= start &&
          (!end || r.date <= end) &&
          (s.groupId === null || r.groupId === s.groupId) &&
          r.status !== 'CANCELLED' &&
          r.status !== 'HOLIDAY',
      );
      const attendance: Record<string, VoucherReportCell> = {};
      for (const l of lessons) {
        const day = String(Number(l.date.slice(8, 10)));
        const cell = l.status as Exclude<TimesheetCellStatus, 'CANCELLED' | 'HOLIDAY'>;
        const prev = attendance[day];
        if (!prev || CELL_PRIORITY.indexOf(cell) < CELL_PRIORITY.indexOf(prev))
          attendance[day] = cell;
      }
      // «Проведено» (ПО1): занятие состоялось (отмечены все ожидаемые) и ребёнок присутствовал.
      const held = lessons.filter((l) => l.held && l.status === 'PRESENT').length;
      totalHeld += held;
      const amount = money(D(fundingBy.get(s.id) ?? 0));
      totalAmount = totalAmount.add(amount);
      const canIin = ctx.canAccess(PERMISSIONS.CHILDREN_IIN_READ, s);
      let iin: string | null = null;
      if (canIin && s.child.iinEncrypted && s.child.iinKeyVersion) {
        iin = this.crypto.decryptIin(s.child.iinEncrypted, s.child.iinKeyVersion);
        iinIncluded = true;
      }
      const paymentType: VoucherReportRow['paymentType'] =
        s.paymentType === 'VOUCHER_WITH_SURCHARGE' || s.category === 'VOUCHER_WITH_SURCHARGE'
          ? 'VOUCHER_WITH_SURCHARGE'
          : 'VOUCHER';
      return {
        child: { id: s.child.id, fullName: fullName(s.child), code: s.child.code },
        iin,
        voucherNumber: s.voucherApplicationNumber,
        branch: s.branch,
        group: s.group?.name ?? null,
        tariff: s.tariff.name,
        paymentType,
        attendance,
        heldLessons: held,
        amountToPay: amount,
      };
    });
    rows.sort((a, b) => a.child.fullName.localeCompare(b.child.fullName));
    return {
      month: q.month,
      branchId: q.branchId ?? null,
      iinIncluded,
      rows,
      totals: {
        rows: rows.length,
        heldLessons: totalHeld,
        amountToPay: money(totalAmount),
      },
    };
  }

  /** Журнал обращения: без значений ИИН — только признак и число строк. */
  private async record(
    user: RequestUser,
    action: string,
    report: VoucherReport,
    client: ClientInfo,
  ) {
    await this.audit.record({
      actorUserId: user.id,
      action,
      entityType: 'Attendance',
      data: {
        month: report.month,
        branchId: report.branchId,
        rows: report.rows.length,
        iinIncluded: report.iinIncluded,
      },
      client,
    });
  }
}
