import type { ReactNode } from 'react';
import { AlertTriangle, Lock, RotateCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { clientErrorMessage, toApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';

interface ErrorStateProps {
  title?: string;
  description?: string;
  /** Идентификатор запроса из ответа API — помогает найти ошибку в логах. */
  requestId?: string;
  onRetry?: () => void;
  /** Подпись кнопки повтора (по умолчанию «Повторить»). */
  retryLabel?: string;
  variant?: 'error' | 'forbidden';
  className?: string;
  /** Дополнительные действия рядом с кнопкой повтора (например, «На главную»). */
  extraActions?: ReactNode;
  /**
   * Исходная ошибка запроса. Для ответов 4xx показывается сообщение сервера (AppException) вместо
   * общего текста о подключении; 403 — вариант «нет доступа»; requestId берётся из ошибки.
   */
  error?: unknown;
}

export function ErrorState({
  title,
  description,
  requestId,
  onRetry,
  retryLabel,
  variant: variantProp,
  className,
  extraActions,
  error,
}: ErrorStateProps) {
  const m = useMessages();
  const apiError = error ? toApiError(error) : null;
  const variant = variantProp ?? (apiError?.status === 403 ? 'forbidden' : 'error');
  const text = description ?? clientErrorMessage(error);
  const reqId = requestId ?? apiError?.requestId;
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
        <p className="text-sm text-muted-foreground">{text ?? m.common.errorText}</p>
        {reqId ? (
          <p className="text-xs text-muted-foreground">
            {m.audit.requestId}: <code className="font-mono">{reqId}</code>
          </p>
        ) : null}
      </div>
      {onRetry || extraActions ? (
        <div className="flex flex-wrap justify-center gap-2">
          {onRetry ? (
            <Button variant="outline" onClick={onRetry}>
              <RotateCw aria-hidden />
              {retryLabel ?? m.common.retry}
            </Button>
          ) : null}
          {extraActions}
        </div>
      ) : null}
    </div>
  );
}
