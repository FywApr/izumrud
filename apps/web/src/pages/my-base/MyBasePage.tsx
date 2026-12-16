import {
  PERMISSIONS,
  RISK_REASON_LABELS,
  type CrmStatusView,
  type MyBaseCounters,
  type RiskReason,
} from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  BellRing,
  CalendarClock,
  HeartHandshake,
  Settings2,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';
import { Link } from 'react-router';
import { useOrgScope } from '@/components/care/use-org-scope';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { FilterSelect } from '@/components/common/FilterSelect';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { CrmStatusIndicator } from '@/components/crm/CrmStatusIndicator';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';
import { analyticsApi } from '@/shared/api/analytics-api';
import { toApiError, type ApiError } from '@/shared/api/errors';
import { crmQueryKeys, integrationsApi } from '@/shared/api/integrations-api';
import { myBaseApi, myBaseKeys, type MyBaseScopeQuery } from '@/shared/api/my-base-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { MyBaseChildren } from './MyBaseChildren';
import { MyBaseEvents } from './MyBaseEvents';
import { ADMIN_ME, ALL, MY_BASE_TABS, fill, todayAlmaty, type MyBaseTab } from './my-base-logic';
import { useMyBaseFilters } from './use-my-base-filters';

interface CounterCardProps {
  title: string;
  value: number | undefined;
  icon: LucideIcon;
  tone: string;
  active: boolean;
  loading: boolean;
  hint?: string;
  onSelect: () => void;
  children?: React.ReactNode;
  testId: string;
}

function CounterCard({
  title,
  value,
  icon: Icon,
  tone,
  active,
  loading,
  hint,
  onSelect,
  children,
  testId,
}: CounterCardProps) {
  const m = useMessages().mb.counters;
  return (
    <li className="min-w-0">
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={active}
        aria-label={fill(m.openSection, { name: title, n: value ?? '—' })}
        data-testid={testId}
        className={cn(
          'surface flex h-full w-full min-w-0 flex-col items-start gap-1 p-2.5 text-left transition-colors hover:bg-accent/40 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none sm:gap-1.5 sm:p-4',
          active && 'ring-2 ring-primary',
        )}
      >
        <span className="flex w-full items-center gap-2">
          <span
            className={cn(
              'hidden size-8 shrink-0 items-center justify-center rounded-lg sm:flex',
              tone,
            )}
          >
            <Icon className="size-4" aria-hidden />
          </span>
          <span className="min-w-0 text-xs leading-tight font-medium text-foreground/80 sm:text-sm">
            {title}
          </span>
        </span>
        {loading ? (
          <Skeleton className="h-7 w-12" />
        ) : (
          <span className="text-xl font-bold tabular-nums sm:text-2xl">{value ?? '—'}</span>
        )}
        {hint ? (
          <span className="hidden text-xs text-muted-foreground sm:block">{hint}</span>
        ) : null}
        {children ? <span className="hidden w-full sm:block">{children}</span> : null}
      </button>
    </li>
  );
}

function Counters({
  data,
  loading,
  tab,
  overdueActive,
  onSelect,
}: {
  data: MyBaseCounters | undefined;
  loading: boolean;
  tab: MyBaseTab;
  overdueActive: boolean;
  onSelect: (tab: MyBaseTab, overdue?: boolean) => void;
}) {
  const m = useMessages().mb;
  const byReason = Object.entries(data?.byRiskReason ?? {}).filter(([, n]) => (n ?? 0) > 0) as [
    RiskReason,
    number,
  ][];
  return (
    <ul
      aria-label={m.counters.label}
      className="grid grid-cols-3 gap-2 sm:gap-3 md:grid-cols-3 xl:grid-cols-5"
      data-testid="my-base-counters"
    >
      <CounterCard
        testId="counter-RISK"
        title={m.counters.risks}
        value={data?.risks}
        icon={AlertTriangle}
        tone="bg-red-100 text-red-700"
        active={tab === 'RISK'}
        loading={loading}
        onSelect={() => onSelect('RISK')}
      >
        {byReason.length ? (
          <span className="w-full text-xs text-muted-foreground" data-testid="risk-breakdown">
            <span className="sr-only">{m.counters.byReason}: </span>
            {byReason.map(([reason, n]) => (
              <span key={reason} className="flex justify-between gap-2">
                <span className="min-w-0 truncate">{RISK_REASON_LABELS[reason]}</span>
                <span className="tabular-nums">{n}</span>
              </span>
            ))}
          </span>
        ) : null}
      </CounterCard>
      <CounterCard
        testId="counter-CARE"
        title={m.counters.care}
        value={data?.care}
        icon={HeartHandshake}
        tone="bg-sky-100 text-sky-700"
        active={tab === 'CARE'}
        loading={loading}
        onSelect={() => onSelect('CARE')}
      />
      <CounterCard
        testId="counter-POSITIVE"
        title={m.counters.positive}
        value={data?.positive}
        icon={Sparkles}
        tone="bg-emerald-100 text-emerald-700"
        active={tab === 'POSITIVE'}
        loading={loading}
        onSelect={() => onSelect('POSITIVE')}
      />
      <CounterCard
        testId="counter-FOLLOW_UP"
        title={m.counters.followUp}
        value={data?.followUp}
        icon={BellRing}
        tone="bg-amber-100 text-amber-800"
        active={tab === 'FOLLOW_UP'}
        loading={loading}
        onSelect={() => onSelect('FOLLOW_UP')}
      />
      <CounterCard
        testId="counter-OVERDUE"
        title={m.counters.overdue}
        value={data?.overdueActions}
        icon={CalendarClock}
        tone="bg-rose-100 text-rose-700"
        active={tab === 'CHILDREN' && overdueActive}
        loading={loading}
        hint={m.counters.overdueHint}
        onSelect={() => onSelect('CHILDREN', true)}
      />
    </ul>
  );
}

