import {
  CRM_BULK_KINDS,
  CRM_BULK_MAX_RECIPIENTS,
  CRM_EVENT_KIND_LABELS,
  PERMISSIONS,
  type ChildListItem,
  type CrmBulkKind,
  type CrmBulkPreview,
  type CrmBulkResult,
  type MyBaseList,
  type Paginated,
} from '@izumrud/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, TriangleAlert, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useOrgScope } from '@/components/care/use-org-scope';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { PageHeader } from '@/components/common/PageHeader';
import { StatusBadge } from '@/components/common/StatusBadge';
import { CONNECTION_TONE, crmErrorMessage, EVENT_TONE } from '@/components/crm/crm-ui';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Textarea } from '@/components/ui/textarea';
import { childrenApi } from '@/shared/api/children-api';
import type { ApiError } from '@/shared/api/errors';
import { crmQueryKeys, integrationsApi, newRequestKey } from '@/shared/api/integrations-api';
import { myBaseApi } from '@/shared/api/my-base-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';

const COMMENT_MAX = 1000;

const signature = (kind: CrmBulkKind, ids: string[]) => `${kind}:${[...ids].sort().join(',')}`;

/**
 * Рассылки через каналы CRM (ТЗ 2.4.5): тип → выбор получателей пользователем → предпросмотр
 * (POST bulk/preview) → явное подтверждение → отправка (POST bulk/send, confirm: true).
 * Статусы по получателям — как вернул сервер; «Передано в CRM» только при SENT.
 */
