import type { AccessAssignmentRecordView, EmployeeDetailView } from '@izumrud/shared';
import { PERMISSIONS } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Lock, Plus, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { StatusBadge, type StatusTone } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { PanelCard } from '@/pages/children/detail/ChildSidePanel';
import { accessAdminApi } from '@/shared/api/access-admin-api';
import { toApiError } from '@/shared/api/errors';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatDateTime } from '@/shared/lib/format';
import {
  CreateAccountDialog,
  GrantDialog,
  LinkAccountDialog,
  TemporaryPasswordDialog,
} from './AccessDialogs';
import { InfoRow, TabError } from './shared';

type Shown = { password: string; email?: string; mode: 'created' | 'reset' };

function errorText(e: unknown, t: { errorConflict: string; errorForbidden: string }): string {
  const err = toApiError(e);
  if (err.message) return err.message;
  return err.status === 409 ? t.errorConflict : err.status === 403 ? t.errorForbidden : '';
}

function assignmentState(a: AccessAssignmentRecordView): 'active' | 'future' | 'closed' {
  if (a.isActive) return 'active';
  return new Date(a.validFrom).getTime() > Date.now() ? 'future' : 'closed';
}

const STATE_TONE: Record<'active' | 'future' | 'closed', StatusTone> = {
  active: 'success',
  future: 'info',
  closed: 'neutral',
};

function ReasonConfirm({
  trigger,
  title,
  description,
  confirmLabel,
  destructive,
  onConfirm,
}: {
  trigger: React.ReactNode;
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
  onConfirm: (reason: string | undefined) => Promise<unknown>;
}) {
  const t = useMessages().emp.access;
  const [reason, setReason] = useState('');
  return (
    <ConfirmDialog
      trigger={trigger}
      title={title}
      destructive={destructive}
      confirmLabel={confirmLabel}
      description={
        <span className="block space-y-3">
          <span className="block">{description}</span>
          <label className="block text-foreground">
            <span className="mb-1 block text-xs text-muted-foreground">{t.reason}</span>
            <Textarea
              rows={2}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
        </span>
      }
      onConfirm={async () => {
        await onConfirm(reason.trim() || undefined);
        setReason('');
      }}
    />
  );
}

