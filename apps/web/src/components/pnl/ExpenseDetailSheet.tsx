import type { ExpenseView } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { expensesApi } from '@/shared/api/pnl-api';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatDateTime, formatMoney } from '@/shared/lib/format';

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-3 gap-2 border-b py-2 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="col-span-2 min-w-0 break-words">{children}</dd>
    </div>
  );
}

function Linked({
  id,
  label,
  onOpen,
}: {
  id: string;
  label: string;
  onOpen: (id: string) => void;
}) {
  const m = useMessages();
  const q = useQuery({ queryKey: ['expenses', 'one', id], queryFn: () => expensesApi.get(id) });
  return (
    <Row label={label}>
      {q.data ? (
        <Button
          type="button"
          variant="link"
          size="sm"
          className="h-auto p-0"
          onClick={() => onOpen(id)}
        >
          {formatDate(q.data.expenseDate)} · {formatMoney(q.data.amount)} · {q.data.basis}
        </Button>
      ) : q.isError ? (
        m.exp.detail.loadError
      ) : (
        '…'
      )}
    </Row>
  );
}

function Body({ id, onOpen }: { id: string; onOpen: (id: string) => void }) {
  const m = useMessages();
  const t = m.exp;
  const q = useQuery({ queryKey: ['expenses', 'one', id], queryFn: () => expensesApi.get(id) });
  if (q.isLoading) return <LoadingSkeleton variant="table" />;
  if (q.isError)
    return (
      <ErrorState title={t.detail.loadError} error={q.error} onRetry={() => void q.refetch()} />
    );
  const e: ExpenseView | undefined = q.data;
  if (!e) return null;
  return (
    <dl>
      <Row label={t.cols.date}>{formatDate(e.expenseDate)}</Row>
      <Row label={t.cols.period}>{`${e.period.slice(5, 7)}.${e.period.slice(0, 4)}`}</Row>
      <Row label={t.cols.category}>{e.category.name}</Row>
      <Row label={t.cols.branch}>{e.branchName ?? t.networkWide}</Row>
      <Row label={t.cols.amount}>{formatMoney(e.amount)}</Row>
      <Row label={t.cols.basis}>{e.basis}</Row>
      <Row label={t.cols.author}>{e.author?.fullName ?? '—'}</Row>
      <Row label={t.detail.createdAt}>{formatDateTime(e.createdAt)}</Row>
      {e.reversesId ? <Linked id={e.reversesId} label={t.detail.reverses} onOpen={onOpen} /> : null}
      {e.reversedById ? (
        <Linked id={e.reversedById} label={t.detail.reversedBy} onOpen={onOpen} />
      ) : null}
    </dl>
  );
}

/** История записи реестра: поля, автор, связь «исходная запись — сторно». */
export function ExpenseDetailSheet({
  id,
  onChange,
}: {
  id: string | null;
  onChange: (id: string | null) => void;
}) {
  const t = useMessages().exp.detail;
  return (
    <Sheet open={id !== null} onOpenChange={(o) => !o && onChange(null)}>
      <SheetContent side="right" className="w-full gap-2 sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>{t.title}</SheetTitle>
          <SheetDescription>{t.description}</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
          {id ? <Body key={id} id={id} onOpen={(x) => onChange(x)} /> : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
