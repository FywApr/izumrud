import type { FranchisePackageVersionView, PackageReassignResultView } from '@izumrud/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { StatusBadge, type StatusTone } from '@/components/common/StatusBadge';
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
import { franchiseApi } from '@/shared/api/franchise-api';
import { useMessages } from '@/shared/i18n';
import { franchiseKeys } from './franchise-queries';
import { actionErrorMessage } from './franchise-utils';

const TONE: Record<string, StatusTone> = {
  REASSIGNED: 'success',
  SKIPPED: 'neutral',
  FAILED: 'danger',
};

function VersionSelect({
  id,
  label,
  value,
  versions,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  versions: FranchisePackageVersionView[];
  onChange: (v: string) => void;
}) {
  const t = useMessages().fg.reassign;
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-10 w-full rounded-md border bg-card px-3 text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <option value="">{t.chooseVersion}</option>
        {versions.map((v) => (
          <option key={v.id} value={v.id}>
            {t.versionLabel(v.version)}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Массовый перевод организаций с версии пакета на другую версию того же пакета (явная операция с подтверждением). */
export function ReassignVersionsDialog({
  packageId,
  versions,
  onOpenChange,
}: {
  packageId: string;
  versions: FranchisePackageVersionView[];
  onOpenChange: (open: boolean) => void;
}) {
  const t = useMessages().fg.reassign;
  const qc = useQueryClient();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [reason, setReason] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PackageReassignResultView | null>(null);
  const run = useMutation({
    mutationFn: () =>
      franchiseApi.reassignVersions(packageId, {
        fromVersionId: from,
        toVersionId: to,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      }),
    onSuccess: (res) => {
      setResult(res);
      toast.success(t.totals(res.totals.reassigned, res.totals.skipped, res.totals.failed));
      void qc.invalidateQueries({ queryKey: franchiseKeys.organizations });
    },
    onError: (e) => setError(actionErrorMessage(e, t.failed)),
  });
  const same = Boolean(from) && from === to;
  const invalid = !from || !to || same || !confirm;
  return (
    <Dialog open onOpenChange={(o) => !run.isPending && onOpenChange(o)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>{t.description}</DialogDescription>
        </DialogHeader>
        {versions.length < 2 ? (
          <p className="text-sm text-muted-foreground">{t.needTwoVersions}</p>
        ) : result ? (
          <div className="space-y-3" data-testid="reassign-result">
            <h3 className="text-sm font-semibold">
              {t.resultTitle(result.fromVersion, result.toVersion)}
            </h3>
            <p className="text-sm">
              {t.totals(result.totals.reassigned, result.totals.skipped, result.totals.failed)}
            </p>
            <ul className="divide-y rounded-lg border text-sm">
              {result.rows.map((r) => (
                <li
                  key={r.organizationId}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                >
                  <span className="font-medium">{r.organizationName ?? r.organizationId}</span>
                  <span className="flex items-center gap-2">
                    <StatusBadge
                      label={t.outcomes[r.outcome] ?? r.outcome}
                      tone={TONE[r.outcome] ?? 'neutral'}
                    />
                    {r.message ? (
                      <span className="text-xs text-muted-foreground">{r.message}</span>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <form
            noValidate
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              setSubmitted(true);
              setError(null);
              if (!invalid) run.mutate();
            }}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <VersionSelect
                id="reassign-from"
                label={t.from}
                value={from}
                versions={versions}
                onChange={setFrom}
              />
              <VersionSelect
                id="reassign-to"
                label={t.to}
                value={to}
                versions={versions}
                onChange={setTo}
              />
            </div>
            {same ? (
              <p role="alert" className="text-xs font-medium text-destructive">
                {t.sameVersion}
              </p>
            ) : null}
            <div className="space-y-1.5">
              <Label htmlFor="reassign-reason">{t.reason}</Label>
              <Input
                id="reassign-reason"
                value={reason}
                maxLength={500}
                placeholder={t.reasonPlaceholder}
                onChange={(e) => setReason(e.target.value)}
              />
            </div>
            <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3">
              <Checkbox
                id="reassign-confirm"
                checked={confirm}
                onCheckedChange={(v) => setConfirm(v === true)}
                className="mt-0.5"
              />
              <Label htmlFor="reassign-confirm" className="text-sm leading-snug text-amber-900">
                {t.confirm}
              </Label>
            </div>
            {submitted && !confirm ? (
              <p role="alert" className="text-xs font-medium text-destructive">
                {t.confirmRequired}
              </p>
            ) : null}
            {error ? (
              <p
                role="alert"
                className="text-sm font-medium text-destructive"
                data-testid="reassign-error"
              >
                {error}
              </p>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={run.isPending}
              >
                {t.close}
              </Button>
              <Button type="submit" disabled={run.isPending} data-testid="reassign-submit">
                {run.isPending ? t.running : t.run}
              </Button>
            </DialogFooter>
          </form>
        )}
        {result ? (
          <DialogFooter>
            <Button type="button" onClick={() => onOpenChange(false)}>
              {t.close}
            </Button>
          </DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
