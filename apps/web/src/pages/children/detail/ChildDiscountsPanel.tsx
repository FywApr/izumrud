import { zodResolver } from '@hookform/resolvers/zod';
import {
  DISCOUNT_BASIS_TYPES,
  PERMISSIONS,
  type ChildDetail,
  type DiscountBasisStatus,
  type DiscountBasisView,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, History, Pencil, Percent, Plus, Upload } from 'lucide-react';
import { useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { DateField } from '@/components/common/DateField';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { StatusBadge, type StatusTone } from '@/components/common/StatusBadge';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import { childrenApi } from '@/shared/api/children-api';
import { discountBasesApi } from '@/shared/api/discount-bases-api';
import { toApiError, type ApiError } from '@/shared/api/errors';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatDateTime } from '@/shared/lib/format';
import { todayInAlmaty } from '@/shared/lib/files';
import { PanelCard } from './ChildSidePanel';
import {
  BASIS_SERVER_FIELDS,
  basisNeedsReason,
  discountBasisSchema,
  toCreateBody,
  toPatchBody,
  type DiscountBasisFormValues,
} from './discount-basis-form';
import { UploadDialog } from './ChildDocumentsTab';

const UTC = { timeZone: 'UTC' } as const;

const STATUS_TONE: Record<DiscountBasisStatus, StatusTone> = {
  ACTIVE: 'success',
  NOT_STARTED: 'info',
  EXPIRED: 'neutral',
  DOCUMENT_MISSING: 'warning',
  DOCUMENT_EXPIRED: 'danger',
  ARCHIVED: 'neutral',
};

const queryKey = (childId: string, archived?: boolean) =>
  archived === undefined
    ? (['children', childId, 'discount-bases'] as const)
    : (['children', childId, 'discount-bases', archived] as const);

