import { ControlledDateField } from '@/components/common/ControlledDateMonth';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  FULFILLMENT_ITEM_KIND_LABELS,
  type FulfillmentDeliveryView,
  type FulfillmentItemRow,
} from '@izumrud/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { FormField } from '@/components/common/FormField';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { franchiseLaunchApi } from '@/shared/api/franchise-launch-api';
import { useMessages } from '@/shared/i18n';
import { todayInAlmaty } from '@/shared/lib/files';
import { normalizeDecimal } from '../franchise-utils';
import { ActionError } from '../launch/LaunchBits';
import {
  DATE_RE,
  fulfillmentKeys,
  isPositiveQuantity,
  newRequestKey,
  SIGNED_QUANTITY_RE,
} from '../launch/launch-utils';

function useRefreshFulfillment() {
  const qc = useQueryClient();
  return () => void qc.invalidateQueries({ queryKey: fulfillmentKeys.all });
}

const itemLabel = (i: FulfillmentItemRow) => `${i.name} (${FULFILLMENT_ITEM_KIND_LABELS[i.kind]})`;

/** Регистрация передачи (может быть частичной). Ключ идемпотентности создаётся один раз на открытие диалога. */
export function DeliveryDialog({
  organizationId,
  items,
  initialItemId,
  onOpenChange,
}: {
  organizationId: string;
  items: FulfillmentItemRow[];
  initialItemId?: string;
  onOpenChange: (open: boolean) => void;
}) {
  const all = useMessages().frl;
  const t = all.delivery;
  const refresh = useRefreshFulfillment();
  const [requestKey] = useState(newRequestKey);
  const [error, setError] = useState<unknown>(null);
  const schema = useMemo(
    () =>
      z.object({
        itemId: z.string().min(1, t.required),
        quantity: z.string().trim().refine(isPositiveQuantity, t.quantityInvalid),
        deliveredOn: z.string().regex(DATE_RE, t.dateRequired),
        senderName: z.string().trim().min(1, t.required).max(255),
        recipientName: z.string().trim().min(1, t.required).max(255),
        basis: z.string().trim().min(1, t.required).max(2000),
      }),
    [t],
  );
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      itemId: initialItemId ?? '',
      quantity: '',
      deliveredOn: todayInAlmaty(),
      senderName: '',
      recipientName: '',
      basis: '',
    },
  });
  const itemId = useWatch({ control: form.control, name: 'itemId' });
  const selected = items.find((i) => i.id === itemId);
  const mutation = useMutation({
    mutationFn: (v: Values) =>
      franchiseLaunchApi.createDelivery(organizationId, {
        itemId: v.itemId,
        quantity: normalizeDecimal(v.quantity),
        deliveredOn: v.deliveredOn,
        senderName: v.senderName,
        recipientName: v.recipientName,
        basis: v.basis,
        requestKey,
      }),
    onSuccess: () => {
      toast.success(t.done);
      refresh();
      onOpenChange(false);
    },
    onError: (e) => setError(e),
  });
  const errors = form.formState.errors;
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>{t.description}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={form.handleSubmit((v) => {
            setError(null);
            mutation.mutate(v);
          })}
        >
          <FormField label={t.item} required error={errors.itemId}>
            <Controller
              control={form.control}
              name="itemId"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger aria-label={t.item} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {items.map((i) => (
                      <SelectItem key={i.id} value={i.id}>
                        {itemLabel(i)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
          <FormField
            label={t.quantity}
            required
            error={errors.quantity}
            description={
              selected
                ? t.quantityHint(selected.unit, selected.entitled, selected.delivered)
                : undefined
            }
          >
            <Input inputMode="decimal" autoComplete="off" {...form.register('quantity')} />
          </FormField>
          <FormField label={t.date} required error={errors.deliveredOn}>
            <ControlledDateField control={form.control} name="deliveredOn" />
          </FormField>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label={t.sender} required error={errors.senderName}>
              <Input autoComplete="off" maxLength={255} {...form.register('senderName')} />
            </FormField>
            <FormField label={t.recipient} required error={errors.recipientName}>
              <Input autoComplete="off" maxLength={255} {...form.register('recipientName')} />
            </FormField>
          </div>
          <FormField label={t.basis} required error={errors.basis}>
            <Textarea rows={2} maxLength={2000} {...form.register('basis')} />
          </FormField>
          <ActionError error={error} fallback={t.failed} organizationId={organizationId} />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={mutation.isPending}
            >
              {all.common.cancel}
            </Button>
            <Button type="submit" disabled={mutation.isPending} data-testid="delivery-submit">
              {mutation.isPending ? t.saving : t.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Подтверждение получения; для цифрового доступа — подтверждение активации (обязательный флажок). */
export function ConfirmDeliveryDialog({
  organizationId,
  delivery,
  onOpenChange,
}: {
  organizationId: string;
  delivery: FulfillmentDeliveryView;
  onOpenChange: (open: boolean) => void;
}) {
  const all = useMessages().frl;
  const t = all.confirm;
  const digital = delivery.itemKind === 'DIGITAL_ACCESS';
  const refresh = useRefreshFulfillment();
  const [error, setError] = useState<unknown>(null);
  const schema = useMemo(
    () =>
      z.object({
        comment: z.string().trim().max(2000),
        activation: digital ? z.boolean().refine((v) => v, t.activationRequired) : z.boolean(),
      }),
    [digital, t.activationRequired],
  );
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { comment: '', activation: false },
  });
  const mutation = useMutation({
    mutationFn: (v: Values) =>
      franchiseLaunchApi.confirmDelivery(delivery.id, {
        ...(v.comment ? { comment: v.comment } : {}),
        ...(digital ? { activationConfirmed: true } : {}),
      }),
    onSuccess: () => {
      toast.success(t.done);
      refresh();
      onOpenChange(false);
    },
    onError: (e) => setError(e),
  });
  const errors = form.formState.errors;
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{digital ? t.titleDigital : t.title}</DialogTitle>
          <DialogDescription>
            {t.description(delivery.itemName, `${delivery.quantity} ${delivery.unit}`)}
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={form.handleSubmit((v) => {
            setError(null);
            mutation.mutate(v);
          })}
        >
          {digital ? (
            <div className="space-y-1">
              <div className="flex items-start gap-2">
                <Controller
                  control={form.control}
                  name="activation"
                  render={({ field }) => (
                    <Checkbox
                      id="activation-confirmed"
                      checked={field.value}
                      aria-invalid={errors.activation ? true : undefined}
                      onCheckedChange={(v) => field.onChange(v === true)}
                    />
                  )}
                />
                <Label htmlFor="activation-confirmed" className="leading-snug">
                  {t.activation}
                </Label>
              </div>
              <p className="text-xs text-muted-foreground">{t.activationHint}</p>
              {errors.activation ? (
                <p role="alert" className="text-xs font-medium text-destructive">
                  {errors.activation.message}
                </p>
              ) : null}
            </div>
          ) : null}
          <FormField label={t.comment} error={errors.comment}>
            <Textarea rows={2} maxLength={2000} {...form.register('comment')} />
          </FormField>
          <ActionError error={error} fallback={t.failed} organizationId={organizationId} />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={mutation.isPending}
            >
              {all.common.cancel}
            </Button>
            <Button type="submit" disabled={mutation.isPending} data-testid="confirm-submit">
              {mutation.isPending ? all.common.saving : t.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Аннулирование неподтверждённой передачи (причина обязательна). */
export function VoidDeliveryDialog({
  organizationId,
  delivery,
  onOpenChange,
}: {
  organizationId: string;
  delivery: FulfillmentDeliveryView;
  onOpenChange: (open: boolean) => void;
}) {
  const all = useMessages().frl;
  const t = all.void;
  const refresh = useRefreshFulfillment();
  const [error, setError] = useState<unknown>(null);
  const schema = useMemo(
    () => z.object({ reason: z.string().trim().min(1, t.reasonRequired).max(2000) }),
    [t.reasonRequired],
  );
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { reason: '' } });
  const mutation = useMutation({
    mutationFn: (v: Values) => franchiseLaunchApi.voidDelivery(delivery.id, v.reason),
    onSuccess: () => {
      toast.success(t.done);
      refresh();
      onOpenChange(false);
    },
    onError: (e) => setError(e),
  });
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>{t.description(delivery.itemName)}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={form.handleSubmit((v) => {
            setError(null);
            mutation.mutate(v);
          })}
        >
          <FormField label={t.reason} required error={form.formState.errors.reason}>
            <Textarea rows={3} maxLength={2000} {...form.register('reason')} />
          </FormField>
          <ActionError error={error} fallback={t.failed} organizationId={organizationId} />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={mutation.isPending}
            >
              {all.common.cancel}
            </Button>
            <Button
              type="submit"
              variant="destructive"
              disabled={mutation.isPending}
              data-testid="void-submit"
            >
              {mutation.isPending ? all.common.saving : t.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Изменение положенного количества по организации (± к положенному, с причиной). */
export function EntitlementChangeDialog({
  organizationId,
  items,
  onOpenChange,
}: {
  organizationId: string;
  items: FulfillmentItemRow[];
  onOpenChange: (open: boolean) => void;
}) {
  const all = useMessages().frl;
  const t = all.changes;
  const refresh = useRefreshFulfillment();
  const [error, setError] = useState<unknown>(null);
  const schema = useMemo(
    () =>
      z.object({
        itemId: z.string().min(1, t.reasonRequired),
        delta: z
          .string()
          .trim()
          .refine((v) => SIGNED_QUANTITY_RE.test(v), t.deltaInvalid)
          .refine((v) => !SIGNED_QUANTITY_RE.test(v) || /[1-9]/.test(v), t.deltaZero),
        reason: z.string().trim().min(1, t.reasonRequired).max(2000),
      }),
    [t],
  );
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { itemId: '', delta: '', reason: '' },
  });
  const mutation = useMutation({
    mutationFn: (v: Values) =>
      franchiseLaunchApi.addChange(organizationId, {
        itemId: v.itemId,
        delta: normalizeDecimal(v.delta),
        reason: v.reason,
      }),
    onSuccess: () => {
      toast.success(t.done);
      refresh();
      onOpenChange(false);
    },
    onError: (e) => setError(e),
  });
  const errors = form.formState.errors;
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>{t.description}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={form.handleSubmit((v) => {
            setError(null);
            mutation.mutate(v);
          })}
        >
          <FormField label={t.item} required error={errors.itemId}>
            <Controller
              control={form.control}
              name="itemId"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger aria-label={t.item} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {items.map((i) => (
                      <SelectItem key={i.id} value={i.id}>
                        {itemLabel(i)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
          <FormField label={t.delta} required error={errors.delta} description={t.deltaHint}>
            <Input inputMode="decimal" autoComplete="off" {...form.register('delta')} />
          </FormField>
          <FormField label={t.reason} required error={errors.reason}>
            <Textarea rows={2} maxLength={2000} {...form.register('reason')} />
          </FormField>
          <ActionError error={error} fallback={t.failed} organizationId={organizationId} />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={mutation.isPending}
            >
              {all.common.cancel}
            </Button>
            <Button type="submit" disabled={mutation.isPending} data-testid="change-submit">
              {mutation.isPending ? all.common.saving : t.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
