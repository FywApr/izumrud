import type { RoleView, ScopeType } from '@izumrud/shared';
import { SCOPE_TYPES } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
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
import { Input } from '@/components/ui/input';
import { useOrgScope } from '@/components/care/use-org-scope';
import { accessAdminApi } from '@/shared/api/access-admin-api';
import { accessApi } from '@/shared/api/endpoints';
import { toApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { todayInAlmaty } from '@/shared/lib/files';
import { FieldSelect } from '../FieldSelect';

/**
 * Одноразовый показ временного пароля. Пароль живёт только в пропсах/состоянии вызывающего
 * компонента: не попадает в кэш запросов, localStorage и URL; при закрытии вызывающий его обнуляет.
 */
export function TemporaryPasswordDialog({
  password,
  email,
  mode,
  onClose,
}: {
  password: string;
  email?: string;
  mode: 'created' | 'reset';
  onClose: () => void;
}) {
  const t = useMessages().emp.access;
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(password);
      setCopied(true);
      toast.success(t.copied);
    } catch {
      toast.error(t.copyFailed);
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>{t.tempDialogTitle}</DialogTitle>
          <DialogDescription>
            {mode === 'created' ? t.tempDialogCreated : t.tempDialogReset}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <p
            role="alert"
            className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900"
          >
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            {t.tempWarning}
          </p>
          {email ? (
            <p className="text-sm">
              <span className="text-muted-foreground">{t.email}: </span>
              <span className="font-medium break-all">{email}</span>
            </p>
          ) : null}
          <div className="flex items-center gap-2">
            <output
              aria-label={t.tempLabel}
              data-testid="temporary-password"
              className="min-w-0 flex-1 rounded-lg border bg-muted/40 px-3 py-2 font-mono text-sm break-all select-all"
            >
              {password}
            </output>
            <Button type="button" variant="outline" onClick={() => void copy()}>
              {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
              {t.copy}
            </Button>
          </div>
        </div>
        <DialogFooter>
          <Button onClick={onClose}>{t.tempClose}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function CreateAccountDialog({
  employeeId,
  defaultEmail,
  onOpenChange,
  onCreated,
}: {
  employeeId: string;
  defaultEmail: string;
  onOpenChange: (o: boolean) => void;
  onCreated: (r: { email: string; password: string | null }) => void;
}) {
  const t = useMessages().emp.access;
  const cancel = useMessages().common.cancel;
  const queryClient = useQueryClient();
  const [email, setEmail] = useState(defaultEmail);
  const [error, setError] = useState<string | null>(null);
  const invalid = !EMAIL_RE.test(email.trim());
  const mutation = useMutation({
    mutationFn: () => accessAdminApi.createAccount(employeeId, { email: email.trim() }),
    onSuccess: (r) => {
      void queryClient.invalidateQueries({ queryKey: ['employees', employeeId] });
      const out = { email: r.account?.email ?? email.trim(), password: r.temporaryPassword };
      mutation.reset();
      onCreated(out);
    },
    onError: (e) => setError(toApiError(e).message),
  });
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.createTitle}</DialogTitle>
          <DialogDescription>{t.createText}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!invalid && !mutation.isPending) mutation.mutate();
          }}
        >
          <FormField
            label={t.emailLabel}
            required
            error={email && invalid ? t.emailInvalid : undefined}
          >
            <Input
              type="email"
              autoComplete="off"
              maxLength={320}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </FormField>
          {error ? (
            <p role="alert" className="text-sm font-medium text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {cancel}
            </Button>
            <Button type="submit" disabled={invalid || mutation.isPending}>
              {t.create}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function LinkAccountDialog({
  employeeId,
  onOpenChange,
}: {
  employeeId: string;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useMessages().emp.access;
  const cancel = useMessages().common.cancel;
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [userId, setUserId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const users = useQuery({
    queryKey: ['users', 'unlinked', search],
    queryFn: () => accessAdminApi.searchUsers(search.trim()),
  });
  const options = (users.data?.items ?? [])
    .filter((u) => u.employee === null)
    .map((u) => ({ value: u.id, label: `${u.fullName} · ${u.email}` }));
  const mutation = useMutation({
    mutationFn: () => accessAdminApi.createAccount(employeeId, { existingUserId: userId }),
    onSuccess: () => {
      mutation.reset();
      void queryClient.invalidateQueries({ queryKey: ['employees', employeeId] });
      toast.success(t.linked);
      onOpenChange(false);
    },
    onError: (e) => setError(toApiError(e).message),
  });
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.linkTitle}</DialogTitle>
          <DialogDescription>{t.linkText}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <FormField label={t.userSearch}>
            <Input value={search} maxLength={100} onChange={(e) => setSearch(e.target.value)} />
          </FormField>
          {users.error ? (
            <p role="alert" className="text-sm font-medium text-destructive">
              {toApiError(users.error).message}
            </p>
          ) : options.length === 0 && !users.isLoading ? (
            <p className="text-sm text-muted-foreground">{t.userNone}</p>
          ) : (
            <FormField label={t.userSelect} required>
              <FieldSelect value={userId} onChange={setUserId} options={options} />
            </FormField>
          )}
          {error ? (
            <p role="alert" className="text-sm font-medium text-destructive">
              {error}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {cancel}
          </Button>
          <Button disabled={!userId || mutation.isPending} onClick={() => mutation.mutate()}>
            {t.linkSubmit}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Почти-ISO для дат интерфейса: начало/конец суток в зоне сети (Asia/Almaty, UTC+5). */
const startOfDay = (d: string) => `${d}T00:00:00+05:00`;
const endOfDay = (d: string) => `${d}T23:59:59+05:00`;

export function GrantDialog({
  userId,
  onOpenChange,
  onGranted,
}: {
  userId: string;
  onOpenChange: (o: boolean) => void;
  onGranted: () => void;
}) {
  const m = useMessages();
  const t = m.emp.access;
  const scope = useOrgScope('access.manage');
  const roles = useQuery<RoleView[]>({ queryKey: ['access', 'roles'], queryFn: accessApi.roles });
  const [roleCode, setRoleCode] = useState('');
  const [scopeType, setScopeType] = useState<ScopeType>('BRANCH');
  const [orgId, setOrgId] = useState('');
  const [branchId, setBranchId] = useState('');
  const [validFrom, setValidFrom] = useState('');
  const [validTo, setValidTo] = useState('');
  const [error, setError] = useState<string | null>(null);

  const organizations = scope.organizations;
  const effectiveOrg = orgId || organizations[0]?.id || '';
  const branches = (scope.branches.data ?? []).filter((b) => b.organization.id === effectiveOrg);
  const datesInvalid = Boolean(validFrom && validTo && validTo <= validFrom);
  const scopeReady =
    scopeType === 'NETWORK' ||
    (scopeType === 'ORGANIZATION' && Boolean(effectiveOrg)) ||
    (scopeType === 'BRANCH' && Boolean(branchId));
  const mutation = useMutation({
    mutationFn: () =>
      accessAdminApi.grant({
        userId,
        roleCode,
        scopeType,
        organizationId: scopeType === 'ORGANIZATION' ? effectiveOrg : undefined,
        branchId: scopeType === 'BRANCH' ? branchId : undefined,
        validFrom: validFrom ? startOfDay(validFrom) : undefined,
        validTo: validTo ? endOfDay(validTo) : undefined,
      }),
    onSuccess: () => {
      toast.success(t.granted);
      onGranted();
      onOpenChange(false);
    },
    onError: (e) => setError(toApiError(e).message),
  });
  const today = todayInAlmaty();
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.grantTitle}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          {roles.error ? (
            <p role="alert" className="text-sm font-medium text-destructive">
              {t.rolesLoadFailed}: {toApiError(roles.error).message}
            </p>
          ) : null}
          <FormField label={t.role} required>
            <FieldSelect
              value={roleCode}
              onChange={setRoleCode}
              options={(roles.data ?? []).map((r) => ({ value: r.code, label: r.name }))}
            />
          </FormField>
          <FormField label={t.scopeType} required>
            <FieldSelect
              value={scopeType}
              onChange={(v) => {
                setScopeType(v as ScopeType);
                setBranchId('');
              }}
              options={SCOPE_TYPES.map((s) => ({ value: s, label: m.scope[s] }))}
            />
          </FormField>
          {scopeType !== 'NETWORK' ? (
            organizations.length === 0 && !scope.branches.isLoading ? (
              <p className="text-sm text-muted-foreground">{t.scopesEmpty}</p>
            ) : (
              <>
                <FormField label={t.organization} required>
                  <FieldSelect
                    value={effectiveOrg}
                    onChange={(v) => {
                      setOrgId(v);
                      setBranchId('');
                    }}
                    options={organizations.map((o) => ({ value: o.id, label: o.name }))}
                  />
                </FormField>
                {scopeType === 'BRANCH' ? (
                  <FormField label={t.branch} required>
                    <FieldSelect
                      value={branchId}
                      onChange={setBranchId}
                      options={branches.map((b) => ({ value: b.id, label: b.name }))}
                    />
                  </FormField>
                ) : null}
              </>
            )
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label={t.validFrom} description={t.validFromHint}>
              <Input
                type="date"
                min={today}
                value={validFrom}
                onChange={(e) => setValidFrom(e.target.value)}
              />
            </FormField>
            <FormField
              label={t.validTo}
              description={t.validToHint}
              error={datesInvalid ? t.datesInvalid : undefined}
            >
              <Input
                type="date"
                min={validFrom || today}
                value={validTo}
                onChange={(e) => setValidTo(e.target.value)}
              />
            </FormField>
          </div>
          {error ? (
            <p role="alert" className="text-sm font-medium text-destructive">
              {error}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {m.common.cancel}
          </Button>
          <Button
            disabled={!roleCode || !scopeReady || datesInvalid || mutation.isPending}
            onClick={() => mutation.mutate()}
          >
            {t.grantSubmit}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
