import { ControlledDateField } from '@/components/common/ControlledDateMonth';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  PERMISSIONS,
  RECOMMENDATION_STATUSES,
  type RecommendationStatus,
  type RecommendationView,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { ErrorState } from '@/components/common/ErrorState';
import { FilterSelect } from '@/components/common/FilterSelect';
import { FormField } from '@/components/common/FormField';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { Pagination } from '@/components/common/Pagination';
import { StatusBadge, type StatusTone } from '@/components/common/StatusBadge';
import { actionErrorMessage } from '@/components/franchise/franchise-utils';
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
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Textarea } from '@/components/ui/textarea';
import { franchiseNetworkApi } from '@/shared/api/franchise-network-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatDateTime } from '@/shared/lib/format';
import { Attachments } from './Attachments';

const TONE: Record<RecommendationStatus, StatusTone> = {
  NOT_ANSWERED: 'warning',
  ACCEPTED: 'success',
  REJECTED: 'danger',
  ACCEPTED_WITH_CHANGES: 'info',
};
const ALL = '__all__';
const key = (organizationId: string) => ['franchise-network', 'recommendations', organizationId];

function CreateDialog({
  organizationId,
  onOpenChange,
}: {
  organizationId: string;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useMessages().frn.recommendations;
  const qc = useQueryClient();
  // Один ключ на открытие диалога: повторная отправка после сбоя не создаёт вторую запись.
  const [requestKey] = useState(() => crypto.randomUUID());
  const [error, setError] = useState<string | null>(null);
  const schema = useMemo(
    () =>
      z.object({
        title: z.string().trim().min(1, t.validation.title).max(255, t.validation.titleMax),
        body: z.string().trim().min(1, t.validation.body).max(20000, t.validation.bodyMax),
        dueDate: z.string(),
      }),
    [t],
  );
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { title: '', body: '', dueDate: '' },
  });
  const mutation = useMutation({
    mutationFn: (v: Values) =>
      franchiseNetworkApi.createRecommendation({
        organizationId,
        title: v.title,
        body: v.body,
        requestKey,
        ...(v.dueDate ? { dueAt: `${v.dueDate}T23:59:00+05:00` } : {}),
      }),
    onSuccess: () => {
      toast.success(t.created2);
      void qc.invalidateQueries({ queryKey: key(organizationId) });
      onOpenChange(false);
    },
    onError: (e) => setError(actionErrorMessage(e, t.createFailed)),
  });
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.createTitle}</DialogTitle>
          <DialogDescription>{t.createDescription}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={form.handleSubmit((v) => {
            setError(null);
            mutation.mutate(v);
          })}
        >
          <FormField label={t.fields.title} required error={form.formState.errors.title}>
            <Input {...form.register('title')} />
          </FormField>
          <FormField label={t.fields.body} required error={form.formState.errors.body}>
            <Textarea rows={5} {...form.register('body')} />
          </FormField>
          <FormField label={t.fields.due} description={t.fields.dueHint}>
            <ControlledDateField control={form.control} name="dueDate" />
          </FormField>
          {error ? (
            <p role="alert" className="text-sm font-medium text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={mutation.isPending}
              onClick={() => onOpenChange(false)}
            >
              {t.cancel}
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending ? t.submitting : t.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RespondForm({ rec, onDone }: { rec: RecommendationView; onDone: () => void }) {
  const t = useMessages().frn.recommendations;
  const [error, setError] = useState<string | null>(null);
  const schema = useMemo(
    () =>
      z.object({
        status: z.enum(
          RECOMMENDATION_STATUSES.filter((s) => s !== 'NOT_ANSWERED') as [
            'ACCEPTED',
            'REJECTED',
            'ACCEPTED_WITH_CHANGES',
          ],
          { message: t.validation.status },
        ),
        comment: z.string().trim().max(4000, t.validation.comment),
      }),
    [t],
  );
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      status: rec.status === 'NOT_ANSWERED' ? undefined : rec.status,
      comment: '',
    } as Partial<Values> as Values,
  });
  const mutation = useMutation({
    mutationFn: (v: Values) =>
      franchiseNetworkApi.respondRecommendation(rec.id, {
        status: v.status,
        ...(v.comment ? { comment: v.comment } : {}),
      }),
    onSuccess: () => {
      toast.success(t.responded);
      onDone();
    },
    onError: (e) => setError(actionErrorMessage(e, t.respondFailed)),
  });
  const options = RECOMMENDATION_STATUSES.filter((s) => s !== 'NOT_ANSWERED');
  return (
    <form
      noValidate
      className="space-y-3 rounded-lg border p-3"
      aria-label={t.respondTitle}
      onSubmit={form.handleSubmit((v) => {
        setError(null);
        mutation.mutate(v);
      })}
    >
      <h4 className="text-sm font-semibold">{t.respondTitle}</h4>
      <p className="text-xs text-muted-foreground">{t.respondDescription}</p>
      <Controller
        control={form.control}
        name="status"
        render={({ field }) => (
          <RadioGroup
            aria-label={t.respondStatus}
            value={field.value ?? ''}
            onValueChange={field.onChange}
          >
            {options.map((s) => (
              <div key={s} className="flex items-center gap-2">
                <RadioGroupItem value={s} id={`resp-${s}`} />
                <Label htmlFor={`resp-${s}`}>{t.statuses[s]}</Label>
              </div>
            ))}
          </RadioGroup>
        )}
      />
      {form.formState.errors.status ? (
        <p role="alert" className="text-xs font-medium text-destructive">
          {form.formState.errors.status.message}
        </p>
      ) : null}
      <FormField
        label={t.respondComment}
        description={t.respondCommentHint}
        error={form.formState.errors.comment}
      >
        <Textarea rows={3} {...form.register('comment')} />
      </FormField>
      {error ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      ) : null}
      <Button type="submit" disabled={mutation.isPending}>
        {mutation.isPending ? t.responding : t.respondSubmit}
      </Button>
    </form>
  );
}

