import type { KpiStatus } from '@izumrud/shared';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { useMessages } from '@/shared/i18n';
import { stripInternalCodes } from '@/shared/lib/public-text';
import { statusLabel } from './kpi-format';

/**
 * Подпись отсутствия числа (статус вместо значения): никогда не «0». Для неутверждённой методики — приглушённая
 * пометка (не ссылка и не подчёркнута); причина и код открытого вопроса — только в подсказке.
 */
export function StatusText({
  status,
  questionId,
  reason,
  className,
  compact,
}: {
  status: KpiStatus;
  questionId: string | null;
  reason?: string | null;
  className?: string;
  /** В ячейке таблицы: короткая пометка, полный текст — скрыт для глаз, доступен скринридеру и подсказке. */
  compact?: boolean;
}) {
  const m = useMessages();
  const pending = status === 'METHODOLOGY_PENDING';
  const label = statusLabel(status === 'OK' ? 'NO_DATA' : status, questionId, m);
  const hint = pending ? m.ad.status.pendingTip : reason ? stripInternalCodes(reason) : '';
  const text = (
    <span
      data-testid="kpi-status"
      data-status={status}
      className={cn('text-muted-foreground', compact && 'whitespace-nowrap', className)}
    >
      {pending && compact ? (
        <>
          {m.ad.status.pendingShort}
          <span className="sr-only">{m.ad.status.pendingSr}</span>
        </>
      ) : (
        label
      )}
    </span>
  );
  if (!hint) return text;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          tabIndex={0}
          className={cn(
            'cursor-help rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            !pending && 'underline decoration-dotted',
          )}
        >
          {text}
        </span>
      </TooltipTrigger>
      <TooltipContent>{hint}</TooltipContent>
    </Tooltip>
  );
}
