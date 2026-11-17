import { useQuery } from '@tanstack/react-query';
import { ArrowRight, ShieldCheck, Activity, Layers } from 'lucide-react';
import { Link } from 'react-router';
import { AccessAssignmentsList } from '@/components/app/AccessAssignmentsList';
import { PageHeader } from '@/components/common/PageHeader';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { healthApi } from '@/shared/api/endpoints';
import { useAuth } from '@/shared/auth/auth-context';
import { PLANNED_MODULES, type ModuleKey } from '@/shared/config/navigation';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';

const HEALTH_KEYS = ['database', 'redis', 'storage'] as const;

/**
 * Главная. Показывает только реальные данные: профиль, доступ, состояние сервисов.
 * Операционные показатели появятся вместе с бизнес-модулями — без фиктивной статистики.
 */
export function DashboardPage() {
  const m = useMessages();
  const { user } = useAuth();
  const health = useQuery({
    queryKey: ['health', 'ready'],
    queryFn: healthApi.ready,
    refetchInterval: 60_000,
  });

  if (!user) return null;

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${m.dashboard.greeting}, ${user.fullName}`}
        description={
          <>
            {m.dashboard.subtitle}
            {user.lastLoginAt ? (
              <span className="block text-xs">
                {m.dashboard.lastLogin}: {formatDateTime(user.lastLoginAt)}
              </span>
            ) : null}
          </>
        }
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row items-center gap-2">
            <ShieldCheck className="size-5 text-primary" aria-hidden />
            <CardTitle className="text-base">{m.dashboard.accessTitle}</CardTitle>
          </CardHeader>
          <CardContent>
            <AccessAssignmentsList assignments={user.assignments} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center gap-2">
            <Activity className="size-5 text-primary" aria-hidden />
            <CardTitle className="text-base">{m.dashboard.systemTitle}</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-3" data-testid="system-health">
              {HEALTH_KEYS.map((key) => {
                const status = health.data?.details[key]?.status;
                return (
                  <li key={key} className="flex items-center justify-between gap-3 text-sm">
                    <span>{m.health[key]}</span>
                    {health.isLoading ? (
                      <Skeleton className="h-5 w-20" />
                    ) : (
                      <StatusBadge
                        label={
                          status === 'up' ? m.health.up : status ? m.health.down : m.health.unknown
                        }
                        tone={status === 'up' ? 'success' : status ? 'danger' : 'neutral'}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          </CardContent>
        </Card>
      </div>

      <section aria-labelledby="modules-title" className="space-y-3">
        <h2 id="modules-title" className="flex items-center gap-2 text-base font-semibold">
          <Layers className="size-5 text-primary" aria-hidden />
          {m.dashboard.modulesTitle}
        </h2>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {(Object.keys(PLANNED_MODULES) as ModuleKey[]).map((key) => (
            <Link
              key={key}
              to={PLANNED_MODULES[key].path}
              className="group flex flex-col gap-2 rounded-xl border bg-card p-4 transition-colors hover:border-primary/40 hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="text-sm font-semibold">{m.nav[key]}</span>
                <ArrowRight
                  className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                  aria-hidden
                />
              </div>
              <span className="text-xs text-muted-foreground">
                {m.modules.tzReference} {PLANNED_MODULES[key].tz}
              </span>
              <StatusBadge
                label={
                  PLANNED_MODULES[key].ready
                    ? m.dashboard.moduleStatusReady
                    : m.dashboard.moduleStatusPreparing
                }
                tone={PLANNED_MODULES[key].ready ? 'success' : 'warning'}
                className="self-start"
              />
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
