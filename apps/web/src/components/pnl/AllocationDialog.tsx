import type { ExpenseAllocationMethod } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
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
import { Label } from '@/components/ui/label';
import { FieldSelect } from '@/components/schedule/FieldSelect';
import { pnlApi } from '@/shared/api/pnl-api';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import { actionErrorMessage } from './pnl-utils';

const NONE = '__none__';

function AllocationForm({
  organizationId,
  onClose,
}: {
  organizationId: string | undefined;
  onClose: () => void;
}) {
  const m = useMessages();
  const t = m.pnl.allocation;
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['pnl', 'allocation', organizationId],
    queryFn: () => pnlApi.allocation(organizationId),
  });
  const [method, setMethod] = useState<string | null>(null);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [ack, setAck] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (body: { method: ExpenseAllocationMethod | null; enabled: boolean }) =>
      pnlApi.saveAllocation({ ...(organizationId ? { organizationId } : {}), ...body }),
    onSuccess: () => {
      toast.success(t.saved);
      void qc.invalidateQueries({ queryKey: ['pnl'] });
      onClose();
    },
    onError: (e) => setError(actionErrorMessage(e, t.failed, m)),
  });

  if (q.isLoading) return <LoadingSkeleton variant="table" />;
  if (q.isError)
    return <ErrorState title={t.loadError} error={q.error} onRetry={() => void q.refetch()} />;
  const cur = q.data;
  if (!cur) return null;
  const curMethod = method ?? cur.method ?? NONE;
  const curEnabled = enabled ?? cur.enabled;
  const methodError = curEnabled && curMethod === NONE ? t.methodRequired : null;
  const ackError = curEnabled && !ack ? t.ackRequired : null;
  const valid = !methodError && !ackError;

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        setError(null);
        save.mutate({
          method: curMethod === NONE ? null : (curMethod as ExpenseAllocationMethod),
          enabled: curEnabled,
        });
      }}
    >
      <div
        role="note"
        className="flex gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
      >
        <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
        <p>{t.warning}</p>
      </div>
      <FieldSelect
        label={t.method}
        value={curMethod}
        onChange={(v) => setMethod(v)}
        options={[
          { value: NONE, label: t.none },
          { value: 'EQUAL', label: t.EQUAL },
          { value: 'BY_INCOME', label: t.BY_INCOME },
        ]}
      />
      <div className="flex items-center gap-2">
        <Checkbox
          id="alloc-enabled"
          checked={curEnabled}
          onCheckedChange={(v) => {
            setEnabled(v === true);
            if (v !== true) setAck(false);
          }}
        />
        <Label htmlFor="alloc-enabled">{t.enable}</Label>
      </div>
      {curEnabled ? (
        <div className="flex items-start gap-2">
          <Checkbox
            id="alloc-ack"
            checked={ack}
            onCheckedChange={(v) => setAck(v === true)}
            className="mt-0.5"
          />
          <Label htmlFor="alloc-ack" className="leading-snug">
            {t.ack}
          </Label>
        </div>
      ) : null}
      {curEnabled && (methodError || ackError) ? (
        <p role="alert" className="text-xs font-medium text-destructive">
          {methodError ?? ackError}
        </p>
      ) : null}
      {cur.updatedAt ? (
        <p className="text-xs text-muted-foreground">
          {t.updatedAt}: {formatDateTime(cur.updatedAt)}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={save.isPending}>
          {t.close}
        </Button>
        <Button type="submit" disabled={!valid || save.isPending}>
          {t.save}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** Настройка распределения общесетевых расходов (Q-FIN-OPIU-03): по умолчанию — не распределять. */
export function AllocationDialog({
  open,
  onOpenChange,
  organizationId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  organizationId: string | undefined;
}) {
  const t = useMessages().pnl.allocation;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>{t.description}</DialogDescription>
        </DialogHeader>
        {open ? (
          <AllocationForm organizationId={organizationId} onClose={() => onOpenChange(false)} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
