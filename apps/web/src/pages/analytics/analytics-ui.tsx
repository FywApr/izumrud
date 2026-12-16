import { Input } from '@/components/ui/input';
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
        <Input
          id="an-from"
          type="date"
          className="h-12"
          value={from}
          onChange={(e) => e.target.value && onChange('from', e.target.value)}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="an-to" className="text-[11px] text-muted-foreground">
          {t.to}
        </Label>
        <Input
          id="an-to"
          type="date"
          className="h-12"
          value={to}
          onChange={(e) => e.target.value && onChange('to', e.target.value)}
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
