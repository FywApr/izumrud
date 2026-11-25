import { useQuery } from '@tanstack/react-query';
import { AlarmClock, CheckCircle2, ClipboardList, Hourglass, Layers } from 'lucide-react';
import { TaskList } from '@/components/care/TaskList';
import { KpiCard } from '@/components/common/KpiCard';
import { PageHeader } from '@/components/common/PageHeader';
import { tasksApi } from '@/shared/api/care-api';
import { useMessages } from '@/shared/i18n';

/**
 * Общий реестр задач (ТЗ 2.1.29). Агрегаты — заготовка для будущего дашборда руководителя;
 * ссылка `/tasks?…` используется и рабочим местом «Моя база» (этап 4).
 */
export function TasksPage() {
  const m = useMessages().care.tasks;
  const stats = useQuery({ queryKey: ['tasks', 'stats'], queryFn: tasksApi.stats });
  return (
    <div className="space-y-5">
      <PageHeader title={m.title} description={m.subtitle} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <KpiCard
          title={m.stats.total}
          value={stats.data?.total}
          loading={stats.isLoading}
          icon={Layers}
        />
        <KpiCard
          title={m.stats.active}
          value={stats.data?.active}
          loading={stats.isLoading}
          icon={ClipboardList}
          tone="sky"
        />
        <KpiCard
          title={m.stats.overdue}
          value={stats.data?.overdue}
          loading={stats.isLoading}
          icon={AlarmClock}
          tone="rose"
        />
        <KpiCard
          title={m.stats.onApproval}
          value={stats.data?.onApproval}
          loading={stats.isLoading}
          icon={Hourglass}
          tone="amber"
        />
        <KpiCard
          title={m.stats.done}
          value={stats.data?.done}
          loading={stats.isLoading}
          icon={CheckCircle2}
          tone="teal"
        />
      </div>
      <TaskList base={{}} showMineFilters />
    </div>
  );
}
