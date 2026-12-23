import type {
  CapacityLoad,
  CapacityRankingRow,
  CapacityRecommendation,
  FreeWindow,
} from '@izumrud/shared';

/**
 * Рейтинги и рекомендации производственной мощности (ТЗ 2.5.5) — чистые функции над расчётом
 * `CapacityService` (второго расчёта мощности нет). Только измеримые факты:
 *  - «наибольший резерв»: свободные часы залов (убыв.), при равенстве — свободные места в группах (убыв.),
 *    затем название; филиалы без графика доступности залов в рейтинг не входят (резерв не измерим);
 *  - «некуда расти без нового зала/времени»: порядок по загрузке залов (убыв.). Порог «некуда расти» не
 *    утверждён (Q-AN-06) — флаг `atOrAboveThreshold` выставляется только при явно переданном пороге запроса.
 */

export function loadPercentOf(load: CapacityLoad): number | null {
  return load.status === 'AVAILABLE' ? load.percent : null;
}

const byName = (a: CapacityRankingRow, b: CapacityRankingRow) => a.name.localeCompare(b.name, 'ru');

/** Резерв: свободные часы залов, затем свободные места; `null` свободных часов — вне рейтинга. */
export function rankLargestReserve(rows: readonly CapacityRankingRow[]): CapacityRankingRow[] {
  return rows
    .filter((r) => r.freeHours !== null)
    .sort(
      (a, b) =>
        (b.freeHours ?? 0) - (a.freeHours ?? 0) || b.freePlaces - a.freePlaces || byName(a, b),
    );
}

/** Ограничение роста: загрузка залов по убыванию; без измеримой загрузки — вне рейтинга. */
export function rankLimitedGrowth(
  rows: readonly CapacityRankingRow[],
  thresholdPercent: number | null,
): Array<CapacityRankingRow & { atOrAboveThreshold: boolean | null }> {
  return rows
    .filter((r) => r.loadPercent !== null)
    .sort((a, b) => Number(b.loadPercent) - Number(a.loadPercent) || byName(a, b))
    .map((r) => ({
      ...r,
      atOrAboveThreshold:
        thresholdPercent === null ? null : Number(r.loadPercent) >= thresholdPercent,
    }));
}

const hhmm = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const DAYS = ['', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];

export function windowFact(hallName: string, w: FreeWindow): string {
  return `Зал «${hallName}»: свободно ${DAYS[w.dayOfWeek]} ${hhmm(w.startMinute)}–${hhmm(w.endMinute)} (${w.minutes} мин)`;
}

export interface RecommendationInput {
  branchId: string;
  halls: Array<{ id: string; name: string; availabilityDefined: boolean }>;
  windows: FreeWindow[];
  groups: Array<{ id: string; name: string; capacity: number; enrolled: number }>;
}

/**
 * Рекомендации только из измеримых данных:
 *  - FREE_HALL_WINDOW — свободное окно зала в недельном шаблоне (график доступности минус слоты расписания);
 *  - HALL_SCHEDULE_MISSING — у зала не задан график доступности (загрузка не измерима);
 *  - GROUP_FREE_PLACES — в группе есть свободные места (лимит − записи > 0);
 *  - GROUP_OVER_LIMIT — записей больше лимита группы.
 * Порогов «достаточно/мало» нет — перечисляются факты.
 */
export function buildRecommendations(input: RecommendationInput): CapacityRecommendation[] {
  const out: CapacityRecommendation[] = [];
  for (const w of input.windows)
    out.push({
      code: 'FREE_HALL_WINDOW',
      branchId: input.branchId,
      fact: windowFact(w.hallName, w),
      hallId: w.hallId,
      groupId: null,
      window: w,
      value: w.minutes,
    });
  for (const h of input.halls)
    if (!h.availabilityDefined)
      out.push({
        code: 'HALL_SCHEDULE_MISSING',
        branchId: input.branchId,
        fact: `Зал «${h.name}»: график доступности не задан — загрузка не измерима`,
        hallId: h.id,
        groupId: null,
        window: null,
        value: null,
      });
  for (const g of input.groups) {
    if (g.capacity > g.enrolled)
      out.push({
        code: 'GROUP_FREE_PLACES',
        branchId: input.branchId,
        fact: `Группа «${g.name}»: свободных мест ${g.capacity - g.enrolled} из ${g.capacity}`,
        hallId: null,
        groupId: g.id,
        window: null,
        value: g.capacity - g.enrolled,
      });
    else if (g.enrolled > g.capacity)
      out.push({
        code: 'GROUP_OVER_LIMIT',
        branchId: input.branchId,
        fact: `Группа «${g.name}»: записей ${g.enrolled} при лимите ${g.capacity}`,
        hallId: null,
        groupId: g.id,
        window: null,
        value: g.enrolled - g.capacity,
      });
  }
  return out;
}
