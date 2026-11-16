import { Compass } from 'lucide-react';
import { Link, isRouteErrorResponse, useRouteError } from 'react-router';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { Button } from '@/components/ui/button';
import { useMessages } from '@/shared/i18n';

export function NotFoundPage() {
  const m = useMessages();
  return (
    <EmptyState
      icon={Compass}
      title={m.common.notFoundTitle}
      description={m.common.notFoundText}
      action={
        <Button asChild variant="outline">
          <Link to="/">{m.common.toHome}</Link>
        </Button>
      }
    />
  );
}

/** Граница ошибок маршрутов: не показывает стек и внутренние детали пользователю. */
export function RouteErrorPage() {
  const m = useMessages();
  const error = useRouteError();
  if (isRouteErrorResponse(error) && error.status === 404) {
    return (
      <div className="p-6">
        <NotFoundPage />
      </div>
    );
  }
  return (
    <div className="p-6">
      <ErrorState title={m.common.unexpectedError} onRetry={() => window.location.reload()} />
    </div>
  );
}
