import {
  ROYALTY_SKIP_LABELS,
  type RoyaltyBatchResult,
  type RoyaltyBatchRowView,
} from '@izumrud/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatMonthRu } from '@/components/common/month-utils';
import { MonthField } from '@/components/common/MonthField';
import { StatusBadge, type StatusTone } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { royaltyApi } from '@/shared/api/royalty-api';
import { useMessages } from '@/shared/i18n';
import { ConfigureRatesButton } from './ConfigureRatesButton';
import { monthToApi, opErrorMessage, previousMonth, royaltyKeys } from './royalty-utils';

const TONE: Record<string, StatusTone> = {
  CREATED: 'success',
  EXISTS: 'info',
  NOT_ACCRUED: 'warning',
  ERROR: 'danger',
};

type Outcome = RoyaltyBatchRowView['outcome'];
const OUTCOME_ORDER: Outcome[] = ['ERROR', 'CREATED', 'NOT_ACCRUED', 'EXISTS'];
/** ERROR и CREATED раскрыты по умолчанию, остальное свёрнуто. */
const OPEN_BY_DEFAULT = new Set<Outcome>(['ERROR', 'CREATED']);

interface Group {
  key: string;
  outcome: Outcome;
  text: string;
  rows: RoyaltyBatchRowView[];
}

