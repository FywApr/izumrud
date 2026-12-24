import { PAY_TYPE_LABELS } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { Money } from '@/components/finance/finance-ui';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { toApiError } from '@/shared/api/errors';
import { payrollCalcApi } from '@/shared/api/payroll-calc-api';
import { useMessages } from '@/shared/i18n';
import { formatMonthLabel } from '../settings/payroll-format';
import { PayoutStatusBadge, PeriodStatusBadge } from './accruals-ui';
import { showsDebts, type PayrollRights } from './accruals-utils';
import { PayoutsBlock } from '../payouts/PayoutsBlock';
import { CommentsBlock, CorrectionsBlock, OneOffBlock } from './StatementActions';
import { StatementLines } from './StatementLines';

/** Боковая панель ведомости (ТЗ 2.3.17): состав зависит от типа оплаты, общий итог «начислено → налоги → к выплате». */
export function StatementSheet({
  id,
  organizationId,
  rights,
  onClose,
}: {
  id: string | null;
  organizationId: string;
  rights: PayrollRights;
  onClose: () => void;
}) {
  const all = useMessages();
  const home = all.home;
  const m = all.pay.acc;
  const p = m.panel;
  const q = useQuery({
    queryKey: ['payroll-calc', 'statement', id],
    queryFn: () => payrollCalcApi.statement(id!),
    enabled: id !== null,
  });
  const d = q.data;
  // OWN — собственная ведомость: внутренние разделы (основание по детям, корректировки, разовые, примечания) скрыты.
  const own = d?.projection === 'OWN';
  return (
    <Sheet open={id !== null} onOpenChange={(o) => !o && onClose()}>
      <SheetContent
        className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-2xl lg:data-[side=right]:max-w-[720px]"
        data-testid="statement-sheet"
      >
        <SheetHeader>
          <SheetTitle>{d ? d.employeeName : p.title}</SheetTitle>
          <SheetDescription>
            {d ? p.description(formatMonthLabel(d.month)) : p.title}
          </SheetDescription>
        </SheetHeader>
        <div className="space-y-5 px-4 pb-6">
          {q.isPending && id ? <LoadingSkeleton variant="card" /> : null}
          {q.isError ? (
            <ErrorState
              title={p.loadFailed}
              description={toApiError(q.error).message}
              onRetry={() => void q.refetch()}
            />
          ) : null}
          {d ? (
            <>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <PeriodStatusBadge status={d.periodStatus} />
                <span>
                  {p.payType}: {d.payType ? PAY_TYPE_LABELS[d.payType] : m.table.noPayType}
                </span>
                <span className="text-muted-foreground">
                  {d.positionName ?? ''} {d.departmentName ? `· ${d.departmentName}` : ''}
                </span>
              </div>
              {!d.isCurrent ? (
                <p role="status" className="rounded-lg border bg-muted/40 p-2 text-sm">
                  {p.notCurrent}
                </p>
              ) : null}
              {showsDebts(d.payType) ? (
                <dl
                  className="grid grid-cols-1 gap-2 rounded-xl border bg-muted/20 p-3 text-sm sm:grid-cols-3"
                  data-testid="debts-summary"
                  aria-label={p.summary}
                >
                  <div>
                    <dt className="text-xs text-muted-foreground">{p.actualBasis}</dt>
                    <dd>
                      <Money value={d.actualBasis} />
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">{p.expected}</dt>
                    <dd>
                      <Money value={d.expectedIfAllPaid} />
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">{p.difference}</dt>
                    <dd>
                      <Money value={d.difference} strong />
                    </dd>
                  </div>
                </dl>
              ) : null}
              {typeof d.snapshot['reversalCarried'] === 'string' &&
              /[1-9]/.test(d.snapshot['reversalCarried']) ? (
                <p
                  role="status"
                  className="rounded-lg border border-sky-300/60 bg-sky-50/60 p-2 text-sm"
                  data-testid="reversal-carried"
                >
                  {home.warnings.REVERSAL_CARRIED}
                </p>
              ) : null}
              <StatementLines lines={d.lines} payType={d.payType} own={own} />
              <dl
                className="space-y-1 rounded-xl border bg-accent/30 p-3 text-sm"
                data-testid="statement-totals"
                aria-label={p.totalsTitle}
              >
                <div className="flex justify-between gap-3">
                  <dt>{p.accrued}</dt>
                  <dd>
                    <Money value={d.accrued} strong />
                  </dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt>{p.taxes}</dt>
                  <dd>
                    <Money value={d.taxes} />
                  </dd>
                </div>
                <div className="flex justify-between gap-3 border-t pt-1 text-base font-semibold">
                  <dt>{p.net}</dt>
                  <dd>
                    <Money value={d.net} strong />
                  </dd>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
                  <dt>{p.payoutStatus}</dt>
                  <dd>
                    {d.payoutStatus ? (
                      <PayoutStatusBadge status={d.payoutStatus} />
                    ) : (
                      p.payoutPending
                    )}
                  </dd>
                </div>
                {d.payoutStatus && d.paid !== null && d.paid !== undefined ? (
                  <div className="flex justify-between gap-3 text-xs">
                    <dt>{p.paid}</dt>
                    <dd>
                      <Money value={d.paid} />
                    </dd>
                  </div>
                ) : null}
                {d.payoutStatus && d.remaining !== null && d.remaining !== undefined ? (
                  <div className="flex justify-between gap-3 text-xs">
                    <dt>{p.remaining}</dt>
                    <dd>
                      <Money value={d.remaining} />
                    </dd>
                  </div>
                ) : null}
              </dl>
              {!own && d.notes.length > 0 ? (
                <ul
                  className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground"
                  aria-label={p.notes}
                >
                  {d.notes.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              ) : null}
              <PayoutsBlock detail={d} />
              <CommentsBlock
                detail={d}
                canComment={!own && (rights.canApprove || rights.canCorrect)}
              />
              {own ? null : (
                <>
                  <CorrectionsBlock detail={d} canEdit={rights.canCorrect && d.isCurrent} />
                  <OneOffBlock detail={d} organizationId={organizationId} rights={rights} />
                </>
              )}
            </>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
