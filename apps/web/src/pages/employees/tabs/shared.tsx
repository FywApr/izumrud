import { PERMISSIONS } from '@izumrud/shared';
import { PlugZap, Target } from 'lucide-react';
import { Link } from 'react-router';
import type { ReactNode } from 'react';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { toApiError } from '@/shared/api/errors';

export function InfoRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 py-2 text-sm sm:flex-row sm:gap-3">
      <dt className="shrink-0 text-muted-foreground sm:w-44">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

/** Единая заглушка вкладок, для которых нет backend: без имитации данных. */
export function PendingTab() {
  const m = useMessages().emp.pending;
  return <EmptyState icon={PlugZap} title={m.title} description={m.text} />;
}

/** «KPI и оценка»: планы KPI задаются в разделе «Зарплата», факты считаются при расчёте периода. */
export function KpiPendingTab() {
  const m = useMessages().emp.kpiTab;
  const { can } = useAuth();
  return (
    <EmptyState
      icon={Target}
      title={m.title}
      description={m.text}
      action={
        can(PERMISSIONS.PAYROLL_SETTINGS_READ) ? (
          <Button asChild variant="outline">
            <Link to="/payroll?tab=kpi">{m.link}</Link>
          </Button>
        ) : null
      }
    />
  );
}

/** Ошибка загрузки вкладки: 403 показывается как отсутствие прав, остальное — с повтором. */
export function TabError({ error: raw, onRetry }: { error: unknown; onRetry: () => void }) {
  const m = useMessages().common;
  const error = toApiError(raw);
  if (error.status === 403)
    return (
      <ErrorState
        variant="forbidden"
        title={m.forbiddenTitle}
        description={error.message || m.forbiddenText}
      />
    );
  return <ErrorState description={error.message} requestId={error.requestId} onRetry={onRetry} />;
}
