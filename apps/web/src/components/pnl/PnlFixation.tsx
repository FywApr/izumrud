import type { PnlReport } from '@izumrud/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Lock } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { formatMonthRu } from '@/components/common/month-utils';
import { pnlApi } from '@/shared/api/pnl-api';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import { actionErrorMessage, monthToApi, newKey } from './pnl-utils';

interface FixProps {
  month: string;
  organizationId: string | undefined;
  repeat: boolean;
  /** Номер версии, который получит новая фиксация. */
  nextVersion: number;
}

/** Кнопка «Зафиксировать месяц» с подтверждением; ключ повтора создаётся один на открытие диалога. */
export function FixMonthButton({ month, organizationId, repeat, nextVersion }: FixProps) {
  const m = useMessages();
  const t = m.pnl.fixation;
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [requestKey, setRequestKey] = useState(newKey);
  const [error, setError] = useState<string | null>(null);
  const fix = useMutation({
    mutationFn: () =>
      pnlApi.fix({
        ...(organizationId ? { organizationId } : {}),
        month: monthToApi(month),
        requestKey,
      }),
    onSuccess: () => {
      toast.success(t.done);
      setOpen(false);
      void qc.invalidateQueries({ queryKey: ['pnl'] });
    },
    onError: (e) => setError(actionErrorMessage(e, t.failed, m)),
  });

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (fix.isPending) return;
        if (next) {
          setRequestKey(newKey());
          setError(null);
        }
        setOpen(next);
      }}
    >
      <AlertDialogTrigger asChild>
        <Button type="button">
          <Lock aria-hidden />
          {m.pnl.actions.fix}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t.confirmTitle}</AlertDialogTitle>
          <AlertDialogDescription>
            {t.confirmText}
            {repeat ? ` ${t.confirmRepeat}` : ''}
            {` ${t.confirmImmutable(formatMonthRu(month), nextVersion)}`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={fix.isPending}>{t.cancel}</AlertDialogCancel>
          <Button type="button" disabled={fix.isPending} onClick={() => fix.mutate()}>
            {t.confirm}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Статус фиксации месяца и история версий (прежние версии не изменяются). */
export function FixationPanel({
  report,
  selectedVersion,
  onSelectVersion,
}: {
  report: PnlReport;
  selectedVersion: number | undefined;
  onSelectVersion: (v: number | undefined) => void;
}) {
  const t = useMessages().pnl.fixation;
  const f = report.fixation;
  return (
    <section aria-labelledby="pnl-fix-title" className="surface space-y-2 p-4 text-sm">
      <h2 id="pnl-fix-title" className="font-semibold">
        {t.title}
      </h2>
      <p>{f ? t.fixed(f.version, formatDateTime(f.fixedAt), f.fixedBy?.fullName ?? '') : t.none}</p>
      <p className="text-muted-foreground">
        {report.financeMonthClosed ? t.financeClosed : t.financeOpen}
      </p>
      {f && f.versions.length > 0 ? (
        <div>
          <h3 className="mb-1 font-medium">{t.versions}</h3>
          <ul className="flex flex-wrap gap-2">
            {[...f.versions]
              .sort((a, b) => b.version - a.version)
              .map((v) => {
                const current = v.version === f.version;
                return (
                  <li key={v.id}>
                    <Button
                      type="button"
                      size="sm"
                      variant={current ? 'default' : 'outline'}
                      aria-pressed={current}
                      onClick={() => onSelectVersion(v.version)}
                    >
                      {t.versionItem(v.version, formatDateTime(v.fixedAt))}
                    </Button>
                  </li>
                );
              })}
          </ul>
          {selectedVersion !== undefined ? (
            <Button
              type="button"
              variant="link"
              size="sm"
              className="px-0"
              onClick={() => onSelectVersion(undefined)}
            >
              {t.current}
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
