import { PERMISSIONS, type PaymentMethodView } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { FilterSelect } from '@/components/common/FilterSelect';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Field } from '@/components/finance/finance-ui';
import { useFinanceBranches, useFinanceMessages } from '@/components/finance/finance-utils';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { useMessages } from '@/shared/i18n';
import { useAuth } from '@/shared/auth/auth-context';
import { toApiError } from '@/shared/api/errors';
import { financeApi } from '@/shared/api/finance-api';
import { formatDateTime } from '@/shared/lib/format';

/** Справочник способов оплаты (ТЗ 2.2.7): без разработчика, архив без потери истории. */
export function MethodsPanel() {
  const t = useFinanceMessages();
  const sp = useMessages().sp.methodRef;
  const { can } = useAuth();
  const qc = useQueryClient();
  const manage = can(PERMISSIONS.FINANCE_PAYMENT_METHODS_MANAGE);
  const { orgs } = useFinanceBranches(PERMISSIONS.FINANCE_PAYMENT_METHODS_MANAGE);
  const [orgId, setOrgId] = useState('');
  const [name, setName] = useState('');
  const [channel, setChannel] = useState('');
  const [requiresReference, setRequiresReference] = useState(false);
  const list = useQuery({ queryKey: ['finance', 'methods'], queryFn: () => financeApi.methods() });
  const invalidate = () => void qc.invalidateQueries({ queryKey: ['finance'] });
  const create = useMutation({
    mutationFn: () =>
      financeApi.createMethod({
        organizationId: orgId || orgs[0]!.id,
        name,
        channel: channel || null,
        requiresReference,
      }),
    onSuccess: () => {
      toast.success(t.methods.saved);
      setName('');
      setChannel('');
      setRequiresReference(false);
      invalidate();
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  const toggle = useMutation({
    mutationFn: (m: PaymentMethodView) =>
      financeApi.updateMethod(m.id, { status: m.status === 'ACTIVE' ? 'ARCHIVED' : 'ACTIVE' }),
    onSuccess: invalidate,
    onError: (e) => toast.error(toApiError(e).message),
  });
  const setRef = useMutation({
    mutationFn: (v: { m: PaymentMethodView; value: boolean }) =>
      financeApi.updateMethod(v.m.id, { requiresReference: v.value }),
    onSuccess: () => {
      toast.success(sp.saved);
      invalidate();
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  const columns = useMemo<DataTableColumn<PaymentMethodView>[]>(
    () => [
      {
        id: 'name',
        header: t.methods.name,
        cell: ({ row }) => <span className="font-medium">{row.original.name}</span>,
      },
      { id: 'channel', header: t.methods.channel, cell: ({ row }) => row.original.channel ?? '—' },
      {
        id: 'status',
        header: t.common.status,
        cell: ({ row }) => (
          <StatusBadge
            label={row.original.status === 'ACTIVE' ? t.methods.active : t.methods.archived}
            tone={row.original.status === 'ACTIVE' ? 'success' : 'neutral'}
          />
        ),
      },
      {
        id: 'reference',
        header: sp.column,
        cell: ({ row }) =>
          manage ? (
            <label className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={Boolean(row.original.requiresReference)}
                disabled={setRef.isPending}
                onCheckedChange={(v) => setRef.mutate({ m: row.original, value: v === true })}
                aria-label={`${sp.toggle}: ${row.original.name}`}
              />
              <span className="whitespace-nowrap">{sp.toggle}</span>
            </label>
          ) : row.original.requiresReference ? (
            sp.required
          ) : (
            sp.notRequired
          ),
      },
      { id: 'count', header: t.methods.count, cell: ({ row }) => row.original.paymentsCount },
      {
        id: 'author',
        header: t.common.author,
        cell: ({ row }) =>
          `${row.original.createdBy?.fullName ?? '—'} · ${formatDateTime(row.original.createdAt)}`,
      },
      {
        id: 'actions',
        header: '',
        cell: ({ row }) =>
          manage ? (
            <Button
              size="sm"
              variant="outline"
              disabled={toggle.isPending}
              onClick={() => toggle.mutate(row.original)}
            >
              {row.original.status === 'ACTIVE' ? t.methods.archive : t.methods.restore}
            </Button>
          ) : null,
      },
    ],
    [t, sp, manage, toggle, setRef],
  );
  return (
    <div className="space-y-3 pt-3">
      <p className="text-sm text-muted-foreground">{t.methods.text}</p>
      {manage && orgs.length ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:items-end">
          {orgs.length > 1 ? (
            <FilterSelect
              label={t.reconciliation.organization}
              value={orgId || orgs[0]!.id}
              onChange={setOrgId}
              options={orgs.map((o) => ({ value: o.id, label: o.name }))}
            />
          ) : null}
          <Field id="m-name" label={t.methods.name}>
            <Input
              id="m-name"
              value={name}
              maxLength={120}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field id="m-channel" label={t.methods.channel}>
            <Input
              id="m-channel"
              value={channel}
              maxLength={200}
              onChange={(e) => setChannel(e.target.value)}
            />
          </Field>
          <label className="flex items-center gap-2 pb-2 text-sm">
            <Checkbox
              checked={requiresReference}
              onCheckedChange={(v) => setRequiresReference(v === true)}
              aria-describedby="m-ref-hint"
            />
            <span>{sp.create}</span>
          </label>
          <Button disabled={!name.trim() || create.isPending} onClick={() => create.mutate()}>
            {t.methods.add}
          </Button>
        </div>
      ) : null}
      {manage && orgs.length ? (
        <p id="m-ref-hint" className="text-xs text-muted-foreground">
          {sp.toggleHint}
        </p>
      ) : null}
      <DataTable
        columns={columns}
        data={list.data}
        getRowId={(r) => r.id}
        isLoading={list.isLoading}
        error={list.error ? toApiError(list.error) : null}
        onRetry={() => void list.refetch()}
        emptyTitle={t.methods.add}
      />
    </div>
  );
}
