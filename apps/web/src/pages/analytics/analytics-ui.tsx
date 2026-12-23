import { DateField } from '@/components/common/DateField';
import { Label } from '@/components/ui/label';
import { useMessages } from '@/shared/i18n';

export function PeriodFields({
  from,
  to,
  onChange,
}: {
  from: string;
  to: string;
  onChange: (key: 'from' | 'to', value: string) => void;
}) {
  const t = useMessages().an;
  return (
    <>
      <div className="space-y-1">
        <Label htmlFor="an-from" className="text-[11px] text-muted-foreground">
          {t.from}
        </Label>
        <DateField
          clearable
          id="an-from"
          className="h-12"
          value={from}
          onChange={(v) => v && onChange('from', v)}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="an-to" className="text-[11px] text-muted-foreground">
          {t.to}
        </Label>
        <DateField
          clearable
          id="an-to"
          className="h-12"
          value={to}
          onChange={(v) => v && onChange('to', v)}
        />
      </div>
    </>
  );
}

/** Значение внутри KPI-карточки: число крупно, статусный текст — мелко. */
export function MetricValue({ value, ok }: { value: string; ok: boolean }) {
  return ok ? (
    <span data-testid="metric-value">{value}</span>
  ) : (
    <span
      data-testid="metric-status"
      className="block text-base leading-tight font-medium text-muted-foreground sm:text-lg"
    >
      {value}
    </span>
  );
}
