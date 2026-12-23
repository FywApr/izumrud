import { zodResolver } from '@hookform/resolvers/zod';
import { APPEAL_STATUSES, PERMISSIONS, type AppealStatus, type AppealView } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { franchiseNetworkApi } from '@/shared/api/franchise-network-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import { Attachments } from './Attachments';

const TONE: Record<AppealStatus, StatusTone> = {
  NEW: 'info',
  IN_PROGRESS: 'warning',
  ANSWERED: 'success',
  CLOSED: 'neutral',
};
const ALL = '__all__';
const KEEP = '__keep__';
const key = (organizationId: string) => ['franchise-network', 'appeals', organizationId];

function CreateDialog({
  organizationId,
  onOpenChange,
}: {
  organizationId: string;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useMessages().frn.appeals;
  const qc = useQueryClient();
  // Один ключ на открытие диалога: повторная отправка после сбоя не создаёт второе обращение.
  const [requestKey] = useState(() => crypto.randomUUID());
  const [error, setError] = useState<string | null>(null);
  const schema = useMemo(
    () =>
      z.object({
        subject: z.string().trim().min(1, t.validation.subject).max(255, t.validation.subjectMax),
        body: z.string().trim().min(1, t.validation.body).max(20000, t.validation.bodyMax),
      }),
    [t],
  );
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { subject: '', body: '' },
  });
  const mutation = useMutation({
    mutationFn: (v: Values) =>
      franchiseNetworkApi.createAppeal({ organizationId, requestKey, ...v }),
    onSuccess: () => {
      toast.success(t.createdOk);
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
          <FormField label={t.fields.subject} required error={form.formState.errors.subject}>
            <Input {...form.register('subject')} />
          </FormField>
          <FormField label={t.fields.body} required error={form.formState.errors.body}>
            <Textarea rows={5} {...form.register('body')} />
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

function MessageForm({
  appeal,
  hq,
  onDone,
}: {
  appeal: AppealView;
  hq: boolean;
  onDone: () => void;
}) {
  const t = useMessages().frn.appeals;
  const [error, setError] = useState<string | null>(null);
  const schema = useMemo(
    () =>
      z
        .object({
          body: z.string().trim().max(20000, t.validation.bodyMax),
          status: z.string(),
        })
        .refine((v) => v.body !== '' || v.status !== KEEP, {
          message: t.validation.message,
          path: ['body'],
        }),
    [t],
  );
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { body: '', status: KEEP },
  });
  const mutation = useMutation({
    mutationFn: (v: Values) =>
      franchiseNetworkApi.addAppealMessage(appeal.id, {
        ...(v.body ? { body: v.body } : {}),
        ...(v.status !== KEEP ? { status: v.status as AppealStatus } : {}),
      }),
    onSuccess: () => {
      toast.success(t.sent);
      form.reset({ body: '', status: KEEP });
      onDone();
    },
    onError: (e) => setError(actionErrorMessage(e, t.sendFailed)),
  });
  const statuses = APPEAL_STATUSES.filter((s) => s !== 'NEW' && s !== appeal.status);
  return (
    <form
      noValidate
      className="space-y-3"
      aria-label={t.message}
      onSubmit={form.handleSubmit((v) => {
        setError(null);
        mutation.mutate(v);
      })}
    >
      <FormField label={t.messageLabel} error={form.formState.errors.body}>
        <Textarea rows={3} {...form.register('body')} />
      </FormField>
      {hq ? (
        <FormField label={t.newStatus}>
          <Controller
            control={form.control}
            name="status"
            render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger aria-label={t.newStatus} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={KEEP}>{t.keepStatus}</SelectItem>
                  {statuses.map((s) => (
                    <SelectItem key={s} value={s}>
                      {t.statuses[s]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
        </FormField>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      ) : null}
      <Button type="submit" disabled={mutation.isPending}>
        {mutation.isPending ? t.sending : t.send}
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
  const t = useMessages().frn.appeals;
  const { can, canNetwork } = useAuth();
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ['franchise-network', 'appeal', id],
    queryFn: () => franchiseNetworkApi.getAppeal(id),
  });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['franchise-network', 'appeal', id] });
    void qc.invalidateQueries({ queryKey: key(organizationId) });
  };
  const hq = canNetwork(PERMISSIONS.FRANCHISE_APPEALS_ANSWER);
  const canWrite = hq || can(PERMISSIONS.FRANCHISE_APPEALS_CREATE);
  const a = query.data;
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{a ? t.detailTitle(a.number) : t.title}</DialogTitle>
          <DialogDescription>{a?.subject ?? ''}</DialogDescription>
        </DialogHeader>
        {query.isLoading ? (
          <LoadingSkeleton variant="card" />
        ) : query.isError || !a ? (
          <ErrorState
            error={query.error}
            title={t.detailLoadError}
            onRetry={() => void query.refetch()}
          />
        ) : (
          <div className="space-y-4">
            <StatusBadge label={t.statuses[a.status]} tone={TONE[a.status]} />
            <p className="text-sm whitespace-pre-wrap break-words">{a.body}</p>
            <section className="space-y-1" aria-label={t.attachments}>
              <h4 className="text-sm font-semibold">{t.attachments}</h4>
              <Attachments
                owner={{ kind: 'appeal', id }}
                items={a.attachments}
                canUpload={canWrite && a.status !== 'CLOSED'}
                onChanged={refresh}
                inputId={`appeal-file-${id}`}
              />
            </section>
            <section className="space-y-1" aria-label={t.thread}>
              <h4 className="text-sm font-semibold">{t.thread}</h4>
              {(a.messages ?? []).length === 0 ? (
                <p className="text-sm text-muted-foreground">{t.threadEmpty}</p>
              ) : (
                <ol className="divide-y rounded-lg border" data-testid="appeal-thread">
                  {(a.messages ?? []).map((m) => (
                    <li key={m.id} className="space-y-0.5 p-2.5 text-sm">
                      <p className="text-xs font-medium text-muted-foreground">
                        {m.side === 'HQ' ? t.sideHq : t.sideOrg} · {formatDateTime(m.createdAt)}
                      </p>
                      {m.kind === 'STATUS' && m.statusTo ? (
                        <p className="font-medium">{t.statusChanged(t.statuses[m.statusTo])}</p>
                      ) : (
                        <p className="whitespace-pre-wrap break-words">{m.body}</p>
                      )}
                    </li>
                  ))}
                </ol>
              )}
            </section>
            {a.status === 'CLOSED' ? (
              <p className="text-sm text-muted-foreground">{t.closedNote}</p>
            ) : canWrite ? (
              <MessageForm appeal={a} hq={hq} onDone={refresh} />
            ) : null}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** «Обращения» карточки франчайзи: создаёт франчайзи, отвечает и меняет статус ГО; переписка и файлы. */
export function AppealsTab({ organizationId }: { organizationId: string }) {
  const t = useMessages().frn.appeals;
  const { can, canNetwork } = useAuth();
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const hq = canNetwork(PERMISSIONS.FRANCHISE_APPEALS_ANSWER);
  const canCreate = can(PERMISSIONS.FRANCHISE_APPEALS_CREATE) && !hq;
  const query = useQuery({
    queryKey: [...key(organizationId), status, page, pageSize],
    queryFn: () =>
      franchiseNetworkApi.listAppeals({
        organizationId,
        status: status || undefined,
        page,
        pageSize,
      }),
  });
  const columns = useMemo<DataTableColumn<AppealView>[]>(
    () => [
      { id: 'number', header: t.number, cell: ({ row }) => row.original.number },
      {
        id: 'subject',
        header: t.subject,
        cell: ({ row }) => (
          <Button
            type="button"
            variant="link"
            className="h-auto p-0 text-left whitespace-normal"
            aria-label={t.openLabel(row.original.number)}
            onClick={() => setOpenId(row.original.id)}
          >
            {row.original.subject}
          </Button>
        ),
      },
      {
        id: 'status',
        header: t.status,
        cell: ({ row }) => (
          <StatusBadge label={t.statuses[row.original.status]} tone={TONE[row.original.status]} />
        ),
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
          <p className="text-sm text-muted-foreground">{hq ? t.descriptionHq : t.descriptionOrg}</p>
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
              ...APPEAL_STATUSES.map((s) => ({ value: s, label: t.statuses[s] })),
            ]}
          />
          {canCreate ? (
            <Button type="button" onClick={() => setCreating(true)} data-testid="appeal-create">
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
