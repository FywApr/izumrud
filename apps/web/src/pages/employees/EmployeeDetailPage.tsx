import type { EmployeeDetailView } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeft,
  Building2,
  CalendarDays,
  Mail,
  Pencil,
  Phone,
  UserMinus,
  UserRound,
  Users,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { ResponsiveTabsList } from '@/components/common/ResponsiveTabs';
import { Tabs, TabsContent } from '@/components/ui/tabs';
import { employeesApi } from '@/shared/api/employees-api';
import type { ApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { formatDate } from '@/shared/lib/format';
import { EMPLOYEE_TABS, type Tab } from './employee-tabs';
import { DismissDialog } from './DismissDialog';
import { EmployeeAvatar } from './EmployeeAvatar';
import { EmployeeFormDialog } from './EmployeeFormDialog';
import { EmployeeStatusBadge } from './employee-ui';
import { AccessTab } from './tabs/AccessTab';
import { AbsencesTab } from './tabs/AbsencesTab';
import { CommentsTab } from './tabs/CommentsTab';
import { DocumentsTab } from './tabs/DocumentsTab';
import { EmploymentTab } from './tabs/EmploymentTab';
import { MainTab } from './tabs/MainTab';
import { PositionsTab } from './tabs/PositionsTab';
import { ScheduleTab } from './tabs/ScheduleTab';
import { UTC } from './tabs/constants';
import { PayrollTab } from './tabs/PayrollTab';
import { KpiPendingTab, PendingTab } from './tabs/shared';

function SummaryRow({
  icon: Icon,
  label,
  children,
}: {
  icon: typeof Phone;
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-start gap-2 py-1.5 text-sm">
      <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
      <dt className="w-28 shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

function TabBody({ tab, employee }: { tab: Tab; employee: EmployeeDetailView }) {
  switch (tab) {
    case 'main':
      return <MainTab employee={employee} />;
    case 'employment':
      return <EmploymentTab employee={employee} />;
    case 'positions':
      return <PositionsTab employee={employee} />;
    case 'schedule':
      return <ScheduleTab employee={employee} />;
    case 'absences':
      return <AbsencesTab employee={employee} />;
    case 'documents':
      return <DocumentsTab employee={employee} />;
    case 'access':
      return <AccessTab employee={employee} />;
    case 'payroll':
      return <PayrollTab employee={employee} />;
    case 'comments':
      return <CommentsTab employee={employee} />;
    case 'kpi':
      return <KpiPendingTab />;
    default:
      return <PendingTab />;
  }
}

/** Карточка сотрудника (ТЗ 2.3.2–2.3.3): summary-блок и 14 вкладок; не реализованные — заглушка. */
export function EmployeeDetailPage() {
  const m = useMessages().emp;
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const requested = params.get('tab');
  const tab = (EMPLOYEE_TABS as readonly string[]).includes(requested ?? '')
    ? (requested as Tab)
    : 'main';
  const [editOpen, setEditOpen] = useState(false);
  const [dismissOpen, setDismissOpen] = useState(false);
  const query = useQuery<EmployeeDetailView, ApiError>({
    queryKey: ['employees', id],
    queryFn: () => employeesApi.get(id),
  });

  if (query.isLoading) return <LoadingSkeleton variant="page" />;
  if (query.error || !query.data)
    return (
      <ErrorState
        variant={query.error?.status === 403 ? 'forbidden' : 'error'}
        title={query.error?.status === 404 ? m.card.notFound : undefined}
        requestId={query.error?.requestId}
        description={query.error?.message}
        onRetry={() => void query.refetch()}
      />
    );
  const e = query.data;
  const canManage = e.abilities.manage;

  return (
    <div className="space-y-5">
      <PageHeader
        title={e.fullName}
        description={m.card.title}
        actions={
          <>
            <Button asChild variant="ghost">
              <Link to="/employees">
                <ArrowLeft aria-hidden />
                {m.card.back}
              </Link>
            </Button>
            {canManage ? (
              <Button variant="outline" onClick={() => setEditOpen(true)}>
                <Pencil aria-hidden />
                {m.card.edit}
              </Button>
            ) : null}
            {canManage && e.status !== 'DISMISSED' ? (
              <Button variant="outline" onClick={() => setDismissOpen(true)}>
                <UserMinus aria-hidden />
                {m.dismiss.action}
              </Button>
            ) : null}
          </>
        }
      />

      <section
        className="surface p-4 sm:p-5"
        aria-label={e.fullName}
        data-testid="employee-summary"
      >
        <div className="flex flex-wrap items-start gap-4">
          <EmployeeAvatar
            employeeId={e.id}
            fullName={e.fullName}
            hasPhoto={e.hasPhoto}
            version={e.updatedAt}
            canUpload={canManage}
          />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <EmployeeStatusBadge status={e.status} />
              {e.isCoach ? <StatusBadge label={m.card.coachBadge} tone="info" /> : null}
              <StatusBadge
                label={e.hasSystemAccess ? m.card.hasAccount : m.card.noAccount}
                tone={e.hasSystemAccess ? 'success' : 'neutral'}
              />
            </div>
            <dl className="grid gap-x-6 sm:grid-cols-2">
              <SummaryRow icon={UserRound} label={m.card.position}>
                {e.position?.name ?? '—'}
              </SummaryRow>
              <SummaryRow icon={Building2} label={m.card.department}>
                {e.department?.name ?? '—'}
              </SummaryRow>
              <SummaryRow icon={Building2} label={m.card.branch}>
                {e.branch?.name ?? '—'}
              </SummaryRow>
              <SummaryRow icon={Users} label={m.card.manager}>
                {e.manager ? (
                  <Link
                    to={`/employees/${e.manager.id}`}
                    className="hover:text-primary hover:underline"
                  >
                    {e.manager.name}
                  </Link>
                ) : (
                  '—'
                )}
              </SummaryRow>
              <SummaryRow icon={Phone} label={m.card.phone}>
                {e.contactsHidden ? (
                  <span className="text-muted-foreground">{m.card.contactsHidden}</span>
                ) : (
                  (e.phone ?? '—')
                )}
              </SummaryRow>
              <SummaryRow icon={Mail} label={m.card.email}>
                {e.contactsHidden ? (
                  <span className="text-muted-foreground">{m.card.contactsHidden}</span>
                ) : (
                  (e.email ?? '—')
                )}
              </SummaryRow>
              <SummaryRow icon={UserRound} label={m.card.personnelNumber}>
                {e.personnelNumber}
              </SummaryRow>
              <SummaryRow icon={CalendarDays} label={m.card.hiredOn}>
                {formatDate(e.hiredOn, UTC)}
              </SummaryRow>
            </dl>
          </div>
        </div>
      </section>

      <Tabs
        value={tab}
        onValueChange={(v) => setParams(v === 'main' ? {} : { tab: v }, { replace: true })}
      >
        <ResponsiveTabsList
          items={EMPLOYEE_TABS.map((t) => ({ value: t, label: m.tabs[t] }))}
          value={tab}
          onValueChange={(v) => setParams(v === 'main' ? {} : { tab: v }, { replace: true })}
          label={m.tabsLabel}
          listClassName="border-b border-border/70"
          triggerClassName="h-9 data-active:text-primary after:!bg-primary"
        />
        <TabsContent value={tab} className="pt-4">
          <TabBody tab={tab} employee={e} />
        </TabsContent>
      </Tabs>

      {editOpen ? (
        <EmployeeFormDialog open={editOpen} onOpenChange={setEditOpen} employee={e} />
      ) : null}
      {dismissOpen ? <DismissDialog employee={e} onOpenChange={setDismissOpen} /> : null}
    </div>
  );
}
