import { ControlledMonthField } from '@/components/common/ControlledDateMonth';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  ROYALTY_STATUS_LABELS,
  type RoyaltyCalculateResult,
  type RoyaltyPreviewResult,
} from '@izumrud/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import { FormField } from '@/components/common/FormField';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { royaltyApi } from '@/shared/api/royalty-api';
import { useMessages } from '@/shared/i18n';
import { formatMoney } from '@/shared/lib/format';
import { ConfigureRatesButton } from './ConfigureRatesButton';
import { RoyaltyBreakdown } from './RoyaltyBreakdown';
import { calcSchema, type CalcValues } from './royalty-schemas';
import {
  ROYALTY_STATUS_TONE,
  monthToApi,
  opErrorMessage,
  previousMonth,
  royaltyKeys,
  skipText,
} from './royalty-utils';

interface Props {
  /** Организации-франчайзи, доступные пользователю. */
  organizations: { id: string; name: string }[];
  /** Фиксированная организация (карточка франчайзи). */
  organizationId?: string | undefined;
  onOpenChange: (open: boolean) => void;
  /** Открыть карточку начисления (после фиксации или если оно уже есть). */
  onOpenAccrual: (id: string) => void;
}

function ErrorLine({ text }: { text: string | null }) {
  return text ? (
    <p role="alert" className="text-sm font-medium text-destructive">
      {text}
    </p>
  ) : null;
}

/**
 * Предпросмотр (DRAFT, ничего не сохраняется) и расчёт роялти за закрытый месяц (royalty.calculate).
 * Месяц с уже зафиксированным начислением не пересчитывается: показывается расхождение со снимком.
 */