export function CrmBulkPage() {
  const messages = useMessages();
  const m = messages.crm.bulk;
  const queryClient = useQueryClient();
  const [kind, setKind] = useState<CrmBulkKind>('PAYMENT_REMINDER');
  const [selected, setSelected] = useState<Map<string, string>>(new Map());
  const [comment, setComment] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [preview, setPreview] = useState<{ sig: string; data: CrmBulkPreview; key: string } | null>(
    null,
  );
  const [result, setResult] = useState<CrmBulkResult | null>(null);

  const ids = useMemo(() => [...selected.keys()], [selected]);
  const currentSig = signature(kind, ids);
  const previewFresh = preview !== null && preview.sig === currentSig;
  const commentTooLong = comment.trim().length > COMMENT_MAX;

  const previewMutation = useMutation<
    CrmBulkPreview,
    ApiError,
    { kind: CrmBulkKind; childIds: string[]; sig: string }
  >({
    mutationFn: (v) => integrationsApi.bulkPreview({ kind: v.kind, childIds: v.childIds }),
    onSuccess: (data, v) => {
      // Новый ключ идемпотентности на каждый свежий предпросмотр.
      setPreview({ sig: v.sig, data, key: newRequestKey() });
      setConfirmed(false);
    },
  });

  const send = useMutation<CrmBulkResult, ApiError>({
    mutationFn: () => {
      if (!preview) throw new Error('preview required');
      return integrationsApi.bulkSend({
        kind,
        childIds: ids,
        requestKey: preview.key,
        confirm: true,
        comment: comment.trim() || undefined,
      });
    },
    onSuccess: (data) => {
      setResult(data);
      void queryClient.invalidateQueries({ queryKey: crmQueryKeys.all });
    },
  });

  function reset() {
    setSelected(new Map());
    setComment('');
    setConfirmed(false);
    setPreview(null);
    setResult(null);
    previewMutation.reset();
    send.reset();
  }

  const names = useMemo(
    () => new Map((preview?.data.recipients ?? []).map((r) => [r.childId, r.childName])),
    [preview],
  );

  if (result) {
    return (
      <div className="space-y-5">
        <PageHeader title={m.title} description={m.subtitle} />
        <section className="surface space-y-4 p-4 sm:p-5" aria-label={m.resultTitle}>
          <h2 className="text-base font-semibold">{m.resultTitle}</h2>
          <p role="status" className="text-sm font-medium" data-testid="bulk-result-message">
            {result.message}
          </p>
          <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
            <div>
              <dt className="inline text-muted-foreground">{m.created}: </dt>
              <dd className="inline tabular-nums">{result.created}</dd>
            </div>
            <div>
              <dt className="inline text-muted-foreground">{m.duplicates}: </dt>
              <dd className="inline tabular-nums">{result.duplicates}</dd>
            </div>
            <div>
              <dt className="inline text-muted-foreground">{m.skipped}: </dt>
              <dd className="inline tabular-nums">{result.skipped}</dd>
            </div>
          </dl>
          <div>
            <h3 className="mb-2 text-sm font-medium">{m.recipientStatuses}</h3>
            <ul className="divide-y rounded-lg border" data-testid="bulk-result-list">
              {result.events.map((e) => (
                <li key={e.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                  <span className="min-w-0 flex-1 truncate">
                    {(e.childId && names.get(e.childId)) ?? e.childId ?? '—'}
                  </span>
                  <StatusBadge label={e.statusLabel} tone={EVENT_TONE[e.status]} />
                  {e.lastError && e.lastError !== e.statusLabel ? (
                    <span className="w-full text-xs break-words text-destructive">
                      {e.lastError}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
          <Button type="button" variant="outline" onClick={reset}>
            {m.newBulk}
          </Button>
        </section>
      </div>
    );
  }

  const notConnected = (preview?.data.connections ?? []).some(
    (c) => c.status !== 'CONNECTED' && c.status !== 'CONFIGURED',
  );

  return (
    <div className="space-y-5">
      <PageHeader title={m.title} description={m.subtitle} />

      <section className="surface space-y-3 p-4 sm:p-5" aria-labelledby="bulk-step1">
        <h2 id="bulk-step1" className="text-base font-semibold">
          {m.step1}
        </h2>
        <RadioGroup
          value={kind}
          onValueChange={(v) => setKind(v as CrmBulkKind)}
          aria-label={m.kind}
          className="sm:grid-cols-2"
        >
          {CRM_BULK_KINDS.map((k) => (
            <label key={k} className="flex items-center gap-3 rounded-lg border p-3 text-sm">
              <RadioGroupItem value={k} />
              {CRM_EVENT_KIND_LABELS[k]}
            </label>
          ))}
        </RadioGroup>
      </section>

      <section className="surface space-y-3 p-4 sm:p-5" aria-labelledby="bulk-step2">
        <h2 id="bulk-step2" className="text-base font-semibold">
          {m.step2}
        </h2>
        <p className="text-sm text-muted-foreground">{m.recipientsHint}</p>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 [&>*]:min-w-0">
          <RecipientSearch
            selected={selected}
            full={selected.size >= CRM_BULK_MAX_RECIPIENTS}
            onAdd={(id, name) => setSelected((cur) => new Map(cur).set(id, name))}
          />
          <div className="space-y-2">
            <p className="text-sm font-medium">
              {m.selected}: <span className="tabular-nums">{selected.size}</span> /{' '}
              {CRM_BULK_MAX_RECIPIENTS}
            </p>
            {selected.size === 0 ? (
              <p className="text-sm text-muted-foreground">{m.selectedEmpty}</p>
            ) : (
              <ul
                className="max-h-72 divide-y overflow-y-auto rounded-lg border"
                aria-label={m.selected}
                data-testid="bulk-selected"
              >
                {[...selected].map(([id, name]) => (
                  <li key={id} className="flex items-center gap-2 px-3 py-1.5 text-sm">
                    <span className="min-w-0 flex-1 truncate">{name}</span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`${m.remove}: ${name}`}
                      onClick={() =>
                        setSelected((cur) => {
                          const next = new Map(cur);
                          next.delete(id);
                          return next;
                        })
                      }
                    >
                      <X aria-hidden />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {selected.size >= CRM_BULK_MAX_RECIPIENTS ? (
              <p className="text-xs text-amber-800">
                {m.limit.replace('{n}', String(CRM_BULK_MAX_RECIPIENTS))}
              </p>
            ) : null}
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="bulk-comment">{m.comment}</Label>
          <Textarea
            id="bulk-comment"
            rows={2}
            value={comment}
            aria-invalid={commentTooLong || undefined}
            aria-describedby="bulk-comment-hint"
            onChange={(e) => setComment(e.target.value)}
          />
          <p
            id="bulk-comment-hint"
            className={
              commentTooLong ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'
            }
          >
            {commentTooLong ? messages.crm.actions.commentTooLong : m.commentHint}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={selected.size === 0 || previewMutation.isPending}
          onClick={() => previewMutation.mutate({ kind, childIds: ids, sig: currentSig })}
        >
          {m.preview}
        </Button>
        {previewMutation.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {crmErrorMessage(previewMutation.error, messages)}
          </p>
        ) : null}
      </section>

      {preview ? (
        <section className="surface space-y-4 p-4 sm:p-5" aria-labelledby="bulk-step3">
          <h2 id="bulk-step3" className="text-base font-semibold">
            {m.step3}
          </h2>
          {!previewFresh ? (
            <p role="alert" className="text-sm text-amber-800" data-testid="bulk-preview-stale">
              {m.previewStale}
            </p>
          ) : null}
          <div className="space-y-2">
            <p className="text-sm font-medium">{m.connections}</p>
            <ul className="flex flex-wrap gap-2">
              {preview.data.connections.map((c) => (
                <li key={c.organizationId}>
                  <StatusBadge label={c.statusLabel} tone={CONNECTION_TONE[c.status]} />
                </li>
              ))}
            </ul>
            {notConnected ? (
              <p className="flex gap-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
                <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span>{m.notConnectedWarning}</span>
              </p>
            ) : null}
          </div>
          <div>
            <p className="mb-2 text-sm font-medium">
              {m.eligibleCount.replace('{n}', String(preview.data.eligibleCount))}
            </p>
            <ul
              className="max-h-80 divide-y overflow-y-auto rounded-lg border"
              aria-label={m.previewTitle}
              data-testid="bulk-preview-list"
            >
              {preview.data.recipients.map((r) => (
                <li key={r.childId} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                  <span className="min-w-0 flex-1 truncate">{r.childName}</span>
                  <StatusBadge
                    label={r.eligible ? m.eligible : m.excluded}
                    tone={r.eligible ? 'info' : 'neutral'}
                  />
                  {r.reason ? (
                    <span className="w-full text-xs text-muted-foreground">{r.reason}</span>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
          {preview.data.eligibleCount === 0 ? (
            <p className="text-sm text-muted-foreground">{m.noEligible}</p>
          ) : (
            <>
              <label className="flex items-center gap-2 text-sm font-medium">
                <Checkbox
                  checked={confirmed}
                  disabled={!previewFresh}
                  onCheckedChange={(c) => setConfirmed(c === true)}
                />
                {m.confirm}
              </label>
              <Button
                type="button"
                disabled={!previewFresh || !confirmed || commentTooLong || send.isPending}
                onClick={() => send.mutate()}
              >
                {send.isPending ? m.sending : m.send}
              </Button>
            </>
          )}
          {send.isError ? (
            <p role="alert" className="text-sm text-destructive">
              {crmErrorMessage(send.error, messages)}
            </p>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

interface RecipientOption {
  id: string;
  fullName: string;
  code: string;
  branches: { id: string; name: string }[];
}

type RecipientSource = 'ALL' | 'MY_BASE';

/**
 * Поиск получателей: все дети области или «Моя база» (закреплённые за администратором, ТЗ 2.4.2).
 * Получателей по-прежнему добавляет пользователь — автоматического подбора нет (Q-CRM-09).
 */
function useRecipientSearch(source: RecipientSource, text: string, onlyFlag: boolean) {
  const scope = useOrgScope(PERMISSIONS.CLIENT_WORK_MANAGE);
  const all = useQuery<Paginated<ChildListItem>, ApiError, RecipientOption[]>({
    queryKey: ['crm', 'bulk-children', text, onlyFlag],
    queryFn: () =>
      childrenApi.list({
        page: 1,
        pageSize: 20,
        search: text || undefined,
        debt: onlyFlag ? 'WITH_DEBT' : undefined,
        sortBy: 'name',
        sortOrder: 'asc',
      }),
    select: (d) => d.items,
    enabled: source === 'ALL',
  });
  const mine = useQuery<MyBaseList, ApiError, RecipientOption[]>({
    queryKey: ['crm', 'bulk-my-base', scope.organizationId, text, onlyFlag],
    queryFn: () =>
      myBaseApi.list({
        organizationId: scope.organizationId || undefined,
        q: text || undefined,
        riskReason: onlyFlag ? 'ANY' : undefined,
        page: 1,
        pageSize: 20,
      }),
    select: (d): RecipientOption[] =>
      d.items.map((r) => ({
        id: r.child.id,
        fullName: r.child.fullName,
        code: r.child.code,
        branches: r.branches,
      })),
    enabled: source === 'MY_BASE' && scope.branches.isSuccess,
    placeholderData: keepPreviousData,
  });
  return source === 'ALL' ? all : mine;
}

function RecipientSearch({
  selected,
  full,
  onAdd,
}: {
  selected: ReadonlyMap<string, string>;
  full: boolean;
  onAdd: (id: string, name: string) => void;
}) {
  const messages = useMessages();
  const m = messages.crm.bulk;
  const src = messages.mb.bulkSource;
  const loading = messages.common.loading;
  const { can } = useAuth();
  const canMyBase = can(PERMISSIONS.CLIENT_WORK_MANAGE);
  const [source, setSource] = useState<RecipientSource>('ALL');
  const [text, setText] = useState('');
  const [debounced, setDebounced] = useState('');
  const [onlyFlag, setOnlyFlag] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(text.trim()), 300);
    return () => clearTimeout(t);
  }, [text]);
  const search = useRecipientSearch(source, debounced, onlyFlag);
  return (
    <div className="space-y-2">
      {canMyBase ? (
        <RadioGroup
          value={source}
          onValueChange={(v) => {
            setSource(v as RecipientSource);
            setOnlyFlag(false);
          }}
          aria-label={src.label}
          className="grid-cols-2"
          data-testid="bulk-source"
        >
          <label className="flex items-center gap-2 rounded-lg border p-2 text-sm">
            <RadioGroupItem value="ALL" />
            {src.all}
          </label>
          <label className="flex items-center gap-2 rounded-lg border p-2 text-sm">
            <RadioGroupItem value="MY_BASE" />
            {src.myBase}
          </label>
        </RadioGroup>
      ) : null}
      <div className="space-y-1.5">
        <Label htmlFor="bulk-search">{m.search}</Label>
        <Input
          id="bulk-search"
          type="search"
          value={text}
          maxLength={100}
          placeholder={source === 'MY_BASE' ? src.searchPlaceholder : m.searchPlaceholder}
          onChange={(e) => setText(e.target.value)}
        />
      </div>
      <label className="flex items-center gap-2 text-sm">
        <Checkbox checked={onlyFlag} onCheckedChange={(c) => setOnlyFlag(c === true)} />
        {source === 'MY_BASE' ? src.onlyRisk : m.onlyDebt}
      </label>
      {search.isError ? (
        <ErrorState
          title={m.searchError}
          description={search.error.message}
          requestId={search.error.requestId}
          onRetry={() => void search.refetch()}
          className="py-6"
        />
      ) : search.isPending ? (
        <p role="status" className="text-sm text-muted-foreground">
          {loading}
        </p>
      ) : search.data.length === 0 ? (
        <EmptyState title={m.searchEmpty} className="py-6" />
      ) : (
        <ul className="max-h-72 divide-y overflow-y-auto rounded-lg border" aria-label={m.search}>
          {search.data.map((child) => {
            const added = selected.has(child.id);
            return (
              <li key={child.id} className="flex items-center gap-2 px-3 py-1.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm">{child.fullName}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {child.code}
                    {child.branches.length
                      ? ` · ${child.branches.map((b) => b.name).join(', ')}`
                      : ''}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={added || full}
                  aria-label={`${added ? m.added : m.add}: ${child.fullName}`}
                  onClick={() => onAdd(child.id, child.fullName)}
                >
                  {added ? null : <Plus aria-hidden />}
                  {added ? m.added : m.add}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
