import { LIBRARY_AUDIENCE_LABELS, type LibraryAudience } from '@izumrud/shared';
import { StatusBadge } from '@/components/common/StatusBadge';
import { useMessages } from '@/shared/i18n';

/** Бейджи аудитории материала; пусто — материал для всех с доступом к библиотеке. */
export function AudienceBadges({ audiences }: { audiences: LibraryAudience[] }) {
  const t = useMessages().lib;
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label={t.audiencesLabel}>
      {audiences.length === 0 ? (
        <li>
          <StatusBadge label={t.audienceAll} tone="neutral" />
        </li>
      ) : (
        audiences.map((a) => (
          <li key={a}>
            <StatusBadge label={LIBRARY_AUDIENCE_LABELS[a]} tone="info" />
          </li>
        ))
      )}
    </ul>
  );
}
