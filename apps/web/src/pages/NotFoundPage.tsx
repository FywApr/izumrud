import { Compass } from 'lucide-react';
import { Link, isRouteErrorResponse, useRouteError } from 'react-router';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { isChunkLoadError } from '@/app/lazy-page';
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

/** Содержимое ошибки маршрута: не показывает стек и внутренние детали пользователю. */
export function RouteErrorView({ error }: { error: unknown }) {
  const m = useMessages();
  const toHome = (
    <Button asChild variant="outline">
      <Link to="/">{m.common.toHome}</Link>
    </Button>
  );
  if (isRouteErrorResponse(error) && error.status === 404) {
    return (
      <div className="p-6">
        <NotFoundPage />
      </div>
    );
  }
  if (isChunkLoadError(error)) {
    return (
      <div className="p-6">
        <ErrorState
          title={m.common.chunkLoadTitle}
          description={m.common.chunkLoadText}
          onRetry={() => window.location.reload()}
          retryLabel={m.common.reloadPage}
          extraActions={toHome}
        />
      </div>
    );
  }
  return (
    <div className="p-6">
      <ErrorState
        title={m.common.unexpectedError}
        onRetry={() => window.location.reload()}
        extraActions={toHome}
      />
    </div>
  );
}

/** Граница ошибок маршрутов верхнего уровня (вне оболочки приложения). */
export function RouteErrorPage() {
  return <RouteErrorView error={useRouteError()} />;
}
