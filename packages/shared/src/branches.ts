/**
 * Модуль «Филиалы» (ТЗ 2.1.14–2.1.17): реестр и карточка, характеристика, производственная мощность,
 * оснащение. Показатели, источник которых ещё не подключён, передаются явным состоянием
 * («нет данных» ≠ «ноль»).
 */
import type { IntegrationData } from './children.js';
import type { PageMeta } from './api.js';

// ---------------------------------------------------------------------------
// Общие типы
// ---------------------------------------------------------------------------
export const BRANCH_TYPES = ['OWN', 'FRANCHISE'] as const;
export type BranchType = (typeof BRANCH_TYPES)[number];
/** Тип филиала = тип организации-владельца (ТЗ 2.1.14, 2.5.9). */
export const BRANCH_TYPE_LABELS: Record<BranchType, string> = {
  OWN: 'Собственный',
  FRANCHISE: 'Франчайзинговый',
};

export const BRANCH_STATUSES = ['ACTIVE', 'ARCHIVED'] as const;
export type BranchStatus = (typeof BRANCH_STATUSES)[number];
export const BRANCH_STATUS_LABELS: Record<BranchStatus, string> = {
  ACTIVE: 'Действует',
  ARCHIVED: 'Архив',
};

/** Интервал времени "HH:MM" (зона филиала). */
export interface TimeInterval {
  from: string;
  to: string;
}
/** Недельный график: часы работы филиала или доступность зала. День ISO: 1 — пн … 7 — вс. */
export interface WeeklyDay {
  dayOfWeek: number;
  intervals: TimeInterval[];
}
export type WeeklySchedule = WeeklyDay[];

export const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$|^24:00$/;

/** Минуты от полуночи для "HH:MM". */
export function timeToMinutes(value: string): number {
  const [h, m] = value.split(':').map(Number) as [number, number];
  return h * 60 + m;
}

/**
 * Проверка недельного графика: дни 1–7 без повторов, интервалы «с < по» без пересечений.
 * Возвращает текст ошибки или null.
 */
export function weeklyScheduleError(schedule: WeeklySchedule): string | null {
  const days = new Set<number>();
  for (const day of schedule) {
    if (!Number.isInteger(day.dayOfWeek) || day.dayOfWeek < 1 || day.dayOfWeek > 7)
      return 'День недели — от 1 до 7';
    if (days.has(day.dayOfWeek)) return 'День недели указан дважды';
    days.add(day.dayOfWeek);
    const ranges = day.intervals.map((i) => {
      if (!TIME_PATTERN.test(i.from) || !TIME_PATTERN.test(i.to)) return null;
      return [timeToMinutes(i.from), timeToMinutes(i.to)] as const;
    });
    if (ranges.some((r) => r === null)) return 'Время — в формате ЧЧ:ММ';
    const sorted = (ranges as (readonly [number, number])[]).slice().sort((a, b) => a[0] - b[0]);
    for (let i = 0; i < sorted.length; i++) {
      if (sorted[i]![0] >= sorted[i]![1]) return 'Начало интервала должно быть раньше окончания';
      if (i > 0 && sorted[i]![0] < sorted[i - 1]![1]) return 'Интервалы пересекаются';
    }
  }
  return null;
}

/** Минут в неделю по графику. */
export function weeklyMinutes(schedule: WeeklySchedule, dayOfWeek: number): number {
  const day = schedule.find((d) => d.dayOfWeek === dayOfWeek);
  if (!day) return 0;
  return day.intervals.reduce((sum, i) => sum + timeToMinutes(i.to) - timeToMinutes(i.from), 0);
}

// ---------------------------------------------------------------------------
// Реестр и карточка (ТЗ 2.1.14)
// ---------------------------------------------------------------------------
/**
 * Загрузка залов: занятые часы / доступные × 100% (ТЗ 2.1.16). NO_AVAILABLE_TIME — доступность 0;
 * NO_DATA — график доступности не задан (доступные часы неизвестны, не выдумываются).
 */
export type CapacityLoad =
  | { status: 'AVAILABLE'; percent: number }
  | { status: 'NO_AVAILABLE_TIME' }
  | { status: 'NO_DATA'; reason: string };

export interface BranchCounts {
  /** Действующие залы. */
  halls: number;
  /** Действующие группы. */
  groups: number;
  /** Уникальные дети с действующими услугами в филиале. */
  children: number;
  /** Действующие тренеры, работающие в филиале. */
  coaches: number;
}

