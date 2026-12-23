import { LIBRARY_MATERIAL_KIND_LABELS, PERMISSIONS } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, ArchiveRestore, ArrowLeft, Pencil, Upload } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { StatusBadge } from '@/components/common/StatusBadge';
import { actionErrorMessage } from '@/components/franchise/franchise-utils';
import { AudienceBadges } from '@/components/library/AudienceBadges';
import { canEditMaterial, libraryKeys } from '@/components/library/library-utils';
import { MaterialFormDialog } from '@/components/library/MaterialFormDialog';
import { MaterialViewer } from '@/components/library/MaterialViewer';
import { VersionDialog } from '@/components/library/VersionDialog';
import { Button } from '@/components/ui/button';
import { libraryApi } from '@/shared/api/library-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatBytes } from '@/shared/lib/files';
import { formatDateTime } from '@/shared/lib/format';

/** Карточка материала: текущая версия с просмотром, история версий, загрузка новой версии. */
export function MaterialPage() {
  const { id = '' } = useParams<{ id: string }>();
  const t = useMessages().lib;
  const d = t.detail;
  const { can, canNetwork } = useAuth();
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const query = useQuery({
    queryKey: libraryKeys.material(id),
    queryFn: () => libraryApi.getMaterial(id),
  });
  const archive = useMutation({
    mutationFn: (archived: boolean) => libraryApi.setArchived(id, archived),
    onSuccess: async (_r, archived) => {
      toast.success(archived ? d.archived : d.restored);
      await qc.invalidateQueries({ queryKey: libraryKeys.all });
    },
    onError: (e) => toast.error(actionErrorMessage(e, d.actionFailed)),
  });

  const back = (
    <Button asChild variant="ghost" size="sm" className="-ml-2">
      <Link to="/library">
        <ArrowLeft aria-hidden />
        {d.back}
      </Link>
    </Button>
  );
  if (query.isLoading) return <LoadingSkeleton variant="page" />;
  if (query.isError || !query.data) {
    return (
      <div className="space-y-4">
        {back}
        <ErrorState title={d.loadError} error={query.error} onRetry={() => void query.refetch()} />
      </div>
    );
  }
  const m = query.data;
  const editable = canEditMaterial(
    m,
    can(PERMISSIONS.LIBRARY_MANAGE),
    canNetwork(PERMISSIONS.LIBRARY_MANAGE),
  );
  const current = m.currentVersion;
  return (
    <div className="space-y-5">
      {back}
      <PageHeader
        title={m.title}
        description={`${LIBRARY_MATERIAL_KIND_LABELS[m.kind]} · ${m.category?.title ?? t.noSection}`}
        actions={
          editable ? (
            <>
              <Button type="button" variant="outline" onClick={() => setEditing(true)}>
                <Pencil aria-hidden />
                {d.edit}
              </Button>
              <Button type="button" onClick={() => setUploading(true)} data-testid="version-upload">
                <Upload aria-hidden />
                {d.newVersion}
              </Button>
              {m.archived ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={archive.isPending}
                  onClick={() => archive.mutate(false)}
                >
                  <ArchiveRestore aria-hidden />
                  {d.restore}
                </Button>
              ) : (
                <ConfirmDialog
                  trigger={
                    <Button type="button" variant="outline" disabled={archive.isPending}>
                      <Archive aria-hidden />
                      {d.archive}
                    </Button>
                  }
                  title={d.archiveTitle}
                  description={d.archiveText}
                  destructive
                  onConfirm={() => archive.mutateAsync(true).catch(() => undefined)}
                />
              )}
            </>
          ) : null
        }
      />
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge
          label={m.scope === 'NETWORK' ? t.scopeNetwork : t.scopeOrganization}
          tone={m.scope === 'NETWORK' ? 'success' : 'neutral'}
        />
        {m.archived ? <StatusBadge label={t.archived} tone="warning" /> : null}
        <AudienceBadges audiences={m.audiences} />
      </div>
      {!editable && m.scope === 'NETWORK' ? (
        <p className="text-sm text-muted-foreground">{t.networkReadonly}</p>
      ) : null}
      {m.description ? (
        <p className="max-w-3xl text-sm whitespace-pre-line">{m.description}</p>
      ) : null}

      <section className="surface space-y-3 p-4" aria-labelledby="mat-current">
        <h2 id="mat-current" className="text-base font-semibold">
          {d.current}
          {current ? ` · ${t.version(current.version)}` : ''}
        </h2>
        {current ? (
          <>
            <p className="text-sm text-muted-foreground">
              {current.file
                ? `${current.file.originalName} · ${formatBytes(current.file.sizeBytes)}`
                : null}
              {current.file ? ' · ' : ''}
              {formatDateTime(current.publishedAt)}
            </p>
            {current.changeNote ? <p className="text-sm">{current.changeNote}</p> : null}
            <MaterialViewer
              key={`${m.id}-${current.version}`}
              content={current}
              label={m.title}
              queryKey={['library', 'file', m.id, current.version]}
              load={() => libraryApi.download(m.id, current.version)}
            />
          </>
        ) : (
          <p className="text-sm text-muted-foreground">{t.noVersion}</p>
        )}
      </section>

      <section className="space-y-3" aria-labelledby="mat-history">
        <h2 id="mat-history" className="text-base font-semibold">
          {d.history}
        </h2>
        {m.versions.length === 0 ? (
          <p className="text-sm text-muted-foreground">{d.historyEmpty}</p>
        ) : (
          <ul className="space-y-3">
            {m.versions.map((v) => (
              <li key={v.id} className="surface space-y-2 p-4" data-testid="material-version">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{t.version(v.version)}</span>
                  {v.version === current?.version ? (
                    <StatusBadge label={d.isCurrent} tone="success" />
                  ) : null}
                  <span className="text-sm text-muted-foreground">
                    {formatDateTime(v.publishedAt)}
                  </span>
                </div>
                {v.changeNote ? <p className="text-sm">{v.changeNote}</p> : null}
                {v.version !== current?.version ? (
                  <MaterialViewer
                    content={v}
                    label={`${m.title}, ${t.version(v.version)}`}
                    queryKey={['library', 'file', m.id, v.version]}
                    load={() => libraryApi.download(m.id, v.version)}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
      {editing ? <MaterialFormDialog material={m} onOpenChange={setEditing} /> : null}
      {uploading ? <VersionDialog materialId={m.id} onOpenChange={setUploading} /> : null}
    </div>
  );
}
