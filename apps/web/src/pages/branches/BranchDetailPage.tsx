import { DebtorsPanel } from '@/pages/finance/DebtorsPanel';
import {
  BRANCH_STATUS_LABELS,
  PERMISSIONS,
  BRANCH_TYPE_LABELS,
  TRAINING_LEVEL_LABELS,
  type BranchDetail,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  Baby,
  Building2,
  CalendarClock,
  ClipboardList,
  Gauge,
  History,
  Mail,
  MapPin,
  Pencil,
  Phone,
  PlugZap,
  RotateCcw,
  User,
  Users,
  Wallet,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { LoadValue } from '@/components/branches/LoadValue';
import { scheduleSummary } from '@/components/branches/schedule-summary';
import { BranchAnalyticsTab } from '@/components/analytics-dashboard/BranchAnalyticsView';
import { IntegrationValue } from '@/components/children-parents/NotConnected';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { KpiCard } from '@/components/common/KpiCard';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { StatusBadge } from '@/components/common/StatusBadge';
import { slotLabel } from '@/components/enrollments/schedule';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { PanelCard } from '@/pages/children/detail/ChildSidePanel';
import { branchesApi } from '@/shared/api/branches-api';
import { catalogApi } from '@/shared/api/enrollments-api';
import type { ApiError } from '@/shared/api/errors';
import { toApiError } from '@/shared/api/errors';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDateTime, formatMoney } from '@/shared/lib/format';
import { BranchFormDialog } from './BranchFormDialog';
import { CapacityTab } from './CapacityTab';
import { EquipmentTab } from './EquipmentTab';
import { ProfileTab } from './ProfileTab';

const TABS = [
  'overview',
  'profile',
  'equipment',
  'capacity',
  'groups',
  'halls',
  'staff',
  'finance',
  'sales',
  'household',
  'analytics',
] as const;
type Tab = (typeof TABS)[number];

