import {
  CONTACT_TYPE_LABELS,
  PERMISSIONS,
  type ChildLeaveReasonRecordView,
  type ExpulsionLeaveReasonsView,
  type LeaveReasonSource,
  type LeaveReasonView,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Flag, Pencil, Plus } from 'lucide-react';
import { useId, useState } from 'react';
import { toast } from 'sonner';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { toApiError, type ApiError } from '@/shared/api/errors';
import { leaveReasonsApi, lifecycleApi, newLeaveReasonKey } from '@/shared/api/lifecycle-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatDateTime } from '@/shared/lib/format';
import { useClientWork } from '../detail/use-client-work';
import { fill, leaveReasonsAnchor, leaveReasonsKey, validateLeaveReason } from './lifecycle-utils';

const NONE = '__none__';

/** Расхождение причин: true — бейдж «Расхождение», false — «Совпадают», null — ничего. */
export function MismatchBadge({ mismatch }: { mismatch: boolean | null }) {
  const t = useMessages().lc.reasons;
  if (mismatch === null) return null;
  return mismatch ? (
    <Badge variant="destructive" title={t.mismatchHint} data-testid="leave-mismatch">
      <AlertTriangle aria-hidden />
      {t.mismatch}
    </Badge>
  ) : (
    <Badge variant="secondary" data-testid="leave-match">
      <CheckCircle2 aria-hidden />
      {t.match}
    </Badge>
  );
}

function RecordBody({ record }: { record: ChildLeaveReasonRecordView }) {
  const t = useMessages().lc.reasons;
  return (
    <div className="min-w-0 space-y-1 text-sm">
      <p className="font-medium break-words">{record.reason?.name ?? t.noReason}</p>
      {record.comment ? (
        <p className="break-words whitespace-pre-line text-foreground/90">{record.comment}</p>
      ) : null}
      <p className="text-xs text-muted-foreground">
        {record.recordedBy
          ? fill(t.recordedBy, {
              name: record.recordedBy.fullName,
              at: formatDateTime(record.recordedAt),
            })
          : fill(t.recordedAt, { at: formatDateTime(record.recordedAt) })}
        {record.channel === 'CRM' ? ` · ${t.viaCrm}` : ''}
      </p>
    </div>
  );
}

function SourceCard({
  source,
  current,
  history,
  canManage,
  onEdit,
}: {
  source: LeaveReasonSource;
  current: ChildLeaveReasonRecordView | null;
  history: ChildLeaveReasonRecordView[];
  canManage: boolean;
  onEdit: () => void;
}) {
  const t = useMessages().lc.reasons;
  const title = source === 'ADMIN' ? t.admin : t.parent;
  const hint = source === 'ADMIN' ? t.adminHint : t.parentHint;
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className="flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4"
      data-testid={`leave-card-${source}`}
    >
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h4 id={headingId} className="text-sm font-semibold">
            {title}
          </h4>
          <p className="text-xs text-muted-foreground">{hint}</p>
        </div>
        {canManage ? (
          <Button
            variant="outline"
            size="sm"
            onClick={onEdit}
            aria-label={`${current ? t.change : t.add}: ${title}`}
          >
            {current ? <Pencil aria-hidden /> : <Plus aria-hidden />}
            {current ? t.change : t.add}
          </Button>
        ) : null}
      </header>
      {current ? (
        <RecordBody record={current} />
      ) : (
        <p className="text-sm text-muted-foreground">{t.notSet}</p>
      )}
      {history.length > 1 ? (
        <details className="group rounded-lg bg-muted/40 px-3 py-2 text-sm">
          <summary className="cursor-pointer font-medium text-primary select-none">
            {fill(t.history, { n: history.length })}
          </summary>
          <ol className="mt-2 space-y-3" data-testid={`leave-history-${source}`}>
            {history.map((r) => (
              <li
                key={r.id}
                className="border-l-2 pl-3 data-[superseded=true]:opacity-75"
                data-superseded={Boolean(r.supersededAt)}
              >
                <div className="mb-1 flex flex-wrap items-center gap-1.5">
                  {r.supersededAt ? (
                    <Badge variant="outline" className="text-muted-foreground">
                      {fill(t.supersededAt, {
                        at: formatDateTime(r.supersededAt),
                        by: r.supersededBy ? `, ${r.supersededBy.fullName}` : '',
                      })}
                    </Badge>
                  ) : (
                    <Badge variant="secondary">{t.current}</Badge>
                  )}
                </div>
                <RecordBody record={r} />
              </li>
            ))}
          </ol>
        </details>
      ) : null}
    </section>
  );
}

