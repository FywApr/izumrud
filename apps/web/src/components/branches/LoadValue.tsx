import type { CapacityLoad } from '@izumrud/shared';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useMessages } from '@/shared/i18n';

/** Загрузка залов: процент, «Нет доступного времени» или «Нет данных» (с причиной). */
export function LoadValue({ load, compact }: { load: CapacityLoad; compact?: boolean }) {
  const m = useMessages().br.list;
  if (load.status === 'AVAILABLE')
    return (
      <span className="font-semibold tabular-nums" title={m.loadHint}>
        {load.percent.toLocaleString('ru-RU')}%
      </span>
    );
  const text = load.status === 'NO_AVAILABLE_TIME' ? m.noTime : m.noData;
  const hint = load.status === 'NO_DATA' ? load.reason : m.noTime;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="cursor-help whitespace-nowrap text-muted-foreground" tabIndex={0}>
          {compact ? '—' : text}
        </span>
      </TooltipTrigger>
      <TooltipContent>{hint}</TooltipContent>
    </Tooltip>
  );
}
