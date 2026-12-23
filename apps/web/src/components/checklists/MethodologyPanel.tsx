import { zodResolver } from '@hookform/resolvers/zod';
import { PERMISSIONS, type AuditMethodologyView } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Controller, useFieldArray, useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { FormField } from '@/components/common/FormField';
import { StatusBadge } from '@/components/common/StatusBadge';
import { actionErrorMessage, normalizeDecimal } from '@/components/franchise/franchise-utils';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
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
import { Textarea } from '@/components/ui/textarea';
import { checklistsApi } from '@/shared/api/checklists-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import { checklistKeys } from './checklist-utils';

const KEY = [...checklistKeys.all, 'methodologies'] as const;
const DEC_RE = /^\d+([.,]\d{1,4})?$/;

interface Values {
  name: string;
  scale: string;
  defaultItemWeight: string;
  decimals: string;
  capOn: boolean;
  capMax: string;
  thresholds: { min: string; label: string }[];
  comment: string;
}

function CreateMethodologyDialog({ onOpenChange }: { onOpenChange: (o: boolean) => void }) {
  const t = useMessages().fg.methodology;
  const common = useMessages().common;
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const schema = useMemo(() => {
    const positive = z
      .string()
      .trim()
      .min(1, t.required)
      .regex(DEC_RE, t.decimalInvalid)
      .refine((v) => Number(normalizeDecimal(v)) > 0, t.decimalInvalid);
    return z
      .object({
        name: z.string().trim().min(1, t.required).max(200),
        scale: positive,
        defaultItemWeight: positive,
        decimals: z
          .string()
          .trim()
          .regex(/^[0-4]$/, t.decimalsInvalid),
        capOn: z.boolean(),
        capMax: z.string().trim(),
        thresholds: z.array(
          z.object({
            min: z.string().trim().regex(DEC_RE, t.decimalInvalid),
            label: z.string().trim().min(1, t.required).max(100),
          }),
        ),
        comment: z.string().trim().max(1000),
      })
      .superRefine((v, ctx) => {
        const scale = DEC_RE.test(v.scale) ? Number(normalizeDecimal(v.scale)) : null;
        if (v.capOn && !DEC_RE.test(v.capMax))
          ctx.addIssue({ code: 'custom', path: ['capMax'], message: t.decimalInvalid });
        else if (v.capOn && scale !== null && Number(normalizeDecimal(v.capMax)) > scale)
          ctx.addIssue({ code: 'custom', path: ['capMax'], message: t.capAboveScale });
        const seen = new Set<number>();
        v.thresholds.forEach((x, i) => {
          if (!DEC_RE.test(x.min)) return;
          const n = Number(normalizeDecimal(x.min));
          if (scale !== null && n > scale)
            ctx.addIssue({
              code: 'custom',
              path: ['thresholds', i, 'min'],
              message: t.thresholdAboveScale,
            });
          else if (seen.has(n))
            ctx.addIssue({
              code: 'custom',
              path: ['thresholds', i, 'min'],
              message: t.thresholdDuplicate,
            });
          seen.add(n);
        });
      });
  }, [t]);
  const form = useForm<Values>({
    resolver: zodResolver(schema) as never,
    defaultValues: {
      name: '',
      scale: '',
      defaultItemWeight: '',
      decimals: '',
      capOn: false,
      capMax: '',
      thresholds: [],
      comment: '',
    },
  });
  const thresholds = useFieldArray({ control: form.control, name: 'thresholds' });
  const capOn = useWatch({ control: form.control, name: 'capOn' });
  const errors = form.formState.errors;
  const mutation = useMutation({
    mutationFn: (v: Values) =>
      checklistsApi.createMethodology({
        name: v.name.trim(),
        formula: 'WEIGHTED_PASS_SHARE',
        params: {
          scale: normalizeDecimal(v.scale),
          defaultItemWeight: normalizeDecimal(v.defaultItemWeight),
          decimals: Number(v.decimals),
          criticalCap: v.capOn ? { maxValue: normalizeDecimal(v.capMax) } : null,
        },
        ...(v.thresholds.length
          ? {
              thresholds: v.thresholds.map((x) => ({
                min: normalizeDecimal(x.min),
                label: x.label.trim(),
              })),
            }
          : {}),
        ...(v.comment.trim() ? { comment: v.comment.trim() } : {}),
      }),
    onSuccess: async () => {
      toast.success(t.created);
      await qc.invalidateQueries({ queryKey: KEY });
      onOpenChange(false);
    },
    onError: (e) => setError(actionErrorMessage(e, t.createFailed)),
  });
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t.create}</DialogTitle>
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
          <FormField label={t.name} required error={errors.name}>
            <Input autoComplete="off" {...form.register('name')} />
          </FormField>
          <div
            className="rounded-lg border bg-muted/40 p-3 text-sm"
            data-testid="methodology-formula"
          >
            <p className="font-medium">
              {t.formula}: {t.formulas.WEIGHTED_PASS_SHARE}
            </p>
            <p className="mt-1 text-muted-foreground">{t.formulaHint}</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <FormField label={t.scale} required error={errors.scale} description={t.scaleHint}>
              <Input
                inputMode="decimal"
                autoComplete="off"
                placeholder={t.scalePlaceholder}
                {...form.register('scale')}
              />
            </FormField>
            <FormField
              label={t.defaultItemWeight}
              required
              error={errors.defaultItemWeight}
              description={t.defaultItemWeightHint}
            >
              <Input
                inputMode="decimal"
                autoComplete="off"
                placeholder={t.defaultItemWeightPlaceholder}
                {...form.register('defaultItemWeight')}
              />
            </FormField>
            <FormField
              label={t.decimals}
              required
              error={errors.decimals}
              description={t.decimalsHint}
            >
              <Input
                inputMode="numeric"
                autoComplete="off"
                placeholder={t.decimalsPlaceholder}
                {...form.register('decimals')}
              />
            </FormField>
          </div>
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <Controller
                control={form.control}
                name="capOn"
                render={({ field }) => (
                  <Checkbox
                    id="meth-cap"
                    checked={field.value}
                    onCheckedChange={(v) => field.onChange(v === true)}
                  />
                )}
              />
              <Label htmlFor="meth-cap">{t.criticalCapOn}</Label>
            </div>
            <p className="text-xs text-muted-foreground">{t.criticalCapHint}</p>
            {capOn ? (
              <FormField
                label={t.criticalCapMax}
                required
                error={errors.capMax}
                description={t.criticalCapMaxHint}
              >
                <Input
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder={t.criticalCapPlaceholder}
                  {...form.register('capMax')}
                />
              </FormField>
            ) : null}
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm font-semibold">{t.thresholds}</legend>
            <p className="text-xs text-muted-foreground">{t.thresholdsHint}</p>
            {thresholds.fields.map((f, i) => (
              <div key={f.id} className="grid gap-2 sm:grid-cols-[8rem_1fr_auto] sm:items-start">
                <FormField label={t.thresholdMin} error={errors.thresholds?.[i]?.min}>
                  <Input
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder={t.thresholdMinPlaceholder}
                    {...form.register(`thresholds.${i}.min`)}
                  />
                </FormField>
                <FormField label={t.thresholdLabel} error={errors.thresholds?.[i]?.label}>
                  <Input
                    autoComplete="off"
                    placeholder={t.thresholdLabelPlaceholder}
                    {...form.register(`thresholds.${i}.label`)}
                  />
                </FormField>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="sm:mt-6"
                  aria-label={t.removeThreshold(i + 1)}
                  onClick={() => thresholds.remove(i)}
                >
                  <Trash2 aria-hidden />
                </Button>
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => thresholds.append({ min: '', label: '' })}
            >
              <Plus aria-hidden />
              {t.addThreshold}
            </Button>
          </fieldset>
          <FormField label={t.comment} error={errors.comment}>
            <Textarea rows={2} placeholder={t.commentPlaceholder} {...form.register('comment')} />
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
              onClick={() => onOpenChange(false)}
              disabled={mutation.isPending}
            >
              {common.cancel}
            </Button>
            <Button type="submit" disabled={mutation.isPending} data-testid="methodology-submit">
              {t.create}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Версии методики аудит-рейтинга (ТЗ 2.5.11, Q-FR-11): создание и утверждение. Значений по умолчанию нет. */
export function MethodologyPanel() {
  const t = useMessages().fg.methodology;
  const { can } = useAuth();
  const qc = useQueryClient();
  const canManage = can(PERMISSIONS.AUDITS_MANAGE);
  const [creating, setCreating] = useState(false);
  const [approveError, setApproveError] = useState<string | null>(null);
  const query = useQuery({ queryKey: KEY, queryFn: checklistsApi.listMethodologies });
  const approve = useMutation({
    mutationFn: (id: string) => checklistsApi.approveMethodology(id),
    onSuccess: async () => {
      toast.success(t.approvedToast);
      setApproveError(null);
      await qc.invalidateQueries({ queryKey: checklistKeys.all });
    },
    onError: (e) => setApproveError(actionErrorMessage(e, t.approveFailed)),
  });
  const rows = query.data;
  const active = rows?.filter((r) => r.isApproved).sort((a, b) => b.version - a.version)[0];
  const columns = useMemo<DataTableColumn<AuditMethodologyView>[]>(
    () => [
      {
        id: 'version',
        header: t.version,
        cell: ({ row }) => <span className="tabular-nums">v{row.original.version}</span>,
      },
      {
        id: 'name',
        header: t.name,
        cell: ({ row }) => (
          <div className="min-w-40">
            <p className="font-medium">{row.original.name}</p>
            <p className="text-xs text-muted-foreground">
              {t.summary(
                row.original.params.scale,
                row.original.params.defaultItemWeight,
                row.original.params.decimals,
              )}
              {'; '}
              {row.original.params.criticalCap
                ? t.cap(row.original.params.criticalCap.maxValue)
                : t.noCap}
            </p>
            {row.original.thresholds.length > 0 ? (
              <p className="text-xs text-muted-foreground">
                {row.original.thresholds.map((x) => `≥${x.min}: ${x.label}`).join(', ')}
              </p>
            ) : null}
          </div>
        ),
      },
      {
        id: 'status',
        header: t.status,
        cell: ({ row }) => (
          <div className="space-y-0.5">
            <StatusBadge
              label={row.original.isApproved ? t.approved : t.notApproved}
              tone={row.original.isApproved ? 'success' : 'warning'}
            />
            {row.original.isApproved && row.original.approvedAt ? (
              <p className="text-xs text-muted-foreground">
                {row.original.approvedByName ?? '—'}, {formatDateTime(row.original.approvedAt)}
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">
                {row.original.createdByName ?? '—'}, {formatDateTime(row.original.createdAt)}
              </p>
            )}
          </div>
        ),
      },
      {
        id: 'actions',
        header: () => <span className="sr-only">{t.approve}</span>,
        cell: ({ row }) =>
          canManage && !row.original.isApproved ? (
            <ConfirmDialog
              title={t.approveTitle(row.original.version)}
              description={`${t.approveText} ${t.approverHint}`}
              confirmLabel={t.approve}
              onConfirm={async () => {
                setApproveError(null);
                try {
                  await approve.mutateAsync(row.original.id);
                } catch {
                  // сообщение показано над таблицей
                }
              }}
              trigger={
                <Button
                  type="button"
                  size="sm"
                  aria-label={t.approveLabel(row.original.version)}
                  data-testid="methodology-approve"
                >
                  {t.approve}
                </Button>
              }
            />
          ) : null,
      },
    ],
    [t, canManage, approve],
  );
  return (
    <div className="space-y-4" data-testid="methodology-panel">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <h2 className="text-base font-semibold">{t.title}</h2>
          <p className="text-sm text-muted-foreground">{t.description}</p>
        </div>
        {canManage ? (
          <Button
            type="button"
            size="sm"
            onClick={() => setCreating(true)}
            data-testid="methodology-create"
          >
            <Plus aria-hidden />
            {t.create}
          </Button>
        ) : null}
      </div>
      {rows ? (
        active ? (
          <p role="status" className="rounded-lg border bg-muted/40 p-3 text-sm">
            {t.approvedNow(active.version)}
          </p>
        ) : (
          <p
            role="status"
            className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
            data-testid="methodology-pending"
          >
            {t.pending}
          </p>
        )
      ) : null}
      {canManage && rows?.some((r) => !r.isApproved) ? (
        <p className="text-xs text-muted-foreground">{t.approverHint}</p>
      ) : null}
      {approveError ? (
        <p
          role="alert"
          className="text-sm font-medium text-destructive"
          data-testid="approve-error"
        >
          {approveError}
        </p>
      ) : null}
      <DataTable
        columns={columns}
        data={rows}
        getRowId={(r) => r.id}
        isLoading={query.isLoading}
        error={query.error}
        onRetry={() => void query.refetch()}
        emptyTitle={t.empty}
        caption={t.title}
      />
      {creating ? <CreateMethodologyDialog onOpenChange={setCreating} /> : null}
    </div>
  );
}
