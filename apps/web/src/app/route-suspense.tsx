import { Suspense, type ReactNode } from 'react';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';

/** Suspense с общим индикатором загрузки страницы. */
export function RouteSuspense({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<LoadingSkeleton variant="page" className="p-4" />}>{children}</Suspense>
  );
}
