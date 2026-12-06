import {
  CHILD_TIME_STEP_MINUTES,
  WEEKDAY_SHORT,
  type ChildSlotTimeInput,
  type ConditionSlotView,
  type ScheduleSlotView,
} from '@izumrud/shared';
import { minutesToTime } from './schedule';

/** Занятие группы в минутах от полуночи. */
type SlotRange = Pick<ScheduleSlotView, 'id' | 'dayOfWeek' | 'startMinute' | 'endMinute'>;

/**
 * Время ребёнка (Замечания 30.11.2026, 1.4; ADR-049): общий сдвиг от начала занятия группы
 * и точечные значения для отдельных дней. Сервер проверяет всё повторно.
 */
export interface ChildTimeState {
  /** Сдвиг начала от начала занятия группы, минут (кратен шагу 15). */
  offset: number;
  /** Абсолютное начало (минуты от полуночи) для отдельных дней. */
  overrides: Record<string, number>;
}

export const EMPTY_CHILD_TIME: ChildTimeState = { offset: 0, overrides: {} };

/** Время ребёнка нужно, если тариф короче хотя бы одного выбранного занятия группы. */
export function slotNeedsChildTime(slot: SlotRange, tariffDuration: number | null): boolean {
  return tariffDuration !== null && slot.endMinute - slot.startMinute > tariffDuration;
}

export function needsChildTime(slots: readonly SlotRange[], tariffDuration: number | null) {
  return slots.some((s) => slotNeedsChildTime(s, tariffDuration));
}

/** Допустимые начала внутри занятия группы: шаг 15 минут, ребёнок не выходит за конец занятия. */
export function startOptions(slot: SlotRange, tariffDuration: number): number[] {
  const out: number[] = [];
  for (
    let start = slot.startMinute;
    start + tariffDuration <= slot.endMinute;
    start += CHILD_TIME_STEP_MINUTES
  )
    out.push(start);
  return out;
}

/** Максимальный общий сдвиг, допустимый во всех выбранных днях. */
export function maxCommonOffset(slots: readonly SlotRange[], tariffDuration: number): number {
  const limits = slots
    .filter((s) => slotNeedsChildTime(s, tariffDuration))
    .map((s) => s.endMinute - tariffDuration - s.startMinute);
  if (limits.length === 0) return 0;
  const max = Math.min(...limits);
  return Math.floor(max / CHILD_TIME_STEP_MINUTES) * CHILD_TIME_STEP_MINUTES;
}

export function commonOffsets(slots: readonly SlotRange[], tariffDuration: number): number[] {
  const max = maxCommonOffset(slots, tariffDuration);
  const out: number[] = [];
  for (let o = 0; o <= max; o += CHILD_TIME_STEP_MINUTES) out.push(o);
  return out;
}

/** Фактическое начало ребёнка в дне с учётом общего сдвига и точечного значения. */
export function resolveStart(
  slot: SlotRange,
  tariffDuration: number,
  state: ChildTimeState,
): number {
  const options = startOptions(slot, tariffDuration);
  const override = state.overrides[slot.id];
  if (override !== undefined && options.includes(override)) return override;
  const common = slot.startMinute + state.offset;
  return options.includes(common) ? common : slot.startMinute;
}

/** childTimes для запроса: только для дней, где тариф короче занятия группы. */
export function resolveChildTimes(
  slots: readonly SlotRange[],
  tariffDuration: number | null,
  state: ChildTimeState,
): ChildSlotTimeInput[] {
  if (tariffDuration === null) return [];
  return slots
    .filter((s) => slotNeedsChildTime(s, tariffDuration))
    .map((s) => ({ slotId: s.id, childStartMinute: resolveStart(s, tariffDuration, state) }));
}

/** Начальное состояние из действующих условий услуги. */
export function stateFromConditionSlots(slots: readonly ConditionSlotView[]): ChildTimeState {
  const overrides: Record<string, number> = {};
  for (const s of slots) if (s.childStartMinute !== null) overrides[s.slotId] = s.childStartMinute;
  return { offset: 0, overrides };
}

/** «Пн 17:30–18:30» — время ребёнка, если задано, иначе всё занятие группы. */
export function conditionSlotLabel(slot: ConditionSlotView): string {
  const start = slot.childStartMinute ?? slot.startMinute;
  const end = slot.childEndMinute ?? slot.endMinute;
  return `${WEEKDAY_SHORT[slot.dayOfWeek]} ${minutesToTime(start)}–${minutesToTime(end)}`;
}

/** «Пн 17:30–18:30, Ср 17:00–18:00». */
export function conditionSlotsLabel(slots: readonly ConditionSlotView[]): string {
  if (slots.length === 0) return '—';
  return slots.map(conditionSlotLabel).join(', ');
}
