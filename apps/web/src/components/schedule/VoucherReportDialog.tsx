import { PERMISSIONS, type VoucherReportCell, type VoucherReportRow } from '@izumrud/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Download, FileSpreadsheet } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { MonthField } from '@/components/common/MonthField';
import { Money } from '@/components/finance/finance-ui';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { accessBranchesApi } from '@/shared/api/children-api';
import { toApiError } from '@/shared/api/errors';
import { attendanceApi } from '@/shared/api/schedule-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { saveBlob, todayInAlmaty } from '@/shared/lib/files';
import { FieldSelect } from './FieldSelect';

const ALL = '__all__';

/** Дни месяца с отметками по возрастанию. */
function attendanceDays(row: VoucherReportRow): [string, VoucherReportCell][] {
  return Object.entries(row.attendance).sort((a, b) => Number(a[0]) - Number(b[0]));
}

/**
 * «Отчёт по ваучерам за месяц» (В1-б): предпросмотр по детям на ваучере и выгрузка в Excel.
 * Нужны права на посещаемость и финансы; ИИН выводится только при праве, иначе «скрыт».
 */
export function VoucherReportButton() {
  const { can } = useAuth();
  const t = useMessages().sp.voucher;
  const [open, setOpen] = useState(false);
  if (!can(PERMISSIONS.ATTENDANCE_READ) || !can(PERMISSIONS.FINANCE_READ)) return null;
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)} data-testid="voucher-report-open">
        <FileSpreadsheet aria-hidden />
        {t.open}
      </Button>
      {open ? <VoucherReportDialog onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function VoucherReportDialog({ onClose }: { onClose: () => void }) {
  const sp = useMessages().sp;
  const t = sp.voucher;
  const retry = sp.accept.retry;
  const [month, setMonth] = useState(todayInAlmaty().slice(0, 7));
  const [branchId, setBranchId] = useState(ALL);
  const branches = useQuery({
    queryKey: ['access-branches', 'attendance.read'],
    queryFn: () => accessBranchesApi.list('attendance.read'),
  });
  const query = { month, branchId: branchId === ALL ? undefined : branchId };
  const report = useQuery({
    queryKey: ['attendance', 'voucher-report', query],
    queryFn: () => attendanceApi.voucherReport(query),
    enabled: /^\d{4}-\d{2}$/.test(month),
  });
  const download = useMutation({
    mutationFn: () => attendanceApi.exportVoucherReport(query),
    onSuccess: (blob) => {
      saveBlob(blob, `voucher_report_${month}.xlsx`);
      toast.success(t.downloaded);
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  const r = report.data;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] min-w-0 overflow-y-auto sm:max-w-[min(95vw,1100px)]">
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>{t.description}</DialogDescription>
        </DialogHeader>
        <div className="flex min-w-0 flex-wrap items-end gap-3 [&>*]:min-w-0">
          <div className="w-full space-y-1.5 sm:w-auto">
            <Label htmlFor="voucher-month">{t.month}</Label>
            <MonthField id="voucher-month" label={t.month} value={month} onChange={setMonth} />
          </div>
          <div className="w-full min-w-0 flex-1 sm:min-w-56">
            <FieldSelect
              label={t.branch}
              placeholder={t.pickBranch}
              value={branchId}
              onChange={setBranchId}
              options={[
                { value: ALL, label: t.allBranches },
                ...(branches.data ?? []).map((b) => ({ value: b.id, label: b.name })),
              ]}
            />
          </div>
        </div>
        {report.isLoading ? (
          <div role="status" aria-label={t.loading}>
            <Skeleton className="h-40 w-full" />
          </div>
        ) : report.isError ? (
          <div role="alert" className="space-y-2 text-sm text-destructive">
            <p>
              {t.loadError}: {toApiError(report.error).message}
            </p>
            <Button size="sm" variant="outline" onClick={() => void report.refetch()}>
              {retry}
            </Button>
          </div>
        ) : r ? (
          r.rows.length === 0 ? (
            <p role="status" className="py-6 text-center text-sm text-muted-foreground">
              {t.empty}
            </p>
          ) : (
            <div className="min-w-0 space-y-2">
              {!r.iinIncluded ? (
                <p className="text-xs text-muted-foreground">{t.iinHiddenNote}</p>
              ) : null}
              <p className="text-xs text-muted-foreground">{t.legend}</p>
              <div className="overflow-x-auto rounded-lg border" data-testid="voucher-report-table">
                <Table>
                  <caption className="sr-only">{t.title}</caption>
                  <TableHeader>
                    <TableRow>
                      <TableHead scope="col" className="sticky left-0 z-10 bg-background">
                        {t.child}
                      </TableHead>
                      <TableHead scope="col">{t.iin}</TableHead>
                      <TableHead scope="col">{t.voucherNumber}</TableHead>
                      <TableHead scope="col">{t.attendance}</TableHead>
                      <TableHead scope="col" className="text-right">
                        {t.held}
                      </TableHead>
                      <TableHead scope="col" className="text-right">
                        {t.amount}
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {r.rows.map((row) => (
                      <VoucherRow
                        key={`${row.child.id}-${row.tariff}`}
                        row={row}
                        showIin={r.iinIncluded}
                      />
                    ))}
                  </TableBody>
                  <TableFooter>
                    <TableRow>
                      <TableCell colSpan={3} className="font-medium">
                        {t.totals} · {t.totalRows(r.totals.rows)}
                      </TableCell>
                      <TableCell />
                      <TableCell className="text-right font-medium tabular-nums">
                        {r.totals.heldLessons}
                      </TableCell>
                      <TableCell className="text-right">
                        <Money value={r.totals.amountToPay} strong />
                      </TableCell>
                    </TableRow>
                  </TableFooter>
                </Table>
              </div>
            </div>
          )
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t.close}
          </Button>
          <Button
            onClick={() => download.mutate()}
            disabled={!r || download.isPending}
            data-testid="voucher-report-download"
          >
            <Download aria-hidden />
            {download.isPending ? t.downloading : t.download}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function VoucherRow({ row, showIin }: { row: VoucherReportRow; showIin: boolean }) {
  const t = useMessages().sp.voucher;
  const days = attendanceDays(row);
  return (
    <TableRow>
      <TableCell className="sticky left-0 z-10 min-w-40 bg-background">
        <span className="block font-medium break-words">{row.child.fullName}</span>
        <span className="block text-xs text-muted-foreground">
          {[row.branch.name, row.group, row.tariff].filter(Boolean).join(' · ')}
        </span>
      </TableCell>
      <TableCell className="tabular-nums">
        {showIin && row.iin ? (
          row.iin
        ) : (
          <span className="text-muted-foreground">{t.iinHidden}</span>
        )}
      </TableCell>
      <TableCell className="break-all">{row.voucherNumber ?? '—'}</TableCell>
      <TableCell className="min-w-56">
        {days.length === 0 ? (
          <span className="text-xs text-muted-foreground">{t.noAttendance}</span>
        ) : (
          <ul className="flex flex-wrap gap-1">
            {days.map(([day, cell]) => (
              <li
                key={day}
                title={t.day(day, t.cells[cell])}
                aria-label={t.day(day, t.cells[cell])}
                className={`rounded border px-1 text-[11px] tabular-nums ${
                  cell === 'PRESENT'
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                    : cell === 'NOT_MARKED'
                      ? 'border-border text-muted-foreground'
                      : 'border-amber-300 bg-amber-50 text-amber-900'
                }`}
              >
                {day}
                {t.cellShort[cell]}
              </li>
            ))}
          </ul>
        )}
      </TableCell>
      <TableCell className="text-right tabular-nums">{row.heldLessons}</TableCell>
      <TableCell className="text-right">
        <Money value={row.amountToPay} />
      </TableCell>
    </TableRow>
  );
}
