import type { ChildDetail } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { HistoryList } from '@/components/children-parents/HistoryList';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { childrenApi } from '@/shared/api/children-api';
import type { ApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { ChildCommentsTab } from './detail/ChildCommentsTab';
import { ChildDocumentsTab } from './detail/ChildDocumentsTab';
import { ChildEditDialog, ChildGeneralTab } from './detail/ChildGeneralTab';
import {
  ChildAttendanceTab,
  ChildExtraTab,
  ChildFinanceTab,
  ChildServicesTab,
} from './detail/ChildIntegrationTabs';
import { ChildParentsTab } from './detail/ChildParentsTab';
import { ChildSummary } from './detail/ChildSummary';

const TABS = [
  'general',
  'parents',
  'services',
  'attendance',
  'finance',
  'documents',
  'comments',
  'history',
  'extra',
] as const;
type TabKey = (typeof TABS)[number];

/** Карточка ребёнка (ТЗ 2.1.2–2.1.5): summary + вкладки; активная вкладка — в URL. */
export function ChildDetailPage() {
  const m = useMessages();
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const [editOpen, setEditOpen] = useState(false);
  const tabParam = params.get('tab');
  const tab: TabKey = TABS.includes(tabParam as TabKey) ? (tabParam as TabKey) : 'general';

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

  return (
    <div className="space-y-5">
      <Button asChild variant="ghost" size="sm" className="-ml-2">
        <Link to="/children">
          <ArrowLeft aria-hidden />
          {m.cp.detail.back}
        </Link>
      </Button>
      <ChildSummary child={data} onEdit={() => setEditOpen(true)} />
      <ChildEditDialog child={data} open={editOpen} onOpenChange={setEditOpen} />

      <Tabs
        value={tab}
        onValueChange={(value) =>
          setParams(
            (current) => {
              const next = new URLSearchParams(current);
              if (value === 'general') next.delete('tab');
              else next.set('tab', value);
              return next;
            },
            { replace: true },
          )
        }
      >
        <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
          <TabsList className="w-max">
            {visibleTabs.map((key) => (
              <TabsTrigger key={key} value={key}>
                {m.cp.detail.tabs[key]}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        <TabsContent value="general" className="mt-4">
          <ChildGeneralTab child={data} />
        </TabsContent>
        <TabsContent value="parents" className="mt-4">
          <ChildParentsTab child={data} />
        </TabsContent>
        <TabsContent value="services" className="mt-4">
          <ChildServicesTab child={data} />
        </TabsContent>
        <TabsContent value="attendance" className="mt-4">
          <ChildAttendanceTab child={data} />
        </TabsContent>
        <TabsContent value="finance" className="mt-4">
          <ChildFinanceTab child={data} />
        </TabsContent>
        <TabsContent value="documents" className="mt-4">
          <ChildDocumentsTab child={data} />
        </TabsContent>
        <TabsContent value="comments" className="mt-4">
          <ChildCommentsTab child={data} />
        </TabsContent>
        {data.abilities.readHistory ? (
          <TabsContent value="history" className="mt-4">
            <HistoryList
              queryKey={['children', data.id, 'history', data.updatedAt]}
              load={(page) => childrenApi.history(data.id, page)}
            />
          </TabsContent>
        ) : null}
        <TabsContent value="extra" className="mt-4">
          <ChildExtraTab child={data} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