/** Подсказка: CRM не подключена — база работает, действия CRM не передаются (ТЗ 2.4.5). */
function CrmNotice({ organizationId }: { organizationId: string }) {
  const m = useMessages().mb;
  const status = useQuery<CrmStatusView, ApiError>({
    queryKey: crmQueryKeys.status(organizationId),
    queryFn: () => integrationsApi.status(organizationId),
    enabled: Boolean(organizationId),
    staleTime: 30_000,
  });
  if (!status.data || status.data.status === 'CONNECTED') return null;
  return (
    <p
      role="note"
      className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800"
      data-testid="crm-not-connected-note"
    >
      {m.crmNotConnectedNote}
    </p>
  );
}

/** Администраторы для выбора руководителем — из отчёта аналитики клиентской работы (ТЗ 2.4.3). */
function useAdminOptions(enabled: boolean, organizationId: string, branchId?: string) {
  const to = todayAlmaty();
  const from = `${to.slice(0, 8)}01`;
  return useQuery({
    queryKey: ['analytics', 'client-work', { from, to, organizationId, branchId, admins: true }],
    queryFn: () => analyticsApi.clientWork({ from, to, organizationId, branchId }),
    enabled: enabled && Boolean(organizationId),
    select: (report) => {
      const map = new Map<string, string>();
      for (const row of report.byAdmin) if (row.admin) map.set(row.admin.id, row.admin.fullName);
      return [...map].map(([id, fullName]) => ({ id, fullName }));
    },
    retry: false,
  });
}

/**
 * «Моя база» администратора (ТЗ 2.4.2, 2.4.5; фаза F8): закреплённые дети, зона риска, плановая
 * забота, позитивные поводы и «сообщить результат родителю». Доступ и область проверяет сервер;
 * без подключения CRM рабочее место полностью доступно (действия CRM возвращают честный статус).
 */
