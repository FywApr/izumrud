import {
  PARTIAL_FIRST_MONTH_MODES,
  PARTIAL_FIRST_MONTH_TRIGGERS,
  PERMISSIONS,
  type PartialFirstMonthMode,
  type PartialFirstMonthTrigger,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { cloneElement, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toApiError } from '@/shared/api/errors';
import { financeApi } from '@/shared/api/finance-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDate } from '@/shared/lib/format';

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Настройки организации (Ф2): режим начисления за первый неполный месяц и напоминание продавцу
 * о неоплаченных абонементах. Режим «Полностью, затем перерасчёт» включается только после явного
 * подтверждения и действует лишь на услуги, созданные после включения.
 */
export function FinanceSalesSettings({ organizationId }: { organizationId: string }) {
  const t = useMessages().sp.settings;
  const { can } = useAuth();
  const qc = useQueryClient();
  const manage = can(PERMISSIONS.FINANCE_CHARGES_MANAGE);
  // Ссылка «Настройки продаж» из «Ожидают оплаты» ведёт сюда по якорю.
  useEffect(() => {
    if (window.location.hash === '#sales-settings') {
      document.getElementById('sales-settings')?.scrollIntoView?.({ block: 'start' });
    }
  }, []);
  const settings = useQuery({
    queryKey: ['finance', 'settings', organizationId],
    queryFn: () => financeApi.settings(organizationId),
    enabled: Boolean(organizationId),
  });
  const s = settings.data;
  const serverMode: PartialFirstMonthMode = s?.partialFirstMonthMode ?? 'PRORATE';
  const [modeDraft, setModeDraft] = useState<PartialFirstMonthMode | null>(null);
  const [triggerDraft, setTriggerDraft] = useState<PartialFirstMonthTrigger | null | undefined>(
    undefined,
  );
  const [enabledDraft, setEnabledDraft] = useState<boolean | null>(null);
  const [timeDraft, setTimeDraft] = useState<string | null>(null);
  const mode = modeDraft ?? serverMode;
  const trigger = triggerDraft === undefined ? (s?.partialFirstMonthTrigger ?? null) : triggerDraft;
  const reminderEnabled = enabledDraft ?? s?.awaitingReminderEnabled ?? false;
  const reminderTime = timeDraft ?? s?.awaitingReminderTime ?? '18:00';
  const timeValid = TIME.test(reminderTime);
  const modeDirty =
    mode !== serverMode || (mode === 'FULL_THEN_RECALC' && trigger !== s?.partialFirstMonthTrigger);
  const modeValid = mode === 'PRORATE' || trigger !== null;
  const reminderDirty =
    reminderEnabled !== (s?.awaitingReminderEnabled ?? false) ||
    reminderTime !== (s?.awaitingReminderTime ?? '18:00');
  const done = (key: 'mode' | 'reminder') => {
    toast.success(t.saved);
    if (key === 'mode') {
      setModeDraft(null);
      setTriggerDraft(undefined);
    } else {
      setEnabledDraft(null);
      setTimeDraft(null);
    }
    void qc.invalidateQueries({ queryKey: ['finance', 'settings'] });
  };
  const saveMode = useMutation({
    mutationFn: () =>
      financeApi.patchSettings({
        organizationId,
        partialFirstMonthMode: mode,
        ...(mode === 'FULL_THEN_RECALC' ? { partialFirstMonthTrigger: trigger } : {}),
      }),
    onSuccess: () => done('mode'),
    onError: (e) => toast.error(toApiError(e).message),
  });
  const saveReminder = useMutation({
    mutationFn: () =>
      financeApi.patchSettings({
        organizationId,
        awaitingReminderEnabled: reminderEnabled,
        awaitingReminderTime: reminderTime,
      }),
    onSuccess: () => done('reminder'),
    onError: (e) => toast.error(toApiError(e).message),
  });
  if (settings.isError)
    return (
      <p role="alert" className="text-sm text-destructive">
        {t.loadError}: {toApiError(settings.error).message}
      </p>
    );
  const needsConfirm = mode === 'FULL_THEN_RECALC' && serverMode !== 'FULL_THEN_RECALC';
  const saveButton = (
    <Button disabled={!manage || !modeDirty || !modeValid || saveMode.isPending}>{t.save}</Button>
  );
  return (
    <div className="scroll-mt-24 space-y-3" id="sales-settings" data-testid="sales-settings">
      <section className="space-y-3 rounded-md border p-3 text-sm" aria-label={t.title}>
        <h4 className="font-medium">{t.title}</h4>
        <p className="text-xs text-muted-foreground">{t.intro}</p>
        <fieldset className="space-y-2" disabled={!manage || !s}>
          <legend className="font-medium">{t.modeLegend}</legend>
          {PARTIAL_FIRST_MONTH_MODES.map((k) => (
            <label key={k} className="flex items-start gap-2">
              <input
                type="radio"
                name="partial-first-mode"
                className="mt-1 size-4 accent-[var(--color-primary)]"
                checked={mode === k}
                onChange={() => setModeDraft(k)}
              />
              <span className="min-w-0">
                <span className="block font-medium">{t.modes[k].label}</span>
                <span className="block text-xs text-muted-foreground">{t.modes[k].text}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {mode === 'FULL_THEN_RECALC' ? (
          <fieldset className="space-y-2" disabled={!manage || !s}>
            <legend className="font-medium">{t.triggerLegend}</legend>
            {PARTIAL_FIRST_MONTH_TRIGGERS.map((k) => (
              <label key={k} className="flex items-center gap-2">
                <input
                  type="radio"
                  name="partial-first-trigger"
                  className="size-4 accent-[var(--color-primary)]"
                  checked={trigger === k}
                  onChange={() => setTriggerDraft(k)}
                />
                {t.triggers[k]}
              </label>
            ))}
            {trigger === null ? (
              <p role="status" className="text-xs text-destructive">
                {t.triggerRequired}
              </p>
            ) : null}
          </fieldset>
        ) : null}
        <p className="text-xs text-muted-foreground">{t.scopeNote}</p>
        {s?.partialFirstMonthSince && serverMode === 'FULL_THEN_RECALC' ? (
          <p className="text-xs font-medium">{t.since(formatDate(s.partialFirstMonthSince))}</p>
        ) : null}
        {manage ? (
          needsConfirm ? (
            <ConfirmDialog
              trigger={saveButton}
              title={t.confirmTitle}
              description={t.confirmText}
              confirmLabel={t.confirmAction}
              onConfirm={() => saveMode.mutateAsync().catch(() => undefined)}
            />
          ) : (
            cloneElement(saveButton, { onClick: () => saveMode.mutate() })
          )
        ) : (
          <p className="text-xs text-muted-foreground">{t.noRights}</p>
        )}
      </section>
      <section className="space-y-2 rounded-md border p-3 text-sm" aria-label={t.reminderTitle}>
        <h4 className="font-medium">{t.reminderTitle}</h4>
        <label className="flex items-start gap-2">
          <Checkbox
            checked={reminderEnabled}
            disabled={!manage || !s}
            onCheckedChange={(v) => setEnabledDraft(v === true)}
          />
          <span>{t.reminderLabel}</span>
        </label>
        <div className="space-y-1.5">
          <Label htmlFor="awaiting-time">{t.reminderTime}</Label>
          <Input
            id="awaiting-time"
            type="time"
            className="w-32"
            value={reminderTime}
            disabled={!manage || !s || !reminderEnabled}
            aria-invalid={!timeValid}
            onChange={(e) => setTimeDraft(e.target.value)}
          />
          {!timeValid ? (
            <p role="alert" className="text-xs text-destructive">
              {t.reminderTimeInvalid}
            </p>
          ) : null}
        </div>
        <p className="text-xs text-muted-foreground">{t.reminderText}</p>
        {manage ? (
          <Button
            disabled={!reminderDirty || !timeValid || saveReminder.isPending}
            onClick={() => saveReminder.mutate()}
          >
            {t.reminderSave}
          </Button>
        ) : null}
      </section>
    </div>
  );
}
