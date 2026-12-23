import { PERMISSIONS } from '@izumrud/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { franchiseNetworkApi } from '@/shared/api/franchise-network-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { Attachments } from './Attachments';

/** «Территория» (ТЗ 2.5.13; Q-FR-06): текст договора и вложения. Карт и границ нет. */
export function TerritoryTab({ organizationId }: { organizationId: string }) {
  const t = useMessages().frn.territory;
  const { can, canNetwork } = useAuth();
  const qc = useQueryClient();
  const k = ['franchise-network', 'territory', organizationId];
  const query = useQuery({
    queryKey: k,
    queryFn: () => franchiseNetworkApi.territory(organizationId),
  });
  const manage =
    can(PERMISSIONS.FRANCHISE_PROFILE_MANAGE) && canNetwork(PERMISSIONS.FRANCHISE_PROFILE_MANAGE);
  if (query.isLoading) return <LoadingSkeleton variant="card" />;
  if (query.isError || !query.data)
    return (
      <ErrorState error={query.error} title={t.loadError} onRetry={() => void query.refetch()} />
    );
  const d = query.data;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <section className="surface space-y-2 p-4" aria-labelledby="terr-text">
        <h2 id="terr-text" className="text-base font-semibold">
          {t.textTitle}
        </h2>
        <p className="text-sm whitespace-pre-wrap break-words">
          {d.territory ?? <span className="text-muted-foreground">{t.textEmpty}</span>}
        </p>
        <p className="text-sm">
          <span className="text-muted-foreground">{t.exclusive}: </span>
          <span className="font-medium">{d.exclusiveZone ? t.yes : t.no}</span>
        </p>
        <p className="text-xs text-muted-foreground">{t.note}</p>
      </section>
      <section className="surface space-y-2 p-4" aria-labelledby="terr-files">
        <h2 id="terr-files" className="text-base font-semibold">
          {t.filesTitle}
        </h2>
        <Attachments
          owner={{ kind: 'territory', id: organizationId }}
          items={d.attachments}
          canUpload={manage}
          canRemove={manage}
          onChanged={() => void qc.invalidateQueries({ queryKey: k })}
          inputId="territory-file"
        />
      </section>
    </div>
  );
}
