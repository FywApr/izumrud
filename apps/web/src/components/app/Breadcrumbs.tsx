import { Fragment } from 'react';
import { Link, useMatches } from 'react-router';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb';
import { useMessages, type Messages } from '@/shared/i18n';

export interface RouteHandle {
  crumb?: (m: Messages) => string;
}

function hasCrumb(handle: unknown): handle is Required<RouteHandle> {
  return (
    typeof handle === 'object' &&
    handle !== null &&
    typeof (handle as RouteHandle).crumb === 'function'
  );
}

/** Хлебные крошки из `handle.crumb` маршрутов. */
export function Breadcrumbs() {
  const m = useMessages();
  const crumbs = useMatches()
    .filter((match) => hasCrumb(match.handle))
    .map((match) => ({
      path: match.pathname,
      label: (match.handle as Required<RouteHandle>).crumb(m),
    }));

  if (crumbs.length === 0) return null;
  return (
    <Breadcrumb>
      <BreadcrumbList className="flex-nowrap">
        {crumbs.map((crumb, index) => {
          const last = index === crumbs.length - 1;
          return (
            <Fragment key={crumb.path}>
              {index > 0 ? <BreadcrumbSeparator className="hidden sm:block" /> : null}
              <BreadcrumbItem className={last ? 'min-w-0' : 'hidden sm:inline-flex'}>
                {last ? (
                  <BreadcrumbPage className="truncate font-medium">{crumb.label}</BreadcrumbPage>
                ) : (
                  <BreadcrumbLink asChild>
                    <Link to={crumb.path}>{crumb.label}</Link>
                  </BreadcrumbLink>
                )}
              </BreadcrumbItem>
            </Fragment>
          );
        })}
      </BreadcrumbList>
    </Breadcrumb>
  );
}