export function MyBasePage() {
  const messages = useMessages();
  const m = messages.mb;
  const { can } = useAuth();
  const canManage = can(PERMISSIONS.CLIENT_WORK_MANAGE);
  const canChooseAdmin = can(PERMISSIONS.CLIENT_WORK_ANALYTICS_READ);
  const canConfigure = can(PERMISSIONS.CLIENT_WORK_CONFIGURE);
  const scope = useOrgScope(
    canManage ? PERMISSIONS.CLIENT_WORK_MANAGE : PERMISSIONS.CLIENT_WORK_ANALYTICS_READ,
  );
  const { filters, update } = useMyBaseFilters();
  const organizationId =
    scope.organizations.find((o) => o.id === filters.organizationId)?.id ?? scope.organizationId;
  const branches = (scope.branches.data ?? []).filter((b) => b.organization.id === organizationId);
  // Чужая база и «все администраторы» — только с client_work.analytics.read (сервер проверяет).
  const adminId = canChooseAdmin ? filters.adminId : undefined;
  const scopeQuery: MyBaseScopeQuery = {
    organizationId: organizationId || undefined,
    branchId: filters.branchId,
    adminId,
  };
  const counters = useQuery<MyBaseCounters, ApiError>({
    queryKey: myBaseKeys.counters(scopeQuery),
    queryFn: () => myBaseApi.counters(scopeQuery),
    enabled: Boolean(organizationId),
  });
  const admins = useAdminOptions(canChooseAdmin, organizationId, filters.branchId);
  const adminOptions = [
    { value: ADMIN_ME, label: m.filters.adminMe },
    { value: 'all', label: m.filters.adminAll },
    ...(admins.data ?? []).map((a) => ({ value: a.id, label: a.fullName })),
  ];
  if (adminId && !adminOptions.some((o) => o.value === adminId))
    adminOptions.push({ value: adminId, label: m.filters.admin });

  const selectTab = (tab: MyBaseTab, overdue?: boolean) =>
    update({
      section: tab === 'CHILDREN' ? undefined : tab,
      ...(overdue !== undefined ? { overdueAction: overdue ? 'true' : undefined } : {}),
    });

  const header = (
    <PageHeader
      title={m.title}
      description={m.subtitle}
      actions={
        <div className="flex flex-wrap items-center gap-3">
          {organizationId ? (
            // На телефоне состояние CRM показывает только баннер ниже (одно предупреждение вместо двух).
            <div className="flex items-center gap-2 text-sm max-sm:hidden">
              <span className="text-muted-foreground" aria-hidden>
                {m.crmLabel}
              </span>
              <CrmStatusIndicator organizationId={organizationId} />
            </div>
          ) : null}
          {canConfigure ? (
            <Button asChild variant="outline" size="sm">
              <Link to="/my-base/settings">
                <Settings2 aria-hidden />
                {m.settingsLink}
              </Link>
            </Button>
          ) : null}
        </div>
      }
    />
  );

  if (scope.branches.isLoading)
    return (
      <div className="space-y-5">
        {header}
        <LoadingSkeleton variant="page" />
      </div>
    );
  if (scope.branches.isError)
    return (
      <div className="space-y-5">
        {header}
        <ErrorState
          description={toApiError(scope.branches.error).message}
          onRetry={() => void scope.branches.refetch()}
        />
      </div>
    );
  if (!organizationId)
    return (
      <div className="space-y-5">
        {header}
        <EmptyState title={m.noOrganizations} />
      </div>
    );

  return (
    <div className="min-w-0 space-y-5">
      {header}
      <CrmNotice organizationId={organizationId} />

      <div
        className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center"
        role="group"
        aria-label={m.filters.label}
      >
        {scope.organizations.length > 1 ? (
          <FilterSelect
            label={m.organization}
            value={organizationId}
            onChange={(v) => update({ organizationId: v, branchId: undefined, groupId: undefined })}
            options={scope.organizations.map((o) => ({ value: o.id, label: o.name }))}
          />
        ) : null}
        <FilterSelect
          label={m.filters.branch}
          value={filters.branchId ?? ALL}
          onChange={(v) => update({ branchId: v === ALL ? undefined : v, groupId: undefined })}
          options={[
            { value: ALL, label: m.filters.allBranches },
            ...branches.map((b) => ({ value: b.id, label: b.name })),
          ]}
        />
        {canChooseAdmin ? (
          <FilterSelect
            label={m.filters.admin}
            value={adminId ?? ADMIN_ME}
            onChange={(v) => update({ adminId: v === ADMIN_ME ? undefined : v })}
            options={adminOptions}
          />
        ) : null}
        {counters.data ? (
          <p className="text-sm text-muted-foreground sm:ml-auto">
            {m.counters.total}:{' '}
            <span className="font-medium text-foreground tabular-nums">{counters.data.total}</span>
          </p>
        ) : null}
      </div>

      {counters.isError ? (
        <ErrorState
          variant={counters.error.status === 403 ? 'forbidden' : 'error'}
          title={m.loadError}
          description={counters.error.message}
          requestId={counters.error.requestId}
          onRetry={() => void counters.refetch()}
        />
      ) : (
        <Counters
          data={counters.data}
          loading={counters.isLoading}
          tab={filters.tab}
          overdueActive={filters.overdueAction}
          onSelect={selectTab}
        />
      )}

      <Tabs value={filters.tab} onValueChange={(v) => selectTab(v as MyBaseTab)}>
        <div className="-mx-1 overflow-x-auto px-1">
          <TabsList
            variant="line"
            aria-label={m.tabs.label}
            className="h-10 border-b border-border/70 [&>button]:px-3 [&>button]:text-[15px]"
          >
            {MY_BASE_TABS.map((t) => (
              <TabsTrigger
                key={t}
                value={t}
                className="flex-none data-active:text-primary after:!bg-primary"
              >
                {m.tabs[t]}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
      </Tabs>

      {filters.tab === 'CHILDREN' ? (
        <MyBaseChildren
          filters={filters}
          scope={scopeQuery}
          canManage={canManage}
          update={update}
        />
      ) : (
        <MyBaseEvents
          section={filters.tab}
          filters={filters}
          scope={scopeQuery}
          canManage={canManage}
          update={update}
        />
      )}
    </div>
  );
}
