/**
 * Производственная мощность филиала (ТЗ 2.1.16 [ЗЕЛ], 2.5.5) — чистые функции без БД.
 * Доступные часы — только из графика доступности зала; занятые — из регулярного расписания групп.
 * Ничего не выдумывается: без графика доступные часы неизвестны (null), загрузка — «Нет данных».
 */
import { weeklyMinutes, type CapacityLoad, type WeeklySchedule } from '@izumrud/shared';

export interface CapacityHall {
  id: string;
  /** Начало использования (YYYY-MM-DD); null — с даты создания зала. */
  usedFrom: string | null;
  usedTo: string | null;
  createdOn: string;
  availability: WeeklySchedule | null;
}

export interface CapacitySlot {
  hallId: string;
  dayOfWeek: number;
  startMinute: number;
  endMinute: number;
  /** Дата появления слота в расписании и архивирования (YYYY-MM-DD). */
  createdOn: string;
  archivedOn: string | null;
}

export interface HallHours {
  availableMinutes: number | null;
  occupiedMinutes: number;
}

/** Максимальная длина периода расчёта, дней. */
export const MAX_CAPACITY_DAYS = 366;

function* eachDate(from: string, to: string): Generator<{ date: string; dayOfWeek: number }> {
  const d = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (d <= end) {
    const iso = d.toISOString().slice(0, 10);
    const dow = d.getUTCDay() === 0 ? 7 : d.getUTCDay();
    yield { date: iso, dayOfWeek: dow };
    d.setUTCDate(d.getUTCDate() + 1);
  }
}

export function periodDays(from: string, to: string): number {
  return (
    Math.round(
      (new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) /
        86_400_000,
    ) + 1
  );
}

/** Зал используется в дату: между началом использования и окончанием (включительно). */
export function hallInUse(hall: CapacityHall, date: string): boolean {
  const start = hall.usedFrom ?? hall.createdOn;
  return start <= date && (hall.usedTo === null || date <= hall.usedTo);
}

/**
 * Часы зала за период. Доступные: сумма интервалов графика по дням использования зала;
 * занятые: внутри сформированного календаря — фактические занятия (с исключениями), вне его —
 * проекция версий регулярного шаблона, действовавших в дату.
 */
/** Сформированный календарь занятий филиала: даты, за которые занятость берётся из `lessons`. */
export interface CalendarWindow {
  from: string;
  to: string;
}

/** Минуты запланированных занятий (не отменённых, не праздничных, не перенесённых) по залу и дате. */
export type LessonMinutes = ReadonlyMap<string, number>;
export const lessonKey = (hallId: string, date: string) => `${hallId}:${date}`;

export function hallHours(
  hall: CapacityHall,
  slots: readonly CapacitySlot[],
  from: string,
  to: string,
  calendar: CalendarWindow | null = null,
  lessons: LessonMinutes = new Map(),
): HallHours {
  let available: number | null = hall.availability ? 0 : null;
  let occupied = 0;
  const own = slots.filter((s) => s.hallId === hall.id);
  for (const { date, dayOfWeek } of eachDate(from, to)) {
    if (available !== null && hallInUse(hall, date))
      available += weeklyMinutes(hall.availability as WeeklySchedule, dayOfWeek);
    // Внутри сформированного календаря — фактические занятия: отмены и праздники не занимают
    // зал, перенос учитывается один раз (исходное занятие «Перенесено» не считается).
    if (calendar && calendar.from <= date && date <= calendar.to) {
      occupied += lessons.get(lessonKey(hall.id, date)) ?? 0;
      continue;
    }
    for (const s of own)
      if (
        s.dayOfWeek === dayOfWeek &&
        s.createdOn <= date &&
        (s.archivedOn === null || date < s.archivedOn)
      )
        occupied += s.endMinute - s.startMinute;
  }
  return { availableMinutes: available, occupiedMinutes: occupied };
}

export const toHours = (minutes: number) => Math.round((minutes / 60) * 10) / 10;

/** Загрузка = занятые / доступные × 100% (ТЗ 2.1.16). */
export function loadOf(availableMinutes: number | null, occupiedMinutes: number): CapacityLoad {
  if (availableMinutes === null)
    return { status: 'NO_DATA', reason: 'График доступности зала не задан' };
  if (availableMinutes === 0) return { status: 'NO_AVAILABLE_TIME' };
  return {
    status: 'AVAILABLE',
    percent: Math.round((occupiedMinutes / availableMinutes) * 1000) / 10,
  };
}

/**
 * Сводная загрузка филиала: только по залам с заданным графиком (занятость залов без графика
 * в знаменатель не попадает). Нет ни одного графика — «Нет данных».
 */
export function branchLoad(halls: readonly HallHours[]): {
  availableMinutes: number | null;
  occupiedMinutes: number;
  load: CapacityLoad;
} {
  const defined = halls.filter((h) => h.availableMinutes !== null);
  const occupiedMinutes = halls.reduce((sum, h) => sum + h.occupiedMinutes, 0);
  if (defined.length === 0)
    return {
      availableMinutes: null,
      occupiedMinutes,
      load: { status: 'NO_DATA', reason: 'Ни для одного зала не задан график доступности' },
    };
  const available = defined.reduce((sum, h) => sum + (h.availableMinutes ?? 0), 0);
  const occupiedDefined = defined.reduce((sum, h) => sum + h.occupiedMinutes, 0);
  return { availableMinutes: available, occupiedMinutes, load: loadOf(available, occupiedDefined) };
}

/** Заполнение групп: записи (услуги) и свободные места; лимит группы — из карточки группы. */
export function groupFill(groups: readonly { capacity: number; enrolled: number }[]) {
  return {
    count: groups.length,
    capacity: groups.reduce((s, g) => s + g.capacity, 0),
    enrollments: groups.reduce((s, g) => s + g.enrolled, 0),
    freePlaces: groups.reduce((s, g) => s + Math.max(g.capacity - g.enrolled, 0), 0),
  };
}

export interface FreeInterval {
  dayOfWeek: number;
  startMinute: number;
  endMinute: number;
}

const toMinutes = (hhmm: string): number => {
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  return h * 60 + m;
};

/**
 * Свободные окна зала в недельном шаблоне (ТЗ 2.5.5, измеримые рекомендации): интервалы графика доступности
 * минус занятые слоты регулярного расписания; окна короче `minMinutes` отбрасываются. Без графика — пусто
 * (доступное время неизвестно, а не «весь день свободен»).
 */
export function freeWindows(
  availability: WeeklySchedule | null,
  slots: readonly { dayOfWeek: number; startMinute: number; endMinute: number }[],
  minMinutes: number,
): FreeInterval[] {
  if (!availability) return [];
  const out: FreeInterval[] = [];
  for (const day of availability) {
    const busy = slots
      .filter((s) => s.dayOfWeek === day.dayOfWeek)
      .map((s) => [s.startMinute, s.endMinute] as const)
      .sort((a, b) => a[0] - b[0]);
    for (const iv of day.intervals) {
      let cursor = toMinutes(iv.from);
      const end = toMinutes(iv.to);
      for (const [bs, be] of busy) {
        if (be <= cursor || bs >= end) continue;
        if (bs - cursor >= minMinutes && bs > cursor)
          out.push({ dayOfWeek: day.dayOfWeek, startMinute: cursor, endMinute: bs });
        cursor = Math.max(cursor, be);
      }
      if (end - cursor >= minMinutes && end > cursor)
        out.push({ dayOfWeek: day.dayOfWeek, startMinute: cursor, endMinute: end });
    }
  }
  return out.sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.startMinute - b.startMinute);
}