function Row({
  icon: Icon,
  label,
  children,
}: {
  icon: typeof Phone;
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-start gap-2.5 py-2 text-sm">
      <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
      <dt className="w-32 shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

/** Текстовое значение показателя («Нет данных», сумма) — меньшим шрифтом, с переносом. */
function TextValue({ children }: { children: ReactNode }) {
  return <span className="block text-lg leading-tight break-words sm:text-xl">{children}</span>;
}

/** Вкладка связанного модуля, который ещё не подключён: честное состояние, без имитации данных. */
function Unavailable({ text }: { text: string }) {
  const m = useMessages().br.unavailable;
  return <EmptyState icon={PlugZap} title={m.title} description={text} />;
}

function StatusDialog({
  branch,
  onOpenChange,
}: {
  branch: BranchDetail;
  onOpenChange: (o: boolean) => void;
}) {
  const m = useMessages().br.status;
  const queryClient = useQueryClient();
  const [reason, setReason] = useState('');
  const next = branch.status === 'ACTIVE' ? 'ARCHIVED' : 'ACTIVE';
  const mutation = useMutation({
    mutationFn: () => branchesApi.setStatus(branch.id, { status: next, reason: reason.trim() }),
    onSuccess: (saved) => {
      queryClient.setQueryData(['branches', saved.id], saved);
      void queryClient.invalidateQueries({ queryKey: ['branches'] });
      toast.success(m.changed);
      onOpenChange(false);
    },
    onError: (error) => toast.error(toApiError(error).message),
  });
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{next === 'ARCHIVED' ? m.archive : m.restore}</DialogTitle>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="status-reason">{m.reason}</Label>
          <Textarea
            id="status-reason"
            rows={3}
            maxLength={1000}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Отмена
          </Button>
          <Button disabled={!reason.trim() || mutation.isPending} onClick={() => mutation.mutate()}>
            {next === 'ARCHIVED' ? m.archive : m.restore}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function OverviewTab({ branch }: { branch: BranchDetail }) {
  const m = useMessages().br;
  const history = useQuery({
    queryKey: ['branches', branch.id, 'history'],
    queryFn: () => branchesApi.history(branch.id),
  });
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <PanelCard icon={Phone} title={m.card.contacts}>
        <dl className="divide-y divide-border/60">
          <Row icon={MapPin} label={m.form.address}>
            {[branch.city, branch.address].filter(Boolean).join(', ') || '—'}
          </Row>
          <Row icon={MapPin} label={m.card.coordinates}>
            {branch.latitude && branch.longitude ? `${branch.latitude}, ${branch.longitude}` : '—'}
          </Row>
          <Row icon={Phone} label={m.form.phone}>
            {branch.phone ?? '—'}
          </Row>
          <Row icon={Mail} label={m.form.email}>
            {branch.email ?? '—'}
          </Row>
          <Row icon={User} label={m.form.contactPerson}>
            {branch.contactPerson ?? '—'}
          </Row>
          <Row icon={CalendarClock} label={m.card.schedule}>
            {scheduleSummary(branch.workingHours, m.schedule.notSet)}
          </Row>
          {branch.comment ? (
            <Row icon={ClipboardList} label={m.form.comment}>
              {branch.comment}
            </Row>
          ) : null}
        </dl>
      </PanelCard>
      <PanelCard icon={History} title={m.card.history}>
        {history.data && history.data.length === 0 ? (
          <p className="text-sm text-muted-foreground">{m.card.noHistory}</p>
        ) : (
          <ol className="max-h-80 space-y-2 overflow-y-auto text-sm">
            {(history.data ?? []).map((h) => (
              <li key={h.id} className="rounded-lg bg-muted/40 px-3 py-2">
                <span className="font-medium">{HISTORY_LABELS[h.action] ?? h.action}</span>
                <span className="block text-xs text-muted-foreground">
                  {h.actor?.fullName ?? '—'} · {formatDateTime(h.createdAt)}
                </span>
              </li>
            ))}
          </ol>
        )}
      </PanelCard>
    </div>
  );
}

const HISTORY_LABELS: Record<string, string> = {
  'branch.created': 'Филиал создан',
  'branch.updated': 'Карточка изменена',
  'branch.status_changed': 'Статус изменён',
  'branch.profile.draft_saved': 'Черновик характеристики',
  'branch.profile.completed': 'Характеристика заполнена',
  'branch.profile.changed': 'Характеристика скорректирована',
  'branch.hall.added': 'Добавлен зал',
  'branch.hall.updated': 'Изменён зал',
  'branch.hall.usage_ended': 'Зал больше не используется',
  'branch.area.changed': 'Изменена общая площадь',
  'branch.profile.photo_added': 'Добавлено фото',
  'branch.profile.photo_archived': 'Фото убрано',
};

function GroupsTab({ branch }: { branch: BranchDetail }) {
  const m = useMessages().br;
  const groups = useQuery({
    queryKey: ['catalog', 'groups', branch.id],
    queryFn: () => catalogApi.groups({ branchId: branch.id }),
    enabled: branch.abilities.readGroups,
  });
  if (!branch.abilities.readGroups) return <Unavailable text={m.unavailable.noAccess} />;
  return (
    <PanelCard
      icon={Users}
      title={m.related.groupsTitle}
      action={
        <Button asChild variant="outline" size="sm">
          <Link to={`/groups?branchId=${branch.id}`}>{m.related.openGroups}</Link>
        </Button>
      }
    >
      {groups.isLoading ? (
        <LoadingSkeleton variant="table" />
      ) : (groups.data ?? []).length === 0 ? (
        <p className="text-sm text-muted-foreground">{m.related.noGroups}</p>
      ) : (
        <ul className="divide-y divide-border/60">
          {(groups.data ?? []).map((g) => (
            <li
              key={g.id}
              className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"
            >
              <span className="min-w-0">
                <Link
                  to={`/groups/${g.id}`}
                  className="font-medium hover:text-primary hover:underline"
                >
                  {g.name}
                </Link>
                <span className="block text-xs text-muted-foreground">
                  {g.direction.name} · {TRAINING_LEVEL_LABELS[g.level]} · {g.coach.fullName} ·{' '}
                  {g.hall.name}
                </span>
              </span>
              <StatusBadge
                label={m.related.occupancy(g.activeServices, g.capacity)}
                tone={g.activeServices >= g.capacity ? 'warning' : 'success'}
              />
            </li>
          ))}
        </ul>
      )}
    </PanelCard>
  );
}

function HallsTab({ branch }: { branch: BranchDetail }) {
  const m = useMessages().br;
  const groups = useQuery({
    queryKey: ['catalog', 'groups', branch.id],
    queryFn: () => catalogApi.groups({ branchId: branch.id }),
    enabled: branch.abilities.readGroups,
  });
  const halls = useQuery({
    queryKey: ['catalog', 'halls', branch.id],
    queryFn: () => catalogApi.halls({ branchId: branch.id }),
    enabled: branch.abilities.readGroups,
  });
  if (!branch.abilities.readGroups) return <Unavailable text={m.unavailable.noAccess} />;
  return (
    <PanelCard
      icon={CalendarClock}
      title={m.related.hallsTitle}
      action={
        <Button asChild variant="outline" size="sm">
          <Link to={`/schedule?branchId=${branch.id}`}>{m.related.openSchedule}</Link>
        </Button>
      }
    >
      <p className="mb-3 text-xs text-muted-foreground">{m.related.scheduleNote}</p>
      <ul className="space-y-3">
        {(halls.data ?? []).map((h) => {
          const inHall = (groups.data ?? []).filter((g) => g.hall.id === h.id);
          return (
            <li key={h.id} className="rounded-xl border border-border/70 p-3 text-sm">
              <Link
                to={`/halls/${h.id}`}
                className="font-medium hover:text-primary hover:underline"
              >
                {h.name}
              </Link>
              {inHall.length === 0 ? (
                <p className="text-xs text-muted-foreground">{m.related.noGroups}</p>
              ) : (
                <ul className="mt-1 space-y-1">
                  {inHall.map((g) => (
                    <li key={g.id} className="text-xs">
                      <span className="font-medium">{g.name}</span>:{' '}
                      {g.slots.map(slotLabel).join(', ')}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </PanelCard>
  );
}

function StaffTab({ branch }: { branch: BranchDetail }) {
  const m = useMessages().br;
  const coaches = useQuery({
    queryKey: ['catalog', 'coaches', branch.id],
    queryFn: () => catalogApi.coaches({ branchId: branch.id }),
    enabled: branch.abilities.readGroups,
  });
  return (
    <div className="space-y-4">
      <p className="rounded-xl bg-muted/60 p-3 text-sm text-muted-foreground">
        {m.unavailable.staff}
      </p>
      <div className="grid gap-4 lg:grid-cols-2">
        <PanelCard icon={User} title={m.related.administratorTitle}>
          <p className="text-sm">{branch.administrator?.fullName ?? m.form.noAdministrator}</p>
        </PanelCard>
        <PanelCard icon={Users} title={m.related.coachesTitle}>
          {!branch.abilities.readGroups ? (
            <p className="text-sm text-muted-foreground">{m.unavailable.noAccess}</p>
          ) : (coaches.data ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">{m.related.noCoaches}</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {(coaches.data ?? []).map((c) => (
                <li key={c.id}>
                  {c.fullName}
                  {c.category ? (
                    <span className="text-muted-foreground"> · {c.category.name}</span>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </PanelCard>
      </div>
    </div>
  );
}

/**
 * Карточка филиала (ТЗ 2.1.14): верхний блок, показатели (каждый — с источником) и вкладки.
 * Полностью в этом модуле: Обзор, Характеристика, Оснащение, Производственная мощность.
 * Группы, залы и сотрудники — из существующих данных; финансы, продажи, хозяйственная часть,
 * аналитика — честное состояние «модуль не подключён».
 */
export function BranchDetailPage() {
  const m = useMessages().br;
  const { can } = useAuth();
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const tab = (TABS.includes(params.get('tab') as Tab) ? params.get('tab') : 'overview') as Tab;
  const [editOpen, setEditOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const branch = useQuery<BranchDetail, ApiError>({
    queryKey: ['branches', id],
    queryFn: () => branchesApi.get(id),
  });

  if (branch.isLoading) return <LoadingSkeleton variant="page" />;
  if (branch.error || !branch.data)
    return (
      <ErrorState
        requestId={branch.error?.requestId}
        description={branch.error?.message}
        onRetry={() => void branch.refetch()}
      />
    );
  const b = branch.data;
  const s = m.card.stats;

  return (
    <div className="space-y-5">
      <PageHeader
        title={b.name}
        description={m.card.title}
        actions={
          <div className="flex flex-wrap gap-2">
            {b.abilities.update ? (
              <Button variant="outline" onClick={() => setEditOpen(true)}>
                <Pencil aria-hidden />
                {m.card.edit}
              </Button>
            ) : null}
            {b.abilities.changeStatus ? (
              <Button variant="outline" onClick={() => setStatusOpen(true)}>
                {b.status === 'ACTIVE' ? <Archive aria-hidden /> : <RotateCcw aria-hidden />}
                {b.status === 'ACTIVE' ? m.status.archive : m.status.restore}
              </Button>
            ) : null}
          </div>
        }
      />

      <section className="surface p-4 sm:p-5" aria-label={b.name} data-testid="branch-summary">
        <div className="flex flex-wrap items-start gap-4">
          <span className="flex size-14 shrink-0 items-center justify-center rounded-2xl bg-accent text-primary">
            <Building2 className="size-7" aria-hidden />
          </span>
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge
                label={BRANCH_TYPE_LABELS[b.type]}
                tone={b.type === 'OWN' ? 'success' : 'info'}
              />
              <StatusBadge
                label={BRANCH_STATUS_LABELS[b.status]}
                tone={b.status === 'ACTIVE' ? 'success' : 'neutral'}
              />
              <span className="text-sm text-muted-foreground">
                {m.card.owner}: {b.organization.name}
              </span>
            </div>
            <dl className="grid gap-x-6 sm:grid-cols-2">
              <Row icon={MapPin} label={m.form.address}>
                {[b.city, b.address].filter(Boolean).join(', ') || '—'}
              </Row>
              <Row icon={Phone} label={m.card.contacts}>
                {[b.phone, b.email].filter(Boolean).join(' · ') || '—'}
              </Row>
              <Row icon={CalendarClock} label={m.card.schedule}>
                {scheduleSummary(b.workingHours, m.schedule.notSet)}
              </Row>
              <Row icon={User} label={m.form.administrator}>
                {b.administrator?.fullName ?? m.form.noAdministrator}
              </Row>
              <Row icon={Building2} label={m.card.halls}>
                {b.counts.halls}
              </Row>
            </dl>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <KpiCard icon={Baby} title={s.children} value={b.counts.children} hint={s.childrenHint} />
        <KpiCard
          icon={Users}
          title={s.groups}
          value={b.counts.groups}
          hint={m.card.sourceDb}
          tone="teal"
        />
        <KpiCard
          icon={User}
          title={s.coaches}
          value={b.counts.coaches}
          hint={m.card.sourceDb}
          tone="teal"
        />
        <KpiCard
          icon={Gauge}
          title={s.load}
          value={
            <TextValue>
              <LoadValue load={b.load} />
            </TextValue>
          }
          hint={m.list.loadHint}
          tone="amber"
        />
        <KpiCard
          icon={Wallet}
          title={s.revenue}
          value={
            <TextValue>
              <IntegrationValue value={b.revenue} render={(r) => formatMoney(r.amount)} />
            </TextValue>
          }
          hint={b.revenue.status === 'AVAILABLE' ? m.card.sourceRevenue : m.card.sourceFinance}
          tone="amber"
        />
        <KpiCard
          icon={Wallet}
          title={s.debt}
          value={
            <TextValue>
              <IntegrationValue value={b.debt} render={(d) => formatMoney(d.amount)} />
            </TextValue>
          }
          hint={
            b.debt.status === 'AVAILABLE' ? (
              <Link to={`/finance?tab=debtors&branchId=${b.id}`} className="hover:underline">
                {m.card.sourceDebt}
              </Link>
            ) : (
              m.card.sourceFinance
            )
          }
          tone="rose"
        />
      </div>

      <Tabs
        value={tab}
        onValueChange={(v) => setParams(v === 'overview' ? {} : { tab: v }, { replace: true })}
      >
        <div className="-mx-1 overflow-x-auto px-1">
          <TabsList variant="line" className="w-max border-b border-border/70">
            {TABS.map((t) => (
              <TabsTrigger key={t} value={t} className="data-active:text-primary after:!bg-primary">
                {m.tabs[t]}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        <TabsContent value="overview" className="pt-4">
          <OverviewTab branch={b} />
        </TabsContent>
        <TabsContent value="profile" className="pt-4">
          {b.abilities.readProfile ? (
            <ProfileTab branch={b} />
          ) : (
            <Unavailable text={m.unavailable.noAccess} />
          )}
        </TabsContent>
        <TabsContent value="equipment" className="pt-4">
          {b.abilities.readEquipment ? (
            <EquipmentTab branch={b} />
          ) : (
            <Unavailable text={m.unavailable.noAccess} />
          )}
        </TabsContent>
        <TabsContent value="capacity" className="pt-4">
          {b.abilities.readAnalytics ? (
            <CapacityTab branch={b} />
          ) : (
            <Unavailable text={m.unavailable.noAccess} />
          )}
        </TabsContent>
        <TabsContent value="groups" className="pt-4">
          <GroupsTab branch={b} />
        </TabsContent>
        <TabsContent value="halls" className="pt-4">
          <HallsTab branch={b} />
        </TabsContent>
        <TabsContent value="staff" className="pt-4">
          <StaffTab branch={b} />
        </TabsContent>
        <TabsContent value="finance" className="pt-4">
          {b.debt.status === 'AVAILABLE' ? (
            <div className="space-y-2">
              <Link
                to={`/finance?branchId=${b.id}`}
                className="text-sm text-primary hover:underline"
              >
                {m.card.openFinance}
              </Link>
              <DebtorsPanel branchId={b.id} />
            </div>
          ) : (
            <Unavailable text={m.unavailable.finance} />
          )}
        </TabsContent>
        <TabsContent value="sales" className="pt-4">
          <Unavailable text={m.unavailable.sales} />
        </TabsContent>
        <TabsContent value="household" className="pt-4">
          <Unavailable text={m.unavailable.household} />
        </TabsContent>
        <TabsContent value="analytics" className="pt-4">
          {can(PERMISSIONS.ANALYTICS_KPI_READ) ? (
            <BranchAnalyticsTab branchId={b.id} organizationId={b.organization.id} />
          ) : (
            <Unavailable text={m.unavailable.noAccess} />
          )}
        </TabsContent>
      </Tabs>

      {editOpen ? <BranchFormDialog open={editOpen} onOpenChange={setEditOpen} branch={b} /> : null}
      {statusOpen ? <StatusDialog branch={b} onOpenChange={setStatusOpen} /> : null}
    </div>
  );
}
