import { PERMISSIONS } from '@izumrud/shared';
import type { RankApplicationDetail } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import { ErrorState } from '@/components/common/ErrorState';
import { FormField } from '@/components/common/FormField';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { toApiError } from '@/shared/api/errors';
import { ranksApi } from '@/shared/api/ranks-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import { RankDraftEditor } from './RankDraftEditor';
import { RankHistory } from './RankHistory';
import { RankItemReview } from './RankItemReview';
import { diffFields } from './rank-logic';
import { RankStatusBadge } from './rank-ui';

const APP_FIELD_KEYS = [
  'rank.addressee',
  'school.name',
  'school.address',
  'school.directorName',
] as const;

/** Страница заявки: черновик (автор), просмотр после отправки и обработка менеджером. */
export function RankApplicationPage() {
  const m = useMessages().ranks;
  const { id = '' } = useParams();
  const query = useQuery({
    queryKey: ['ranks', 'detail', id],
    queryFn: () => ranksApi.get(id),
    enabled: Boolean(id),
  });
  return (
    <div className="space-y-5">
      <Link
        to="/ranks"
        className="inline-flex items-center gap-1 text-sm text-primary underline-offset-2 hover:underline"
      >
        <ArrowLeft className="size-4" aria-hidden />
        {m.back}
      </Link>
      {query.isPending ? (
        <LoadingSkeleton variant="table" />
      ) : query.isError ? (
        <ErrorState
          title={m.loadError}
          description={toApiError(query.error).message}
          requestId={toApiError(query.error).requestId}
          variant={toApiError(query.error).status === 403 ? 'forbidden' : 'error'}
          onRetry={() => void query.refetch()}
        />
      ) : (
        <ApplicationBody detail={query.data} />
      )}
    </div>
  );
}

function ApplicationBody({ detail }: { detail: RankApplicationDetail }) {
  const m = useMessages().ranks;
  const { actions } = detail;
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const update = (next: RankApplicationDetail) => {
    queryClient.setQueryData(['ranks', 'detail', detail.id], next);
    void queryClient.invalidateQueries({ queryKey: ['ranks', 'list'] });
  };
  const header = (
    <PageHeader
      title={`${m.title}: ${detail.branchName}`}
      description={
        <span className="flex flex-wrap items-center gap-2">
          <RankStatusBadge status={detail.status} />
          <span>
            {m.detail.coach}: {detail.coach.fullName}
          </span>
        </span>
      }
    />
  );
  if (actions.edit) {
    return (
      <>
        {header}
        <RankDraftEditor key={`${detail.id}:${detail.updatedAt}`} detail={detail} />
        <RankHistory events={detail.events} />
      </>
    );
  }
  return (
    <ReadOnlyBody
      detail={detail}
      header={header}
      canTemplates={can(PERMISSIONS.TEMPLATES_MANAGE)}
      onChanged={update}
    />
  );
}

