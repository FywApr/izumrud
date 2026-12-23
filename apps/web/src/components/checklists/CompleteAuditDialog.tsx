import type { AuditCorrectionInput } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { DateField } from '@/components/common/DateField';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { checklistsApi, type RunFindingView } from '@/shared/api/checklists-api';
import { actionErrorMessage } from '@/components/franchise/franchise-utils';
import { useMessages } from '@/shared/i18n';
import { todayInAlmaty } from '@/shared/lib/files';

/**
 * Завершение аудита с замечаниями: для каждого открытого замечания можно выбрать исполнителя и срок задачи
 * на исправление. Сервер проверяет, что исполнитель в области и срок не в прошлом.
 */
export function CompleteAuditDialog({
  organizationId,
  findings,
  onSubmit,
  onOpenChange,
}: {
  organizationId: string;
  findings: RunFindingView[];
  onSubmit: (corrections: AuditCorrectionInput[]) => Promise<unknown>;
  onOpenChange: (open: boolean) => void;
}) {
  const m = useMessages();
  const t = m.fg.corrections;
  const open = findings.filter((f) => f.status === 'OPEN');
  const [values, setValues] = useState<Record<string, { assignee: string; due: string }>>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const today = todayInAlmaty();
  const candidates = useQuery({
    queryKey: ['checklists', 'employee-candidates', organizationId, ''],
    queryFn: () => checklistsApi.employeeCandidates({ organizationId }),
    retry: false,
  });
  const dueInvalid = (v?: string) =>
    Boolean(v) && (!/^\d{4}-\d{2}-\d{2}$/.test(v ?? '') || (v ?? '') < today);
  const hasInvalid = useMemo(
    () => open.some((f) => dueInvalid(values[f.id]?.due)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [values, findings],
  );
  const assignedCount = open.filter((f) => Boolean(values[f.id]?.assignee)).length;
  const set = (id: string, patch: Partial<{ assignee: string; due: string }>) =>
    setValues((prev) => ({
      ...prev,
      [id]: { assignee: prev[id]?.assignee ?? '', due: prev[id]?.due ?? '', ...patch },
    }));
  const submit = async () => {
    setError(null);
    const corrections: AuditCorrectionInput[] = open.flatMap((f) => {
      const v = values[f.id];
      if (!v || (!v.assignee && !v.due)) return [];
      return [
        {
          findingId: f.id,
          ...(v.assignee ? { assigneeId: v.assignee } : {}),
          ...(v.due ? { dueOn: v.due } : {}),
        },
      ];
    });
    setPending(true);
    try {
      await onSubmit(corrections);
      onOpenChange(false);
    } catch (e) {
      setError(actionErrorMessage(e, m.cl.run.completeFailed));
    } finally {
      setPending(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !pending && onOpenChange(o)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{m.cl.run.confirmAuditTitle}</DialogTitle>
          <DialogDescription>{m.cl.run.confirmAuditText}</DialogDescription>
        </DialogHeader>
        <section className="space-y-3" aria-label={t.title}>
          <h3 className="text-sm font-semibold">{t.title}</h3>
          <p className="text-xs text-muted-foreground">{t.description}</p>
          <p className="text-xs text-muted-foreground">{t.optionalHint}</p>
          <p
            role="status"
            className="text-sm font-medium tabular-nums"
            data-testid="correction-counter"
          >
            {t.assignedCounter(assignedCount, open.length)}
          </p>
          {candidates.isError ? (
            <p role="alert" className="text-xs text-destructive">
              {t.candidatesError}
            </p>
          ) : null}
          <ol className="space-y-3">
            {open.map((f, i) => {
              const v = values[f.id];
              const bad = dueInvalid(v?.due);
              return (
                <li
                  key={f.id}
                  className="space-y-2 rounded-lg border p-3"
                  data-testid="correction-row"
                >
                  <p className="text-sm">
                    <span className="font-medium">
                      {t.finding} {i + 1}
                    </span>{' '}
                    · {f.severityLabel}: <span className="break-words">{f.description}</span>
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label htmlFor={`corr-a-${f.id}`}>{t.assignee}</Label>
                      <select
                        id={`corr-a-${f.id}`}
                        aria-label={t.assigneeFor(i + 1)}
                        className="h-10 w-full rounded-md border bg-card px-3 text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                        value={v?.assignee ?? ''}
                        onChange={(e) => set(f.id, { assignee: e.target.value })}
                      >
                        <option value="">{t.unassigned}</option>
                        {(candidates.data ?? []).map((c) => (
                          <option key={c.userId} value={c.userId}>
                            {c.name}
                            {c.position ? ` · ${c.position}` : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor={`corr-d-${f.id}`}>{t.due}</Label>
                      <DateField
                        id={`corr-d-${f.id}`}
                        value={v?.due ?? ''}
                        onChange={(d) => set(f.id, { due: d })}
                        invalidValue="raw"
                        min={today}
                        aria-label={t.dueFor(i + 1)}
                      />
                      {bad && (v?.due ?? '').length === 10 && (v?.due ?? '') < today ? (
                        <p role="alert" className="text-xs text-destructive">
                          {t.dueInPast}
                        </p>
                      ) : null}
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
        {error ? (
          <p
            role="alert"
            className="text-sm font-medium text-destructive"
            data-testid="complete-dialog-error"
          >
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => onOpenChange(false)}
          >
            {t.cancel}
          </Button>
          <Button
            type="button"
            disabled={pending || hasInvalid}
            onClick={() => void submit()}
            data-testid="complete-dialog-submit"
          >
            {t.complete}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
