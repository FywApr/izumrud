import { PERMISSIONS, type ChildDetail } from '@izumrud/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate, useSearchParams, useParams } from 'react-router';
import { HistoryList } from '@/components/children-parents/HistoryList';
import { TrialBookDialog } from '@/components/schedule/TrialBookDialog';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { ResponsiveTabsList } from '@/components/common/ResponsiveTabs';
import { Tabs, TabsContent } from '@/components/ui/tabs';
import { childrenApi } from '@/shared/api/children-api';
import type { ApiError } from '@/shared/api/errors';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { ChildCommentsTab } from './detail/ChildCommentsTab';
import { ChildDocumentsTab } from './detail/ChildDocumentsTab';
import { ChildEditDialog, ChildGeneralTab } from './detail/ChildGeneralTab';
import { ChildAttendanceTab, ChildExtraTab, ChildFinanceTab } from './detail/ChildIntegrationTabs';
import { ChildParentsTab } from './detail/ChildParentsTab';
import { ChildTrialsPanel, EnrollChooserDialog, NextStepDialog } from './detail/ChildMopFlow';
import { enrollmentHref } from './detail/mop-hooks';
import { ChildServicesTab } from './detail/ChildServicesTab';
import { ChildTasksTab } from './detail/ChildTasksTab';
import { ChildSidePanel } from './detail/ChildSidePanel';
import { ChildActions, ChildSummary } from './detail/ChildSummary';
import { ChildLifecycleTab } from './lifecycle/ChildLifecycleTab';
import { canSeeLifecycleTab } from './lifecycle/lifecycle-utils';

/** Порядок вкладок — как в макете ТЗ; набор вкладок прежний. */
const TABS = [
  'general',
  'services',
  'finance',
  'attendance',
  'parents',
  'documents',
  'tasks',
  'comments',
  'history',
  'extra',
] as const;
type TabKey = (typeof TABS)[number];

