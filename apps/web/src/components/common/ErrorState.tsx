import { AlertTriangle, Lock, RotateCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useMessages } from '@/shared/i18n';

interface ErrorStateProps {
  title?: string;
  description?: string;
  /** Идентификатор запроса из ответа API — помогает найти ошибку в логах. */
  requestId?: string;
  onRetry?: () => void;
  variant?: 'error' | 'forbidden';
  className?: string;
}

export function ErrorState({
  title,
  description,
  requestId,
  onRetry,
  variant = 'error',
  className,
}: ErrorStateProps) {
  const m = useMessages();
  const Icon = variant === 'forbidden' ? Lock : AlertTriangle;
  return (
    <div
      role="alert"
      className={cn(
        'flex flex-col items-center gap-3 rounded-xl border bg-card px-6 py-10 text-center',
        className,
      )}
    >
      <div
        className={cn(
          'flex size-12 items-center justify-center rounded-full',
          variant === 'forbidden' ? 'bg-amber-50 text-amber-700' : 'bg-red-50 text-red-600',
        )}
      >
        <Icon className="size-6" aria-hidden />
      </div>
      <div className="max-w-md space-y-1">
        <h2 className="text-base font-semibold">{title ?? m.common.errorTitle}</h2>
        <p className="text-sm text-muted-foreground">{description ?? m.common.errorText}</p>
        {requestId ? (
          <p className="text-xs text-muted-foreground">
            {m.audit.requestId}: <code className="font-mono">{requestId}</code>
          </p>
        ) : null}
      </div>
      {onRetry ? (
        <Button variant="outline" onClick={onRetry}>
          <RotateCw aria-hidden />
          {m.common.retry}
        </Button>
      ) : null}
    </div>
  );
}