export function RoyaltyCalculateDialog({
  organizations,
  organizationId,
  onOpenChange,
  onOpenAccrual,
}: Props) {
  const m = useMessages();
  const t = m.roy.calc;
  const qc = useQueryClient();
  const schema = useMemo(() => calcSchema(m), [m]);
  const form = useForm<CalcValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      organizationId: organizationId ?? organizations[0]?.id ?? '',
      month: previousMonth(),
    },
  });
  const [preview, setPreview] = useState<{ key: string; data: RoyaltyPreviewResult } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notAccrued, setNotAccrued] = useState<string | null>(null);
  const [notAccruedReason, setNotAccruedReason] = useState<string | null>(null);
  const [watchedOrg, watchedMonth] = useWatch({
    control: form.control,
    name: ['organizationId', 'month'],
  });
  const currentKey = `${watchedOrg}|${watchedMonth}`;
  // Предпросмотр относится к выбранным параметрам: при их смене он устаревает.
  const activePreview = preview && preview.key === currentKey ? preview.data : null;

  const previewMutation = useMutation({
    mutationFn: (v: CalcValues) =>
      royaltyApi.preview({ organizationId: v.organizationId, month: monthToApi(v.month) }),
    onSuccess: (data, v) => {
      setPreview({ key: `${v.organizationId}|${v.month}`, data });
      setNotAccrued(null);
    },
    onError: (e) => setError(opErrorMessage(e, t.previewFailed)),
  });
  const calcMutation = useMutation({
    mutationFn: (v: CalcValues): Promise<RoyaltyCalculateResult> =>
      royaltyApi.calculate({ organizationId: v.organizationId, month: monthToApi(v.month) }),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: royaltyKeys.all });
      if (res.outcome === 'NOT_ACCRUED') {
        setNotAccrued(skipText(res.reason, res.message, m));
        setNotAccruedReason(res.reason);
        return;
      }
      toast.success(res.outcome === 'CREATED' ? t.created : t.exists);
      onOpenChange(false);
      if (res.accrual.id) onOpenAccrual(res.accrual.id);
    },
    onError: (e) => setError(opErrorMessage(e, t.failed)),
  });
  const busy = previewMutation.isPending || calcMutation.isPending;
  const canRun = Boolean(activePreview?.draft) && !activePreview?.existing;

  return (
    <Dialog open onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>{t.description}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={form.handleSubmit((v) => {
            setError(null);
            previewMutation.mutate(v);
          })}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label={t.organization} required error={form.formState.errors.organizationId}>
              <Controller
                control={form.control}
                name="organizationId"
                render={({ field }) => (
                  <Select
                    value={field.value}
                    onValueChange={field.onChange}
                    {...(organizationId ? { disabled: true } : {})}
                  >
                    <SelectTrigger aria-label={t.organization} className="w-full">
                      <SelectValue placeholder={t.selectOrganization} />
                    </SelectTrigger>
                    <SelectContent>
                      {organizations.map((o) => (
                        <SelectItem key={o.id} value={o.id}>
                          {o.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            </FormField>
            <FormField label={t.month} required error={form.formState.errors.month}>
              <ControlledMonthField control={form.control} name="month" label={t.month} />
            </FormField>
          </div>
          <Button type="submit" variant="outline" disabled={busy} data-testid="royalty-preview">
            {previewMutation.isPending ? t.previewing : t.preview}
          </Button>
        </form>

        {activePreview ? (
          <div className="space-y-3" aria-live="polite" data-testid="royalty-preview-result">
            {activePreview.skipped ? (
              <div
                role="alert"
                className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
              >
                <p className="font-semibold">{t.notAccrued}</p>
                <p>{skipText(activePreview.skipped.reason, activePreview.skipped.message, m)}</p>
                {activePreview.skipped.reason === 'RATES_MISSING' && watchedOrg ? (
                  <div className="mt-2">
                    <ConfigureRatesButton organizationId={watchedOrg} />
                  </div>
                ) : null}
              </div>
            ) : null}
            {activePreview.draft ? (
              <section className="space-y-2 rounded-lg border p-3" aria-label={t.draftTitle}>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-semibold">{t.draftTitle}</h3>
                  <StatusBadge
                    label={ROYALTY_STATUS_LABELS.DRAFT}
                    tone={ROYALTY_STATUS_TONE.DRAFT}
                  />
                </div>
                <p className="text-xs text-muted-foreground">{t.draftNote}</p>
                <p className="text-sm">
                  {m.roy.detail.accrued}:{' '}
                  <strong className="tabular-nums">
                    {formatMoney(activePreview.draft.accrued)}
                  </strong>
                </p>
                <RoyaltyBreakdown row={activePreview.draft} />
              </section>
            ) : null}
            {activePreview.existing ? (
              <section
                className="space-y-1 rounded-lg border border-sky-300 bg-sky-50 p-3 text-sm text-sky-900"
                aria-label={t.existingTitle}
                data-testid="royalty-existing"
              >
                <h3 className="font-semibold">{t.existingTitle}</h3>
                <p>{t.existingText}</p>
                <p>
                  {t.existingAccrued}:{' '}
                  <strong className="tabular-nums">
                    {formatMoney(activePreview.existing.accrued)}
                  </strong>
                </p>
                {activePreview.existing.baseAmount !== null ? (
                  <p>
                    {t.existingBase}:{' '}
                    <span className="tabular-nums">
                      {formatMoney(activePreview.existing.baseAmount)}
                    </span>
                  </p>
                ) : null}
                <p>
                  {t.difference}:{' '}
                  <strong className="tabular-nums">
                    {/^-?0+(\.0+)?$/.test(activePreview.existing.difference)
                      ? t.noDifference
                      : formatMoney(activePreview.existing.difference)}
                  </strong>
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    onOpenChange(false);
                    onOpenAccrual(activePreview.existing!.id);
                  }}
                >
                  {m.roy.openAccrual}
                </Button>
              </section>
            ) : null}
          </div>
        ) : null}

        {notAccrued ? (
          <div
            role="alert"
            className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
          >
            <p className="font-semibold">{t.notAccrued}</p>
            <p>{notAccrued}</p>
            {notAccruedReason === 'RATES_MISSING' && watchedOrg ? (
              <div className="mt-2">
                <ConfigureRatesButton organizationId={watchedOrg} />
              </div>
            ) : null}
          </div>
        ) : null}
        <ErrorLine text={error} />
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => onOpenChange(false)}
          >
            {t.close}
          </Button>
          <Button
            type="button"
            disabled={!canRun || busy}
            data-testid="royalty-calculate"
            onClick={() => {
              setError(null);
              void form.handleSubmit((v) => calcMutation.mutate(v))();
            }}
          >
            {calcMutation.isPending ? t.running : t.run}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