function BasisForm({
  child,
  basis,
  onClose,
}: {
  child: ChildDetail;
  basis: DiscountBasisView | null;
  onClose: () => void;
}) {
  const m = useMessages();
  const d = m.disc;
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const canSpecial = can(PERMISSIONS.SERVICES_DISCOUNT_SPECIAL);
  const types = DISCOUNT_BASIS_TYPES.filter((t) => t !== 'SPECIAL' || canSpecial);
  const [uploadOpen, setUploadOpen] = useState(false);
  const form = useForm<DiscountBasisFormValues>({
    resolver: zodResolver(discountBasisSchema(m)),
    defaultValues: {
      type: basis?.type ?? 'LARGE_FAMILY',
      percent: basis?.percent ? String(Number(basis.percent)) : '',
      validFrom: basis?.validFrom ?? todayInAlmaty(),
      validUntil: basis?.validUntil ?? '',
      documentId: basis?.documentId ?? '',
      reason: basis?.reason ?? '',
      comment: basis?.comment ?? '',
      changeReason: '',
    },
  });
  const { register, control, handleSubmit, formState, setValue, setError } = form;
  const type = useWatch({ control, name: 'type' });
  const documentId = useWatch({ control, name: 'documentId' });
  const isLarge = type === 'LARGE_FAMILY';
  const canReadDocs = child.abilities.readDocuments;

  const docs = useQuery({
    queryKey: ['children', child.id, 'documents'],
    queryFn: () => childrenApi.documents(child.id),
    enabled: isLarge && canReadDocs,
  });
  const certificates = (docs.data?.items ?? []).filter(
    (x) => x.documentType === 'LARGE_FAMILY_CERTIFICATE' && x.status === 'ACTIVE',
  );

  const save = useMutation({
    mutationFn: (v: DiscountBasisFormValues) =>
      basis
        ? discountBasesApi.update(child.id, basis.rootId, toPatchBody(v))
        : discountBasesApi.create(child.id, toCreateBody(v)),
    onSuccess: () => {
      toast.success(d.form.saved);
      void queryClient.invalidateQueries({ queryKey: queryKey(child.id) });
      void queryClient.invalidateQueries({ queryKey: ['enrollment-quote'] });
      onClose();
    },
    onError: (error) => {
      const err = toApiError(error);
      let mapped = false;
      for (const issue of err.details ?? []) {
        const field = BASIS_SERVER_FIELDS.find((f) => f === issue.field);
        if (field && issue.messages[0]) {
          setError(field, { message: issue.messages.join('. ') });
          mapped = true;
        }
      }
      if (!mapped) toast.error(err.message);
    },
  });

  const fieldError = (name: keyof DiscountBasisFormValues) => {
    const message = formState.errors[name]?.message;
    return message ? (
      <p id={`basis-${name}-error`} className="text-xs text-destructive">
        {message}
      </p>
    ) : null;
  };
  const invalid = (name: keyof DiscountBasisFormValues) =>
    formState.errors[name] ? true : undefined;
  const describedBy = (name: keyof DiscountBasisFormValues) =>
    formState.errors[name] ? `basis-${name}-error` : undefined;

  return (
    <>
      <Dialog open onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{basis ? d.form.editTitle : d.form.createTitle}</DialogTitle>
            <DialogDescription>{child.fullName}</DialogDescription>
          </DialogHeader>
          <form
            id="basis-form"
            className="grid gap-3 sm:grid-cols-2"
            onSubmit={handleSubmit((v) => save.mutate(v))}
            noValidate
          >
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="basis-type">{d.form.type}</Label>
              {basis ? (
                <>
                  <p id="basis-type" className="text-sm font-medium">
                    {d.types[basis.type]}
                  </p>
                  <p className="text-xs text-muted-foreground">{d.form.typeLocked}</p>
                </>
              ) : (
                <Controller
                  control={control}
                  name="type"
                  render={({ field }) => (
                    <Select
                      value={field.value}
                      onValueChange={(v) => {
                        field.onChange(v);
                        if (v !== 'LARGE_FAMILY') setValue('documentId', '');
                      }}
                    >
                      <SelectTrigger
                        id="basis-type"
                        className="w-full"
                        aria-label={d.form.type}
                        aria-invalid={invalid('type')}
                        aria-describedby={describedBy('type')}
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {types.map((t) => (
                          <SelectItem key={t} value={t}>
                            {d.types[t]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              )}
              {fieldError('type')}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="basis-percent">{d.form.percent}</Label>
              <Input
                id="basis-percent"
                inputMode="decimal"
                aria-invalid={invalid('percent')}
                aria-describedby={describedBy('percent')}
                {...register('percent', {
                  setValueAs: (v: string) => v.replace(',', '.'),
                })}
              />
              {fieldError('percent')}
            </div>
            <p className="self-end pb-2 text-xs text-muted-foreground">{d.form.percentHint}</p>
            <div className="space-y-1.5">
              <Label htmlFor="basis-from">{d.form.validFrom}</Label>
              <Controller
                control={control}
                name="validFrom"
                render={({ field }) => (
                  <DateField
                    id="basis-from"
                    value={field.value}
                    onChange={field.onChange}
                    aria-invalid={invalid('validFrom')}
                    aria-describedby={describedBy('validFrom')}
                  />
                )}
              />
              {fieldError('validFrom')}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="basis-until">{d.form.validUntil}</Label>
              <Controller
                control={control}
                name="validUntil"
                render={({ field }) => (
                  <DateField
                    id="basis-until"
                    clearable
                    value={field.value}
                    onChange={field.onChange}
                    aria-invalid={invalid('validUntil')}
                    aria-describedby={describedBy('validUntil')}
                  />
                )}
              />
              <p className="text-xs text-muted-foreground">{d.form.validUntilHint}</p>
              {fieldError('validUntil')}
            </div>
            {isLarge ? (
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="basis-document">{d.form.document}</Label>
                {!canReadDocs ? (
                  <p className="text-sm text-muted-foreground">{d.form.documentNoRights}</p>
                ) : docs.isLoading ? (
                  <p className="text-sm text-muted-foreground">{m.common.loading}</p>
                ) : docs.isError ? (
                  <p className="text-sm text-destructive" role="alert">
                    {toApiError(docs.error).message}
                  </p>
                ) : (
                  <>
                    {certificates.length === 0 ? (
                      <p className="text-sm text-muted-foreground">{d.form.documentEmpty}</p>
                    ) : (
                      <Select
                        value={documentId || 'none'}
                        onValueChange={(v) =>
                          setValue('documentId', v === 'none' ? '' : v, { shouldDirty: true })
                        }
                      >
                        <SelectTrigger
                          id="basis-document"
                          className="w-full"
                          aria-label={d.form.document}
                          aria-invalid={invalid('documentId')}
                          aria-describedby={describedBy('documentId')}
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">{d.form.documentNone}</SelectItem>
                          {certificates.map((c) => (
                            <SelectItem key={c.id} value={c.id}>
                              {d.form.documentOption(
                                c.title ?? c.fileName,
                                c.expiresAt ? formatDate(c.expiresAt, UTC) : '—',
                              )}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                    {child.abilities.uploadDocuments ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setUploadOpen(true)}
                      >
                        <Upload aria-hidden />
                        {d.form.documentUpload}
                      </Button>
                    ) : null}
                  </>
                )}
                <p className="text-xs text-muted-foreground">{d.form.documentHint}</p>
                {fieldError('documentId')}
              </div>
            ) : null}
            {basisNeedsReason(type) ? (
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="basis-reason">
                  {type === 'SPECIAL' ? d.form.reasonSpecial : `${d.form.reason} *`}
                </Label>
                <Textarea
                  id="basis-reason"
                  rows={2}
                  maxLength={500}
                  aria-invalid={invalid('reason')}
                  aria-describedby={describedBy('reason')}
                  {...register('reason')}
                />
                {fieldError('reason')}
              </div>
            ) : null}
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="basis-comment">{d.form.comment}</Label>
              <Textarea
                id="basis-comment"
                rows={2}
                maxLength={2000}
                aria-invalid={invalid('comment')}
                aria-describedby={describedBy('comment')}
                {...register('comment')}
              />
              {fieldError('comment')}
            </div>
            {basis ? (
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="basis-change-reason">{d.form.changeReason}</Label>
                <Input
                  id="basis-change-reason"
                  maxLength={500}
                  aria-invalid={invalid('changeReason')}
                  aria-describedby={describedBy('changeReason')}
                  {...register('changeReason')}
                />
                {fieldError('changeReason')}
              </div>
            ) : null}
          </form>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {d.form.cancel}
            </Button>
            <Button type="submit" form="basis-form" disabled={save.isPending}>
              {d.form.save}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {uploadOpen ? (
        <UploadDialog
          child={child}
          open
          onOpenChange={setUploadOpen}
          fixedType="LARGE_FAMILY_CERTIFICATE"
          onUploaded={(doc) => setValue('documentId', doc.id, { shouldDirty: true })}
        />
      ) : null}
    </>
  );
}

function ArchiveDialog({
  childId,
  basis,
  onClose,
}: {
  childId: string;
  basis: DiscountBasisView;
  onClose: () => void;
}) {
  const d = useMessages().disc;
  const queryClient = useQueryClient();
  const [reason, setReason] = useState('');
  const archive = useMutation({
    mutationFn: () =>
      discountBasesApi.archive(
        childId,
        basis.rootId,
        reason.trim() ? { changeReason: reason.trim() } : {},
      ),
    onSuccess: () => {
      toast.success(d.form.archived);
      void queryClient.invalidateQueries({ queryKey: queryKey(childId) });
      void queryClient.invalidateQueries({ queryKey: ['enrollment-quote'] });
      onClose();
    },
    onError: (error) => toast.error(toApiError(error).message),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{d.form.archiveTitle}</DialogTitle>
          <DialogDescription>
            {d.types[basis.type]} · {d.form.archiveText}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="basis-archive-reason">{d.form.changeReason}</Label>
          <Input
            id="basis-archive-reason"
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {d.form.cancel}
          </Button>
          <Button
            variant="destructive"
            disabled={archive.isPending}
            onClick={() => archive.mutate()}
          >
            <Archive aria-hidden />
            {d.form.archiveConfirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function HistoryDrawer({
  childId,
  basis,
  onClose,
}: {
  childId: string;
  basis: DiscountBasisView;
  onClose: () => void;
}) {
  const d = useMessages().disc;
  const history = useQuery({
    queryKey: [...queryKey(childId), basis.rootId, 'history'],
    queryFn: () => discountBasesApi.history(childId, basis.rootId),
  });
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle>{d.historyTitle}</SheetTitle>
          <SheetDescription>{d.types[basis.type]}</SheetDescription>
        </SheetHeader>
        <div className="px-4 pb-4">
          {history.isLoading ? <LoadingSkeleton variant="table" /> : null}
          {history.isError ? (
            <ErrorState
              requestId={toApiError(history.error).requestId}
              onRetry={() => void history.refetch()}
            />
          ) : null}
          {history.data?.versions.length === 0 ? (
            <p className="text-sm text-muted-foreground">{d.historyEmpty}</p>
          ) : null}
          <ol className="space-y-3">
            {(history.data?.versions ?? []).map((v) => (
              <li key={v.id} className="rounded-xl border border-border/70 p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{d.historyVersion(v.version)}</span>
                  <StatusBadge label={d.statuses[v.status]} tone={STATUS_TONE[v.status]} />
                </div>
                <p className="mt-1">
                  {v.percent ? `${Number(v.percent)}%` : d.percentNone} · {d.from}{' '}
                  {formatDate(v.validFrom, UTC)}{' '}
                  {v.validUntil ? `${d.until} ${formatDate(v.validUntil, UTC)}` : d.indefinite}
                </p>
                {v.reason ? <p className="break-words text-muted-foreground">{v.reason}</p> : null}
                {v.changeReason ? (
                  <p className="break-words text-muted-foreground">{v.changeReason}</p>
                ) : null}
                <p className="mt-1 text-xs text-muted-foreground">
                  {v.createdBy?.fullName ?? '—'} · {formatDateTime(v.createdAt)}
                </p>
              </li>
            ))}
          </ol>
        </div>
      </SheetContent>
    </Sheet>
  );
}

function BasisItem({
  child,
  basis,
  canManage,
  onEdit,
  onArchive,
  onHistory,
}: {
  child: ChildDetail;
  basis: DiscountBasisView;
  canManage: boolean;
  onEdit: () => void;
  onArchive: () => void;
  onHistory: () => void;
}) {
  const d = useMessages().disc;
  const archived = basis.status === 'ARCHIVED';
  const label = d.types[basis.type];
  return (
    <li className="rounded-2xl border border-border/70 p-4 text-sm" data-testid="discount-basis">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <p className="flex flex-wrap items-center gap-2 font-semibold">
            {label}
            <StatusBadge label={d.statuses[basis.status]} tone={STATUS_TONE[basis.status]} />
          </p>
          <p>
            <span className="tabular-nums font-medium">
              {basis.percent ? `${Number(basis.percent)}%` : d.percentNone}
            </span>
            {' · '}
            {d.from} {formatDate(basis.validFrom, UTC)}{' '}
            {basis.validUntil ? `${d.until} ${formatDate(basis.validUntil, UTC)}` : d.indefinite}
          </p>
          {basis.effectiveUntil && basis.effectiveUntil !== basis.validUntil ? (
            <p className="text-xs text-muted-foreground">
              {d.effectiveUntil(formatDate(basis.effectiveUntil, UTC))}
            </p>
          ) : null}
          {basis.type === 'LARGE_FAMILY' ? (
            <p className="text-xs text-muted-foreground">
              {basis.document ? (
                <>
                  {basis.document.title ?? basis.document.documentType}
                  {basis.document.expiresAt
                    ? ` · ${d.documentExpires(formatDate(basis.document.expiresAt, UTC))}`
                    : ''}
                  {basis.document.active ? '' : ` · ${d.documentInactive}`}{' '}
                  <Link
                    to={`/children/${child.id}?tab=documents`}
                    className="text-primary hover:underline"
                  >
                    {d.suggestions.openDocuments}
                  </Link>
                </>
              ) : basis.documentId ? (
                d.documentHidden
              ) : (
                d.documentNone
              )}
            </p>
          ) : null}
          {basis.reason ? (
            <p className="break-words text-muted-foreground">{basis.reason}</p>
          ) : null}
          {basis.comment ? (
            <p className="break-words text-muted-foreground">{basis.comment}</p>
          ) : null}
        </div>
        <div className="flex gap-0.5">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`${d.history}: ${label}`}
            title={d.history}
            onClick={onHistory}
          >
            <History aria-hidden />
          </Button>
          {canManage && !archived ? (
            <>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`${d.edit}: ${label}`}
                title={d.edit}
                onClick={onEdit}
              >
                <Pencil aria-hidden />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`${d.archive}: ${label}`}
                title={d.archive}
                onClick={onArchive}
              >
                <Archive aria-hidden />
              </Button>
            </>
          ) : null}
        </div>
      </div>
    </li>
  );
}

/**
 * «Скидки» ребёнка (С1, ADR-090): основания скидок с видом, процентом (вручную), сроком и документом.
 * «Семейная» здесь не хранится — определяется автоматически по общему родителю при оформлении.
 */
export function ChildDiscountsPanel({ child }: { child: ChildDetail }) {
  const d = useMessages().disc;
  const { can } = useAuth();
  const [archived, setArchived] = useState(false);
  const [dialog, setDialog] = useState<
    | { kind: 'form'; basis: DiscountBasisView | null }
    | { kind: 'archive' | 'history'; basis: DiscountBasisView }
    | null
  >(null);
  const allowed = can(PERMISSIONS.SERVICES_READ);
  const list = useQuery({
    queryKey: queryKey(child.id, archived),
    queryFn: () => discountBasesApi.list(child.id, archived),
    enabled: allowed,
  });
  if (!allowed) return null;
  const canSpecial = can(PERMISSIONS.SERVICES_DISCOUNT_SPECIAL);
  const canManage = Boolean(list.data?.abilities.manage) && child.status !== 'ARCHIVED';
  const manageable = (b: DiscountBasisView) => canManage && (b.type !== 'SPECIAL' || canSpecial);

  return (
    <PanelCard icon={Percent} title={d.title}>
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">{d.intro}</p>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4 accent-primary"
              checked={archived}
              onChange={(e) => setArchived(e.target.checked)}
            />
            {d.showArchived}
          </label>
          {canManage ? (
            <Button size="sm" onClick={() => setDialog({ kind: 'form', basis: null })}>
              <Plus aria-hidden />
              {d.add}
            </Button>
          ) : null}
        </div>
        {list.isLoading ? <LoadingSkeleton variant="table" /> : null}
        {list.isError ? (
          <ErrorState
            title={d.loadError}
            requestId={(list.error as ApiError).requestId}
            onRetry={() => void list.refetch()}
          />
        ) : null}
        {list.data && list.data.items.length === 0 ? (
          <EmptyState title={d.empty} description={d.emptyHint} />
        ) : null}
        {list.data && list.data.items.length > 0 ? (
          <ul className="space-y-3">
            {list.data.items.map((b) => (
              <BasisItem
                key={b.id}
                child={child}
                basis={b}
                canManage={manageable(b)}
                onEdit={() => setDialog({ kind: 'form', basis: b })}
                onArchive={() => setDialog({ kind: 'archive', basis: b })}
                onHistory={() => setDialog({ kind: 'history', basis: b })}
              />
            ))}
          </ul>
        ) : null}
      </div>
      {dialog?.kind === 'form' ? (
        <BasisForm child={child} basis={dialog.basis} onClose={() => setDialog(null)} />
      ) : null}
      {dialog?.kind === 'archive' ? (
        <ArchiveDialog childId={child.id} basis={dialog.basis} onClose={() => setDialog(null)} />
      ) : null}
      {dialog?.kind === 'history' ? (
        <HistoryDrawer childId={child.id} basis={dialog.basis} onClose={() => setDialog(null)} />
      ) : null}
    </PanelCard>
  );
}
