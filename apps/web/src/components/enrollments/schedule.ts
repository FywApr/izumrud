import { WEEKDAY_SHORT, type ScheduleSlotView } from '@izumrud/shared';

/** Минуты от полуночи → «ЧЧ:ММ». */
export function minutesToTime(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function slotLabel(slot: Pick<ScheduleSlotView, 'dayOfWeek' | 'startMinute' | 'endMinute'>) {
  return `${WEEKDAY_SHORT[slot.dayOfWeek]} ${minutesToTime(slot.startMinute)}–${minutesToTime(slot.endMinute)}`;
}

type SummarySlot = Pick<ScheduleSlotView, 'dayOfWeek' | 'startMinute' | 'endMinute'> & {
  childStartMinute?: number | null;
  childEndMinute?: number | null;
};

/**
 * Кратко: «Пн, Ср 17:00» (время — если у всех слотов одинаковое). Если у ребёнка своё время
 * (Замечания 30.11.2026, 1.4) — «Пн 17:30–18:30, Ср 17:00–18:00».
 */
export function slotsSummary(slots: readonly SummarySlot[]): string {
  if (slots.length === 0) return '—';
  if (
    slots.some(
      (s) => typeof s.childStartMinute === 'number' && typeof s.childEndMinute === 'number',
    )
  ) {
    return slots
      .map((s) =>
        slotLabel({
          dayOfWeek: s.dayOfWeek,
          startMinute: s.childStartMinute ?? s.startMinute,
          endMinute: s.childEndMinute ?? s.endMinute,
        }),
      )
      .join(', ');
  }
  const days = slots.map((s) => WEEKDAY_SHORT[s.dayOfWeek]).join(', ');
  const starts = new Set(slots.map((s) => s.startMinute));
  return starts.size === 1 ? `${days} · ${minutesToTime(slots[0]!.startMinute)}` : days;
}

/** Сегодня в зоне сети (Asia/Almaty) — дата по умолчанию в формах. */
export function todayAlmaty(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Almaty',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}
