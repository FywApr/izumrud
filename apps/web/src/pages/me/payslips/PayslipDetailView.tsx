import {
  LESSON_KIND_LABELS,
  PAY_TYPE_LABELS,
  PERMISSIONS,
  type PayslipCoachSection,
  type PayslipDetail,
  type PayslipLine,
} from '@izumrud/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { AlertTriangle, FileDown, FileText } from 'lucide-react';
import { Link } from 'react-router';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Money } from '@/components/finance/finance-ui';
import { Button } from '@/components/ui/button';
import { downloadBlob } from '@/shared/api/care-api';
import { toApiError } from '@/shared/api/errors';
import { payrollPayoutsApi } from '@/shared/api/payroll-payouts-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatDateTime } from '@/shared/lib/format';
import {
  LineStatusBadge,
  PayoutStatusBadge,
  PeriodStatusBadge,
} from '@/pages/payroll/accruals/accruals-ui';
import { isTemplateMissing } from '@/pages/payroll/payouts/payout-utils';
import { formatMonthLabel } from '@/pages/payroll/settings/payroll-format';
import { groupPayslipLines } from './payslip-utils';

/** Расчётный лист за период: общий блок для всех типов оплаты + блок тренера (если сервер его вернул). */
export function PayslipDetailView({ id }: { id: string }) {
  const m = useMessages().payPay.payslip;
  const q = useQuery({
    queryKey: ['payroll-payouts', 'me', 'payslip', id],
    queryFn: () => payrollPayoutsApi.myPayslip(id),
    retry: false,
  });
  if (q.isPending) return <LoadingSkeleton variant="card" />;
  if (q.isError) {
    const e = toApiError(q.error);
    if (e.status === 404 || e.status === 403)
      return (
        <div data-testid="payslip-not-found">
          <EmptyState icon={FileText} title={m.notFound} />
        </div>
      );
    return (
      <ErrorState
        title={m.loadFailed}
        description={e.message}
        requestId={e.requestId}
        onRetry={() => void q.refetch()}
      />
    );
  }
  return <PayslipBody d={q.data} />;
}

