import {
  DEFAULT_LOCALE,
  DEFAULT_TIME_ZONE,
  LIFECYCLE_EVENT_TYPES,
  PERMISSIONS,
  type LeaveReasonSource,
  type LeaveReasonView,
  type PermissionCode,
  type LifecycleEvent,
  type LifecycleEventType,
} from '@izumrud/shared';

export function fill(template: string, values: Record<string, string | number>) {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ''));
}

/** Группы чипов фильтра ленты: близкие по смыслу типы событий выбираются вместе. */
export const FILTER_GROUPS = {
  card: ['CHILD_CREATED', 'STATUS_CHANGED', 'CARD_CHANGED'],
  trials: ['TRIAL_BOOKED', 'TRIAL_RESULT', 'TRIAL_FEEDBACK'],
  services: ['SERVICE_SOLD', 'SERVICE_ENDED', 'SERVICE_TRANSFER', 'RECALCULATION'],
  leave: ['EXPULSION', 'LEAVE_REASON'],
  finance: ['PAYMENT', 'DEBT_MONTH_END', 'VACATION_RECALC'],
  attendance: ['ATTENDANCE_MONTH'],
  work: ['RESPONSIBLE_ASSIGNED', 'RESPONSIBLE_ENDED', 'WORK_STATUS', 'CONTACT'],
  other: ['RANK_ASSIGNED', 'CRM_ACTION'],
} as const satisfies Record<string, readonly LifecycleEventType[]>;
export type FilterGroup = keyof typeof FILTER_GROUPS;
export const FILTER_GROUP_KEYS = Object.keys(FILTER_GROUPS) as FilterGroup[];

/** Все типы покрыты ровно одной группой (проверяется тестом). */
export function groupOfType(type: LifecycleEventType): FilterGroup {
  return FILTER_GROUP_KEYS.find((g) =>
    (FILTER_GROUPS[g] as readonly LifecycleEventType[]).includes(type),
  )!;
}

/** Группы, в которых хотя бы один тип доступен пользователю. */
export function visibleGroups(hiddenTypes: readonly LifecycleEventType[]): FilterGroup[] {
  const hidden = new Set(hiddenTypes);
  return FILTER_GROUP_KEYS.filter((g) => FILTER_GROUPS[g].some((t) => !hidden.has(t)));
}

/** Типы событий для запроса по выбранным группам (без скрытых — сервер их всё равно не вернёт). */
export function typesForGroups(
  groups: readonly FilterGroup[],
  hiddenTypes: readonly LifecycleEventType[] = [],
): LifecycleEventType[] {
  const hidden = new Set(hiddenTypes);
  return LIFECYCLE_EVENT_TYPES.filter((t) => groups.includes(groupOfType(t)) && !hidden.has(t));
}

export function parseGroups(raw: string | null): FilterGroup[] {
  if (!raw) return [];
  const keys = new Set(FILTER_GROUP_KEYS as string[]);
  return raw.split(',').filter((k): k is FilterGroup => keys.has(k));
}

const monthOfInstant = new Intl.DateTimeFormat('en-CA', {
  timeZone: DEFAULT_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
});

/**
 * Месяц события (YYYY-MM): для событий «по дате» — месяц бизнес-даты, иначе месяц момента в зоне
 * Asia/Almaty (а не в зоне браузера).
 */
export function monthKey(event: Pick<LifecycleEvent, 'at' | 'date'>): string {
  if (event.date && /^\d{4}-\d{2}/.test(event.date)) return event.date.slice(0, 7);
  const d = new Date(event.at);
  if (Number.isNaN(d.getTime())) return '0000-00';
  const parts = monthOfInstant.formatToParts(d);
  const y = parts.find((p) => p.type === 'year')?.value ?? '0000';
  const m = parts.find((p) => p.type === 'month')?.value ?? '00';
  return `${y}-${m}`;
}

const monthTitle = new Intl.DateTimeFormat(DEFAULT_LOCALE, {
  timeZone: 'UTC',
  month: 'long',
  year: 'numeric',
});

