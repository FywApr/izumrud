import type { VoucherSurchargeOptionView } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Ticket } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { ErrorState } from '@/components/common/ErrorState';
import { StatusBadge } from '@/components/common/StatusBadge';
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
import { tariffsApi } from '@/shared/api/enrollments-api';
import { toApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { formatMoney } from '@/shared/lib/format';

const MONEY = /^\d{1,12}(\.\d{1,2})?$/;

function RenameDialog({
  option,
  onClose,
}: {
  option: VoucherSurchargeOptionView;
  onClose: () => void;
}) {
  const m = useMessages().en;
  const queryClient = useQueryClient();
  const [name, setName] = useState(option.name);
  const mutation = useMutation({
    mutationFn: () => tariffsApi.updateSurchargeOption(option.id, { name: name.trim() }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['surcharge-options'] });
      void queryClient.invalidateQueries({ queryKey: ['enrollment-options'] });
      toast.success(m.cf.surchargeSaved);
      onClose();
    },
    onError: (error) => toast.error(toApiError(error).message),
  });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{m.cf.surchargeRename}</DialogTitle>
          <DialogDescription>
            {formatMoney(option.amount)} · {m.cf.surchargeDictHint}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="surcharge-rename">{m.cf.surchargeName}</Label>
          <Input
            id="surcharge-rename"
            maxLength={120}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {m.common.cancel}
          </Button>
          <Button
            disabled={!name.trim() || name.trim() === option.name || mutation.isPending}
            onClick={() => mutation.mutate()}
          >
            {m.cf.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Справочник сумм доплаты «Ваучер с доплатой» (Замечания 30.11.2026, 1.6): при оформлении
 * абонемента сумма выбирается только отсюда. Суммы не редактируются и не удаляются: переименование
 * и архив; повтор активной суммы сервер отклоняет (409).
 */
export function SurchargeOptionsSection({ canManage }: { canManage: boolean }) {
  const m = useMessages().en;
  const queryClient = useQueryClient();
  const [archived, setArchived] = useState(false);
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [renaming, setRenaming] = useState<VoucherSurchargeOptionView | null>(null);
  const options = useQuery({
    queryKey: ['surcharge-options', archived],
    queryFn: () => tariffsApi.surchargeOptions(archived),
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['surcharge-options'] });
    void queryClient.invalidateQueries({ queryKey: ['enrollment-options'] });
  };
  const onError = (error: unknown) => toast.error(toApiError(error).message);
  const create = useMutation({
    mutationFn: () => tariffsApi.createSurchargeOption({ name: name.trim(), amount }),
    onSuccess: () => {
      refresh();
      setName('');
      setAmount('');
      toast.success(m.cf.surchargeSaved);
    },
    onError,
  });
  const toggle = useMutation({
    mutationFn: (o: VoucherSurchargeOptionView) =>
      tariffsApi.updateSurchargeOption(o.id, {
        status: o.status === 'ACTIVE' ? 'ARCHIVED' : 'ACTIVE',
      }),
    onSuccess: () => {
      refresh();
      toast.success(m.cf.surchargeSaved);
    },
    onError,
  });
  const amountInvalid = amount !== '' && !MONEY.test(amount);
  const canCreate = name.trim() !== '' && MONEY.test(amount) && Number(amount) > 0;
  return (
    <section className="surface space-y-3 p-5" aria-label={m.cf.surchargeDict}>
      <div className="flex items-start gap-4">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-accent text-primary">
          <Ticket className="size-6" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold">{m.cf.surchargeDict}</h2>
          <p className="text-sm text-muted-foreground">{m.cf.surchargeDictHint}</p>
        </div>
        <label className="flex shrink-0 items-center gap-2 text-sm text-muted-foreground">
          <Checkbox checked={archived} onCheckedChange={(v) => setArchived(v === true)} />
          {m.cf.surchargeShowArchived}
        </label>
      </div>
      {options.isLoading ? (
        <p className="text-sm text-muted-foreground">{m.common.loading}</p>
      ) : options.isError ? (
        <ErrorState
          title={m.cf.surchargeLoadError}
          onRetry={() => void options.refetch()}
          requestId={toApiError(options.error).requestId}
        />
      ) : (options.data ?? []).length === 0 ? (
        <p className="text-sm text-muted-foreground">{m.cf.surchargeEmptyList}</p>
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" data-testid="surcharge-options">
          {(options.data ?? []).map((o) => (
            <li
              key={o.id}
              className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-border/70 px-3 py-2"
            >
              <span className="min-w-0 text-sm">
                <span className="block font-medium break-words">{o.name}</span>
                <span className="block text-xs text-muted-foreground tabular-nums">
                  {formatMoney(o.amount)}
                </span>
              </span>
              <span className="flex items-center gap-1">
                {o.status === 'ARCHIVED' ? <StatusBadge label={m.common.archived} /> : null}
                {canManage ? (
                  <>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-8 px-2"
                      aria-label={`${m.cf.surchargeRename}: ${o.name}`}
                      onClick={() => setRenaming(o)}
                    >
                      {m.cf.surchargeRename}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-8 px-2"
                      disabled={toggle.isPending}
                      aria-label={`${o.status === 'ACTIVE' ? m.cf.surchargeArchive : m.cf.surchargeRestore}: ${o.name}`}
                      onClick={() => toggle.mutate(o)}
                    >
                      {o.status === 'ACTIVE' ? m.cf.surchargeArchive : m.cf.surchargeRestore}
                    </Button>
                  </>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      )}
      {canManage ? (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (canCreate && !create.isPending) create.mutate();
          }}
        >
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="surcharge-name">{m.cf.surchargeName}</Label>
            <Input
              id="surcharge-name"
              className="w-56 max-w-full"
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="surcharge-amount">{m.cf.surchargeAmount}</Label>
            <Input
              id="surcharge-amount"
              className="w-36"
              inputMode="decimal"
              aria-invalid={amountInvalid}
              aria-describedby={amountInvalid ? 'surcharge-amount-error' : undefined}
              value={amount}
              onChange={(e) => setAmount(e.target.value.replace(',', '.'))}
            />
          </div>
          <Button type="submit" variant="outline" disabled={!canCreate || create.isPending}>
            <Plus aria-hidden />
            {m.cf.surchargeAdd}
          </Button>
          {amountInvalid ? (
            <p id="surcharge-amount-error" className="w-full text-xs text-destructive">
              {m.cf.surchargeAmountInvalid}
            </p>
          ) : null}
        </form>
      ) : null}
      {renaming ? <RenameDialog option={renaming} onClose={() => setRenaming(null)} /> : null}
    </section>
  );
}