function PayslipBody({ d }: { d: PayslipDetail }) {
  const m = useMessages().payPay.payslip;
  const blocks = useMessages().pay.acc.panel.blocks;
  const { can } = useAuth();
  const sections = groupPayslipLines(d.lines);
  return (
    <article className="space-y-5" aria-labelledby="payslip-title" data-testid="payslip-detail">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h2 id="payslip-title" className="text-lg font-semibold">
            {formatMonthLabel(d.month)}
          </h2>
          <p className="break-words text-sm">
            {d.employeeName} · {m.personnelNumber} {d.personnelNumber}
          </p>
          <p className="text-sm text-muted-foreground">
            {m.payType}: {d.payType ? PAY_TYPE_LABELS[d.payType] : m.noPayType}
            {d.positionName ? ` · ${d.positionName}` : ''}
            {d.departmentName ? ` · ${d.departmentName}` : ''}
          </p>
        </div>
        <PdfButton id={d.id} month={d.month} />
      </header>

      <section aria-labelledby="payslip-common" className="space-y-3">
        <h3 id="payslip-common" className="text-base font-semibold">
          {m.common}
        </h3>
        <dl
          className="grid grid-cols-1 gap-3 rounded-xl border bg-card p-4 text-sm sm:grid-cols-2 lg:grid-cols-3"
          data-testid="payslip-totals"
        >
          <Item label={m.period}>{formatMonthLabel(d.month)}</Item>
          <Item label={m.accrued}>
            <Money value={d.accrued} strong />
          </Item>
          <Item label={m.bonuses}>
            <Money value={d.bonuses} />
          </Item>
          <Item label={m.deductions}>
            <Money value={d.deductions} />
          </Item>
          <Item label={m.taxes}>
            <Money value={d.taxes} />
          </Item>
          <Item label={m.net}>
            <Money value={d.net} strong />
          </Item>
          <Item label={m.paid}>
            <Money value={d.paid} />
          </Item>
          <Item label={m.remaining}>
            <Money value={d.remaining} />
          </Item>
          <Item label={m.status}>
            <PayoutStatusBadge status={d.payoutStatus} />
          </Item>
          <Item label={m.periodStatus}>
            <PeriodStatusBadge status={d.periodStatus} />
          </Item>
        </dl>
        <div className="space-y-3" aria-label={m.linesTitle}>
          {sections.map((s) => (
            <section
              key={s.key}
              aria-labelledby={`payslip-sec-${s.key}`}
              className="rounded-xl border p-3"
              data-testid={`payslip-section-${s.key}`}
            >
              <h4 id={`payslip-sec-${s.key}`} className="text-sm font-semibold">
                {m.sections[s.key]}
              </h4>
              {s.lines.length === 0 ? (
                <p className="text-sm text-muted-foreground">{m.sectionEmpty}</p>
              ) : (
                <ul className="mt-1 divide-y text-sm">
                  {s.lines.map((l, i) => (
                    <LineRow key={`${l.block}-${i}`} line={l} blockLabel={blocks[l.block]} />
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>
      </section>

      {d.coach ? <CoachBlock c={d.coach} /> : null}
      {d.coach && can(PERMISSIONS.PAYROLL_ATTRIBUTION_READ_OWN) ? (
        <p className="text-sm">
          <Link to="/me/earnings-basis" className="text-primary underline-offset-2 hover:underline">
            {m.earningsBasis}
          </Link>
        </p>
      ) : null}

      <section aria-labelledby="payslip-payouts" className="space-y-2">
        <h3 id="payslip-payouts" className="text-base font-semibold">
          {m.payouts}
        </h3>
        {d.payouts.length === 0 ? (
          <p className="text-sm text-muted-foreground">{m.noPayouts}</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {d.payouts.map((p, i) => (
              <li
                key={`${p.paidOn}-${i}`}
                className="flex flex-wrap items-center gap-2 rounded-lg border p-2"
              >
                <span>{p.kind === 'REVERSAL' ? m.reversal : m.payoutOp}</span>
                <Money value={p.amount} strong />
                <span className="text-muted-foreground">
                  {formatDate(p.paidOn)}
                  {p.kind === 'PAYOUT' ? ` · ${p.method}` : ''}
                </span>
                {p.reversed ? <StatusBadge label={m.reversed} tone="neutral" /> : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="payslip-comments" className="space-y-2">
        <h3 id="payslip-comments" className="text-base font-semibold">
          {m.comments}
        </h3>
        {d.comments.length === 0 ? (
          <p className="text-sm text-muted-foreground">{m.noComments}</p>
        ) : (
          <ul className="space-y-2" data-testid="payslip-comments">
            {d.comments.map((c, i) => (
              <li key={`${c.createdAt}-${i}`} className="rounded-lg border p-2 text-sm">
                <p className="break-words whitespace-pre-wrap">{c.text}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {c.authorName ?? '—'} · {formatDateTime(c.createdAt)}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </article>
  );
}

function Item({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function LineRow({ line, blockLabel }: { line: PayslipLine; blockLabel: string | undefined }) {
  const m = useMessages().payPay.payslip;
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-1.5">
      <span className="min-w-0 break-words">
        {line.label}
        {blockLabel && blockLabel !== line.label ? (
          <span className="block text-xs text-muted-foreground">{blockLabel}</span>
        ) : null}
      </span>
      <span className="flex items-center gap-2">
        {line.status !== 'OK' ? <LineStatusBadge status={line.status} /> : null}
        {line.amount === null ? (
          <span className="text-muted-foreground">{m.amountUndefined}</span>
        ) : (
          <Money value={line.amount} strong />
        )}
      </span>
    </li>
  );
}

function CoachBlock({ c }: { c: PayslipCoachSection }) {
  const m = useMessages().payPay.payslip;
  return (
    <section aria-labelledby="payslip-coach" className="space-y-3" data-testid="payslip-coach">
      <h3 id="payslip-coach" className="text-base font-semibold">
        {m.coach}
      </h3>
      <dl className="grid grid-cols-1 gap-3 rounded-xl border bg-muted/20 p-4 text-sm sm:grid-cols-3">
        <Item label={m.expected}>
          <Money value={c.expectedIfAllPaid} />
        </Item>
        <Item label={m.actualBasis}>
          <Money value={c.actualBasis} />
        </Item>
        <Item label={m.shortfall}>
          <Money value={c.debtShortfall} strong />
        </Item>
      </dl>
      <SimpleTable
        title={m.lessons}
        caption={m.lessonsCaption}
        empty={m.noLessons}
        head={[m.lessonKind, m.group, m.count]}
        rows={c.lessons.map((l) => [
          LESSON_KIND_LABELS[l.kind] ?? l.kind,
          l.groupName ?? m.noGroup,
          <span key="n" className="tabular-nums">
            {l.count}
          </span>,
        ])}
      />
      <SimpleTable
        title={m.substitutions}
        caption={m.substitutionsCaption}
        empty={m.noSubstitutions}
        head={[m.role, m.lessonDate, m.amount]}
        rows={c.substitutions.map((s) => [
          m.roles[s.role] ?? s.role,
          s.lessonDate ? formatDate(s.lessonDate) : '—',
          s.amount === null ? m.amountUndefined : <Money key="a" value={s.amount} />,
        ])}
      />
      <SimpleTable
        title={m.children}
        caption={m.childrenCaption}
        empty={m.noChildren}
        head={[m.child, m.attributed, m.earned]}
        rows={c.children.map((ch) => [
          ch.childName,
          <Money key="a" value={ch.attributedAmount} />,
          <Money key="e" value={ch.earnedAmount} strong />,
        ])}
      />
    </section>
  );
}

function SimpleTable({
  title,
  caption,
  empty,
  head,
  rows,
}: {
  title: string;
  caption: string;
  empty: string;
  head: string[];
  rows: React.ReactNode[][];
}) {
  return (
    <div className="space-y-1">
      <h4 className="text-sm font-semibold">{title}</h4>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-sm">
            <caption className="sr-only">{caption}</caption>
            <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                {head.map((h) => (
                  <th key={h} scope="col" className="px-3 py-2 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r, i) => (
                <tr key={i}>
                  {r.map((cell, j) => (
                    <td key={j} className="px-3 py-2 break-words">
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** PDF своего листа по шаблону PAYSLIP; 409 «Шаблон не загружен» — понятное сообщение без технических деталей. */
function PdfButton({ id, month }: { id: string; month: string }) {
  const m = useMessages().payPay.payslip;
  const pdf = useMutation({
    mutationFn: () => payrollPayoutsApi.myPayslipPdf(id, month),
    onSuccess: (f) => downloadBlob(f.blob, f.fileName),
  });
  const missing = pdf.isError && isTemplateMissing(pdf.error);
  return (
    <div className="flex max-w-md flex-col items-stretch gap-2 sm:items-end">
      <Button variant="outline" disabled={pdf.isPending} onClick={() => pdf.mutate()}>
        <FileDown className="size-4" aria-hidden />
        {pdf.isPending ? m.pdfPending : m.pdf}
      </Button>
      {pdf.isError ? (
        <div
          role="alert"
          data-testid={missing ? 'payslip-template-missing' : 'payslip-pdf-error'}
          className="flex gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm dark:bg-amber-950/30"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden />
          <div className="min-w-0">
            <p className="font-medium">{missing ? m.templateMissingTitle : m.pdfFailed}</p>
            <p className="break-words text-muted-foreground">
              {missing ? m.templateMissingText : toApiError(pdf.error).message}
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
