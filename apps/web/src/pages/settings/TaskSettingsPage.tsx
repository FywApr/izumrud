import { PERMISSIONS } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { useOrgScope } from '@/components/care/use-org-scope';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { taskSettingsApi, tasksApi, type TaskSettingsView } from '@/shared/api/care-api';
import { catalogApi } from '@/shared/api/enrollments-api';
import { toApiError, type ApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';

const NONE = '__none__';

/** Кандидаты в сотрудники учёта: обработчики запросов по филиалам организации. */
function useAccountants(branchIds: string[]) {
  return useQuery({
    queryKey: ['accountants', branchIds],
    enabled: branchIds.length > 0,
    queryFn: async () => {
      const lists = await Promise.all(
        branchIds.map((b) => tasksApi.assignees(b, 'ACCOUNTING_REQUEST')),
      );
      const map = new Map<string, string>();
      for (const l of lists) for (const u of l) map.set(u.id, u.fullName);
      return [...map].map(([id, fullName]) => ({ id, fullName }));
    },
  });
}

function SettingsForm({
  organizationId,
  settings,
  accountants,
}: {
  organizationId: string;
  settings: TaskSettingsView;
  accountants: { id: string; fullName: string }[];
}) {
  const m = useMessages().care.taskSettings;
  const queryClient = useQueryClient();
  const [voucher, setVoucher] = useState(settings.voucherAccountantUserId ?? NONE);
  const [offset, setOffset] = useState(String(settings.trialOffsetWindowDays ?? 1));
  const [cold, setCold] = useState(String(settings.trialColdAfterDays ?? 10));
  const offsetOk = /^\d+$/.test(offset) && Number(offset) >= 0 && Number(offset) <= 60;
  const coldOk = /^\d+$/.test(cold) && Number(cold) >= 1 && Number(cold) <= 365;
  const mutation = useMutation({
    mutationFn: () =>
      taskSettingsApi.update(organizationId, {
        ...settings,
        voucherAccountantUserId: voucher === NONE ? null : voucher,
        trialOffsetWindowDays: Number(offset),
        trialColdAfterDays: Number(cold),
      }),
    onSuccess: (updated) => {
      toast.success(m.voucherSaved);
      queryClient.setQueryData(['task-settings', organizationId], updated);
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  const knownVoucher = accountants.some((a) => a.id === voucher);
  return (
    <form
      className="surface space-y-4 p-4 sm:p-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (offsetOk && coldOk) mutation.mutate();
      }}
    >
      <div className="max-w-md space-y-1.5">
        <Label>{m.voucher}</Label>
        <Select value={voucher} onValueChange={setVoucher}>
          <SelectTrigger className="w-full" aria-label={m.voucher}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>{m.notSelected}</SelectItem>
            {!knownVoucher && voucher !== NONE ? (
              <SelectItem value={voucher}>{voucher}</SelectItem>
            ) : null}
            {accountants.map((a) => (
              <SelectItem key={a.id} value={a.id}>
                {a.fullName}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">{m.voucherHint}</p>
      </div>
      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-semibold">{m.trialSettings}</legend>
        <div className="space-y-1.5">
          <Label htmlFor="ts-offset">{m.trialOffsetWindowDays}</Label>
          <Input
            id="ts-offset"
            type="number"
            min={0}
            max={60}
            inputMode="numeric"
            value={offset}
            aria-invalid={!offsetOk}
            aria-describedby="ts-offset-hint"
            onChange={(e) => setOffset(e.target.value)}
          />
          <p
            id="ts-offset-hint"
            role={offsetOk ? undefined : 'alert'}
            className={offsetOk ? 'text-xs text-muted-foreground' : 'text-xs text-destructive'}
          >
            {m.rangeInt(0, 60)}
          </p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="ts-cold">{m.trialColdAfterDays}</Label>
          <Input
            id="ts-cold"
            type="number"
            min={1}
            max={365}
            inputMode="numeric"
            value={cold}
            aria-invalid={!coldOk}
            aria-describedby="ts-cold-hint"
            onChange={(e) => setCold(e.target.value)}
          />
          <p
            id="ts-cold-hint"
            role={coldOk ? undefined : 'alert'}
            className={coldOk ? 'text-xs text-muted-foreground' : 'text-xs text-destructive'}
          >
            {m.rangeInt(1, 365)}
          </p>
        </div>
        <p className="text-xs text-amber-800 sm:col-span-2" role="note" data-testid="trial-q07">
          {m.trialQ07}
        </p>
      </fieldset>
      <Button type="submit" disabled={!offsetOk || !coldOk || mutation.isPending}>
        {m.saveVoucher}
      </Button>
    </form>
  );
}

function AssignmentsSection({
  organizationId,
  accountants,
}: {
  organizationId: string;
  accountants: { id: string; fullName: string }[];
}) {
  const m = useMessages().care.taskSettings;
  const queryClient = useQueryClient();
  const [history, setHistory] = useState(false);
  const [coachId, setCoachId] = useState('');
  const [userId, setUserId] = useState('');
  const coaches = useQuery({
    queryKey: ['coaches', 'org', organizationId],
    queryFn: async () =>
      (await catalogApi.coaches()).filter((c) => c.organizationId === organizationId),
  });
  const list = useQuery({
    queryKey: ['accounting-assignments', organizationId, history],
    queryFn: () => taskSettingsApi.assignments(organizationId, history),
  });
  const refresh = () =>
    void queryClient.invalidateQueries({ queryKey: ['accounting-assignments', organizationId] });
  const assign = useMutation({
    mutationFn: () => taskSettingsApi.assign(organizationId, { coachId, userId }),
    onSuccess: () => {
      toast.success(m.assignedOk);
      setCoachId('');
      setUserId('');
      refresh();
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  const close = useMutation({
    mutationFn: (id: string) => taskSettingsApi.close(organizationId, id),
    onSuccess: () => {
      toast.success(m.closedOk);
      refresh();
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  return (
    <section aria-labelledby="ts-assignments" className="surface min-w-0 space-y-4 p-4 sm:p-5">
      <h2 id="ts-assignments" className="text-lg font-semibold">
        {m.assignments}
      </h2>
      <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <div className="min-w-0 space-y-1.5">
          <Label>{m.coach}</Label>
          <Select value={coachId} onValueChange={setCoachId}>
            <SelectTrigger className="w-full" aria-label={m.coach}>
              <SelectValue placeholder="—" />
            </SelectTrigger>
            <SelectContent>
              {(coaches.data ?? []).map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.fullName}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="min-w-0 space-y-1.5">
          <Label>{m.accountant}</Label>
          <Select value={userId} onValueChange={setUserId}>
            <SelectTrigger className="w-full" aria-label={m.accountant}>
              <SelectValue placeholder="—" />
            </SelectTrigger>
            <SelectContent>
              {accountants.map((a) => (
                <SelectItem key={a.id} value={a.id}>
                  {a.fullName}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Button disabled={!coachId || !userId || assign.isPending} onClick={() => assign.mutate()}>
          {m.assign}
        </Button>
      </div>
      {accountants.length === 0 ? (
        <p className="text-sm text-muted-foreground">{m.noCandidates}</p>
      ) : null}
      <div className="flex items-center gap-2">
        <Checkbox
          id="ts-history"
          checked={history}
          onCheckedChange={(v) => setHistory(v === true)}
        />
        <Label htmlFor="ts-history" className="font-normal">
          {m.showHistory}
        </Label>
      </div>
      {list.isLoading ? <LoadingSkeleton variant="card" /> : null}
      {list.isError ? <ErrorState title={m.loadError} onRetry={() => void list.refetch()} /> : null}
      {list.data && list.data.length === 0 ? <EmptyState title={m.empty} /> : null}
      {list.data && list.data.length > 0 ? (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-sm" data-testid="assignments-table">
            <caption className="sr-only">{m.assignments}</caption>
            <thead className="bg-muted/50 text-left text-xs">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  {m.coach}
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  {m.accountant}
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  {m.validFrom}
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  {m.validTo}
                </th>
                <th scope="col" className="px-3 py-2">
                  <span className="sr-only">{m.close}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {list.data.map((a) => (
                <tr key={a.id} className="border-t">
                  <td className="px-3 py-2">{a.coach.fullName}</td>
                  <td className="px-3 py-2">{a.user.fullName}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{formatDateTime(a.validFrom)}</td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {a.validTo ? formatDateTime(a.validTo) : m.current}
                  </td>
                  <td className="px-3 py-2 text-right">
                    {!a.validTo ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={close.isPending}
                        aria-label={`${m.close}: ${a.coach.fullName}`}
                        onClick={() => {
                          if (window.confirm(m.confirmClose)) close.mutate(a.id);
                        }}
                      >
                        {m.close}
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}

/** Настройки запросов в отдел учёта: ваучерный ответственный, закрепления «учёт ↔ тренеры» (tasks.configure). */
export function TaskSettingsPage() {
  const m = useMessages().care.taskSettings;
  const scope = useOrgScope(PERMISSIONS.TASKS_CONFIGURE);
  const accountants = useAccountants(scope.organization?.branchIds ?? []);
  const settings = useQuery<TaskSettingsView, ApiError>({
    queryKey: ['task-settings', scope.organizationId],
    queryFn: () => taskSettingsApi.get(scope.organizationId),
    enabled: Boolean(scope.organizationId),
  });
  return (
    <div className="space-y-5">
      <PageHeader title={m.title} description={m.subtitle} />
      {scope.branches.isLoading ? <LoadingSkeleton variant="card" /> : null}
      {scope.branches.isError ? <ErrorState onRetry={() => void scope.branches.refetch()} /> : null}
      {scope.branches.data && scope.organizations.length === 0 ? (
        <EmptyState title={m.noOrganizations} />
      ) : null}
      {scope.organizations.length > 1 ? (
        <div className="max-w-sm space-y-1.5">
          <Label>{m.organization}</Label>
          <Select value={scope.organizationId} onValueChange={scope.setOrganizationId}>
            <SelectTrigger className="w-full" aria-label={m.organization}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {scope.organizations.map((o) => (
                <SelectItem key={o.id} value={o.id}>
                  {o.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
      {settings.isLoading ? <LoadingSkeleton variant="card" /> : null}
      {settings.isError ? (
        <ErrorState
          title={m.loadError}
          requestId={settings.error.requestId}
          onRetry={() => void settings.refetch()}
        />
      ) : null}
      {settings.data ? (
        <SettingsForm
          key={`${scope.organizationId}:${settings.dataUpdatedAt}`}
          organizationId={scope.organizationId}
          settings={settings.data}
          accountants={accountants.data ?? []}
        />
      ) : null}
      {scope.organizationId ? (
        <AssignmentsSection
          organizationId={scope.organizationId}
          accountants={accountants.data ?? []}
        />
      ) : null}
    </div>
  );
}
