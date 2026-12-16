import type { RankEventView } from '@izumrud/shared';
import { RANK_APPLICATION_STATUS_LABELS } from '@izumrud/shared';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';

export function RankHistory({ events }: { events: RankEventView[] }) {
  const m = useMessages().ranks.history;
  return (
    <section className="surface space-y-3 p-4" aria-label={m.title}>
      <h2 className="text-base font-semibold">{m.title}</h2>
      {events.length === 0 ? (
        <p className="text-sm text-muted-foreground">{m.empty}</p>
      ) : (
        <ol className="space-y-3 border-l pl-4">
          {events.map((e) => (
            <li key={e.id} className="relative text-sm">
              <span
                aria-hidden
                className="absolute top-1.5 -left-[1.3rem] size-2 rounded-full bg-primary"
              />
              <p className="font-medium">{m.actions[e.action] ?? e.action}</p>
              <p className="text-xs text-muted-foreground">
                {formatDateTime(e.createdAt)}
                {e.actor ? ` · ${e.actor.fullName}` : ''}
                {e.toStatus && e.fromStatus !== e.toStatus
                  ? ` · ${RANK_APPLICATION_STATUS_LABELS[e.toStatus]}`
                  : ''}
              </p>
              {e.reason ? (
                <p className="break-words">
                  {m.reason}: {e.reason}
                </p>
              ) : null}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
