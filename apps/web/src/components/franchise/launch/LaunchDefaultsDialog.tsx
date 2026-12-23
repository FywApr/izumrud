import type { LaunchSettingsView, LaunchStageCode } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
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
import { franchiseLaunchApi } from '@/shared/api/franchise-launch-api';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import { actionErrorMessage } from '../franchise-utils';

const KEY = ['franchise', 'launch', 'settings'] as const;

function Editor({
  settings,
  onOpenChange,
}: {
  settings: LaunchSettingsView;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useMessages().fg.launchSettings;
  const common = useMessages().common;
  const qc = useQueryClient();
  const initial = useMemo(
    () => Object.fromEntries(settings.stages.map((s) => [s.code, s.mandatory])),
    [settings],
  ) as Record<LaunchStageCode, boolean>;
  const [draft, setDraft] = useState<Record<LaunchStageCode, boolean>>(initial);
  const [error, setError] = useState<string | null>(null);
  const dirty = settings.stages.some((s) => draft[s.code] !== s.mandatory);
  const save = useMutation({
    mutationFn: () =>
      franchiseLaunchApi.updateLaunchSettings({
        stages: settings.stages
          .filter((s) => s.code !== 'LAUNCH')
          .map((s) => ({ code: s.code, mandatory: draft[s.code] })),
      }),
    onSuccess: async (saved) => {
      toast.success(t.saved);
      qc.setQueryData(KEY, saved);
      onOpenChange(false);
    },
    onError: (e) => setError(actionErrorMessage(e, t.loadError)),
  });
  return (
    <>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm" data-testid="launch-defaults-table">
          <caption className="sr-only">{t.title}</caption>
          <thead className="bg-muted/50 text-left text-xs">
            <tr>
              <th scope="col" className="px-3 py-2">
                {t.stage}
              </th>
              <th scope="col" className="px-3 py-2">
                {t.mandatory}
              </th>
              <th scope="col" className="hidden px-3 py-2 sm:table-cell">
                {t.source}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {settings.stages.map((s) => {
              const locked = s.code === 'LAUNCH';
              return (
                <tr key={s.code}>
                  <th scope="row" className="px-3 py-2 text-left font-medium">
                    {s.label}
                    {t.stageDescriptions[s.code] ? (
                      <span
                        id={`launch-stage-desc-${s.code}`}
                        className="mt-0.5 block text-xs font-normal text-muted-foreground"
                      >
                        {t.stageDescriptions[s.code]}
                      </span>
                    ) : null}
                  </th>
                  <td className="px-3 py-2">
                    <Checkbox
                      checked={locked ? true : draft[s.code]}
                      disabled={locked || save.isPending}
                      aria-label={t.mandatoryLabel(s.label)}
                      aria-describedby={locked ? 'launch-locked-note' : undefined}
                      onCheckedChange={(v) => setDraft((p) => ({ ...p, [s.code]: v === true }))}
                    />
                  </td>
                  <td className="hidden px-3 py-2 text-xs text-muted-foreground sm:table-cell">
                    {s.explicit ? t.explicitYes : t.explicitNo}
                    {s.updatedAt
                      ? ` · ${formatDateTime(s.updatedAt)}${s.updatedByName ? `, ${s.updatedByName}` : ''}`
                      : ''}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p id="launch-locked-note" className="text-xs text-muted-foreground">
        {t.launchLocked}
      </p>
      <p className="text-xs text-muted-foreground" data-testid="launch-overrides-note">
        {t.overridesNote}
      </p>
      {error ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
          {common.cancel}
        </Button>
        <Button
          type="button"
          disabled={!dirty || save.isPending}
          onClick={() => {
            setError(null);
            save.mutate();
          }}
          data-testid="launch-defaults-save"
        >
          {t.save}
        </Button>
      </DialogFooter>
    </>
  );
}

/** Сетевые настройки обязательности этапов пути запуска по умолчанию (ТЗ 2.5.17). */
export function LaunchDefaultsDialog({ onOpenChange }: { onOpenChange: (o: boolean) => void }) {
  const t = useMessages().fg.launchSettings;
  const query = useQuery({ queryKey: KEY, queryFn: franchiseLaunchApi.launchSettings });
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>{t.description}</DialogDescription>
        </DialogHeader>
        {query.isLoading ? <LoadingSkeleton variant="table" /> : null}
        {query.isError ? (
          <ErrorState
            error={query.error}
            title={t.loadError}
            onRetry={() => void query.refetch()}
          />
        ) : null}
        {query.data ? (
          <Editor key={query.dataUpdatedAt} settings={query.data} onOpenChange={onOpenChange} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
