import type { CrmStatusView } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { StatusBadge } from '@/components/common/StatusBadge';
import { cn } from '@/lib/utils';
import type { ApiError } from '@/shared/api/errors';
import { crmQueryKeys, integrationsApi } from '@/shared/api/integrations-api';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import { CONNECTION_TONE } from './crm-ui';

interface CrmStatusIndicatorProps {
  organizationId: string;
  /** Показать счётчики очереди/ошибок и время последнего успешного обмена. */
  showDetails?: boolean;
  /** Не показывать сам статус (когда он уже выведен рядом), только счётчики. */
  hideBadge?: boolean;
  className?: string;
}

/**
 * Индикатор соединения с CRM (ТЗ 2.4.5) для рабочего места администратора и настроек.
 * Данные — GET /integrations/crm/status (без секретов и текста ошибки). Статус показывается
 * так, как его вернул сервер: «Интеграция не подключена» не маскируется под успех.
 */
export function CrmStatusIndicator({
  organizationId,
  showDetails = false,
  hideBadge = false,
  className,
}: CrmStatusIndicatorProps) {
  const m = useMessages().crm.status;
  const query = useQuery<CrmStatusView, ApiError>({
    queryKey: crmQueryKeys.status(organizationId),
    queryFn: () => integrationsApi.status(organizationId),
    enabled: Boolean(organizationId),
    staleTime: 30_000,
  });

  if (!organizationId) return null;
  if (query.isPending)
    return (
      <span role="status" className={cn('text-xs text-muted-foreground', className)}>
        {m.loading}
      </span>
    );
  if (query.isError)
    return (
      <span className={cn('text-xs text-muted-foreground', className)} data-testid="crm-status">
        {m.unavailable}
      </span>
    );

  const s = query.data;
  return (
    <div
      className={cn('flex flex-wrap items-center gap-x-3 gap-y-1 text-xs', className)}
      data-testid="crm-status"
      data-status={s.status}
    >
      {hideBadge ? null : (
        <>
          <span className="sr-only">{m.indicatorLabel}: </span>
          <StatusBadge label={s.statusLabel} tone={CONNECTION_TONE[s.status]} />
        </>
      )}
      {showDetails ? (
        <>
          <span className="text-muted-foreground">
            {m.pending}: <span className="tabular-nums text-foreground">{s.pendingCount}</span>
          </span>
          <span className="text-muted-foreground">
            {m.failed}: <span className="tabular-nums text-foreground">{s.failedCount}</span>
          </span>
          <span className="text-muted-foreground">
            {m.lastSuccess}: {s.lastSuccessAt ? formatDateTime(s.lastSuccessAt) : m.never}
          </span>
        </>
      ) : null}
    </div>
  );
}
