import { LIBRARY_MATERIAL_KIND_LABELS, type LibraryMaterialView } from '@izumrud/shared';
import { ExternalLink, FileText } from 'lucide-react';
import { Link } from 'react-router';
import { StatusBadge } from '@/components/common/StatusBadge';
import { useMessages } from '@/shared/i18n';
import { formatDate } from '@/shared/lib/format';
import { AudienceBadges } from './AudienceBadges';
import { hostOf } from './library-utils';

/** Карточка материала в списке: вид, раздел, аудитория и сведения о текущей версии. */
export function MaterialCard({ material: m }: { material: LibraryMaterialView }) {
  const t = useMessages().lib;
  const v = m.currentVersion;
  return (
    <li className="surface flex min-w-0 flex-col gap-3 p-4" data-testid="material-card">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span>{LIBRARY_MATERIAL_KIND_LABELS[m.kind]}</span>
        <span aria-hidden>·</span>
        <span>{m.category?.title ?? t.noSection}</span>
        <StatusBadge
          label={m.scope === 'NETWORK' ? t.scopeNetwork : t.scopeOrganization}
          tone={m.scope === 'NETWORK' ? 'success' : 'neutral'}
          className="ml-auto"
        />
        {m.archived ? <StatusBadge label={t.archived} tone="warning" /> : null}
      </div>
      <h2 className="text-base font-semibold break-words">
        <Link to={`/library/${m.id}`} className="hover:text-primary hover:underline">
          {m.title}
        </Link>
      </h2>
      {m.description ? (
        <p className="line-clamp-3 text-sm text-muted-foreground">{m.description}</p>
      ) : null}
      <AudienceBadges audiences={m.audiences} />
      <p className="mt-auto flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        {v ? (
          <>
            {v.contentType === 'LINK' && v.externalUrl ? (
              <ExternalLink className="size-3.5" aria-hidden />
            ) : (
              <FileText className="size-3.5" aria-hidden />
            )}
            <span>{t.version(v.version)}</span>
            <span aria-hidden>·</span>
            <span>
              {v.contentType === 'LINK' && v.externalUrl
                ? hostOf(v.externalUrl)
                : (v.file?.originalName ?? '')}
            </span>
            <span aria-hidden>·</span>
            <span>
              {t.updated} {formatDate(m.updatedAt)}
            </span>
          </>
        ) : (
          <span>{t.noVersion}</span>
        )}
      </p>
    </li>
  );
}
