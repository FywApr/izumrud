import { useQuery } from '@tanstack/react-query';
import { UserX } from 'lucide-react';
import { useState } from 'react';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toApiError, type ApiError } from '@/shared/api/errors';
import { payrollAttributionApi } from '@/shared/api/payroll-attribution-api';
import { useMessages } from '@/shared/i18n';
import { currentMonth } from '../settings/payroll-format';
import { CoachBreakdown } from './CoachBreakdown';

/** «Мой заработок (база)»: собственная база расчёта тренера (GET /payroll/attribution/me). */
export function MyEarningsBasisPage() {
  const m = useMessages().pay.attr;
  const [month, setMonth] = useState(currentMonth());
  const validMonth = /^\d{4}-(0[1-9]|1[0-2])$/.test(month);
  const q = useQuery({
    queryKey: ['payroll-attribution', 'me', month],
    queryFn: () => payrollAttributionApi.mine(month),
    enabled: validMonth,
    retry: false,
  });
  const err: ApiError | null = q.isError ? toApiError(q.error) : null;
  const notLinked = err !== null && (err.status === 403 || err.status === 404);
  return (
    <div className="space-y-5">
      <PageHeader title={m.mineTitle} description={m.mineSubtitle} />
      <p className="rounded-xl border bg-accent/40 p-3 text-sm" data-testid="attribution-note">
        {m.note}
      </p>
      <div className="space-y-1.5">
        <Label htmlFor="mine-month">{m.month}</Label>
        <Input
          id="mine-month"
          type="month"
          value={month}
          onChange={(e) => setMonth(e.target.value)}
          className="h-12 w-52 rounded-xl"
        />
      </div>
      {notLinked ? (
        <div data-testid="not-linked">
          <EmptyState icon={UserX} title={m.notLinkedTitle} description={m.notLinkedText} />
        </div>
      ) : err ? (
        <ErrorState
          description={err.message}
          requestId={err.requestId}
          onRetry={() => void q.refetch()}
        />
      ) : q.isPending && validMonth ? (
        <LoadingSkeleton variant="table" />
      ) : (
        <CoachBreakdown report={q.data} />
      )}
    </div>
  );
}