/** Карточка ребёнка (ТЗ 2.1.2–2.1.5): summary + вкладки; активная вкладка и диалог изменения — в URL. */
export function ChildDetailPage() {
  const m = useMessages();
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [trialOpen, setTrialOpen] = useState(false);
  const [enrollOpen, setEnrollOpen] = useState(false);
  // Д3: вкладка «Жизненный цикл» объединена с «Историей»; старые ссылки ведут в «Историю».
  const tabParam = params.get('tab') === 'lifecycle' ? 'history' : params.get('tab');
  const tab: TabKey = TABS.includes(tabParam as TabKey) ? (tabParam as TabKey) : 'general';
  const editOpen = params.get('edit') === '1';
  const nextOpen = params.get('next') === '1';

  const setParam = (key: string, value: string | null) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (value === null) next.delete(key);
        else next.set(key, value);
        return next;
      },
      { replace: true },
    );
  const openTab = (value: string) => setParam('tab', value === 'general' ? null : value);

  const child = useQuery<ChildDetail, ApiError>({
    queryKey: ['children', id],
    queryFn: () => childrenApi.get(id),
  });

  if (child.isLoading) return <LoadingSkeleton variant="page" />;
  if (child.error || !child.data) {
    const notFound = child.error?.status === 404;
    return (
      <ErrorState
        title={notFound ? m.common.notFoundTitle : undefined}
        description={notFound ? 'Ребёнок не найден или недоступен в вашей области.' : undefined}
        requestId={child.error?.requestId}
        onRetry={notFound ? undefined : () => void child.refetch()}
      />
    );
  }
  const data = child.data;
  const showLifecycle = canSeeLifecycleTab(can);
  const showHistory = data.abilities.readHistory || showLifecycle;
  const visibleTabs = TABS.filter((key) => key !== 'history' || showHistory);
  const startEnroll = () => {
    // Без права читать пробные выбирать не из чего — сразу в форму; иначе диалог выбора.
    if (can(PERMISSIONS.TRIALS_READ)) setEnrollOpen(true);
    else void navigate(enrollmentHref(data));
  };
  const canEdit = data.abilities.update && data.status !== 'ARCHIVED';

  return (
    <div className="space-y-5">
      <PageHeader
        title={m.cp.detail.title}
        actions={
          <ChildActions
            child={data}
            onEdit={canEdit ? () => setParam('edit', '1') : undefined}
            onBookTrial={() => setTrialOpen(true)}
            onEnroll={startEnroll}
          />
        }
      />
      <ChildSummary child={data} onOpenTab={openTab} />
      <NextStepDialog
        child={data}
        open={nextOpen}
        onClose={() => setParam('next', null)}
        onBookTrial={() => {
          setParam('next', null);
          setTrialOpen(true);
        }}
        onEnroll={() => {
          setParam('next', null);
          startEnroll();
        }}
      />
      {trialOpen ? (
        <TrialBookDialog
          open
          onClose={() => setTrialOpen(false)}
          child={{ id: data.id, fullName: data.fullName }}
          branchId={data.branches[0]?.id}
          onDone={() => {
            void queryClient.invalidateQueries({ queryKey: ['children'] });
            void queryClient.invalidateQueries({ queryKey: ['trials'] });
          }}
        />
      ) : null}
      <EnrollChooserDialog child={data} open={enrollOpen} onOpenChange={setEnrollOpen} />
      {canEdit ? (
        <ChildEditDialog
          child={data}
          open={editOpen}
          onOpenChange={(open) => setParam('edit', open ? '1' : null)}
        />
      ) : null}

      <Tabs value={tab} onValueChange={openTab} className="gap-4">
        <ResponsiveTabsList
          className="surface p-2 md:px-3 md:py-1"
          items={visibleTabs.map((key) => ({
            value: key,
            label: m.cp.detail.tabs[key],
          }))}
          value={tab}
          onValueChange={openTab}
          label={m.cp.detail.tabsLabel}
          triggerClassName="h-11 px-3 text-sm font-medium text-muted-foreground after:!bottom-0 after:!h-[3px] after:rounded-full after:!bg-primary data-active:text-primary lg:px-2.5 xl:px-3 2xl:px-4 2xl:text-[15px]"
        />

        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
          <div className="min-w-0">
            <TabsContent value="general">
              <div className="space-y-4">
                <ChildTrialsPanel child={data} onBookTrial={() => setTrialOpen(true)} />
                <ChildGeneralTab child={data} onOpenTab={openTab} />
              </div>
            </TabsContent>
            <TabsContent value="services">
              <ChildServicesTab child={data} />
            </TabsContent>
            <TabsContent value="finance">
              <ChildFinanceTab child={data} />
            </TabsContent>
            <TabsContent value="attendance">
              <ChildAttendanceTab child={data} />
            </TabsContent>
            <TabsContent value="parents">
              <ChildParentsTab child={data} />
            </TabsContent>
            <TabsContent value="documents">
              <ChildDocumentsTab child={data} />
            </TabsContent>
            <TabsContent value="tasks">
              <ChildTasksTab child={data} />
            </TabsContent>
            <TabsContent value="comments">
              <ChildCommentsTab child={data} />
            </TabsContent>
            {showHistory ? (
              <TabsContent value="history">
                {showLifecycle ? (
                  // Одна полная «История»: события жизненного цикла вместе с изменениями карточки.
                  <ChildLifecycleTab child={data} />
                ) : (
                  <HistoryList
                    queryKey={['children', data.id, 'history', data.updatedAt]}
                    load={(page) => childrenApi.history(data.id, page)}
                  />
                )}
              </TabsContent>
            ) : null}
            <TabsContent value="extra">
              <ChildExtraTab child={data} />
            </TabsContent>
          </div>
          <aside aria-label={m.cp.detail.sidePanel}>
            <ChildSidePanel child={data} showParents={tab !== 'parents'} />
          </aside>
        </div>
      </Tabs>
    </div>
  );
}
