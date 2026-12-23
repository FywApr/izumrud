import { PERMISSIONS, type LaunchStageView } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Lock, Play } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { Button } from '@/components/ui/button';
import { franchiseLaunchApi } from '@/shared/api/franchise-launch-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDate } from '@/shared/lib/format';
import { ActionError, StageStatusBadge } from './LaunchBits';
import { isForbidden, launchKeys } from './launch-utils';
import { BlockedNote, StageActions, StageDetailDialog } from './StageDetailDialog';

function StageCard({
  organizationId,
  stage,
  onOpen,
}: {
  organizationId: string;
  stage: LaunchStageView;
  onOpen: () => void;
}) {
  const t = useMessages().frl;
  const s = t.stages;
  return (
    <li
      className="surface space-y-3 p-4"
      data-testid={`stage-${stage.code}`}
      aria-label={stage.name}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <h3 className="text-base font-semibold break-words">
            {stage.position}. {stage.name}
          </h3>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <StageStatusBadge status={stage.status} />
            <span>{stage.mandatory ? s.required : s.optional}</span>
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onOpen}
          aria-label={s.openLabel(stage.name)}
          data-testid={`stage-open-${stage.code}`}
        >
          {s.open}
        </Button>
      </div>
      <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <dt className="text-[11px] text-muted-foreground">{s.responsible}</dt>
          <dd className="font-medium break-words">{stage.responsibleName ?? s.notAssigned}</dd>
        </div>
        <div>
          <dt className="text-[11px] text-muted-foreground">{s.planned}</dt>
          <dd className="font-medium">
            {stage.plannedDate ? formatDate(stage.plannedDate, { timeZone: 'UTC' }) : s.notPlanned}
          </dd>
        </div>
        <div>
          <dt className="text-[11px] text-muted-foreground">{s.tasks}</dt>
          <dd className="font-medium tabular-nums">{stage.tasksCount}</dd>
        </div>
        <div>
          <dt className="text-[11px] text-muted-foreground">{s.files}</dt>
          <dd className="font-medium tabular-nums">{stage.filesCount}</dd>
        </div>
      </dl>
      <StageActions organizationId={organizationId} stage={stage} />
    </li>
  );
}

/** Вкладка «Запуск» карточки франчайзи (ТЗ 2.5.17): семь этапов, статусы и действия, выданные сервером. */
export function LaunchTab({ organizationId }: { organizationId: string }) {
  const all = useMessages().frl;
  const t = all.notStarted;
  const { can } = useAuth();
  const qc = useQueryClient();
  const [openId, setOpenId] = useState<string | null>(null);
  const [startError, setStartError] = useState<unknown>(null);
  const query = useQuery({
    queryKey: launchKeys.path(organizationId),
    queryFn: () => franchiseLaunchApi.path(organizationId),
  });
  const start = useMutation({
    mutationFn: () => franchiseLaunchApi.start(organizationId),
    onSuccess: (path) => {
      toast.success(t.started);
      qc.setQueryData(launchKeys.path(organizationId), path);
      void qc.invalidateQueries({ queryKey: launchKeys.all });
    },
    onError: (e) => setStartError(e),
  });
  if (query.isLoading) return <LoadingSkeleton variant="card" />;
  if (isForbidden(query.error))
    return <EmptyState icon={Lock} title={all.forbiddenTitle} description={all.forbiddenText} />;
  if (query.error || !query.data)
    return (
      <ErrorState error={query.error} title={all.loadError} onRetry={() => void query.refetch()} />
    );
  const path = query.data;
  const canManage = can(PERMISSIONS.FRANCHISE_LAUNCH_MANAGE);
  const blockedLaunch = path.started
    ? path.stages.find((s) => s.code === 'LAUNCH' && s.blockedBy.length > 0)
    : undefined;
  return (
    <div className="space-y-4">
      {blockedLaunch && !path.launched ? <BlockedNote stage={blockedLaunch} /> : null}
      <p className="text-sm text-muted-foreground">
        {can(PERMISSIONS.FRANCHISE_LAUNCH_APPROVE) ? all.subtitleHq : all.subtitleOrg}
      </p>
      {path.launched ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-sm font-medium text-emerald-900"
        >
          <CheckCircle2 className="size-4 shrink-0" aria-hidden />
          {all.launched(path.launchedAt ? formatDate(path.launchedAt) : '')}
        </div>
      ) : null}
      {!path.started ? (
        <EmptyState
          icon={Play}
          title={t.title}
          description={canManage ? t.text : t.noRights}
          action={
            canManage ? (
              <div className="space-y-2">
                <Button
                  type="button"
                  disabled={start.isPending}
                  onClick={() => {
                    setStartError(null);
                    start.mutate();
                  }}
                  data-testid="launch-start"
                >
                  <Play aria-hidden />
                  {start.isPending ? t.starting : t.start}
                </Button>
                <ActionError
                  error={startError}
                  fallback={all.loadError}
                  organizationId={organizationId}
                />
              </div>
            ) : undefined
          }
        />
      ) : (
        <ol className="space-y-3" aria-label={all.stages.label}>
          {path.stages.map((stage) => (
            <StageCard
              key={stage.id}
              organizationId={organizationId}
              stage={stage}
              onOpen={() => setOpenId(stage.id)}
            />
          ))}
        </ol>
      )}
      {openId ? (
        <StageDetailDialog
          organizationId={organizationId}
          stageId={openId}
          onOpenChange={(o) => !o && setOpenId(null)}
        />
      ) : null}
    </div>
  );
}