function reasonText(r: RoyaltyBatchRowView, fallback: string): string {
  if (r.reason) {
    const base = ROYALTY_SKIP_LABELS[r.reason];
    return r.message && r.message !== base ? `${base}. ${r.message}` : base;
  }
  return r.message ?? fallback;
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="min-w-0 rounded-lg border bg-card px-3 py-2">
      <dt className="truncate text-xs text-muted-foreground">{label}</dt>
      <dd className="text-lg font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

function GroupView({
  group,
  expanded,
  onToggle,
}: {
  group: Group;
  expanded: boolean;
  onToggle: () => void;
}) {
  const t = useMessages().fg.batch;
  const listId = `batch-group-${group.key.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
  const Icon = expanded ? ChevronDown : ChevronRight;
  return (
    <section className="min-w-0 rounded-lg border" data-testid="batch-group">
      <h4 className="m-0">
        <button
          type="button"
          className="flex w-full min-w-0 items-start gap-2 rounded-lg px-3 py-2 text-left text-sm outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50"
          aria-expanded={expanded}
          aria-controls={listId}
          onClick={onToggle}
        >
          <Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <StatusBadge
            label={t.outcomes[group.outcome] ?? group.outcome}
            tone={TONE[group.outcome] ?? 'neutral'}
          />
          <span className="min-w-0 flex-1 break-words">
            {t.groupSummary(group.rows.length, group.text)}
          </span>
        </button>
      </h4>
      {expanded ? (
        <ul id={listId} className="divide-y border-t" aria-label={t.groupOrgs(group.rows.length)}>
          {group.rows.map((r) => (
            <li
              key={r.organizationId}
              data-testid="batch-row"
              className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm"
            >
              <span className="min-w-0 break-words font-medium">{r.organizationName}</span>
              {r.reason === 'RATES_MISSING' ? (
                <ConfigureRatesButton
                  organizationId={r.organizationId}
                  label={t.ratesMissingLabel(r.organizationName)}
                />
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/** Пакетный расчёт роялти «все франчайзи за закрытый месяц» (повтор идемпотентен). */
export function BatchRoyaltyDialog({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
  const t = useMessages().fg.batch;
  const qc = useQueryClient();
  const [month, setMonth] = useState(previousMonth());
  const [result, setResult] = useState<RoyaltyBatchResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Outcome | 'ALL'>('ALL');
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const run = useMutation({
    mutationFn: () => royaltyApi.calculateAll(monthToApi(month)),
    onSuccess: (res) => {
      setResult(res);
      setFilter('ALL');
      setToggled({});
      void qc.invalidateQueries({ queryKey: royaltyKeys.all });
    },
    onError: (e) => {
      setResult(null);
      setError(opErrorMessage(e, t.failed));
    },
  });
  const valid = /^\d{4}-\d{2}$/.test(month);

  const groups = useMemo<Group[]>(() => {
    if (!result) return [];
    const map = new Map<string, Group>();
    for (const r of result.rows) {
      const text = reasonText(r, t.noReason);
      const key = `${r.outcome}|${r.reason ?? ''}|${r.reason ? '' : text}`;
      const g = map.get(key);
      if (g) g.rows.push(r);
      else
        map.set(key, {
          key,
          outcome: r.outcome,
          text:
            r.outcome === 'CREATED'
              ? t.createdText
              : r.outcome === 'EXISTS' && !r.reason && !r.message
                ? t.existsText
                : text,
          rows: [r],
        });
    }
    return [...map.values()].sort(
      (a, b) =>
        OUTCOME_ORDER.indexOf(a.outcome) - OUTCOME_ORDER.indexOf(b.outcome) ||
        b.rows.length - a.rows.length,
    );
  }, [result, t.noReason, t.createdText, t.existsText]);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const r of result?.rows ?? []) c[r.outcome] = (c[r.outcome] ?? 0) + 1;
    return c;
  }, [result]);
  const visible = filter === 'ALL' ? groups : groups.filter((g) => g.outcome === filter);
  const monthTitle = result ? formatMonthRu(result.month.slice(0, 7)) : '';

  return (
    <Dialog open onOpenChange={(o) => !run.isPending && onOpenChange(o)}>
      <DialogContent className="max-h-[90vh] min-w-0 overflow-y-auto sm:max-w-3xl">
        <DialogHeader className="min-w-0">
          <DialogTitle className="break-words">{t.title}</DialogTitle>
          <DialogDescription className="break-words">{t.description}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            if (valid) run.mutate();
          }}
        >
          <div className="min-w-0 space-y-1.5">
            <span className="text-sm font-medium" id="batch-month-label">
              {t.month}
            </span>
            <MonthField value={month} onChange={setMonth} label={t.month} />
          </div>
          <Button
            type="submit"
            className="w-full sm:w-auto"
            disabled={!valid || run.isPending}
            data-testid="batch-run"
          >
            {run.isPending ? t.running : t.run}
          </Button>
        </form>
        {!valid ? <p className="text-xs text-muted-foreground">{t.monthRequired}</p> : null}
        {error ? (
          <p
            role="alert"
            className="text-sm font-medium text-destructive"
            data-testid="batch-error"
          >
            {error}
          </p>
        ) : null}
        {result ? (
          <div className="min-w-0 space-y-3" aria-live="polite" data-testid="batch-result">
            <h3 className="text-sm font-semibold">{t.resultTitle(monthTitle)}</h3>
            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              <Stat label={t.organizations} value={result.totals.organizations} />
              <Stat label={t.created} value={result.totals.created} />
              <Stat label={t.existing} value={result.totals.existing} />
              <Stat label={t.notAccrued} value={result.totals.notAccrued} />
              <Stat label={t.errors} value={result.totals.errors} />
            </dl>
            <div role="group" aria-label={t.filterLabel} className="flex flex-wrap gap-2">
              {(['ALL', ...OUTCOME_ORDER] as const)
                .filter((o) => o === 'ALL' || (counts[o] ?? 0) > 0)
                .map((o) => (
                  <Button
                    key={o}
                    type="button"
                    size="sm"
                    variant={filter === o ? 'default' : 'outline'}
                    aria-pressed={filter === o}
                    onClick={() => setFilter(o)}
                  >
                    {o === 'ALL' ? t.filterAll : (t.outcomes[o] ?? o)}
                    {` (${o === 'ALL' ? result.rows.length : (counts[o] ?? 0)})`}
                  </Button>
                ))}
            </div>
            <div className="space-y-2">
              {visible.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t.noRows}</p>
              ) : (
                visible.map((g) => (
                  <GroupView
                    key={g.key}
                    group={g}
                    expanded={toggled[g.key] ?? OPEN_BY_DEFAULT.has(g.outcome)}
                    onToggle={() =>
                      setToggled((s) => ({
                        ...s,
                        [g.key]: !(s[g.key] ?? OPEN_BY_DEFAULT.has(g.outcome)),
                      }))
                    }
                  />
                ))
              )}
            </div>
          </div>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t.close}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
