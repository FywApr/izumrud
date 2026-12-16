import { PERMISSIONS, type ChildDetail } from '@izumrud/shared';
import { useAuth } from '@/shared/auth/auth-context';
import { LeaveReasonsSection } from './LeaveReasonsSection';
import { LifecycleTimeline } from './LifecycleTimeline';

/** Вкладка «Жизненный цикл» карточки ребёнка (ТЗ 2.4.1): причины ухода и лента событий. */
export function ChildLifecycleTab({ child }: { child: ChildDetail }) {
  const { can } = useAuth();
  return (
    <div className="space-y-4">
      <LeaveReasonsSection childId={child.id} organizationId={child.organization.id} />
      {can(PERMISSIONS.CHILDREN_LIFECYCLE_READ) ? <LifecycleTimeline childId={child.id} /> : null}
    </div>
  );
}
