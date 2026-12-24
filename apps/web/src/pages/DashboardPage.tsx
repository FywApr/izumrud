import { ArrowRight, ShieldCheck, Layers } from 'lucide-react';
import { Link } from 'react-router';
import { AccessAssignmentsList } from '@/components/app/AccessAssignmentsList';
import { HomeWidgets } from '@/components/home/HomeWidgets';
import { PageHeader } from '@/components/common/PageHeader';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useAuth } from '@/shared/auth/auth-context';
import { PLANNED_MODULES, type ModuleKey } from '@/shared/config/navigation';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';

/**
 * Главная. Только реальные данные: рабочие виджеты под роль (Д5, из `GET /home/summary`),
 * профиль и доступ. Без фиктивной статистики.
 */
export function DashboardPage() {
  const m = useMessages();
  const { user } = useAuth();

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

      <HomeWidgets />

      <div className="grid gap-4">
        <Card>
          <CardHeader className="flex flex-row items-center gap-2">
            <ShieldCheck className="size-5 text-primary" aria-hidden />
            <CardTitle className="text-base">{m.dashboard.accessTitle}</CardTitle>
          </CardHeader>
          <CardContent>
            <AccessAssignmentsList assignments={user.assignments} />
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
