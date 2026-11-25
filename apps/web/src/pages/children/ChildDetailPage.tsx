import type { ChildDetail } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams, useParams } from 'react-router';
import { HistoryList } from '@/components/children-parents/HistoryList';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { childrenApi } from '@/shared/api/children-api';
import type { ApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { ChildCommentsTab } from './detail/ChildCommentsTab';
import { ChildDocumentsTab } from './detail/ChildDocumentsTab';
import { ChildEditDialog, ChildGeneralTab } from './detail/ChildGeneralTab';
import { ChildAttendanceTab, ChildExtraTab, ChildFinanceTab } from './detail/ChildIntegrationTabs';
import { ChildParentsTab } from './detail/ChildParentsTab';
import { ChildServicesTab } from './detail/ChildServicesTab';
import { ChildTasksTab } from './detail/ChildTasksTab';
import { ChildSidePanel } from './detail/ChildSidePanel';
import { ChildActions, ChildSummary } from './detail/ChildSummary';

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
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const tabParam = params.get('tab');
  const tab: TabKey = TABS.includes(tabParam as TabKey) ? (tabParam as TabKey) : 'general';
  const editOpen = params.get('edit') === '1';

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
  const visibleTabs = TABS.filter((key) => key !== 'history' || data.abilities.readHistory);
  const canEdit = data.abilities.update && data.status !== 'ARCHIVED';

  return (
    <div className="space-y-5">
      <PageHeader
        title={m.cp.detail.title}
        actions={
          <ChildActions child={data} onEdit={canEdit ? () => setParam('edit', '1') : undefined} />
        }
      />
      <ChildSummary child={data} onOpenTab={openTab} />
      {canEdit ? (
        <ChildEditDialog
          child={data}
          open={editOpen}
          onOpenChange={(open) => setParam('edit', open ? '1' : null)}
        />
      ) : null}

      <Tabs value={tab} onValueChange={openTab} className="gap-4">
        <div className="surface overflow-x-auto px-2 sm:px-3">
          <TabsList variant="line" className="h-13 w-max gap-0">
            {visibleTabs.map((key) => (
              <TabsTrigger
                key={key}
                value={key}
                className="h-12 px-3 text-[15px] font-medium text-muted-foreground after:!bottom-0 after:!h-[3px] after:rounded-full after:!bg-primary data-active:text-primary sm:px-4"
              >
                {m.cp.detail.tabs[key]}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>

        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
          <div className="min-w-0">
            <TabsContent value="general">
              <ChildGeneralTab child={data} onOpenTab={openTab} />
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
            {data.abilities.readHistory ? (
              <TabsContent value="history">
                <HistoryList
                  queryKey={['children', data.id, 'history', data.updatedAt]}
                  load={(page) => childrenApi.history(data.id, page)}
                />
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
