import { timeToMinutes, WEEKDAY_SHORT, WEEKDAYS, type WeeklySchedule } from '@izumrud/shared';
import { Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { useMessages } from '@/shared/i18n';

const pad = (n: number) => String(n).padStart(2, '0');
const hhmm = (min: number) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;

/** Следующий интервал: через час после последнего, длительностью до 2 ч, в пределах суток. */
function nextInterval(intervals: { from: string; to: string }[]) {
  const end = Math.max(...intervals.map((i) => timeToMinutes(i.to)));
  const from = end + 60;
  if (from >= 24 * 60 - 30) return null;
  return { from: hhmm(from), to: hhmm(Math.min(from + 120, 24 * 60 - 1)) };
}

/**
 * Недельный график по дням: включённый день содержит один или несколько интервалов.
 * Проверка корректности — на сервере (пересечения, порядок времени).
 */
export function WeeklyScheduleEditor({
  value,
  onChange,
  label,
}: {
  value: WeeklySchedule;
  onChange: (next: WeeklySchedule) => void;
  label: string;
}) {
  const m = useMessages().br.schedule;
  const dayOf = (d: number) => value.find((x) => x.dayOfWeek === d);
  const setDay = (d: number, intervals: { from: string; to: string }[] | null) => {
    const rest = value.filter((x) => x.dayOfWeek !== d);
    onChange(
      (intervals ? [...rest, { dayOfWeek: d, intervals }] : rest).sort(
        (a, b) => a.dayOfWeek - b.dayOfWeek,
      ),
    );
  };
  return (
    <fieldset className="space-y-2" aria-label={label}>
      <legend className="mb-1 text-sm font-medium">{label}</legend>
      {WEEKDAYS.map((d) => {
        const day = dayOf(d);
        return (
          <div key={d} className="flex flex-wrap items-center gap-2 text-sm">
            <label className="flex w-16 items-center gap-2">
              <Checkbox
                checked={Boolean(day)}
                aria-label={WEEKDAY_SHORT[d]}
                onCheckedChange={(c) => setDay(d, c ? [{ from: '09:00', to: '21:00' }] : null)}
              />
              {WEEKDAY_SHORT[d]}
            </label>
            {day ? (
              <>
                {day.intervals.map((i, idx) => (
                  <span key={idx} className="inline-flex items-center gap-1">
                    <Input
                      type="time"
                      className="h-8 w-28"
                      aria-label={`${WEEKDAY_SHORT[d]} ${m.from}`}
                      value={i.from}
                      onChange={(e) =>
                        setDay(
                          d,
                          day.intervals.map((x, k) =>
                            k === idx ? { ...x, from: e.target.value } : x,
                          ),
                        )
                      }
                    />
                    –
                    <Input
                      type="time"
                      className="h-8 w-28"
                      aria-label={`${WEEKDAY_SHORT[d]} ${m.to}`}
                      value={i.to}
                      onChange={(e) =>
                        setDay(
                          d,
                          day.intervals.map((x, k) =>
                            k === idx ? { ...x, to: e.target.value } : x,
                          ),
                        )
                      }
                    />
                    {day.intervals.length > 1 ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-8"
                        aria-label="Удалить интервал"
                        onClick={() =>
                          setDay(
                            d,
                            day.intervals.filter((_, k) => k !== idx),
                          )
                        }
                      >
                        <X aria-hidden />
                      </Button>
                    ) : null}
                  </span>
                ))}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    const next = nextInterval(day.intervals);
                    if (next) setDay(d, [...day.intervals, next]);
                  }}
                >
                  <Plus aria-hidden />
                  {m.add}
                </Button>
              </>
            ) : (
              <span className="text-muted-foreground">{m.dayOff}</span>
            )}
          </div>
        );
      })}
    </fieldset>
  );
}
