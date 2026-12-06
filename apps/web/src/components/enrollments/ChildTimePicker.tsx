import { WEEKDAY_SHORT, type ScheduleSlotView } from '@izumrud/shared';
import { Clock } from 'lucide-react';
import { useId } from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useMessages } from '@/shared/i18n';
import {
  commonOffsets,
  needsChildTime,
  resolveStart,
  slotNeedsChildTime,
  startOptions,
  type ChildTimeState,
} from './child-time';
import { minutesToTime } from './schedule';

interface ChildTimePickerProps {
  /** Выбранные дни (занятия группы). */
  slots: readonly Pick<ScheduleSlotView, 'id' | 'dayOfWeek' | 'startMinute' | 'endMinute'>[];
  /** Длительность занятия по тарифу, минут. */
  tariffDuration: number | null;
  value: ChildTimeState;
  onChange: (value: ChildTimeState) => void;
}

/**
 * Время начала занятия ребёнка (Замечания 30.11.2026, 1.4): показывается, только если тариф
 * короче занятия группы. Общее время для всех дней и точечное изменение для отдельного дня.
 */
export function ChildTimePicker({ slots, tariffDuration, value, onChange }: ChildTimePickerProps) {
  const m = useMessages().en.cf;
  const uid = useId();
  if (tariffDuration === null || !needsChildTime(slots, tariffDuration)) return null;
  const shortest = Math.min(...slots.map((s) => s.endMinute - s.startMinute));
  const sameStart = new Set(slots.map((s) => s.startMinute)).size === 1;
  const offsets = commonOffsets(slots, tariffDuration);
  const sorted = [...slots].sort((a, b) => a.dayOfWeek - b.dayOfWeek);
  const offsetLabel = (o: number) =>
    sameStart ? `${minutesToTime(slots[0]!.startMinute + o)}` : `${m.childTimeCommon}: +${o} мин`;
  return (
    <section
      className="space-y-3 rounded-xl border border-border/70 bg-muted/30 p-3"
      aria-label={m.childTimeTitle}
      data-testid="child-time"
    >
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <Clock className="size-4 text-primary" aria-hidden />
        {m.childTimeTitle}
      </h3>
      <p className="text-xs text-muted-foreground">{m.childTimeHint(tariffDuration, shortest)}</p>
      <div className="space-y-1.5">
        <Label htmlFor={`${uid}-common`}>{m.childTimeCommon}</Label>
        <Select
          value={String(value.offset)}
          onValueChange={(v) => onChange({ offset: Number(v), overrides: {} })}
        >
          <SelectTrigger
            id={`${uid}-common`}
            className="w-full sm:w-48"
            aria-label={m.childTimeCommon}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {offsets.map((o) => (
              <SelectItem key={o} value={String(o)}>
                {offsetLabel(o)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <ul className="space-y-2">
        {sorted.map((slot) => {
          if (!slotNeedsChildTime(slot, tariffDuration)) return null;
          const start = resolveStart(slot, tariffDuration, value);
          const overridden = value.overrides[slot.id] !== undefined;
          const day = WEEKDAY_SHORT[slot.dayOfWeek] ?? '';
          return (
            <li
              key={slot.id}
              className="flex min-w-0 flex-wrap items-center gap-2 text-sm"
              data-testid="child-time-day"
            >
              <span className="w-10 shrink-0 font-medium">{day}</span>
              <Select
                value={String(start)}
                onValueChange={(v) =>
                  onChange({ ...value, overrides: { ...value.overrides, [slot.id]: Number(v) } })
                }
              >
                <SelectTrigger className="w-28" aria-label={m.childTimeForDay(day)}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {startOptions(slot, tariffDuration).map((o) => (
                    <SelectItem key={o} value={String(o)}>
                      {minutesToTime(o)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <span className="text-muted-foreground tabular-nums">
                {m.childTimeResult(minutesToTime(start), minutesToTime(start + tariffDuration))}
              </span>
              {overridden ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    const { [slot.id]: _removed, ...rest } = value.overrides;
                    void _removed;
                    onChange({ ...value, overrides: rest });
                  }}
                >
                  {m.childTimeReset}
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
