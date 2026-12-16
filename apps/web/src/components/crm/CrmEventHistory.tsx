import type { CrmEventView } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { ErrorState } from '@/components/common/ErrorState';
import { StatusBadge } from '@/components/common/StatusBadge';
import type { ApiError } from '@/shared/api/errors';
import { crmQueryKeys, integrationsApi } from '@/shared/api/integrations-api';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import { EVENT_TONE } from './crm-ui';

/** История действий и событий CRM по ребёнку: GET /children/:id/crm/events (статус, ошибка). */
export function CrmEventHistory({ childId, limit = 5 }: { childId: string; limit?: number }) {
  const m = useMessages().crm.child;
  const loading = useMessages().common.loading;
  const query = useQuery<CrmEventView[], ApiError>({
    queryKey: crmQueryKeys.childEvents(childId),
    queryFn: () => integrationsApi.childEvents(childId),
  });
  return (
    <div className="space-y-2">
      <h4 className="text-sm font-medium">{m.history}</h4>
      {query.isPending ? (
        <p role="status" className="text-sm text-muted-foreground">
          {loading}
        </p>
      ) : query.isError ? (
        <ErrorState
          title={m.historyError}
          requestId={query.error.requestId}
          onRetry={() => void query.refetch()}
          className="py-4"
        />
      ) : query.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">{m.historyEmpty}</p>
      ) : (
        <ul className="divide-y divide-border/60" aria-label={m.history}>
          {query.data.slice(0, limit).map((e) => (
            <li key={e.id} className="space-y-1 py-2 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium">{e.kindLabel}</span>
                <StatusBadge label={e.statusLabel} tone={EVENT_TONE[e.status]} />
              </div>
              <p className="text-xs text-muted-foreground tabular-nums">
                {formatDateTime(e.createdAt)}
              </p>
              {e.lastError && e.lastError !== e.statusLabel ? (
                <p className="text-xs break-words text-destructive">{e.lastError}</p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