function ReasonDialog({
  childId,
  organizationId,
  expulsionId,
  source,
  current,
  onClose,
}: {
  childId: string;
  organizationId: string;
  expulsionId: string;
  source: LeaveReasonSource;
  current: ChildLeaveReasonRecordView | null;
  onClose: () => void;
}) {
  const t = useMessages().lc.reasons;
  const queryClient = useQueryClient();
  const formId = useId();
  const [reasonId, setReasonId] = useState<string | null>(current?.reason?.id ?? null);
  const [comment, setComment] = useState(current?.comment ?? '');
  const [contactId, setContactId] = useState<string | null>(current?.contactId ?? null);
  const [touched, setTouched] = useState(false);
  // Новый ключ при каждом изменении полей: повтор той же отправки идемпотентен, изменённая форма — новая запись.
  const [requestKey, setRequestKey] = useState(newLeaveReasonKey);
  const changed =
    <T,>(setter: (v: T) => void) =>
    (v: T) => {
      setter(v);
      setRequestKey(newLeaveReasonKey());
    };

  const dictionary = useQuery<LeaveReasonView[], ApiError>({
    queryKey: ['leave-reasons', organizationId, 'active'],
    queryFn: () => leaveReasonsApi.list(organizationId),
  });
  const clientWork = useClientWork(childId);
  const contacts = clientWork.data?.contacts ?? [];

  // Архивная причина текущей версии видна в списке, но новую запись с ней сервер не примет.
  const options = dictionary.data ?? [];
  const reasonMissing =
    dictionary.isSuccess && reasonId !== null && !options.some((o) => o.id === reasonId);
  const error = reasonMissing ? 'archivedReason' : validateLeaveReason(source, reasonId, comment);
  const mutation = useMutation({
    mutationFn: () =>
      lifecycleApi.recordReason(childId, {
        expulsionId,
        source,
        reasonId: reasonId ?? undefined,
        comment: comment.trim() || undefined,
        contactId: contactId ?? undefined,
        requestKey,
      }),
    onSuccess: (view) => {
      queryClient.setQueryData<ExpulsionLeaveReasonsView[]>(leaveReasonsKey(childId), (old) =>
        old?.map((v) => (v.expulsion.id === view.expulsion.id ? view : v)),
      );
      void queryClient.invalidateQueries({ queryKey: leaveReasonsKey(childId) });
      void queryClient.invalidateQueries({ queryKey: ['children', childId, 'lifecycle'] });
      toast.success(t.saved);
      onClose();
    },
    onError: (e) => toast.error(toApiError(e).message),
  });

  const showError = touched && error !== null;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{source === 'ADMIN' ? t.dialogTitleAdmin : t.dialogTitleParent}</DialogTitle>
          <DialogDescription>
            {source === 'ADMIN' ? t.adminHint : t.parentHint}
            {current ? `. ${t.newVersionHint}` : ''}
          </DialogDescription>
        </DialogHeader>
        <form
          id={formId}
          className="min-w-0 space-y-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            setTouched(true);
            if (!error && !mutation.isPending) mutation.mutate();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor={`${formId}-reason`}>
              {t.reason}
              {source === 'ADMIN' ? <span aria-hidden> *</span> : null}
            </Label>
            {dictionary.isLoading ? (
              <LoadingSkeleton variant="card" rows={1} />
            ) : dictionary.isError ? (
              <p role="alert" className="text-sm text-destructive">
                {t.dictionaryLoadError}
              </p>
            ) : (
              <>
                <Select
                  value={reasonId ?? (source === 'PARENT' ? NONE : '')}
                  onValueChange={changed((v: string) => setReasonId(v === NONE ? null : v))}
                >
                  <SelectTrigger
                    id={`${formId}-reason`}
                    className="w-full"
                    aria-required={source === 'ADMIN'}
                    aria-invalid={showError && source === 'ADMIN'}
                    aria-describedby={`${formId}-error`}
                  >
                    <SelectValue placeholder={t.reasonPlaceholder} />
                  </SelectTrigger>
                  <SelectContent>
                    {source === 'PARENT' ? (
                      <SelectItem value={NONE}>{t.noReason}</SelectItem>
                    ) : null}
                    {reasonMissing && current?.reason ? (
                      <SelectItem value={current.reason.id} disabled>
                        {current.reason.name}
                      </SelectItem>
                    ) : null}
                    {options.map((o) => (
                      <SelectItem key={o.id} value={o.id}>
                        {o.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {options.length === 0 ? (
                  <p className="text-xs text-muted-foreground" role="note">
                    {t.dictionaryEmpty}
                  </p>
                ) : null}
              </>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${formId}-comment`}>
              {source === 'PARENT' ? t.parentWords : t.comment}
            </Label>
            <Textarea
              id={`${formId}-comment`}
              maxLength={2000}
              rows={4}
              value={comment}
              aria-invalid={showError && source === 'PARENT'}
              aria-describedby={`${formId}-error`}
              onChange={(e) => changed(setComment)(e.target.value)}
            />
          </div>
          {contacts.length > 0 ? (
            <div className="space-y-1.5">
              <Label htmlFor={`${formId}-contact`}>{t.contact}</Label>
              <Select
                value={contactId ?? NONE}
                onValueChange={changed((v: string) => setContactId(v === NONE ? null : v))}
              >
                <SelectTrigger id={`${formId}-contact`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>{t.noContact}</SelectItem>
                  {contacts.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {`${formatDateTime(c.contactedAt)} · ${CONTACT_TYPE_LABELS[c.type]} · ${c.result}`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}
          <p
            id={`${formId}-error`}
            role={showError ? 'alert' : undefined}
            className={showError ? 'text-sm text-destructive' : 'sr-only'}
          >
            {showError && error ? t[error] : ''}
          </p>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t.cancel}
          </Button>
          <Button
            type="submit"
            form={formId}
            disabled={mutation.isPending || dictionary.isLoading || (touched && error !== null)}
          >
            {t.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ExpulsionReasons({
  childId,
  organizationId,
  view,
  canManage,
}: {
  childId: string;
  organizationId: string;
  view: ExpulsionLeaveReasonsView;
  canManage: boolean;
}) {
  const t = useMessages().lc.reasons;
  const [editing, setEditing] = useState<LeaveReasonSource | null>(null);
  const bySource = (s: LeaveReasonSource) => view.history.filter((r) => r.source === s);
  return (
    <article
      id={leaveReasonsAnchor(view.expulsion.id)}
      tabIndex={-1}
      className="space-y-3 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring"
      data-testid="leave-expulsion"
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold">
            {fill(t.expulsion, {
              date: formatDate(view.expulsion.expelledOn, { timeZone: 'UTC' }),
              branch: view.expulsion.branch.name,
            })}
          </p>
          {view.expulsion.reason ? (
            <p className="text-xs break-words text-muted-foreground">
              {fill(t.expulsionText, { text: view.expulsion.reason })}
            </p>
          ) : null}
        </div>
        <MismatchBadge mismatch={view.mismatch} />
      </header>
      {view.mismatch === true ? (
        <p className="rounded-lg bg-destructive/10 p-2.5 text-xs text-destructive" role="note">
          {t.mismatchHint}
        </p>
      ) : null}
      <div className="grid gap-3 md:grid-cols-2">
        {(['ADMIN', 'PARENT'] as const).map((s) => (
          <SourceCard
            key={s}
            source={s}
            current={s === 'ADMIN' ? view.admin : view.parent}
            history={bySource(s)}
            canManage={canManage}
            onEdit={() => setEditing(s)}
          />
        ))}
      </div>
      {editing ? (
        <ReasonDialog
          childId={childId}
          organizationId={organizationId}
          expulsionId={view.expulsion.id}
          source={editing}
          current={editing === 'ADMIN' ? view.admin : view.parent}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </article>
  );
}

/** Причины ухода по отчислениям ребёнка: администратор и родитель рядом, расхождение, версии. */
export function LeaveReasonsSection({
  childId,
  organizationId,
}: {
  childId: string;
  organizationId: string;
}) {
  const t = useMessages().lc.reasons;
  const { can } = useAuth();
  const canManage = can(PERMISSIONS.CLIENT_WORK_MANAGE);
  const query = useQuery<ExpulsionLeaveReasonsView[], ApiError>({
    queryKey: leaveReasonsKey(childId),
    queryFn: () => lifecycleApi.childReasons(childId),
  });
  return (
    <section className="surface space-y-4 p-4 sm:p-5" aria-labelledby="leave-reasons-title">
      <header>
        <h3 id="leave-reasons-title" className="flex items-center gap-2 text-base font-semibold">
          <Flag className="size-4.5 text-primary" aria-hidden />
          {t.title}
        </h3>
        <p className="text-sm text-muted-foreground">{t.description}</p>
      </header>
      {query.isLoading ? (
        <LoadingSkeleton variant="card" />
      ) : query.error ? (
        <ErrorState
          variant={query.error.status === 403 ? 'forbidden' : 'error'}
          title={t.loadError}
          description={query.error.message}
          requestId={query.error.requestId}
          onRetry={query.error.status === 403 ? undefined : () => void query.refetch()}
        />
      ) : !query.data || query.data.length === 0 ? (
        <EmptyState title={t.empty} className="py-6" />
      ) : (
        <>
          {!canManage ? <p className="text-xs text-muted-foreground">{t.readOnly}</p> : null}
          <div className="space-y-6 divide-y [&>*:not(:first-child)]:pt-6">
            {query.data.map((v) => (
              <ExpulsionReasons
                key={v.expulsion.id}
                childId={childId}
                organizationId={organizationId}
                view={v}
                canManage={canManage}
              />
            ))}
          </div>
        </>
      )}
    </section>
  );
}
