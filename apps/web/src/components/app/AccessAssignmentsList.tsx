import type { AccessAssignmentView } from '@izumrud/shared';
import { StatusBadge } from '@/components/common/StatusBadge';
import { useMessages } from '@/shared/i18n';
import { formatDate } from '@/shared/lib/format';

/** Назначения доступа пользователя: роль + область (сеть / организация / филиал). */
export function AccessAssignmentsList({ assignments }: { assignments: AccessAssignmentView[] }) {
  const m = useMessages();
  if (assignments.length === 0) {
    return <p className="text-sm text-muted-foreground">{m.dashboard.accessEmpty}</p>;
  }
  return (
    <ul className="divide-y">
      {assignments.map((assignment) => {
        const scopeTarget =
          assignment.scopeType === 'BRANCH'
            ? `${assignment.organization?.name ?? ''} → ${assignment.branch?.name ?? ''}`
            : assignment.scopeType === 'ORGANIZATION'
              ? `${assignment.organization?.name ?? ''}${
                  assignment.organization
                    ? ` (${m.organizationType[assignment.organization.type]})`
                    : ''
                }`
              : null;
        return (
          <li
            key={assignment.id}
            className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="min-w-0">
              <p className="text-sm font-medium">{assignment.role.name}</p>
              <p className="truncate text-xs text-muted-foreground">
                {m.scope[assignment.scopeType]}
                {scopeTarget ? `: ${scopeTarget}` : ''}
              </p>
            </div>
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <StatusBadge
                label={m.scope[assignment.scopeType]}
                tone={assignment.scopeType === 'NETWORK' ? 'success' : 'info'}
              />
              <span className="tabular-nums">
                {formatDate(assignment.validFrom)} —{' '}
                {assignment.validTo ? formatDate(assignment.validTo) : m.settings.indefinitely}
              </span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
