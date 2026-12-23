import { PERMISSIONS } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Pencil, Play } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Link, useParams } from 'react-router';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { StatusBadge } from '@/components/common/StatusBadge';
import { AssignmentsPanel } from '@/components/checklists/AssignmentsPanel';
import { checklistKeys } from '@/components/checklists/checklist-utils';
import { StartRunDialog } from '@/components/checklists/StartRunDialog';
import { TemplateEditor } from '@/components/checklists/TemplateEditor';
import { TemplateStructureView } from '@/components/checklists/TemplateStructureView';
import { versionToDraft } from '@/components/checklists/template-schema';
import { Button } from '@/components/ui/button';
import { checklistsApi } from '@/shared/api/checklists-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import { actionErrorMessage } from '@/components/franchise/franchise-utils';

/**
 * Шаблон чек-листа / аудита: версии, редактор черновика, назначения (ТЗ 2.5.8). Опубликованная версия только для
 * чтения; «Редактировать» создаёт черновик следующей версии, а прежняя остаётся неизменной.
 */
export function TemplatePage() {
  const { id = '' } = useParams<{ id: string }>();
  const m = useMessages().cl;
  const t = m.template;
  const { can } = useAuth();
  const qc = useQueryClient();
  const [starting, setStarting] = useState(false);
  const [viewing, setViewing] = useState<number | null>(null);
  const query = useQuery({
    queryKey: checklistKeys.template(id),
    queryFn: () => checklistsApi.getTemplate(id),
  });
  const versionQuery = useQuery({
    queryKey: checklistKeys.templateVersion(id, viewing ?? 0),
    queryFn: () => checklistsApi.getVersion(id, viewing as number),
    enabled: viewing !== null,
  });
  const edit = useMutation({
    mutationFn: async () => {
      const published = query.data?.published;
      if (!published) throw new Error('no published version');
      return checklistsApi.saveDraft(id, versionToDraft(published));
    },
    onSuccess: async (detail) => {
      qc.setQueryData(checklistKeys.template(id), detail);
      await qc.invalidateQueries({ queryKey: checklistKeys.templates });
      setViewing(null);
      toast.success(t.draftCreated);
    },
  });
  const archive = useMutation({
    mutationFn: (archived: boolean) => checklistsApi.setArchived(id, archived),
    onSuccess: async (detail) => {
      qc.setQueryData(checklistKeys.template(id), detail);
      await qc.invalidateQueries({ queryKey: checklistKeys.templates });
    },
  });

  const back = (
    <Button asChild variant="ghost" size="sm" className="-ml-2">
      <Link to="/checklists?tab=templates">
        <ArrowLeft aria-hidden />
        {m.tabs.templates}
      </Link>
    </Button>
  );
  if (query.isLoading) return <LoadingSkeleton variant="page" />;
  if (query.error || !query.data) {
    return (
      <div className="space-y-4">
        {back}
        <ErrorState error={query.error} title={t.loadError} onRetry={() => void query.refetch()} />
      </div>
    );
  }
  const tpl = query.data;
  const audit = tpl.purpose === 'AUDIT';
  const draft = tpl.canManage ? tpl.draft : null;
  const title = (draft ?? tpl.published)?.title ?? t.untitled;
  const canStart =
    !tpl.archived &&
    tpl.published !== null &&
    can(audit ? PERMISSIONS.AUDITS_CONDUCT : PERMISSIONS.CHECKLISTS_EXECUTE);
  const editing = viewing === null && draft !== null && !tpl.archived;
  const readOnlyVersion =
    viewing !== null ? versionQuery.data : (tpl.published ?? (tpl.canManage ? draft : null));

  return (
    <div className="space-y-5">
      <div>{back}</div>
      <PageHeader
        title={title}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <span>{m.purposes[tpl.purpose]}</span>
            <span aria-hidden>·</span>
            <span>{tpl.organizationId ? t.ownerOrg : t.ownerNetwork}</span>
            {tpl.standard ? (
              <>
                <span aria-hidden>·</span>
                <span>
                  {t.standard}: {tpl.standard.code}
                </span>
              </>
            ) : null}
            {tpl.archived ? <StatusBadge label={t.archived} tone="neutral" /> : null}
          </span>
        }
        actions={
          <>
            {canStart ? (
              <Button onClick={() => setStarting(true)} data-testid="template-start">
                <Play aria-hidden />
                {audit ? t.startAudit : t.startRun}
              </Button>
            ) : null}
            {tpl.canManage && tpl.published && !draft && !tpl.archived ? (
              <Button
                variant="outline"
                onClick={() => edit.mutate()}
                disabled={edit.isPending}
                data-testid="template-edit"
              >
                <Pencil aria-hidden />
                {edit.isPending ? t.creatingDraft : t.edit}
              </Button>
            ) : null}
            {tpl.canManage ? (
              <ConfirmDialog
                title={tpl.archived ? t.restoreTitle : t.archiveTitle}
                description={tpl.archived ? t.restoreText : t.archiveText}
                confirmLabel={tpl.archived ? t.restore : t.archive}
                onConfirm={async () => {
                  try {
                    await archive.mutateAsync(!tpl.archived);
                  } catch {
                    // ошибка показана под шапкой
                  }
                }}
                trigger={
                  <Button variant="outline" data-testid="template-archive">
                    {tpl.archived ? t.restore : t.archive}
                  </Button>
                }
              />
            ) : null}
          </>
        }
      />
      {edit.error || archive.error ? (
        <p
          role="alert"
          className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900"
        >
          {actionErrorMessage(edit.error ?? archive.error, t.actionError)}
        </p>
      ) : null}

      {tpl.versions.length > 0 ? (
        <nav aria-label={t.versions} className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted-foreground">{t.versions}:</span>
          {tpl.versions.map((v) => {
            const current =
              viewing === null
                ? editing
                  ? v.status === 'DRAFT'
                  : v.version === tpl.published?.version
                : viewing === v.version;
            return (
              <Button
                key={v.id}
                type="button"
                size="sm"
                variant={current ? 'default' : 'outline'}
                aria-pressed={current}
                onClick={() => setViewing(v.status === 'DRAFT' ? null : v.version)}
                title={v.publishedAt ? formatDateTime(v.publishedAt) : undefined}
              >
                v{v.version} · {v.status === 'DRAFT' ? t.draft : t.publishedShort}
              </Button>
            );
          })}
        </nav>
      ) : null}

      {tpl.archived ? (
        <p className="text-sm text-muted-foreground" role="status">
          {t.archivedNote}
        </p>
      ) : null}

      {editing && draft ? (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground" data-testid="draft-note">
            {t.draftNote}
          </p>
          <TemplateEditor key={draft.id} template={tpl} draft={draft} />
        </div>
      ) : viewing !== null && versionQuery.isLoading ? (
        <LoadingSkeleton variant="table" />
      ) : viewing !== null && versionQuery.error ? (
        <ErrorState
          error={versionQuery.error}
          title={t.loadError}
          onRetry={() => void versionQuery.refetch()}
        />
      ) : readOnlyVersion ? (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground" data-testid="published-note">
            {t.publishedNote}
          </p>
          <TemplateStructureView version={readOnlyVersion} />
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{t.noVersion}</p>
      )}

      {!audit ? (
        <AssignmentsPanel
          templateId={tpl.id}
          organizationId={tpl.organizationId}
          canManage={tpl.canManage}
          archived={tpl.archived}
          published={tpl.published !== null}
        />
      ) : null}
      {starting ? (
        <StartRunDialog kind={tpl.purpose} templateId={tpl.id} onOpenChange={setStarting} />
      ) : null}
    </div>
  );
}
