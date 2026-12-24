import { PERMISSIONS, type OpenTrialRef } from '@izumrud/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CalendarX2, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { childrenApi } from '@/shared/api/children-api';
import { toApiError, type ApiError } from '@/shared/api/errors';
import { trialsApi } from '@/shared/api/schedule-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';

const IIN_PATTERN = /^\d{12}$/;

function fill(template: string, values: Record<string, string | number>) {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ''));
}

/**
 * ИИН обязателен для нового абонемента (К2): если в карточке его нет, поле вводится прямо в форме
 * и сохраняется через PATCH /children/:id. Без права «Просмотр ИИН» показывается, кто может его
 * заполнить; оформление при этом заблокировано.
 */
export function IinGate({ childId }: { childId: string }) {
  const m = useMessages().mop.enroll;
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const [iin, setIin] = useState('');
  const [touched, setTouched] = useState(false);
  const [conflict, setConflict] = useState<ApiError | null>(null);
  const canIin = can(PERMISSIONS.CHILDREN_IIN_READ);
  const invalid = !IIN_PATTERN.test(iin);

  const save = useMutation({
    mutationFn: () => childrenApi.update(childId, { iin }),
    onSuccess: async () => {
      setConflict(null);
      toast.success(m.iinSaved);
      await queryClient.invalidateQueries({ queryKey: ['children', childId] });
      await queryClient.invalidateQueries({ queryKey: ['enrollment-quote'] });
    },
    onError: (error) => {
      const e = toApiError(error);
      setConflict(e.status === 409 ? e : null);
      if (e.status !== 409) toast.error(e.message);
    },
  });

  return (
    <section
      className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
      aria-label={m.iinTitle}
      data-testid="iin-gate"
    >
      <h3 className="flex items-center gap-2 font-semibold">
        <ShieldAlert className="size-4 shrink-0" aria-hidden />
        {m.iinTitle}
      </h3>
      {canIin ? (
        <form
          className="space-y-2"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            setTouched(true);
            if (!invalid) save.mutate();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="enroll-iin">{m.iinLabel}</Label>
            <Input
              id="enroll-iin"
              inputMode="numeric"
              autoComplete="off"
              maxLength={12}
              value={iin}
              aria-invalid={touched && invalid}
              aria-describedby="enroll-iin-hint"
              onChange={(e) => {
                setIin(e.target.value.replace(/\D/g, ''));
                setConflict(null);
              }}
              className="bg-white"
            />
            <p
              id="enroll-iin-hint"
              className={touched && invalid ? 'text-xs text-destructive' : 'text-xs'}
              role={touched && invalid ? 'alert' : undefined}
            >
              {touched && invalid ? m.iinInvalid : m.iinHint}
            </p>
          </div>
          {conflict ? (
            <div
              role="alert"
              className="space-y-1 text-destructive"
              data-testid="iin-gate-conflict"
            >
              <p className="font-medium">{conflict.message || m.iinConflict}</p>
              {conflict.conflicts?.map((c) => (
                <p key={c.id}>
                  <Link to={`/children/${c.id}`} className="underline">
                    {m.iinConflictOpen}: {c.label}
                  </Link>
                  {c.description ? ` (${c.description})` : ''}
                </p>
              ))}
            </div>
          ) : null}
          <Button type="submit" size="sm" disabled={save.isPending}>
            {m.iinSave}
          </Button>
        </form>
      ) : (
        <p data-testid="iin-gate-norights">{m.iinNoRights}</p>
      )}
    </section>
  );
}

/**
 * Открытые записи на пробное (К3): ничего не закрывается автоматически — пользователь сам
 * отменяет запись, если ребёнок покупает абонемент вместо пробного.
 */
export function OpenTrialsNotice({ childId, trials }: { childId: string; trials: OpenTrialRef[] }) {
  const m = useMessages().mop.enroll;
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const cancel = useMutation({
    mutationFn: (bookingId: string) => trialsApi.cancel(bookingId, m.cancelTrialReason),
    onSuccess: async () => {
      toast.success(m.trialCancelled);
      await queryClient.invalidateQueries({ queryKey: ['enrollment-quote'] });
      await queryClient.invalidateQueries({ queryKey: ['children', childId] });
      await queryClient.invalidateQueries({ queryKey: ['trials'] });
    },
    onError: (error) => toast.error(toApiError(error).message),
  });
  if (trials.length === 0) return null;
  const canManage = can(PERMISSIONS.TRIALS_MANAGE);
  return (
    <section
      className="space-y-2 rounded-xl border border-sky-300 bg-sky-50 p-4 text-sm text-sky-950"
      aria-label={m.openTrialsTitle}
      data-testid="open-trials"
    >
      <h3 className="flex items-center gap-2 font-semibold">
        <AlertTriangle className="size-4 shrink-0" aria-hidden />
        {m.openTrialsTitle}
      </h3>
      <p className="text-xs">{m.openTrialsHint}</p>
      <ul className="space-y-2">
        {trials.map((t) => (
          <li key={t.bookingId} className="flex flex-wrap items-center justify-between gap-2">
            <span>
              {fill(m.openTrialRow, {
                date: formatDateTime(t.startsAt),
                group: t.group?.name ?? '—',
                coach: t.coach.fullName,
              })}
            </span>
            {canManage ? (
              <Button
                size="sm"
                variant="outline"
                className="bg-white"
                disabled={cancel.isPending}
                onClick={() => cancel.mutate(t.bookingId)}
              >
                <CalendarX2 aria-hidden />
                {m.cancelTrial}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