export interface BranchListItem {
  id: string;
  name: string;
  type: BranchType;
  organization: { id: string; name: string; type: BranchType };
  city: string | null;
  address: string | null;
  status: BranchStatus;
  administrator: { id: string; fullName: string } | null;
  counts: BranchCounts;
  load: CapacityLoad;
  attendance: IntegrationData<{ rate: string | null }>;
  revenue: IntegrationData<{ amount: string }>;
  debt: IntegrationData<{ amount: string }>;
}

export const BRANCH_SORT_FIELDS = ['name', 'city', 'status', 'createdAt'] as const;
export type BranchSortField = (typeof BRANCH_SORT_FIELDS)[number];

export interface BranchListQuery {
  search?: string;
  city?: string;
  status?: BranchStatus;
  type?: BranchType;
  administratorId?: string;
  organizationId?: string;
  /** Период показателей (загрузка), YYYY-MM-DD; по умолчанию — текущий месяц. */
  from?: string;
  to?: string;
  sort?: BranchSortField;
  order?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

export interface BranchListResponse {
  items: BranchListItem[];
  meta: PageMeta;
  period: { from: string; to: string };
  facets: {
    cities: string[];
    administrators: { id: string; fullName: string }[];
  };
  abilities: { create: boolean };
}

export interface BranchDetail extends BranchListItem {
  timeZone: string;
  phone: string | null;
  email: string | null;
  contactPerson: string | null;
  latitude: string | null;
  longitude: string | null;
  workingHours: WeeklySchedule | null;
  comment: string | null;
  profileStatus: BranchProfileStatus | null;
  createdBy: { id: string; fullName: string } | null;
  createdAt: string;
  updatedAt: string;
  period: { from: string; to: string };
  abilities: {
    update: boolean;
    changeStatus: boolean;
    readProfile: boolean;
    manageProfile: boolean;
    readEquipment: boolean;
    manageEquipment: boolean;
    moveEquipment: boolean;
    readAnalytics: boolean;
    readGroups: boolean;
  };
}

export interface BranchInput {
  name: string;
  /** Организация-владелец; её тип определяет тип филиала. */
  organizationId: string;
  type: BranchType;
  city?: string | null;
  address?: string | null;
  latitude?: string | null;
  longitude?: string | null;
  phone?: string | null;
  email?: string | null;
  contactPerson?: string | null;
  workingHours?: WeeklySchedule | null;
  administratorId?: string | null;
  comment?: string | null;
  timeZone?: string;
}

export interface OrganizationOption {
  id: string;
  name: string;
  type: BranchType;
}

// ---------------------------------------------------------------------------
// Характеристика (ТЗ 2.1.16)
// ---------------------------------------------------------------------------
export const BRANCH_PROFILE_STATUSES = ['DRAFT', 'COMPLETED'] as const;
export type BranchProfileStatus = (typeof BRANCH_PROFILE_STATUSES)[number];
export const BRANCH_PROFILE_STATUS_LABELS: Record<BranchProfileStatus, string> = {
  DRAFT: 'Черновик',
  COMPLETED: 'Заполнена',
};

export type ProfileFieldType = 'text' | 'textarea' | 'date';
export interface ProfileFieldDefinition {
  key: string;
  label: string;
  type: ProfileFieldType;
  maxLength?: number;
  /** Обязательность — только с основанием в ТЗ (Q-B1). */
  required?: boolean;
}

export interface ProfileSectionDefinition {
  step: number;
  key: string;
  title: string;
  /** Поля раздела, хранятся в JSON анкеты — набор расширяется без миграций. */
  fields: ProfileFieldDefinition[];
  /** Раздел ведёт площадь филиала (общую). */
  hasTotalArea?: boolean;
  /** Раздел ведёт залы (существующая сущность «Зал»). */
  hasHalls?: boolean;
  /** Раздел принимает фотографии. */
  hasPhotos?: boolean;
}

/** Шесть разделов анкеты ([ЗЕЛ] ТЗ 2.1.16). Обязательна площадь: общая и залов (в м²). */
export const BRANCH_PROFILE_SECTIONS: readonly ProfileSectionDefinition[] = [
  {
    step: 1,
    key: 'general',
    title: 'Общие сведения и площадь',
    hasTotalArea: true,
    fields: [
      { key: 'objectType', label: 'Тип объекта', type: 'text', maxLength: 255 },
      { key: 'actualAsOf', label: 'Дата актуальности сведений', type: 'date' },
      { key: 'comment', label: 'Комментарий', type: 'textarea', maxLength: 2000 },
    ],
  },
  { step: 2, key: 'halls', title: 'Залы и площадки', hasHalls: true, fields: [] },
  {
    step: 3,
    key: 'equipment',
    title: 'Оснащение и состояние',
    hasPhotos: true,
    fields: [
      {
        key: 'summary',
        label: 'Краткая характеристика оснащения',
        type: 'textarea',
        maxLength: 2000,
      },
      { key: 'carpetCondition', label: 'Состояние ковров / помоста', type: 'text', maxLength: 500 },
      { key: 'remarks', label: 'Замечания', type: 'textarea', maxLength: 2000 },
    ],
  },
  {
    step: 4,
    key: 'amenities',
    title: 'Бытовые помещения',
    hasPhotos: true,
    fields: [
      {
        key: 'description',
        label: 'Сведения о бытовых помещениях',
        type: 'textarea',
        maxLength: 2000,
      },
      { key: 'comment', label: 'Комментарий', type: 'textarea', maxLength: 2000 },
    ],
  },
  {
    step: 5,
    key: 'safety',
    title: 'Доступность и безопасность',
    hasPhotos: true,
    fields: [
      { key: 'accessibility', label: 'Доступность', type: 'textarea', maxLength: 2000 },
      { key: 'safety', label: 'Безопасность', type: 'textarea', maxLength: 2000 },
      { key: 'remarks', label: 'Замечания', type: 'textarea', maxLength: 2000 },
    ],
  },
  {
    step: 6,
    key: 'photos',
    title: 'Фотографии и комментарии',
    hasPhotos: true,
    fields: [
      { key: 'comment', label: 'Комментарий', type: 'textarea', maxLength: 2000 },
      { key: 'filledOn', label: 'Дата заполнения', type: 'date' },
      { key: 'responsible', label: 'Ответственный за заполнение', type: 'text', maxLength: 255 },
    ],
  },
];

export const BRANCH_PROFILE_STEPS = BRANCH_PROFILE_SECTIONS.length;

/** Значения разделов: { [section.key]: { [field.key]: string | null } }. */
export type BranchProfileData = Record<string, Record<string, string | null>>;

export const AREA_CHANGE_KINDS = ['INITIAL', 'ACTUAL_CHANGE', 'CORRECTION'] as const;
export type AreaChangeKind = (typeof AREA_CHANGE_KINDS)[number];
export const AREA_CHANGE_KIND_LABELS: Record<AreaChangeKind, string> = {
  INITIAL: 'Первичное значение',
  ACTUAL_CHANGE: 'Изменение площади',
  CORRECTION: 'Исправление ошибки',
};

/** Изменение площади после завершения анкеты (пометка заказчика к ТЗ 2.1.16). */
export interface AreaChangeInput {
  value: string;
  /** ACTUAL_CHANGE — реальное изменение с даты; CORRECTION — исправление ввода. */
  kind: 'ACTUAL_CHANGE' | 'CORRECTION';
  effectiveFrom: string;
  reason: string;
}

export interface HallProfileView {
  id: string;
  name: string;
  status: 'ACTIVE' | 'ARCHIVED';
  areaSqm: string | null;
  purpose: string | null;
  usedFrom: string | null;
  usedTo: string | null;
  availability: WeeklySchedule | null;
  comment: string | null;
  activeGroups: number;
}

export interface BranchPhotoView {
  id: string;
  section: number;
  caption: string | null;
  contentType: string;
  createdBy: { id: string; fullName: string } | null;
  createdAt: string;
}

export interface BranchProfileView {
  branchId: string;
  exists: boolean;
  status: BranchProfileStatus;
  currentStep: number;
  schemaVersion: number;
  data: BranchProfileData;
  totalAreaSqm: string | null;
  /** Сумма площадей действующих залов — справочно; общая площадь может быть больше. */
  hallsAreaSum: string;
  /** Общая площадь − сумма залов (информационно); null — общая площадь не задана. */
  areaDifference: string | null;
  halls: HallProfileView[];
  photos: BranchPhotoView[];
  /** Незаполненные обязательные поля (ключи «раздел.поле»). */
  missingRequired: { step: number; label: string }[];
  completedAt: string | null;
  completedBy: { id: string; fullName: string } | null;
  updatedAt: string | null;
  abilities: { manage: boolean };
}

export interface AreaChangeView {
  id: string;
  target: 'BRANCH_TOTAL' | 'HALL';
  hall: { id: string; name: string } | null;
  kind: AreaChangeKind;
  oldValue: string | null;
  newValue: string | null;
  effectiveFrom: string;
  reason: string | null;
  createdBy: { id: string; fullName: string } | null;
  createdAt: string;
}

export interface ProfileHistoryView {
  areaChanges: AreaChangeView[];
  events: {
    id: string;
    action: string;
    actor: { id: string; fullName: string } | null;
    createdAt: string;
    diff: unknown;
  }[];
}

export interface HallInput {
  name: string;
  areaSqm: string;
  purpose?: string | null;
  usedFrom: string;
  availability?: WeeklySchedule | null;
  comment?: string | null;
}

// ---------------------------------------------------------------------------
// Производственная мощность (ТЗ 2.1.16, 2.5.5)
// ---------------------------------------------------------------------------
export interface HallCapacity {
  id: string;
  name: string;
  status: 'ACTIVE' | 'ARCHIVED';
  areaSqm: string | null;
  /** Задан ли график доступности зала. */
  availabilityDefined: boolean;
  /** null — график не задан (часы не выдумываются). */
  availableHours: number | null;
  occupiedHours: number;
  freeHours: number | null;
  load: CapacityLoad;
}

export interface CapacitySource {
  metric: string;
  source: string;
  status: 'REAL' | 'PARTIAL' | 'NOT_CONNECTED';
  note: string | null;
}

export interface BranchCapacityView {
  branchId: string;
  period: { from: string; to: string };
  halls: HallCapacity[];
  totals: {
    activeHalls: number;
    availableHours: number | null;
    occupiedHours: number;
    freeHours: number | null;
    load: CapacityLoad;
  };
  groups: {
    count: number;
    /** Сумма лимитов действующих групп. */
    capacity: number;
    /** Действующие записи (услуги) в группах — ребёнок в двух группах считается дважды. */
    enrollments: number;
    freePlaces: number;
  };
  /** Уникальные дети с действующими услугами в филиале. */
  uniqueChildren: number;
  attendance: IntegrationData<{ rate: string | null }>;
  sources: CapacitySource[];
  computedAt: string;
}

// ---------------------------------------------------------------------------
// Оснащение (ТЗ 2.1.17)
// ---------------------------------------------------------------------------
export const EQUIPMENT_KINDS = ['UNIT', 'BATCH'] as const;
export type EquipmentKind = (typeof EQUIPMENT_KINDS)[number];
export const EQUIPMENT_KIND_LABELS: Record<EquipmentKind, string> = {
  UNIT: 'Инвентарная единица',
  BATCH: 'Количественная позиция',
};

export const EQUIPMENT_CONDITIONS = [
  'NEW',
  'GOOD',
  'SATISFACTORY',
  'NEEDS_REPAIR',
  'UNUSABLE',
] as const;
export type EquipmentCondition = (typeof EQUIPMENT_CONDITIONS)[number];
export const EQUIPMENT_CONDITION_LABELS: Record<EquipmentCondition, string> = {
  NEW: 'Новое',
  GOOD: 'Хорошее',
  SATISFACTORY: 'Удовлетворительное',
  NEEDS_REPAIR: 'Требует ремонта',
  UNUSABLE: 'Непригодно',
};

export interface EquipmentCategoryView {
  id: string;
  name: string;
  sortOrder: number;
  status: 'ACTIVE' | 'ARCHIVED';
}

export interface EquipmentItemView {
  id: string;
  organizationId: string;
  branch: { id: string; name: string };
  hall: { id: string; name: string } | null;
  category: { id: string; name: string };
  kind: EquipmentKind;
  name: string;
  inventoryNumber: string | null;
  quantity: number;
  unit: string;
  condition: EquipmentCondition;
  status: 'ACTIVE' | 'ARCHIVED';
  receivedOn: string | null;
  comment: string | null;
  hasPhoto: boolean;
  createdBy: { id: string; fullName: string } | null;
  createdAt: string;
  updatedAt: string;
}

export interface EquipmentListResponse {
  items: EquipmentItemView[];
  meta: PageMeta;
  abilities: { manage: boolean; move: boolean };
}

export interface EquipmentInput {
  categoryId: string;
  kind: EquipmentKind;
  name: string;
  inventoryNumber?: string | null;
  quantity: number;
  unit?: string;
  condition: EquipmentCondition;
  hallId?: string | null;
  receivedOn?: string | null;
  comment?: string | null;
}

export interface EquipmentMoveInput {
  toBranchId: string;
  toHallId?: string | null;
  /** Для единицы — 1; для партии — часть доступного количества. */
  quantity: number;
  movedOn: string;
  reason: string;
  comment?: string;
  /** Ключ операции (UUID формы): повтор не создаёт второе перемещение. */
  requestKey: string;
}

export interface EquipmentMovementView {
  id: string;
  sourceItemId: string;
  targetItemId: string;
  itemName: string;
  from: { branch: { id: string; name: string }; hall: { id: string; name: string } | null };
  to: { branch: { id: string; name: string }; hall: { id: string; name: string } | null };
  quantity: number;
  unit: string;
  movedOn: string;
  reason: string;
  comment: string | null;
  createdBy: { id: string; fullName: string } | null;
  createdAt: string;
}
