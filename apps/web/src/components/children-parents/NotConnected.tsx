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
export function NotConnectedValue({ module }: { module: IntegrationModule }) {
  const m = useMessages().cp.notConnected;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="cursor-help text-muted-foreground" tabIndex={0}>
          {m.noData}
        </span>
      </TooltipTrigger>
      <TooltipContent>
        {m.title} {m.modules[module]}
      </TooltipContent>
    </Tooltip>
  );
}

/** Отображает значение интеграции или честное «Нет данных». */
export function IntegrationValue<T>({
  value,
  render,
}: {
  value: IntegrationData<T>;
  render: (data: T) => ReactNode;
}) {
  if (value.status === 'NOT_CONNECTED') return <NotConnectedValue module={value.module} />;
  return <>{render(value.data)}</>;
}

export function NotConnectedPanel({ module, text }: { module: IntegrationModule; text: string }) {
  const m = useMessages().cp.notConnected;
  return <EmptyState icon={PlugZap} title={`${m.title} ${m.modules[module]}`} description={text} />;
}
