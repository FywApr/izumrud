import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { useMessages } from '@/shared/i18n';

interface LoadingSkeletonProps {
  variant?: 'table' | 'card' | 'page';
  rows?: number;
  className?: string;
}

export function LoadingSkeleton({ variant = 'card', rows = 5, className }: LoadingSkeletonProps) {
  const m = useMessages();
  return (
    <div className={cn('space-y-3', className)} role="status" aria-label={m.common.loading}>
      {variant === 'page' ? (
        <>
          <Skeleton className="h-8 w-1/3" />
          <Skeleton className="h-4 w-1/2" />
        </>
      ) : null}
      {variant === 'table' ? (
        <div className="space-y-2 rounded-xl border bg-card p-4">
          <Skeleton className="h-5 w-full" />
          {Array.from({ length: rows }, (_, index) => (
            <Skeleton key={index} className="h-9 w-full" />
          ))}
        </div>
      ) : (
        <div className="space-y-3 rounded-xl border bg-card p-4">
          <Skeleton className="h-5 w-2/5" />
          <Skeleton className="h-4 w-4/5" />
          <Skeleton className="h-4 w-3/5" />
        </div>
      )}
      <span className="sr-only">{m.common.loading}</span>
    </div>
  );
}
