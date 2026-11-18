import type { IntegrationData, IntegrationModule } from '@izumrud/shared';
import { PlugZap } from 'lucide-react';
import type { ReactNode } from 'react';
import { EmptyState } from '@/components/common/EmptyState';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useMessages } from '@/shared/i18n';

/**
 * «Нет данных» для показателей будущих модулей. Принципиально не показывает 0 —
 * отсутствие интеграции не равно нулевому значению.
 */
export function NotConnectedValue({
  module,
  compact,
}: {
  module: IntegrationModule;
  compact?: boolean;
}) {
  const m = useMessages().cp.notConnected;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="cursor-help whitespace-nowrap text-muted-foreground" tabIndex={0}>
          {compact ? (
            <>
              <span aria-hidden>—</span>
              <span className="sr-only">{m.noData}</span>
            </>
          ) : (
            m.noData
          )}
        </span>
      </TooltipTrigger>
      <TooltipContent>
        {m.noData}: {m.title.toLowerCase()} {m.modules[module]}
      </TooltipContent>
    </Tooltip>
  );
}

/** Отображает значение интеграции или честное «Нет данных». */
export function IntegrationValue<T>({
  value,
  render,
  compact,
}: {
  value: IntegrationData<T>;
  render: (data: T) => ReactNode;
  /** В таблицах: «—» с подсказкой «Нет данных» (как в макете ТЗ). */
  compact?: boolean;
}) {
  if (value.status === 'NOT_CONNECTED')
    return <NotConnectedValue module={value.module} compact={compact} />;
  return <>{render(value.data)}</>;
}

export function NotConnectedPanel({ module, text }: { module: IntegrationModule; text: string }) {
  const m = useMessages().cp.notConnected;
  return <EmptyState icon={PlugZap} title={`${m.title} ${m.modules[module]}`} description={text} />;
}
