import {
  BITRIX24_INBOUND_STATUSES,
  BITRIX24_INBOUND_STATUS_LABELS,
  BITRIX24_JOURNAL_ACTIONS,
  PERMISSIONS,
  PRIMARY_CRM_PROVIDERS,
  PRIMARY_CRM_PROVIDER_LABELS,
  type Bitrix24DryRunResult,
  type Bitrix24EntityType,
  type Bitrix24InboundItemView,
  type Bitrix24InboundStatus,
  type Bitrix24JournalEntryView,
  type Bitrix24PrimaryProviderView,
  type Paginated,
  type PrimaryCrmProvider,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { Pagination } from '@/components/common/Pagination';
import { StatusBadge, type StatusTone } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import {
  bitrix24Api,
  bitrix24QueryKeys,
  type Bitrix24SettingsInput,
} from '@/shared/api/bitrix24-api';
import type { ApiError } from '@/shared/api/errors';
import { DateField } from '@/components/common/DateField';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import { DEFAULT_SAMPLE, dayEnd, dayStart, parseSample } from './bitrix24-logic';

const ALL = '__all__';

export function PanelSection({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="surface space-y-4 p-4 sm:p-5" aria-labelledby={id} id={`${id}-section`}>
      <h2 id={id} className="text-base font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

const errorText = (e: ApiError, fallback: string) => e.message || fallback;

/** Основной CRM-провайдер: смена только через явное подтверждение (confirm: true). */
export function PrimaryProviderPanel({ organizationId }: { organizationId: string }) {
  const m = useMessages().bx.primary;
  const queryClient = useQueryClient();
  const query = useQuery<Bitrix24PrimaryProviderView, ApiError>({
    queryKey: bitrix24QueryKeys.primary(organizationId),
    queryFn: () => bitrix24Api.getPrimary(organizationId),
  });
  const [picked, setPicked] = useState<PrimaryCrmProvider | null>(null);
  const change = useMutation<Bitrix24PrimaryProviderView, ApiError, PrimaryCrmProvider>({
    mutationFn: (provider) => bitrix24Api.setPrimary({ organizationId, provider, confirm: true }),
    onSuccess: (view) => {
      queryClient.setQueryData(bitrix24QueryKeys.primary(organizationId), view);
      void queryClient.invalidateQueries({
        queryKey: bitrix24QueryKeys.connection(organizationId),
      });
      setPicked(null);
      toast.success(m.changed);
    },
    onError: (e) => toast.error(errorText(e, m.failed)),
  });

  return (
    <PanelSection id="bx-primary" title={m.title}>
      <p className="text-sm text-muted-foreground">{m.hint}</p>
      {query.isLoading ? <LoadingSkeleton variant="card" /> : null}
      {query.isError ? (
        <ErrorState title={m.loadError} error={query.error} onRetry={() => void query.refetch()} />
      ) : null}
      {query.data ? (
        <PrimaryBody
          view={query.data}
          picked={picked ?? query.data.primaryProvider}
          onPick={setPicked}
          pending={change.isPending}
          onConfirm={async (provider) => {
            try {
              await change.mutateAsync(provider);
            } catch {
              /* ошибка показана уведомлением */
            }
          }}
        />
      ) : null}
    </PanelSection>
  );
}

function PrimaryBody({
  view,
  picked,
  onPick,
  onConfirm,
  pending,
}: {
  view: Bitrix24PrimaryProviderView;
  picked: PrimaryCrmProvider;
  onPick: (p: PrimaryCrmProvider) => void;
  onConfirm: (p: PrimaryCrmProvider) => Promise<void>;
  pending: boolean;
}) {
  const m = useMessages().bx.primary;
  const same = picked === view.primaryProvider;
  return (
    <div className="space-y-4">
      <p className="text-sm">
        {m.current}: <strong>{view.primaryProviderLabel}</strong>
      </p>
      <RadioGroup
        aria-label={m.group}
        value={picked}
        onValueChange={(v) => onPick(v as PrimaryCrmProvider)}
        className="gap-2"
      >
        {PRIMARY_CRM_PROVIDERS.map((p) => {
          const info = view.providers.find((x) => x.provider === p);
          return (
            <div key={p} className="flex items-center gap-2">
              <RadioGroupItem value={p} id={`bx-primary-${p}`} />
              <Label htmlFor={`bx-primary-${p}`} className="flex flex-wrap items-center gap-2">
                {PRIMARY_CRM_PROVIDER_LABELS[p]}
                {info ? (
                  <span className="text-xs font-normal text-muted-foreground">
                    {info.statusLabel}
                  </span>
                ) : null}
              </Label>
            </div>
          );
        })}
      </RadioGroup>
      <ConfirmDialog
        trigger={
          <Button type="button" variant="outline" disabled={same || pending}>
            {m.change}
          </Button>
        }
        title={m.confirmTitle}
        description={m.confirmText(view.primaryProviderLabel, PRIMARY_CRM_PROVIDER_LABELS[picked])}
        confirmLabel={m.confirmAction}
        onConfirm={() => onConfirm(picked)}
      />
      {same ? <p className="text-xs text-muted-foreground">{m.same}</p> : null}
    </div>
  );
}

const VERDICT_TONE: Record<string, StatusTone> = {
  WOULD_CREATE: 'success',
  WOULD_UPDATE: 'info',
  WOULD_LINK: 'info',
  NEEDS_REVIEW: 'warning',
  REJECTED: 'danger',
};

/** «Проверить маппинг»: пробный прогон образца на НЕсохранённых настройках формы (ничего не пишется). */
export function DryRunPanel({
  organizationId,
  getSettings,
}: {
  organizationId: string;
  /** Возвращает настройки формы или null, если форма невалидна. */
  getSettings: () => Promise<Bitrix24SettingsInput | null>;
}) {
  const bx = useMessages().bx;
  const m = bx.dryRun;
  const entityLabels = bx.events.entity;
  const [entityType, setEntityType] = useState<Bitrix24EntityType>('LEAD');
  const [entityId, setEntityId] = useState('');
  const [text, setText] = useState(DEFAULT_SAMPLE);
  const [formError, setFormError] = useState<string | null>(null);
  const [result, setResult] = useState<Bitrix24DryRunResult | null>(null);
  const run = useMutation<Bitrix24DryRunResult, ApiError>({
    mutationFn: async () => {
      const parsed = parseSample(text);
      if (!parsed.ok) throw new Error(parsed.error);
      const settings = await getSettings();
      if (!settings) throw new Error('form');
      return bitrix24Api.dryRun({
        organizationId,
        entityType,
        ...(entityId.trim() ? { entityId: entityId.trim() } : {}),
        sample: parsed.sample,
        settings,
      });
    },
    onMutate: () => {
      setFormError(null);
      setResult(null);
    },
    onSuccess: setResult,
    onError: (e) => {
      if (e.message === 'json') setFormError(m.invalidJson);
      else if (e.message === 'shape') setFormError(m.invalidShape);
      else if (e.message === 'form') setFormError(m.formInvalid);
      else setFormError(errorText(e, m.failed));
    },
  });
  const idInvalid = entityId !== '' && !/^\d{1,18}$/.test(entityId.trim());

  return (
    <PanelSection id="bx-dry" title={m.title}>
      <p className="text-sm text-muted-foreground">{m.hint}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="bx-dry-type">{m.entityType}</Label>
          <Select value={entityType} onValueChange={(v) => setEntityType(v as Bitrix24EntityType)}>
            <SelectTrigger id="bx-dry-type" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(['LEAD', 'DEAL', 'CONTACT'] as const).map((t) => (
                <SelectItem key={t} value={t}>
                  {entityLabels[t] ?? t}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="bx-dry-id">{m.entityId}</Label>
          <Input
            id="bx-dry-id"
            inputMode="numeric"
            value={entityId}
            onChange={(e) => setEntityId(e.target.value)}
            aria-invalid={idInvalid || undefined}
            aria-describedby={idInvalid ? 'bx-dry-id-err' : undefined}
          />
          {idInvalid ? (
            <p id="bx-dry-id-err" role="alert" className="text-xs font-medium text-destructive">
              {m.entityIdInvalid}
            </p>
          ) : null}
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="bx-dry-sample">{m.sample}</Label>
        <Textarea
          id="bx-dry-sample"
          value={text}
          onChange={(e) => setText(e.target.value)}
          spellCheck={false}
          rows={10}
          className="font-mono text-xs"
          aria-describedby="bx-dry-sample-hint"
        />
        <p id="bx-dry-sample-hint" className="text-xs text-muted-foreground">
          {m.sampleHint}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={() => run.mutate()} disabled={run.isPending || idInvalid}>
          {run.isPending ? m.running : m.run}
        </Button>
        <Button type="button" variant="outline" onClick={() => setText(DEFAULT_SAMPLE)}>
          {m.reset}
        </Button>
      </div>
      {formError ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {formError}
        </p>
      ) : null}
      {result ? <DryRunResultView result={result} /> : null}
    </PanelSection>
  );
}

function DryRunResultView({ result }: { result: Bitrix24DryRunResult }) {
  const bx = useMessages().bx;
  const m = bx.dryRun;
  const card = result.card;
  return (
    <div
      role="status"
      aria-label={m.resultTitle}
      className="space-y-3 rounded-lg border bg-muted/30 p-3 text-sm"
      data-testid="bx-dry-result"
    >
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge
          label={m.verdicts[result.verdict] ?? result.verdict}
          tone={VERDICT_TONE[result.verdict] ?? 'neutral'}
        />
        <span className="text-xs text-muted-foreground">{m.notWritten}</span>
      </div>
      {result.reason || result.reasonCode ? (
        <p>
          <span className="font-medium">{m.reason}:</span>{' '}
          {(result.reasonCode && m.reasons[result.reasonCode]) || result.reason}
        </p>
      ) : null}
      {result.matchedBy ? (
        <p>
          <span className="font-medium">{m.matchedBy}:</span> {m.matched[result.matchedBy]}
          {result.matchedChildId ? (
            <>
              {' '}
              <Link className="text-primary underline" to={`/children/${result.matchedChildId}`}>
                {m.matchedChild}
              </Link>
            </>
          ) : null}
        </p>
      ) : null}
      {card ? (
        <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
          <Item label={m.child}>
            {[card.child.lastName, card.child.firstName, card.child.middleName]
              .filter(Boolean)
              .join(' ')}
          </Item>
          <Item label={m.birthDate}>{card.child.birthDate}</Item>
          <Item label={m.parent}>
            {[card.parent.lastName, card.parent.firstName, card.parent.middleName]
              .filter(Boolean)
              .join(' ')}
          </Item>
          <Item label={m.phone}>{card.parent.phone}</Item>
          <Item label={m.iin}>{card.child.hasIin ? m.iinSet : m.iinNotSet}</Item>
          <Item label={m.status}>{bx.childStatus[card.status] ?? card.status}</Item>
          <Item label={m.branch}>{card.branchId}</Item>
          {card.child.comment ? <Item label={m.comment}>{card.child.comment}</Item> : null}
        </dl>
      ) : null}
    </div>
  );
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-words">{children}</dd>
    </div>
  );
}

const INBOUND_TONE: Record<Bitrix24InboundStatus, StatusTone> = {
  RECEIVED: 'info',
  PROCESSING: 'info',
  PROCESSED: 'success',
  IGNORED: 'neutral',
  FAILED_RETRY: 'warning',
  FAILED: 'danger',
};

/** Входящие события: фильтры, пагинация, ручной повтор (только canRerun и право retry). */
export function InboundEventsPanel({
  organizationId,
  onShowJournal,
}: {
  organizationId: string;
  onShowJournal: (eventId: string) => void;
}) {
  const bx = useMessages().bx;
  const m = bx.inbound;
  const { can } = useAuth();
  const canRetry = can(PERMISSIONS.INTEGRATIONS_CRM_RETRY);
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<string>(ALL);
  const [entityId, setEntityId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const query = {
    organizationId,
    status: status === ALL ? undefined : (status as Bitrix24InboundStatus),
    entityId: entityId.trim() || undefined,
    from: dayStart(from),
    to: dayEnd(to),
    page,
    pageSize: 10,
  };
  const events = useQuery<Paginated<Bitrix24InboundItemView>, ApiError>({
    queryKey: bitrix24QueryKeys.events(query),
    queryFn: () => bitrix24Api.events(query),
  });
  const [rerunId, setRerunId] = useState<string | null>(null);
  const rerun = useMutation<Bitrix24InboundItemView, ApiError, string>({
    mutationFn: (id) => bitrix24Api.rerun(id),
    onMutate: setRerunId,
    onSuccess: () => {
      toast.success(m.rerunStarted);
      void queryClient.invalidateQueries({ queryKey: ['bitrix24', 'events'] });
      void queryClient.invalidateQueries({ queryKey: ['bitrix24', 'journal'] });
    },
    onError: (e) => toast.error(errorText(e, m.rerunFailed)),
    onSettled: () => setRerunId(null),
  });
  const filtered = status !== ALL || entityId !== '' || from !== '' || to !== '';
  const reset = () => {
    setStatus(ALL);
    setEntityId('');
    setFrom('');
    setTo('');
    setPage(1);
  };
  const statusLabels = BITRIX24_INBOUND_STATUS_LABELS;

  return (
    <PanelSection id="bx-events" title={m.title}>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-1.5">
          <Label htmlFor="bx-ev-status">{m.status}</Label>
          <Select
            value={status}
            onValueChange={(v) => {
              setStatus(v);
              setPage(1);
            }}
          >
            <SelectTrigger id="bx-ev-status" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{bx.all}</SelectItem>
              {BITRIX24_INBOUND_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {statusLabels[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="bx-ev-entity">{m.entityId}</Label>
          <Input
            id="bx-ev-entity"
            value={entityId}
            onChange={(e) => {
              setEntityId(e.target.value);
              setPage(1);
            }}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="bx-ev-from">{m.from}</Label>
          <DateField
            id="bx-ev-from"
            className="w-full"
            value={from}
            onChange={(v) => {
              setFrom(v);
              setPage(1);
            }}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="bx-ev-to">{m.to}</Label>
          <DateField
            id="bx-ev-to"
            className="w-full"
            value={to}
            onChange={(v) => {
              setTo(v);
              setPage(1);
            }}
          />
        </div>
      </div>
      {filtered ? (
        <Button type="button" variant="ghost" size="sm" onClick={reset}>
          {m.reset}
        </Button>
      ) : null}
      {events.isLoading ? <LoadingSkeleton variant="table" /> : null}
      {events.isError ? (
        <ErrorState
          title={m.loadError}
          error={events.error}
          onRetry={() => void events.refetch()}
        />
      ) : null}
      {events.data && events.data.items.length === 0 ? (
        <EmptyState title={filtered ? m.emptyFiltered : m.empty} />
      ) : null}
      {events.data && events.data.items.length > 0 ? (
        <>
          <ul className="space-y-2" aria-label={m.title}>
            {events.data.items.map((item) => (
              <li
                key={item.id}
                aria-label={m.card(item.id)}
                className="space-y-2 rounded-lg border p-3 text-sm"
                data-testid={`bx-event-${item.id}`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge label={item.statusLabel} tone={INBOUND_TONE[item.status]} />
                  <span className="min-w-0 break-words text-xs text-muted-foreground">
                    {item.eventType}
                  </span>
                </div>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2 lg:grid-cols-5">
                  <Item label={m.received}>{formatDateTime(item.receivedAt)}</Item>
                  <Item label={m.entity}>
                    {item.entityType ? (m.entityTypes[item.entityType] ?? '') : ''}{' '}
                    {item.entityExternalId ?? '—'}
                  </Item>
                  <Item label={m.attempts}>{item.attempts}</Item>
                  <Item label={m.result}>{item.resultLabel ?? '—'}</Item>
                  <Item label={m.child}>
                    {item.childId ? (
                      <Link className="text-primary underline" to={`/children/${item.childId}`}>
                        {m.openChild}
                      </Link>
                    ) : (
                      '—'
                    )}
                  </Item>
                </dl>
                {item.error ? (
                  <p className="break-words text-destructive">
                    <span className="font-medium">{m.error}:</span> {item.error}
                  </p>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    className="px-0"
                    onClick={() => onShowJournal(item.id)}
                  >
                    {m.journalSteps}
                  </Button>
                  {canRetry && item.canRerun ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={rerun.isPending}
                      onClick={() => rerun.mutate(item.id)}
                    >
                      {rerunId === item.id ? m.rerunning : m.rerun}
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
          <Pagination
            page={events.data.meta.page}
            pageSize={events.data.meta.pageSize}
            total={events.data.meta.total}
            onPageChange={setPage}
            pageSizeOptions={[10]}
          />
        </>
      ) : null}
    </PanelSection>
  );
}

/** Журнал синхронизации Битрикс24 по шагам. */
export function JournalPanel({
  organizationId,
  inboundEventId,
  onClearEvent,
}: {
  organizationId: string;
  inboundEventId: string;
  onClearEvent: () => void;
}) {
  const bx = useMessages().bx;
  const m = bx.journal;
  const all = bx.all;
  const [action, setAction] = useState(ALL);
  const [status, setStatus] = useState(ALL);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const query = {
    organizationId,
    action: action === ALL ? undefined : action,
    status: status === ALL ? undefined : status,
    inboundEventId: inboundEventId || undefined,
    from: dayStart(from),
    to: dayEnd(to),
    page,
    pageSize: 10,
  };
  const journal = useQuery<Paginated<Bitrix24JournalEntryView>, ApiError>({
    queryKey: bitrix24QueryKeys.journal(query),
    queryFn: () => bitrix24Api.journal(query),
  });
  const filtered =
    action !== ALL || status !== ALL || from !== '' || to !== '' || inboundEventId !== '';

  return (
    <PanelSection id="bx-journal" title={m.title}>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-1.5">
          <Label htmlFor="bx-j-action">{m.action}</Label>
          <Select
            value={action}
            onValueChange={(v) => {
              setAction(v);
              setPage(1);
            }}
          >
            <SelectTrigger id="bx-j-action" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{all}</SelectItem>
              {Object.entries(BITRIX24_JOURNAL_ACTIONS).map(([code, label]) => (
                <SelectItem key={code} value={code}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="bx-j-status">{m.status}</Label>
          <Select
            value={status}
            onValueChange={(v) => {
              setStatus(v);
              setPage(1);
            }}
          >
            <SelectTrigger id="bx-j-status" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{all}</SelectItem>
              {Object.entries(m.statuses).map(([code, label]) => (
                <SelectItem key={code} value={code}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="bx-j-from">{bx.inbound.from}</Label>
          <DateField
            id="bx-j-from"
            className="w-full"
            value={from}
            onChange={(v) => {
              setFrom(v);
              setPage(1);
            }}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="bx-j-to">{bx.inbound.to}</Label>
          <DateField
            id="bx-j-to"
            className="w-full"
            value={to}
            onChange={(v) => {
              setTo(v);
              setPage(1);
            }}
          />
        </div>
      </div>
      {inboundEventId ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>
            {m.eventFilter}: <code className="break-all">{inboundEventId}</code>
          </span>
          <Button type="button" variant="outline" size="sm" onClick={onClearEvent}>
            {m.clearEvent}
          </Button>
        </div>
      ) : null}
      {journal.isLoading ? <LoadingSkeleton variant="table" /> : null}
      {journal.isError ? (
        <ErrorState
          title={m.loadError}
          error={journal.error}
          onRetry={() => void journal.refetch()}
        />
      ) : null}
      {journal.data && journal.data.items.length === 0 ? (
        <EmptyState title={filtered ? m.emptyFiltered : m.empty} />
      ) : null}
      {journal.data && journal.data.items.length > 0 ? (
        <>
          <ul className="space-y-2" aria-label={m.title}>
            {journal.data.items.map((e) => (
              <li key={e.id} className="space-y-1 rounded-lg border p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{e.actionLabel}</span>
                  <StatusBadge
                    label={m.statuses[e.status] ?? e.status}
                    tone={
                      e.status === 'OK'
                        ? 'success'
                        : e.status === 'DUPLICATE'
                          ? 'neutral'
                          : 'danger'
                    }
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  {formatDateTime(e.createdAt)}
                  {e.externalId ? ` · ${m.entity}: ${e.externalId}` : ''}
                </p>
                {e.error ? (
                  <p className="break-words text-destructive">
                    <span className="font-medium">{m.error}:</span> {e.error}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
          <Pagination
            page={journal.data.meta.page}
            pageSize={journal.data.meta.pageSize}
            total={journal.data.meta.total}
            onPageChange={setPage}
            pageSizeOptions={[10]}
          />
        </>
      ) : null}
    </PanelSection>
  );
}
