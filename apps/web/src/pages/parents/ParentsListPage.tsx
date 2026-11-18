import {
  CHILD_STATUSES,
  CHILD_STATUS_LABELS,
  PAGINATION_DEFAULTS,
  PERMISSIONS,
  type ChildStatus,
  type ParentListItem,
  type Paginated,
} from '@izumrud/shared';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { FilterX, Megaphone, PlusCircle } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { ClientsSectionNav } from '@/components/children-parents/ClientsSectionNav';
import { IntegrationValue } from '@/components/children-parents/NotConnected';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { PageHeader } from '@/components/common/PageHeader';
import { Pagination } from '@/components/common/Pagination';
import { SearchInput } from '@/components/common/SearchInput';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { communicationsApi, parentsApi } from '@/shared/api/children-api';
import { toApiError, type ApiError } from '@/shared/api/errors';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatMoney, initials } from '@/shared/lib/format';

/** Выборка получателей рассылки (ТЗ 2.1.6). Сообщения не отправляются — провайдер не согласован. */
function AudienceDialog() {
  const m = useMessages().cp.audience;
  const [statuses, setStatuses] = useState<ChildStatus[]>(['ACTIVE']);
  const preview = useMutation({
    mutationFn: () =>
      communicationsApi.preview({ childStatuses: statuses.length ? statuses : undefined }),
    onError: (error) => toast.error(toApiError(error).message),
  });
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" className="h-12 rounded-xl">
          <Megaphone aria-hidden />
          {m.title}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{m.title}</DialogTitle>
          <DialogDescription>{m.description}</DialogDescription>
        </DialogHeader>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{m.statuses}</legend>
          <div className="grid grid-cols-2 gap-2">
            {CHILD_STATUSES.filter((s) => s !== 'ARCHIVED').map((status) => (
              <label key={status} className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={statuses.includes(status)}
                  onCheckedChange={(v) =>
                    setStatuses((cur) =>
                      v === true ? [...cur, status] : cur.filter((s) => s !== status),
                    )
                  }
                />
                {CHILD_STATUS_LABELS[status]}
              </label>
            ))}
          </div>
        </fieldset>
        {preview.data ? (
          <div className="space-y-2 rounded-lg border p-3 text-sm">
            <dl className="grid grid-cols-2 gap-2">
              <dt className="text-muted-foreground">{m.total}</dt>
              <dd className="font-medium tabular-nums">{preview.data.totalParents}</dd>
              <dt className="text-muted-foreground">{m.eligible}</dt>
              <dd className="font-medium tabular-nums">{preview.data.eligible}</dd>
              <dt className="text-muted-foreground">{m.noConsent}</dt>
              <dd className="tabular-nums">{preview.data.excludedNoConsent}</dd>
              <dt className="text-muted-foreground">{m.noContact}</dt>
              <dd className="tabular-nums">{preview.data.excludedNoContact}</dd>
            </dl>
            {preview.data.recipients.length ? (
              <div>
                <p className="text-xs text-muted-foreground">{m.sample}</p>
                <ul className="mt-1 max-h-40 overflow-y-auto text-sm">
                  {preview.data.recipients.map((r) => (
                    <li key={r.parentId}>{r.fullName}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}
        <DialogFooter>
          <Button disabled={preview.isPending} onClick={() => preview.mutate()}>
            {m.build}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Реестр родителей (ТЗ 2.1.6). */
export function ParentsListPage() {
  const m = useMessages();
  const p = m.cp.parents;
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get('page')) || 1);
  const pageSize = Math.min(
    Number(params.get('pageSize')) || PAGINATION_DEFAULTS.pageSize,
    PAGINATION_DEFAULTS.maxPageSize,
  );
  const search = params.get('q') ?? '';

  const update = useCallback(
    (patch: Record<string, string | number | undefined>) =>
      setParams((current) => {
        const next = new URLSearchParams(current);
        for (const [key, value] of Object.entries(patch)) {
          if (value === undefined || value === '') next.delete(key);
          else next.set(key, String(value));
        }
        return next;
      }),
    [setParams],
  );

  const list = useQuery<Paginated<ParentListItem>, ApiError>({
    queryKey: ['parents', 'list', { page, pageSize, search }],
    queryFn: () => parentsApi.list({ page, pageSize, search: search || undefined }),
    placeholderData: keepPreviousData,
  });

  const columns = useMemo<DataTableColumn<ParentListItem>[]>(
    () => [
      {
        id: 'name',
        header: p.columns.name,
        cell: ({ row }) => (
          <div className="flex min-w-48 items-center gap-3">
            <Avatar className="size-9">
              <AvatarFallback className="bg-accent text-xs font-semibold text-accent-foreground">
                {initials(row.original.fullName)}
              </AvatarFallback>
            </Avatar>
            <Link
              to={`/parents/${row.original.id}`}
              className="font-semibold hover:text-primary hover:underline"
            >
              {row.original.fullName}
            </Link>
          </div>
        ),
      },
      {
        id: 'phone',
        header: p.columns.phone,
        cell: ({ row }) =>
          row.original.contacts ? (
            <span className="whitespace-nowrap tabular-nums">{row.original.contacts.phone}</span>
          ) : (
            <span className="text-xs text-muted-foreground">{m.cp.list.contactsHidden}</span>
          ),
      },
      {
        id: 'whatsapp',
        header: p.columns.whatsapp,
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums">
            {row.original.contacts?.whatsappPhone ?? '—'}
          </span>
        ),
      },
      {
        id: 'email',
        header: p.columns.email,
        cell: ({ row }) => row.original.contacts?.email ?? '—',
      },
      {
        id: 'count',
        header: p.columns.childrenCount,
        cell: ({ row }) => <span className="tabular-nums">{row.original.childrenCount}</span>,
      },
      {
        id: 'children',
        header: p.columns.children,
        cell: ({ row }) =>
          row.original.children.length ? (
            <span className="flex flex-wrap gap-x-2">
              {row.original.children.map((child) => (
                <Link
                  key={child.id}
                  to={`/children/${child.id}`}
                  className="hover:text-primary hover:underline"
                >
                  {child.fullName}
                </Link>
              ))}
            </span>
          ) : (
            '—'
          ),
      },
      {
        id: 'debt',
        header: p.columns.familyDebt,
        cell: ({ row }) => (
          <IntegrationValue value={row.original.familyDebt} render={(d) => formatMoney(d.debt)} />
        ),
      },
      {
        id: 'actions',
        header: p.columns.actions,
        cell: ({ row }) => (
          <Button asChild variant="ghost" size="sm">
            <Link to={`/parents/${row.original.id}`}>{m.cp.list.open}</Link>
          </Button>
        ),
      },
    ],
    [m, p],
  );

  return (
    <div className="space-y-5">
      <PageHeader title={p.title} description={p.description} actions={<ClientsSectionNav />} />
      <div
        role="search"
        aria-label={m.common.filters}
        className="surface flex flex-col gap-2 p-3 md:flex-row md:items-center"
      >
        <SearchInput
          value={search}
          onChange={(q) => update({ q, page: undefined })}
          placeholder={p.searchPlaceholder}
          className="md:max-w-md [&_input]:h-12 [&_input]:rounded-xl"
        />
        <div className="flex flex-wrap items-center gap-2 md:ml-auto">
          {search ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => update({ q: undefined, page: undefined })}
            >
              <FilterX aria-hidden />
              {m.common.reset}
            </Button>
          ) : null}
          {can(PERMISSIONS.COMMUNICATIONS_MANAGE) ? <AudienceDialog /> : null}
          {can(PERMISSIONS.PARENTS_CREATE) ? (
            <Button asChild className="h-12 rounded-xl px-5">
              <Link to="/parents/new">
                <PlusCircle aria-hidden />
                {p.add}
              </Link>
            </Button>
          ) : null}
        </div>
      </div>
      <DataTable
        columns={columns}
        data={list.data?.items}
        getRowId={(row) => row.id}
        isLoading={list.isLoading}
        error={list.error}
        onRetry={() => void list.refetch()}
        emptyTitle={p.empty}
        caption={p.title}
        footer={
          list.data && list.data.meta.total > 0 ? (
            <Pagination
              page={page}
              pageSize={pageSize}
              total={list.data.meta.total}
              entityLabel={p.entityGenitive}
              onPageChange={(next) => update({ page: next })}
              onPageSizeChange={(size) => update({ pageSize: size, page: undefined })}
            />
          ) : undefined
        }
      />
    </div>
  );
}
