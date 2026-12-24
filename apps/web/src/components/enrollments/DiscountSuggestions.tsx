import {
  DISCOUNT_TYPE_LABELS,
  type DiscountInput,
  type UnavailableDiscount,
} from '@izumrud/shared';
import { Info, Sparkles } from 'lucide-react';
import { Link } from 'react-router';
import { cn } from '@/lib/utils';
import { useMessages } from '@/shared/i18n';
import { formatDate } from '@/shared/lib/format';
import {
  optionSelected,
  optionToInput,
  type DiscountField,
  type SuggestionOption,
} from './discount';

interface DiscountSuggestionsProps {
  options: SuggestionOption[];
  unavailable: UnavailableDiscount[];
  childId: string | null;
  value: DiscountInput;
  onPick: (input: DiscountInput) => void;
  loading?: boolean;
  /** Подсказка о preselect: значения подставлены автоматически. */
  autoApplied?: boolean;
}

/** Поля, которых не хватает у предложения; родственник «Семейной» уже выбран в самом варианте. */
function missingOf(option: SuggestionOption): DiscountField[] {
  return option.suggestion.missingFields.filter(
    (f) => !(f === 'relativeChildId' && option.relative),
  );
}

/**
 * Предложенные скидки из профиля ребёнка и семьи (С1–С3, ADR-090): выбирается ровно одна,
 * скидки не суммируются. Недоступные основания — подсказкой с причиной.
 */
export function DiscountSuggestions({
  options,
  unavailable,
  childId,
  value,
  onPick,
  loading,
  autoApplied,
}: DiscountSuggestionsProps) {
  const d = useMessages().disc;
  if (options.length === 0 && unavailable.length === 0)
    return loading ? (
      <p className="text-xs text-muted-foreground" role="status">
        {d.suggestions.loading}
      </p>
    ) : null;
  return (
    <div className="space-y-3 rounded-xl border border-border/70 bg-muted/30 p-3 sm:p-4">
      {options.length > 0 ? (
        <div className="space-y-2">
          <p className="flex items-center gap-2 text-sm font-medium" id="discount-suggestions">
            <Sparkles className="size-4 text-primary" aria-hidden />
            {d.suggestions.title}
          </p>
          <ul
            className="grid gap-2 sm:grid-cols-2"
            aria-labelledby="discount-suggestions"
            data-testid="discount-suggestions"
          >
            {options.map((o) => {
              const s = o.suggestion;
              const selected = optionSelected(o, value);
              const missing = missingOf(o);
              const title =
                s.source === 'FAMILY_AUTO'
                  ? o.relative
                    ? d.suggestions.family(o.relative.fullName)
                    : d.suggestions.familyNoName
                  : `${d.suggestions.profile}: ${DISCOUNT_TYPE_LABELS[s.type]}`;
              return (
                <li key={o.key} className="min-w-0">
                  <button
                    type="button"
                    aria-pressed={selected}
                    onClick={() => onPick(optionToInput(o))}
                    className={cn(
                      'flex h-full w-full flex-col items-start gap-1 rounded-xl border bg-card p-3 text-left text-sm transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                      selected
                        ? 'border-primary ring-1 ring-primary'
                        : 'border-border hover:border-primary/50',
                    )}
                  >
                    <span className="font-medium break-words">{title}</span>
                    <span className="text-xs text-muted-foreground">
                      {s.percent
                        ? d.suggestions.percentValue(s.percent)
                        : d.suggestions.percentMissing}
                      {s.validUntil
                        ? ` · ${d.suggestions.until(formatDate(s.validUntil, { timeZone: 'UTC' }))}`
                        : ''}
                    </span>
                    {missing.length > 0 ? (
                      <span className="text-xs text-amber-700">
                        {d.suggestions.missing(missing.map((f) => d.fieldNames[f]).join(', '))}
                      </span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="text-xs text-muted-foreground">
            {options.length > 1 ? `${d.suggestions.pick} ` : ''}
            {d.suggestions.onlyOne}
            {autoApplied ? ` ${d.suggestions.applied}` : ''}
          </p>
        </div>
      ) : null}
      {unavailable.length > 0 ? (
        <div className="space-y-1.5">
          <p className="flex items-center gap-2 text-sm font-medium">
            <Info className="size-4 text-muted-foreground" aria-hidden />
            {d.suggestions.unavailableTitle}
          </p>
          <ul className="space-y-1 text-sm" data-testid="discount-unavailable">
            {unavailable.map((u) => (
              <li key={`${u.basisId ?? u.type}:${u.code}`} className="text-muted-foreground">
                {DISCOUNT_TYPE_LABELS[u.type]}: {u.message}
                {childId ? (
                  <>
                    {' '}
                    <Link
                      className="text-primary hover:underline"
                      to={`/children/${childId}?tab=${
                        u.code === 'DOCUMENT_MISSING' || u.code === 'DOCUMENT_EXPIRED'
                          ? 'documents'
                          : 'services'
                      }`}
                    >
                      {u.code === 'DOCUMENT_MISSING' || u.code === 'DOCUMENT_EXPIRED'
                        ? `${d.suggestions.uploadCertificate} — ${d.suggestions.openDocuments.toLowerCase()}`
                        : d.suggestions.openDiscounts}
                    </Link>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
