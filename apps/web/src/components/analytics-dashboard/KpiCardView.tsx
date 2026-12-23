import { PERMISSIONS, type KpiCard, type KpiDrill } from '@izumrud/shared';
import { Info, Minus, TrendingDown, TrendingUp } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { stripInternalCodes } from '@/shared/lib/public-text';
import { StatusText } from './StatusText';
import { fill, formatByUnit, formatDelta, isZero, periodText, sourceLabel } from './kpi-format';

export type DrillRequest = { card: KpiCard; drill: KpiDrill };

function MethodologyPopover({ card }: { card: KpiCard }) {
  const m = useMessages();
  const t = m.ad.card;
  const mt = card.methodology;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={fill(t.methodologyOf, { label: card.label })}
        >
          <Info aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80">
        <p className="font-medium">
          {t.methodology}: {t.basis[mt.basis]}
        </p>
        <p className="text-xs text-muted-foreground">
          {t.unit}: {t.units[card.unit]}
        </p>
        <p className="text-muted-foreground">{stripInternalCodes(mt.text)}</p>
        {card.components.length > 0 ? (
          <dl className="space-y-0.5 border-t pt-2">
            {card.components.map((c) => (
              <div key={c.key} className="flex justify-between gap-3">
                <dt className="text-muted-foreground">{c.label}</dt>
                <dd className="tabular-nums">{c.value ?? '—'}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        <p className="text-xs text-muted-foreground">
          {t.source}: {sourceLabel(card.code, m)}
        </p>
      </PopoverContent>
    </Popover>
  );
}

function Dynamics({ card }: { card: KpiCard }) {
  const m = useMessages();
  const t = m.ad.card;
  const prev = card.previous;
  if (
    card.status !== 'OK' ||
    card.delta === null ||
    !prev ||
    prev.value === null ||
    prev.status !== 'OK'
  )
    return <p className="text-xs text-muted-foreground">{t.noDynamics}</p>;
  const zero = isZero(card.delta);
  const up = !card.delta.startsWith('-');
  const Icon = zero ? Minus : up ? TrendingUp : TrendingDown;
  return (
    <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
      <Icon className="size-3.5" aria-hidden />
      <span className="sr-only">{t.dynamics}: </span>
      <span className="font-medium text-foreground tabular-nums" data-testid="kpi-delta">
        {formatDelta(card.delta, card.unit, m)}
      </span>
      <span>
        {fill(t.previousValue, {
          value: formatByUnit(prev.value, card.unit),
          period: periodText(prev.period),
        })}
      </span>
    </p>
  );
}

/**
 * Карточка показателя (ТЗ 2.5.2): значение только при статусе OK, иначе подпись статуса с вопросом;
 * период, единица, источник, методика (popover), динамика к прошлому периоду, переходы к детализации.
 */
export function KpiCardView({
  card,
  onDrill,
  className,
  note,
}: {
  card: KpiCard;
  onDrill: (request: DrillRequest) => void;
  className?: string;
  note?: string;
}) {
  const m = useMessages();
  const t = m.ad.card;
  const { can } = useAuth();
  const ok = card.status === 'OK' && card.value !== null;
  const questionId = card.methodology.questionId;
  return (
    <section
      aria-label={card.label}
      data-testid={`kpi-card-${card.code}`}
      className={cn('surface flex min-w-0 flex-col gap-2 p-4', className)}
    >
      <div className="flex items-start justify-between gap-2">
        <h3 className="text-sm font-medium text-foreground/80">{card.label}</h3>
        <MethodologyPopover card={card} />
      </div>
      <p className="text-2xl font-bold tracking-tight tabular-nums break-words">
        {ok ? (
          <span data-testid="kpi-value">{formatByUnit(card.value as string, card.unit)}</span>
        ) : (
          <StatusText
            status={card.status}
            questionId={questionId}
            reason={card.reason}
            className="block text-base leading-tight font-medium"
          />
        )}
      </p>
      {note ? <p className="text-xs font-medium text-amber-700">{note}</p> : null}
      {ok ? <Dynamics card={card} /> : null}
      <p className="text-xs text-muted-foreground">
        {t.period}: {periodText(card.period)}
      </p>
      {ok && card.drills.length > 0 ? (
        <div className="mt-auto flex flex-wrap gap-2 pt-1">
          {card.drills.map((drill) => {
            const needsReports = drill.target.kind === 'REPORT_DRILL';
            const allowed = !needsReports || can(PERMISSIONS.ANALYTICS_REPORTS_READ);
            return (
              <Button
                key={drill.label}
                variant="outline"
                size="sm"
                disabled={!allowed}
                title={allowed ? undefined : t.drillNoRights}
                onClick={() => onDrill({ card, drill })}
              >
                {drill.label}
              </Button>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
