import { PERMISSIONS, type ChildDetail } from '@izumrud/shared';
import { HistoryList } from '@/components/children-parents/HistoryList';
import { childrenApi } from '@/shared/api/children-api';
import { useAuth } from '@/shared/auth/auth-context';
import { LeaveReasonsSection } from './LeaveReasonsSection';
import { LifecycleTimeline } from './LifecycleTimeline';

/** Вкладка «Жизненный цикл» карточки ребёнка (ТЗ 2.4.1): причины ухода и лента событий. */
export function ChildLifecycleTab({ child }: { child: ChildDetail }) {
  const { can } = useAuth();
  const canTimeline = can(PERMISSIONS.CHILDREN_LIFECYCLE_READ);
  return (
    <div className="space-y-4">
      {canTimeline ? <LifecycleTimeline childId={child.id} /> : null}
      {/* Нет права на ленту, но есть право на историю карточки (children.history.read): показываем её. */}
      {!canTimeline && child.abilities.readHistory ? (
        <HistoryList
          queryKey={['children', child.id, 'history', child.updatedAt]}
          load={(page) => childrenApi.history(child.id, page)}
        />
      ) : null}
      <LeaveReasonsSection childId={child.id} organizationId={child.organization.id} />
    </div>
  );
}