function AssignmentsPanel({ userId, canManage }: { userId: string; canManage: boolean }) {
  const m = useMessages();
  const t = m.emp.access;
  const queryClient = useQueryClient();
  const [includeClosed, setIncludeClosed] = useState(false);
  const [grantOpen, setGrantOpen] = useState(false);
  const key = ['users', userId, 'access-assignments', includeClosed];
  const list = useQuery({
    queryKey: key,
    queryFn: () => accessAdminApi.assignments(userId, includeClosed),
  });
  const refresh = () =>
    void queryClient.invalidateQueries({ queryKey: ['users', userId, 'access-assignments'] });
  const end = useMutation({
    mutationFn: (v: { id: string; reason?: string }) =>
      accessAdminApi.endAssignment(v.id, v.reason),
    onSuccess: () => {
      toast.success(t.ended);
      refresh();
      void queryClient.invalidateQueries({ queryKey: ['employees'] });
    },
    onError: (e) => toast.error(errorText(e, t)),
  });
  const items = list.data?.items ?? [];
  return (
    <PanelCard
      icon={ShieldCheck}
      title={t.assignmentsTitle}
      action={
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4 accent-[var(--color-primary)]"
              checked={includeClosed}
              onChange={(e) => setIncludeClosed(e.target.checked)}
            />
            {t.showClosed}
          </label>
          {canManage ? (
            <Button size="sm" onClick={() => setGrantOpen(true)}>
              <Plus aria-hidden />
              {t.grant}
            </Button>
          ) : null}
        </div>
      }
    >
      {list.isLoading ? (
        <LoadingSkeleton variant="table" rows={2} />
      ) : list.error ? (
        <TabError error={list.error} onRetry={() => void list.refetch()} />
      ) : (
        <div className="space-y-3">
          {list.data?.hasOutOfScope ? (
            <p
              role="note"
              data-testid="out-of-scope-note"
              className="rounded-lg bg-muted/50 px-3 py-2 text-sm text-muted-foreground"
            >
              {t.outOfScope}
            </p>
          ) : null}
          {items.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t.assignmentsEmpty}</p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t.columns.role}</TableHead>
                    <TableHead>{t.columns.scope}</TableHead>
                    <TableHead>{t.columns.validity}</TableHead>
                    <TableHead>{t.columns.status}</TableHead>
                    {canManage ? (
                      <TableHead>
                        <span className="sr-only">{t.columns.actions}</span>
                      </TableHead>
                    ) : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((a) => {
                    const state = assignmentState(a);
                    const target =
                      a.scopeType === 'BRANCH'
                        ? `${a.organization?.name ?? ''} → ${a.branch?.name ?? ''}`
                        : a.scopeType === 'ORGANIZATION'
                          ? (a.organization?.name ?? '')
                          : '';
                    return (
                      <TableRow key={a.id}>
                        <TableCell className="font-medium">{a.role.name}</TableCell>
                        <TableCell className="whitespace-normal">
                          {m.scope[a.scopeType]}
                          {target ? (
                            <span className="block text-xs text-muted-foreground">{target}</span>
                          ) : null}
                        </TableCell>
                        <TableCell className="tabular-nums">
                          {formatDate(a.validFrom)} —{' '}
                          {a.validTo ? formatDate(a.validTo) : t.indefinite}
                        </TableCell>
                        <TableCell>
                          <StatusBadge label={t.assignStatus[state]} tone={STATE_TONE[state]} />
                        </TableCell>
                        {canManage ? (
                          <TableCell className="text-right">
                            {state !== 'closed' ? (
                              <ReasonConfirm
                                trigger={
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    aria-label={`${t.end}: ${a.role.name}`}
                                  >
                                    {t.end}
                                  </Button>
                                }
                                title={t.endTitle}
                                description={t.endText}
                                confirmLabel={t.end}
                                destructive
                                onConfirm={(reason) => end.mutateAsync({ id: a.id, reason })}
                              />
                            ) : null}
                          </TableCell>
                        ) : null}
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </div>
      )}
      {grantOpen ? (
        <GrantDialog userId={userId} onOpenChange={setGrantOpen} onGranted={refresh} />
      ) : null}
    </PanelCard>
  );
}

/** Доступы и учётные записи (ТЗ 2.3.2): учётная запись сотрудника и назначения доступа. */
export function AccessTab({ employee }: { employee: EmployeeDetailView }) {
  const m = useMessages();
  const t = m.emp.access;
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const canRead = can(PERMISSIONS.USERS_READ);
  const canManageUsers = can(PERMISSIONS.USERS_MANAGE);
  const canManageAccess = can(PERMISSIONS.ACCESS_MANAGE);
  const [shown, setShown] = useState<Shown | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const query = useQuery({
    queryKey: ['employees', employee.id, 'account'],
    queryFn: () => accessAdminApi.employeeAccount(employee.id),
    enabled: canRead,
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['employees', employee.id] });
  };
  const block = useMutation({
    mutationFn: (v: { userId: string; reason?: string }) =>
      accessAdminApi.block(v.userId, v.reason),
    onSuccess: () => {
      toast.success(t.blocked);
      refresh();
    },
    onError: (e) => toast.error(errorText(e, t)),
  });
  const unblock = useMutation({
    mutationFn: (v: { userId: string; reason?: string }) =>
      accessAdminApi.unblock(v.userId, v.reason),
    onSuccess: () => {
      toast.success(t.unblocked);
      refresh();
    },
    onError: (e) => toast.error(errorText(e, t)),
  });
  const reset = useMutation({
    mutationFn: (userId: string) => accessAdminApi.resetPassword(userId),
    onSuccess: (r) => {
      // Пароль — только в локальном состоянии; из мутации сразу удаляется.
      setShown({ password: r.temporaryPassword, email: r.account.email, mode: 'reset' });
      reset.reset();
      refresh();
    },
    onError: (e) => toast.error(errorText(e, t)),
  });

  if (!canRead) return <EmptyState icon={Lock} title={t.title} description={t.noAccess} />;
  if (query.isLoading) return <LoadingSkeleton variant="table" rows={3} />;
  if (query.error) return <TabError error={query.error} onRetry={() => void query.refetch()} />;
  const account = query.data?.account ?? null;
  const dismissed = employee.status === 'DISMISSED';

  return (
    <div className="space-y-4">
      <PanelCard
        icon={KeyRound}
        title={t.title}
        action={
          account && canManageUsers ? (
            <div className="flex flex-wrap items-center gap-2">
              {account.status === 'ACTIVE' ? (
                <ReasonConfirm
                  trigger={
                    <Button size="sm" variant="outline">
                      {t.block}
                    </Button>
                  }
                  title={t.blockTitle}
                  description={t.blockText}
                  confirmLabel={t.block}
                  destructive
                  onConfirm={(reason) => block.mutateAsync({ userId: account.id, reason })}
                />
              ) : (
                <ReasonConfirm
                  trigger={
                    <Button size="sm" variant="outline">
                      {t.unblock}
                    </Button>
                  }
                  title={t.unblockTitle}
                  description={t.unblockText}
                  confirmLabel={t.unblock}
                  onConfirm={(reason) => unblock.mutateAsync({ userId: account.id, reason })}
                />
              )}
              <ConfirmDialog
                trigger={
                  <Button size="sm" variant="outline" disabled={reset.isPending}>
                    {t.reset}
                  </Button>
                }
                title={t.resetTitle}
                description={t.resetText}
                confirmLabel={t.reset}
                destructive
                onConfirm={() => reset.mutateAsync(account.id).catch(() => undefined)}
              />
            </div>
          ) : null
        }
      >
        {account ? (
          <dl>
            <InfoRow label={t.email}>{account.email}</InfoRow>
            <InfoRow label={t.status}>
              <span className="flex flex-wrap items-center gap-2">
                <StatusBadge
                  label={account.status === 'ACTIVE' ? t.statusActive : t.statusBlocked}
                  tone={account.status === 'ACTIVE' ? 'success' : 'danger'}
                />
                {account.passwordChangeRequired ? (
                  <StatusBadge label={t.tempPending} tone="warning" />
                ) : null}
              </span>
            </InfoRow>
            <InfoRow label={t.lastLogin}>
              {account.lastLoginAt ? formatDateTime(account.lastLoginAt) : t.never}
            </InfoRow>
            <InfoRow label={t.passwordChanged}>
              {account.passwordChangedAt ? formatDateTime(account.passwordChangedAt) : '—'}
            </InfoRow>
          </dl>
        ) : (
          <div className="space-y-3">
            <p className="text-sm font-medium">{t.none}</p>
            <p className="text-sm text-muted-foreground">
              {dismissed ? t.dismissedNote : t.noneHint}
            </p>
            {canManageUsers && !dismissed ? (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => setCreateOpen(true)}>
                  <Plus aria-hidden />
                  {t.create}
                </Button>
                <Button size="sm" variant="outline" onClick={() => setLinkOpen(true)}>
                  {t.link}
                </Button>
              </div>
            ) : null}
          </div>
        )}
      </PanelCard>

      {account ? (
        canManageAccess ? (
          <AssignmentsPanel userId={account.id} canManage />
        ) : (
          <EmptyState icon={Lock} title={t.assignmentsTitle} description={t.noAccess} />
        )
      ) : null}

      {createOpen ? (
        <CreateAccountDialog
          employeeId={employee.id}
          defaultEmail={employee.contactsHidden ? '' : (employee.email ?? '')}
          onOpenChange={setCreateOpen}
          onCreated={(r) => {
            setCreateOpen(false);
            if (r.password) setShown({ password: r.password, email: r.email, mode: 'created' });
            else toast.success(t.created);
          }}
        />
      ) : null}
      {linkOpen ? <LinkAccountDialog employeeId={employee.id} onOpenChange={setLinkOpen} /> : null}
      {shown ? (
        <TemporaryPasswordDialog
          password={shown.password}
          email={shown.email}
          mode={shown.mode}
          onClose={() => setShown(null)}
        />
      ) : null}
    </div>
  );
}