function DetailDialog({
  id,
  organizationId,
  onOpenChange,
}: {
  id: string;
  organizationId: string;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useMessages().frn.recommendations;
  const { can, canNetwork } = useAuth();
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ['franchise-network', 'recommendation', id],
    queryFn: () => franchiseNetworkApi.getRecommendation(id),
  });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['franchise-network', 'recommendation', id] });
    void qc.invalidateQueries({ queryKey: key(organizationId) });
  };
  const withdraw = useMutation({
    mutationFn: () => franchiseNetworkApi.withdrawRecommendation(id),
    onSuccess: () => {
      toast.success(t.withdrawn2);
      refresh();
    },
    onError: (e) => toast.error(actionErrorMessage(e, t.withdrawFailed)),
  });
  const hqManage = canNetwork(PERMISSIONS.FRANCHISE_RECOMMENDATIONS_MANAGE);
  const canRespond = can(PERMISSIONS.FRANCHISE_RECOMMENDATIONS_RESPOND);
  const hqSide = canNetwork(PERMISSIONS.FRANCHISE_RECOMMENDATIONS_RESPOND);
  const r = query.data;
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{r ? t.detailTitle(r.number) : t.title}</DialogTitle>
          <DialogDescription>{r?.title ?? ''}</DialogDescription>
        </DialogHeader>
        {query.isLoading ? (
          <LoadingSkeleton variant="card" />
        ) : query.isError || !r ? (
          <ErrorState
            error={query.error}
            title={t.detailLoadError}
            onRetry={() => void query.refetch()}
          />
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge label={t.statuses[r.status]} tone={TONE[r.status]} />
              {r.withdrawnAt ? <StatusBadge label={t.withdrawn} tone="neutral" /> : null}
              {r.dueAt ? (
                <span className="text-xs text-muted-foreground">
                  {t.due}: {formatDate(r.dueAt)}
                </span>
              ) : null}
            </div>
            <p className="text-sm whitespace-pre-wrap break-words">{r.body}</p>
            <section className="space-y-1" aria-label={t.attachments}>
              <h4 className="text-sm font-semibold">{t.attachments}</h4>
              <Attachments
                owner={{ kind: 'recommendation', id }}
                items={r.attachments}
                canUpload={hqManage && !r.withdrawnAt}
                onChanged={refresh}
                inputId={`rec-file-${id}`}
              />
              {!hqManage ? (
                <p className="text-xs text-muted-foreground">{t.attachmentsHqOnly}</p>
              ) : null}
            </section>
            {canRespond && !hqSide && !r.withdrawnAt ? (
              <RespondForm key={r.respondedAt ?? 'new'} rec={r} onDone={refresh} />
            ) : hqSide ? (
              <p className="text-xs text-muted-foreground">{t.hqCannotRespond}</p>
            ) : null}
            <section className="space-y-1" aria-label={t.history}>
              <h4 className="text-sm font-semibold">{t.history}</h4>
              {(r.history ?? []).length === 0 ? (
                <p className="text-sm text-muted-foreground">{t.historyEmpty}</p>
              ) : (
                <ol className="divide-y rounded-lg border" data-testid="recommendation-history">
                  {(r.history ?? []).map((e) => (
                    <li key={e.id} className="space-y-0.5 p-2.5 text-sm">
                      <p className="font-medium">
                        {t.events[e.kind] ?? e.kind}
                        {e.status ? ` · ${t.statuses[e.status]}` : ''}
                      </p>
                      {e.comment ? (
                        <p className="whitespace-pre-wrap break-words text-muted-foreground">
                          {e.comment}
                        </p>
                      ) : null}
                      <p className="text-xs text-muted-foreground">{formatDateTime(e.createdAt)}</p>
                    </li>
                  ))}
                </ol>
              )}
            </section>
            {hqManage && !r.withdrawnAt ? (
              <ConfirmDialog
                destructive
                title={t.withdrawTitle}
                description={t.withdrawText}
                confirmLabel={t.withdraw}
                onConfirm={() => withdraw.mutateAsync().catch(() => undefined)}
                trigger={
                  <Button type="button" variant="outline">
                    {t.withdraw}
                  </Button>
                }
              />
            ) : null}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** «Рекомендации» карточки франчайзи (ТЗ 2.5.12): ГО создаёт, франчайзи отвечает; история ответов неизменяема. */
export function RecommendationsTab({ organizationId }: { organizationId: string }) {
  const t = useMessages().frn.recommendations;
  const { canNetwork } = useAuth();
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const hqManage = canNetwork(PERMISSIONS.FRANCHISE_RECOMMENDATIONS_MANAGE);
  const query = useQuery({
    queryKey: [...key(organizationId), status, page, pageSize],
    queryFn: () =>
      franchiseNetworkApi.listRecommendations({
        organizationId,
        status: status || undefined,
        page,
        pageSize,
      }),
  });
  const columns = useMemo<DataTableColumn<RecommendationView>[]>(
    () => [
      { id: 'number', header: t.number, cell: ({ row }) => row.original.number },
      {
        id: 'title',
        header: t.subject,
        cell: ({ row }) => (
          <Button
            type="button"
            variant="link"
            className="h-auto p-0 text-left whitespace-normal"
            aria-label={t.openLabel(row.original.number)}
            onClick={() => setOpenId(row.original.id)}
          >
            {row.original.title}
          </Button>
        ),
      },
      {
        id: 'status',
        header: t.status,
        cell: ({ row }) => (
          <StatusBadge
            label={row.original.withdrawnAt ? t.withdrawn : t.statuses[row.original.status]}
            tone={row.original.withdrawnAt ? 'neutral' : TONE[row.original.status]}
          />
        ),
      },
      {
        id: 'due',
        header: t.due,
        cell: ({ row }) => formatDate(row.original.dueAt),
      },
      {
        id: 'created',
        header: t.created,
        cell: ({ row }) => formatDateTime(row.original.createdAt),
      },
    ],
    [t],
  );
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">{t.title}</h2>
          <p className="text-sm text-muted-foreground">
            {hqManage ? t.descriptionHq : t.descriptionOrg}
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <FilterSelect
            label={t.statusFilter}
            value={status || ALL}
            onChange={(v) => {
              setStatus(v === ALL ? '' : v);
              setPage(1);
            }}
            options={[
              { value: ALL, label: t.allStatuses },
              ...RECOMMENDATION_STATUSES.map((s) => ({ value: s, label: t.statuses[s] })),
            ]}
          />
          {hqManage ? (
            <Button type="button" onClick={() => setCreating(true)} data-testid="rec-create">
              <Plus aria-hidden />
              {t.create}
            </Button>
          ) : null}
        </div>
      </div>
      <DataTable
        columns={columns}
        data={query.data?.items}
        getRowId={(r) => r.id}
        isLoading={query.isLoading}
        error={query.error}
        onRetry={() => void query.refetch()}
        emptyTitle={t.empty}
        caption={t.caption}
        footer={
          query.data && query.data.meta.total > 0 ? (
            <Pagination
              page={page}
              pageSize={pageSize}
              total={query.data.meta.total}
              onPageChange={setPage}
              onPageSizeChange={(s) => {
                setPageSize(s);
                setPage(1);
              }}
              entityLabel={t.entity}
            />
          ) : undefined
        }
      />
      {creating ? (
        <CreateDialog organizationId={organizationId} onOpenChange={setCreating} />
      ) : null}
      {openId ? (
        <DetailDialog
          id={openId}
          organizationId={organizationId}
          onOpenChange={(o) => !o && setOpenId(null)}
        />
      ) : null}
    </div>
  );
}