/** «Декабрь 2026 г.» для YYYY-MM. */
export function monthLabel(key: string): string {
  const d = new Date(`${key}-01T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return key;
  const s = monthTitle.format(d);
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export interface MonthGroup<T> {
  key: string;
  label: string;
  items: T[];
}

const localInstant = new Intl.DateTimeFormat('en-CA', {
  timeZone: DEFAULT_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/**
 * Единая дата события для сортировки (`YYYY-MM-DDTHH:mm:ss`): бизнес-дата для событий «по дате»
 * (как в подписи и в группировке по месяцам), иначе момент в зоне Asia/Almaty.
 */
export function eventSortKey(event: Pick<LifecycleEvent, 'at' | 'date'>): string {
  if (event.date && /^\d{4}-\d{2}-\d{2}/.test(event.date))
    return `${event.date.slice(0, 10)}T00:00:00`;
  const d = new Date(event.at);
  if (Number.isNaN(d.getTime())) return '0000-00-00T00:00:00';
  const p = Object.fromEntries(localInstant.formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`;
}

/** Сортировка по единой дате события (стабильная: при равенстве сохраняется порядок сервера). */
export function sortEvents<T extends Pick<LifecycleEvent, 'at' | 'date'>>(
  events: readonly T[],
  order: 'asc' | 'desc',
): T[] {
  const dir = order === 'asc' ? 1 : -1;
  return events
    .map((e, i) => ({ e, i, k: eventSortKey(e) }))
    .sort((a, b) => (a.k < b.k ? -dir : a.k > b.k ? dir : a.i - b.i))
    .map((x) => x.e);
}

/**
 * Группировка по месяцам: события сортируются по единой дате, заголовок каждого месяца — один раз
 * (даже если сервер отдал события с бизнес-датой и моментом вперемешку).
 */
export function groupByMonth<T extends Pick<LifecycleEvent, 'at' | 'date'>>(
  events: readonly T[],
  order: 'asc' | 'desc' = 'desc',
): MonthGroup<T>[] {
  const groups = new Map<string, MonthGroup<T>>();
  for (const e of sortEvents(events, order)) {
    const key = monthKey(e);
    const group = groups.get(key);
    if (group) group.items.push(e);
    else groups.set(key, { key, label: monthLabel(key), items: [e] });
  }
  return [...groups.values()];
}

/** Склейка страниц «Показать ещё» без дублей (id события стабилен). */
export function mergePages<T extends { id: string }>(pages: readonly { items: T[] }[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const p of pages)
    for (const e of p.items)
      if (!seen.has(e.id)) {
        seen.add(e.id);
        out.push(e);
      }
  return out;
}

/** Проверка формы причины ухода (ТЗ 2.4.1): ADMIN — только по справочнику; PARENT — пункт и/или текст. */
export function validateLeaveReason(
  source: LeaveReasonSource,
  reasonId: string | null,
  comment: string,
): 'adminRequired' | 'parentRequired' | null {
  if (source === 'ADMIN') return reasonId ? null : 'adminRequired';
  return reasonId || comment.trim() ? null : 'parentRequired';
}

/** id блока причин ухода по отчислению (переход из ленты). */
export const leaveReasonsAnchor = (expulsionId: string) => `leave-reasons-${expulsionId}`;

export const leaveReasonsKey = (childId: string) => ['children', childId, 'leave-reasons'] as const;

/** Вкладка видна при праве на ленту или на внесение причин ухода (сервер проверяет область). */
export function canSeeLifecycleTab(can: (p: PermissionCode) => boolean) {
  return can(PERMISSIONS.CHILDREN_LIFECYCLE_READ) || can(PERMISSIONS.CLIENT_WORK_MANAGE);
}

export const LEAVE_REASON_NAME_MAX = 120;

export function validateReasonName(name: string): 'nameRequired' | 'nameTooLong' | null {
  const v = name.trim();
  if (!v) return 'nameRequired';
  if (v.length > LEAVE_REASON_NAME_MAX) return 'nameTooLong';
  return null;
}

/**
 * Новый порядок активных причин после перемещения `id` на одну позицию: возвращает только
 * изменившиеся sortOrder (1..n), чтобы обойтись минимумом PATCH-запросов.
 */
export function reorderPatches(
  active: readonly Pick<LeaveReasonView, 'id' | 'sortOrder'>[],
  id: string,
  dir: -1 | 1,
): { id: string; sortOrder: number }[] {
  const idx = active.findIndex((r) => r.id === id);
  const target = idx + dir;
  if (idx < 0 || target < 0 || target >= active.length) return [];
  const next = [...active];
  [next[idx], next[target]] = [next[target]!, next[idx]!];
  return next
    .map((r, i) => ({ id: r.id, sortOrder: i + 1, before: r.sortOrder }))
    .filter((r) => r.sortOrder !== r.before)
    .map(({ id: rid, sortOrder }) => ({ id: rid, sortOrder }));
}
