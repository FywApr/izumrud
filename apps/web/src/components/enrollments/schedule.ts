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

/** Кратко: «Пн, Ср 17:00» (время — если у всех слотов одинаковое). */
export function slotsSummary(
  slots: readonly Pick<ScheduleSlotView, 'dayOfWeek' | 'startMinute' | 'endMinute'>[],
): string {
  if (slots.length === 0) return '—';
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