function ReadOnlyBody({
  detail,
  header,
  canTemplates,
  onChanged,
}: {
  detail: RankApplicationDetail;
  header: React.ReactNode;
  canTemplates: boolean;
  onChanged: (d: RankApplicationDetail) => void;
}) {
  const m = useMessages().ranks;
  const r = m.review;
  const cancel = useMessages().common.cancel;
  const { actions } = detail;
  const { can } = useAuth();
  const saved = detail.overrides as Record<string, string | undefined>;
  const [appFields, setAppFields] = useState<Record<string, string>>(() =>
    Object.fromEntries(APP_FIELD_KEYS.map((k) => [k, saved[k] ?? ''])),
  );
  const appDiff = diffFields(appFields, saved);
  const [returnOpen, setReturnOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState(false);

  const saveFields = useMutation({
    mutationFn: () => ranksApi.saveFields(detail.id, { application: appDiff }),
    onSuccess: (d) => {
      toast.success(r.fieldsSaved);
      onChanged(d);
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  const startReview = useMutation({
    mutationFn: () => ranksApi.startReview(detail.id),
    onSuccess: (d) => {
      toast.success(r.started);
      onChanged(d);
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  const file = useMutation({
    mutationFn: () => ranksApi.file(detail.id),
    onSuccess: (d) => {
      toast.success(r.filed);
      onChanged(d);
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  const giveBack = useMutation({
    mutationFn: () => ranksApi.returnToDraft(detail.id, reason.trim()),
    onSuccess: (d) => {
      toast.success(r.returned);
      setReturnOpen(false);
      setReason('');
      onChanged(d);
    },
  });
  const allDocs = detail.items.every((i) => i.applicationDocument && i.petitionDocument);
  const isAuthorView =
    can(PERMISSIONS.RANKS_APPLICATIONS_CREATE) && !can(PERMISSIONS.RANKS_APPLICATIONS_PROCESS);
  const hasManagerActions =
    actions.startReview || actions.returnToDraft || actions.file || actions.editOverrides;

  return (
    <>
      {header}
      {detail.status !== 'DRAFT' && isAuthorView ? (
        <p role="status" className="rounded-xl bg-muted p-3 text-sm">
          {m.form.readOnlyHint}
        </p>
      ) : null}
      <dl className="surface grid gap-x-6 gap-y-2 p-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <Meta label={m.detail.submittedAt} value={formatDateTime(detail.submittedAt)} />
        <Meta label={m.detail.filedAt} value={formatDateTime(detail.filedAt)} />
        <Meta label={m.detail.closedAt} value={formatDateTime(detail.closedAt)} />
        <Meta label={m.detail.returnCount} value={String(detail.returnCount)} />
        {detail.note ? <Meta label={m.detail.note} value={detail.note} wide /> : null}
      </dl>

      {hasManagerActions ? (
        <section className="surface space-y-4 p-4" aria-label={r.title}>
          <h2 className="text-base font-semibold">{r.title}</h2>
          <div className="flex flex-wrap gap-2">
            {actions.startReview ? (
              <Button disabled={startReview.isPending} onClick={() => startReview.mutate()}>
                {r.start}
              </Button>
            ) : null}
            {actions.returnToDraft ? (
              <Button variant="outline" onClick={() => setReturnOpen(true)}>
                {r.returnAction}
              </Button>
            ) : null}
            {actions.file ? (
              <Button
                disabled={!allDocs || file.isPending}
                title={!allDocs ? r.fileDisabledHint : undefined}
                onClick={() => file.mutate()}
              >
                {r.file}
              </Button>
            ) : null}
          </div>
          {actions.file && !allDocs ? (
            <p className="text-xs text-muted-foreground">{r.fileDisabledHint}</p>
          ) : null}
          {actions.editOverrides ? (
            <fieldset className="space-y-3 rounded-xl border p-3">
              <legend className="px-1 text-sm font-semibold">{r.fieldsTitle}</legend>
              <p className="text-xs text-muted-foreground">{r.fieldsHint}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                {APP_FIELD_KEYS.map((key) => (
                  <FormField key={key} label={m.fields[key]}>
                    <Input
                      maxLength={300}
                      value={appFields[key]}
                      onChange={(e) => setAppFields((f) => ({ ...f, [key]: e.target.value }))}
                    />
                  </FormField>
                ))}
              </div>
              <Button
                variant="outline"
                disabled={saveFields.isPending || Object.keys(appDiff).length === 0}
                onClick={() => saveFields.mutate()}
              >
                {r.saveFields}
              </Button>
            </fieldset>
          ) : null}
        </section>
      ) : null}

      <section className="space-y-3" aria-label={m.detail.items}>
        <h2 className="text-base font-semibold">
          {m.detail.items}: {detail.items.length}
        </h2>
        <ul className="space-y-3">
          {detail.items.map((item) => (
            <RankItemReview
              key={item.id}
              application={detail}
              item={item}
              applicationDiff={appDiff}
              saveApplicationFields={() => ranksApi.saveFields(detail.id, { application: appDiff })}
              canOpenTemplates={canTemplates}
              onChanged={onChanged}
            />
          ))}
        </ul>
      </section>

      <RankHistory events={detail.events} />

      <Dialog open={returnOpen} onOpenChange={(o) => !giveBack.isPending && setReturnOpen(o)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{r.returnTitle}</DialogTitle>
            <DialogDescription>{r.returnHint}</DialogDescription>
          </DialogHeader>
          <FormField
            label={r.returnReason}
            required
            error={reasonError && !reason.trim() ? r.returnReasonRequired : undefined}
          >
            <Textarea
              rows={3}
              maxLength={1000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </FormField>
          {giveBack.isError ? (
            <p role="alert" className="text-sm font-medium text-destructive">
              {toApiError(giveBack.error).message}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              variant="outline"
              disabled={giveBack.isPending}
              onClick={() => setReturnOpen(false)}
            >
              {cancel}
            </Button>
            <Button
              disabled={giveBack.isPending}
              onClick={() => {
                if (!reason.trim()) return setReasonError(true);
                giveBack.mutate();
              }}
            >
              {r.returnSubmit}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function Meta({ label, value, wide }: { label: string; value: string; wide?: boolean }) {
  return (
    <div className={wide ? 'sm:col-span-2 lg:col-span-4' : undefined}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-words">{value}</dd>
    </div>
  );
}
