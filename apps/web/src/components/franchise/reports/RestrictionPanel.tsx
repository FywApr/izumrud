import { ControlledDateField } from '@/components/common/ControlledDateMonth';
import { PERMISSIONS, type FranchiseRestrictionView } from '@izumrud/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Ban, CheckCircle2, ShieldAlert } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { z } from 'zod';
import { FormField } from '@/components/common/FormField';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { franchiseReportsApi } from '@/shared/api/franchise-reports-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatDateTime } from '@/shared/lib/format';
import { todayInAlmaty } from '@/shared/lib/files';
import { actionErrorMessage } from '../franchise-utils';
import { useRestriction } from './use-restriction';
import { almatyEndOfDayIso, reportKeys } from './report-utils';

function useRefreshRestriction(organizationId: string) {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: reportKeys.restriction(organizationId) });
    void qc.invalidateQueries({ queryKey: reportKeys.all });
  };
}

/** Причины, что заблокировано и что остаётся доступным (ТЗ 2.5.18). Ссылки ведут на отчёты-причины. */
export function RestrictionDetails({
  state,
  linkBase,
}: {
  state: FranchiseRestrictionView;
  /** Путь вкладки отчётности организации; по умолчанию — карточка франчайзи. */
  linkBase?: string;
}) {
  const t = useMessages().frr.restriction;
  const base = linkBase ?? `/franchise/${state.organizationId}?tab=reports`;
  return (
    <div className="grid gap-4 text-sm sm:grid-cols-3">
      <div>
        <h4 className="font-semibold">{t.reasons}</h4>
        <ul className="mt-1 list-disc space-y-1 pl-5">
          {state.overdueReports.map((r) => (
            <li key={r.id}>
              <Link to={`${base}&report=${r.id}`} className="underline hover:text-primary">
                {t.reportLink(r.typeName, formatDate(r.periodStart), formatDate(r.dueAt))}
              </Link>
            </li>
          ))}
        </ul>
      </div>
      <div>
        <h4 className="font-semibold">{t.blockedTitle}</h4>
        <ul className="mt-1 list-disc space-y-1 pl-5">
          {state.blocked.map((b) => (
            <li key={b}>{t.blocked[b]}</li>
          ))}
        </ul>
      </div>
      <div>
        <h4 className="font-semibold">{t.allowedTitle}</h4>
        <ul className="mt-1 list-disc space-y-1 pl-5">
          {t.allowed.map((a) => (
            <li key={a}>{a}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** Баннер ограниченного режима для карточки франчайзи и форм (например, создание филиала). Не показывается, если режим не действует. */
export function RestrictionBanner({
  organizationId,
  compact,
}: {
  organizationId: string | undefined;
  compact?: boolean;
}) {
  const { can } = useAuth();
  const t = useMessages().frr.restriction;
  const q = useRestriction(organizationId, can(PERMISSIONS.FRANCHISE_REPORTS_READ));
  const s = q.data;
  if (!s || !s.restricted) return null;
  return (
    <div
      role="alert"
      className="space-y-3 rounded-xl border border-red-300 bg-red-50 p-4 text-red-900"
      data-testid="restriction-banner"
    >
      <p className="flex items-center gap-2 font-semibold">
        <ShieldAlert className="size-5 shrink-0" aria-hidden />
        {t.bannerTitle}
      </p>
      <p className="text-sm">{t.bannerLead}</p>
      {compact ? (
        <ul className="list-disc pl-5 text-sm">
          {s.blocked.map((b) => (
            <li key={b}>{t.blocked[b]}</li>
          ))}
        </ul>
      ) : (
        <RestrictionDetails state={s} />
      )}
      <p className="text-sm">{t.submitHint}</p>
    </div>
  );
}

function GrantDialog({
  organizationId,
  onOpenChange,
}: {
  organizationId: string;
  onOpenChange: (o: boolean) => void;
}) {
  const all = useMessages();
  const t = all.frr.restriction;
  const refresh = useRefreshRestriction(organizationId);
  const [error, setError] = useState<string | null>(null);
  const today = todayInAlmaty();
  const schema = useMemo(
    () =>
      z.object({
        reason: z.string().trim().min(1, t.reasonRequired).max(2000),
        validUntil: z
          .string()
          .min(1, t.validUntilRequired)
          .regex(/^\d{4}-\d{2}-\d{2}$/, t.validUntilRequired)
          .refine((v) => v >= today, t.validUntilPast),
      }),
    [t, today],
  );
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { reason: '', validUntil: '' },
  });
  const mutation = useMutation({
    mutationFn: (v: Values) =>
      franchiseReportsApi.grantOverride(organizationId, {
        reason: v.reason,
        validUntil: almatyEndOfDayIso(v.validUntil),
      }),
    onSuccess: () => {
      toast.success(t.granted);
      refresh();
      onOpenChange(false);
    },
    onError: (e) => setError(actionErrorMessage(e, all.frr.detail.actionFailed)),
  });
  const errors = form.formState.errors;
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.grantTitle}</DialogTitle>
          <DialogDescription>{t.grantDescription}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={form.handleSubmit((v) => {
            setError(null);
            mutation.mutate(v);
          })}
        >
          <FormField label={t.reason} required error={errors.reason}>
            <Textarea rows={3} maxLength={2000} {...form.register('reason')} />
          </FormField>
          <FormField label={t.validUntil} required error={errors.validUntil}>
            <ControlledDateField control={form.control} name="validUntil" min={today} />
          </FormField>
          {error ? (
            <p role="alert" className="text-sm font-medium text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={mutation.isPending}
            >
              {all.fr.common.close}
            </Button>
            <Button
              type="submit"
              disabled={mutation.isPending}
              data-testid="restriction-grant-confirm"
            >
              {t.grantConfirm}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RevokeDialog({
  organizationId,
  overrideId,
  onOpenChange,
}: {
  organizationId: string;
  overrideId: string;
  onOpenChange: (o: boolean) => void;
}) {
  const all = useMessages();
  const t = all.frr.restriction;
  const refresh = useRefreshRestriction(organizationId);
  const [error, setError] = useState<string | null>(null);
  const schema = useMemo(
    () => z.object({ reason: z.string().trim().min(1, t.reasonRequired).max(2000) }),
    [t],
  );
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { reason: '' } });
  const mutation = useMutation({
    mutationFn: (v: Values) =>
      franchiseReportsApi.revokeOverride(organizationId, overrideId, v.reason),
    onSuccess: () => {
      toast.success(t.revoked);
      refresh();
      onOpenChange(false);
    },
    onError: (e) => setError(actionErrorMessage(e, all.frr.detail.actionFailed)),
  });
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.revokeTitle}</DialogTitle>
          <DialogDescription>{t.revokeDescription}</DialogDescription>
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
          {error ? (
            <p role="alert" className="text-sm font-medium text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={mutation.isPending}
            >
              {all.fr.common.close}
            </Button>
            <Button
              type="submit"
              variant="destructive"
              disabled={mutation.isPending}
              data-testid="restriction-revoke-confirm"
            >
              {t.revokeConfirm}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Состояние ограниченного режима в разделе «Отчётность» карточки: причины, ручное снятие/отзыв, журнал. */
export function RestrictionPanel({ organizationId }: { organizationId: string }) {
  const all = useMessages();
  const t = all.frr.restriction;
  const { can, canNetwork } = useAuth();
  const q = useRestriction(organizationId);
  const [grantOpen, setGrantOpen] = useState(false);
  const [revokeOpen, setRevokeOpen] = useState(false);
  const canManage =
    can(PERMISSIONS.FRANCHISE_RESTRICTIONS_MANAGE) &&
    canNetwork(PERMISSIONS.FRANCHISE_RESTRICTIONS_MANAGE);
  if (q.isLoading) return null;
  if (q.isError || !q.data)
    return (
      <p role="alert" className="text-sm text-destructive">
        {t.loadError}{' '}
        <Button type="button" variant="link" size="sm" onClick={() => void q.refetch()}>
          {all.common.retry}
        </Button>
      </p>
    );
  const s = q.data;
  const o = s.activeOverride;
  return (
    <section className="surface space-y-3 p-4" aria-label={t.title}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-base font-semibold">
          {s.restricted ? (
            <Ban className="size-4 text-destructive" aria-hidden />
          ) : (
            <CheckCircle2 className="size-4 text-emerald-600" aria-hidden />
          )}
          {t.title}
        </h3>
        {canManage && s.restricted ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setGrantOpen(true)}
            data-testid="restriction-grant"
          >
            {t.grant}
          </Button>
        ) : null}
        {canManage && o ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setRevokeOpen(true)}
            data-testid="restriction-revoke"
          >
            {t.revoke}
          </Button>
        ) : null}
      </div>
      {s.restricted ? (
        <RestrictionDetails state={s} />
      ) : (
        <p className="text-sm text-muted-foreground">{t.notRestricted}</p>
      )}
      {o ? (
        <div
          role="status"
          className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
        >
          <p className="font-semibold">{t.overrideActive(formatDateTime(o.validUntil))}</p>
          <p>
            {t.overrideReason}: {o.reason}
          </p>
          {o.createdByName ? <p>{t.overrideBy(o.createdByName)}</p> : null}
          <p className="text-xs">{t.overrideNote}</p>
        </div>
      ) : null}
      <div>
        <h4 className="text-sm font-semibold">{t.events}</h4>
        {s.events.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t.eventsEmpty}</p>
        ) : (
          <ul className="mt-1 divide-y rounded-lg border text-sm" aria-label={t.events}>
            {s.events.map((e) => (
              <li key={e.id} className="flex flex-wrap justify-between gap-2 px-3 py-1.5">
                <span>
                  {t.eventKinds[e.kind]}
                  {e.reason ? ` — ${e.reason}` : ''}
                </span>
                <span className="text-xs text-muted-foreground">
                  {formatDateTime(e.createdAt)}
                  {e.actorName ? ` · ${e.actorName}` : ''}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {grantOpen ? (
        <GrantDialog organizationId={organizationId} onOpenChange={setGrantOpen} />
      ) : null}
      {revokeOpen && o ? (
        <RevokeDialog
          organizationId={organizationId}
          overrideId={o.id}
          onOpenChange={setRevokeOpen}
        />
      ) : null}
    </section>
  );
}
