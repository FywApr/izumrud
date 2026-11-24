/**
 * Модуль «Зачисление и услуги» (ТЗ 2.1.7–2.1.13), справочник тарифов (ТЗ 2.2.1–2.2.2) и
 * минимальные справочники групп (ТЗ 2.1.18–2.1.20): константы и контракты API.
 * Денежные суммы передаются строками NUMERIC(14,2); расчёт выполняет только сервер.
 */
import type { ChildStatus } from './children.js';

// ---------------------------------------------------------------------------
// Группы, залы, расписание
// ---------------------------------------------------------------------------
export const TRAINING_LEVELS = ['BEGINNER', 'SPORT'] as const;
export type TrainingLevel = (typeof TRAINING_LEVELS)[number];
/** ТЗ 2.1.18: «начальная подготовка / спортивная группа». */
export const TRAINING_LEVEL_LABELS: Record<TrainingLevel, string> = {
  BEGINNER: 'Начальная подготовка',
  SPORT: 'Спортивная группа',
};

/** Дни недели ISO: 1 — понедельник … 7 — воскресенье. */
export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
export const WEEKDAY_SHORT: Record<number, string> = {
  1: 'Пн',
  2: 'Вт',
  3: 'Ср',
  4: 'Чт',
  5: 'Пт',
  6: 'Сб',
  7: 'Вс',
};

/** Лимит группы по умолчанию (ТЗ 2.1.19; настраиваемость — Q-B3). */
export const DEFAULT_GROUP_CAPACITY = 23;

export interface DirectionView {
  id: string;
  name: string;
  status: 'ACTIVE' | 'ARCHIVED';
}

export interface CoachView {
  id: string;
  organizationId: string;
  fullName: string;
  phone: string | null;
  status: 'ACTIVE' | 'ARCHIVED';
  branches: { id: string; name: string }[];
}

export interface HallView {
  id: string;
  branchId: string;
  branchName: string;
  name: string;
  status: 'ACTIVE' | 'ARCHIVED';
}

export interface ScheduleSlotView {
  id: string;
  dayOfWeek: number;
  /** Минуты от полуночи в зоне филиала. */
  startMinute: number;
  endMinute: number;
}

export interface GroupView {
  id: string;
  organizationId: string;
  branch: { id: string; name: string };
  name: string;
  direction: { id: string; name: string };
  level: TrainingLevel;
  coach: { id: string; fullName: string };
  hall: { id: string; name: string };
  capacity: number;
  isCompetitive: boolean;
  status: 'ACTIVE' | 'ARCHIVED';
  slots: ScheduleSlotView[];
  /** Число действующих услуг в группе (по данным модуля зачисления). */
  activeServices: number;
}

// ---------------------------------------------------------------------------
// Тарифы (ТЗ 2.2.1, 2.2.2)
// ---------------------------------------------------------------------------
export const TARIFF_CATEGORIES = [
  'GROUP',
  'INDIVIDUAL',
  'ADDITIONAL',
  'PROGRAM_STAGING',
  'TRIAL',
  'SINGLE',
  'VOUCHER',
  'VOUCHER_WITH_SURCHARGE',
] as const;
export type TariffCategory = (typeof TARIFF_CATEGORIES)[number];
export const TARIFF_CATEGORY_LABELS: Record<TariffCategory, string> = {
  GROUP: 'Групповой',
  INDIVIDUAL: 'Индивидуальный',
  ADDITIONAL: 'Дополнительный',
  PROGRAM_STAGING: 'Постановка программы',
  TRIAL: 'Пробное',
  SINGLE: 'Разовое',
  VOUCHER: 'Ваучер',
  VOUCHER_WITH_SURCHARGE: 'Ваучер с доплатой',
};

/**
 * Категории, которые оформляются через «Оформить абонемент». Пробное занятие — запись на пробное
 * (ТЗ 2.1.25, модуль «Группы и залы»), а не абонемент.
 */
export const ENROLLABLE_CATEGORIES: readonly TariffCategory[] = TARIFF_CATEGORIES.filter(
  (c) => c !== 'TRIAL',
);
/** Категории, занятия которых проходят в группе (дни — из расписания группы, ТЗ 2.1.7, 2.1.19). */
export const GROUP_CATEGORIES: readonly TariffCategory[] = [
  'GROUP',
  'ADDITIONAL',
  'SINGLE',
  'VOUCHER',
  'VOUCHER_WITH_SURCHARGE',
];
export const VOUCHER_CATEGORIES: readonly TariffCategory[] = ['VOUCHER', 'VOUCHER_WITH_SURCHARGE'];
/**
 * Классификация продажи только для платных абонементов (ТЗ 2.1.10). Пробное и разовое занятие
 * абонементом не являются — тип продажи не определяется (см. docs/open-questions.md Q-E2).
 */
export const SALE_CLASSIFIED_CATEGORIES: readonly TariffCategory[] = [
  'GROUP',
  'INDIVIDUAL',
  'ADDITIONAL',
  'PROGRAM_STAGING',
  'VOUCHER',
  'VOUCHER_WITH_SURCHARGE',
];

export const PRICE_SCOPES = ['NETWORK', 'CITY', 'BRANCHES'] as const;
export type PriceScope = (typeof PRICE_SCOPES)[number];
export const PRICE_SCOPE_LABELS: Record<PriceScope, string> = {
  NETWORK: 'Вся сеть',
  CITY: 'Город',
  BRANCHES: 'Филиалы',
};

export interface PriceVersionView {
  id: string;
  amount: string;
  surchargeAmount: string | null;
  currency: 'KZT';
  effectiveFrom: string;
  scope: PriceScope;
  city: string | null;
  branches: { id: string; name: string }[];
  comment: string | null;
  createdBy: { id: string; fullName: string } | null;
  createdAt: string;
}

export interface TariffListItem {
  id: string;
  name: string;
  category: TariffCategory;
  direction: { id: string; name: string } | null;
  level: TrainingLevel | null;
  lessonsPerWeek: number | null;
  lessonsPerMonth: number | null;
  lessonDurationMinutes: number | null;
  validityDays: number | null;
  territory: PriceScope;
  territoryCity: string | null;
  territoryBranches: { id: string; name: string }[];
  status: 'ACTIVE' | 'ARCHIVED';
  /** Цена сетевого уровня, действующая сегодня (для справочника); null — не задана. */
  currentNetworkPrice: string | null;
  versionsCount: number;
  updatedAt: string;
}

export interface TariffDetail extends TariffListItem {
  priceVersions: PriceVersionView[];
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Скидки (ТЗ 2.1.11)
// ---------------------------------------------------------------------------
export const DISCOUNT_TYPES = [
  'NONE',
  'LARGE_FAMILY',
  'FAMILY',
  'PROMO',
  'PREPAY_3_6',
  'PREPAY_12',
  'OTHER',
  'SPECIAL',
] as const;
export type DiscountType = (typeof DISCOUNT_TYPES)[number];
export const DISCOUNT_TYPE_LABELS: Record<DiscountType, string> = {
  NONE: 'Без скидки',
  LARGE_FAMILY: 'Многодетная семья',
  FAMILY: 'Семейная',
  PROMO: 'Акция',
  PREPAY_3_6: 'Предоплата 3–6 месяцев',
  PREPAY_12: 'Предоплата 12 месяцев',
  OTHER: 'Другое',
  SPECIAL: 'Индивидуальное спецусловие руководства',
};

export interface DiscountRule {
  /** Фиксированный процент по ТЗ; null — процент вводится вручную (ставка в ТЗ не задана). */
  fixedPercent: string | null;
  requiresPercent: boolean;
  requiresValidUntil: boolean;
  /** Срок действия вычисляется автоматически (акция — 1 месяц). */
  autoValidMonths: number | null;
  requiresRelative: boolean;
  requiresReason: boolean;
  /** Только для типа продажи «Первая продажа». */
  firstSaleOnly: boolean;
  /** Допустимая длительность абонемента, мес. */
  durationMonths: { min: number; max: number } | null;
  /** Требуется разрешение services.discount.special. */
  special: boolean;
}

/** Правила скидок ТЗ 2.1.11. Ставки «Многодетная», «Семейная», «Другое» в ТЗ не заданы (Q-E3). */
export const DISCOUNT_RULES: Record<DiscountType, DiscountRule> = {
  NONE: rule({}),
  LARGE_FAMILY: rule({ requiresPercent: true, requiresValidUntil: true }),
  FAMILY: rule({ requiresPercent: true, requiresRelative: true }),
  PROMO: rule({ requiresPercent: true, autoValidMonths: 1 }),
  PREPAY_3_6: rule({ fixedPercent: '10', firstSaleOnly: true, durationMonths: { min: 3, max: 6 } }),
  PREPAY_12: rule({ fixedPercent: '15', durationMonths: { min: 12, max: 12 } }),
  OTHER: rule({ requiresPercent: true, requiresReason: true }),
  SPECIAL: rule({ requiresPercent: true, requiresReason: true, special: true }),
};

function rule(partial: Partial<DiscountRule>): DiscountRule {
  return {
    fixedPercent: null,
    requiresPercent: false,
    requiresValidUntil: false,
    autoValidMonths: null,
    requiresRelative: false,
    requiresReason: false,
    firstSaleOnly: false,
    durationMonths: null,
    special: false,
    ...partial,
  };
}

/** Длительность абонемента в месяцах, доступная в форме (ТЗ 2.1.7 «Длительность»). */
export const MAX_DURATION_MONTHS = 12;

// ---------------------------------------------------------------------------
// Классификация продаж (ТЗ 2.1.10)
// ---------------------------------------------------------------------------
export const SALE_TYPES = ['FIRST_SALE', 'RENEWAL', 'RETURNING_CLIENT'] as const;
export type SaleType = (typeof SALE_TYPES)[number];
export const SALE_TYPE_LABELS: Record<SaleType, string> = {
  FIRST_SALE: 'Первая продажа',
  RENEWAL: 'Продление',
  RETURNING_CLIENT: 'Возврат клиента',
};
/** Порог разрыва для «Продление» / «Возврат клиента», календарных месяцев (ТЗ 2.1.10; Q-B5). */
export const RENEWAL_GAP_MONTHS = 3;

// ---------------------------------------------------------------------------
// Услуги
// ---------------------------------------------------------------------------
export const SERVICE_STATUSES = ['ACTIVE', 'ENDED'] as const;
export type ServiceStatus = (typeof SERVICE_STATUSES)[number];
export const SERVICE_STATUS_LABELS: Record<ServiceStatus, string> = {
  ACTIVE: 'Действует',
  ENDED: 'Завершена',
};
export const SERVICE_END_REASONS = ['COMPLETED', 'EXPELLED'] as const;
export type ServiceEndReason = (typeof SERVICE_END_REASONS)[number];
export const SERVICE_END_REASON_LABELS: Record<ServiceEndReason, string> = {
  COMPLETED: 'Услуга завершена',
  EXPELLED: 'Отчисление',
};

export const CONDITION_KINDS = ['CREATED', 'CONDITIONS_CHANGED', 'TRANSFER'] as const;
export type ConditionKind = (typeof CONDITION_KINDS)[number];
export const CONDITION_KIND_LABELS: Record<ConditionKind, string> = {
  CREATED: 'Оформление',
  CONDITIONS_CHANGED: 'Изменение условий',
  TRANSFER: 'Перевод',
};

export const CHANGE_REQUEST_STATUSES = [
  'CREATED',
  'CHECKED',
  'APPROVED',
  'EXECUTED',
  'REJECTED',
  'CANCELLED',
] as const;
export type ChangeRequestStatus = (typeof CHANGE_REQUEST_STATUSES)[number];
/** ТЗ 2.1.12: создание → проверка документов и условий → согласование → выполнение → уведомление. */
export const CHANGE_REQUEST_STATUS_LABELS: Record<ChangeRequestStatus, string> = {
  CREATED: 'Создана',
  CHECKED: 'Проверена',
  APPROVED: 'Согласована',
  EXECUTED: 'Выполнена',
  REJECTED: 'Отклонена',
  CANCELLED: 'Отменена',
};
export const OPEN_CHANGE_REQUEST_STATUSES: readonly ChangeRequestStatus[] = [
  'CREATED',
  'CHECKED',
  'APPROVED',
];

/** Входные условия для расчёта/оформления. */
export interface DiscountInput {
  type: DiscountType;
  /** Процент строкой (например, "12.5"); для фиксированных ставок игнорируется. */
  percent?: string;
  validUntil?: string;
  relativeChildId?: string;
  reason?: string;
}

export interface QuoteRequest {
  childId: string;
  branchId: string;
  groupId?: string;
  coachId?: string;
  tariffId: string;
  slotIds: string[];
  startDate: string;
  durationMonths: number;
  discount: DiscountInput;
  /** Для перерасчёта существующей услуги (изменение условий): исключает её из классификации. */
  serviceId?: string;
}

export interface QuoteResult {
  saleType: SaleType | null;
  priceVersionId: string;
  currency: 'KZT';
  basePrice: string;
  discountType: DiscountType;
  discountPercent: string;
  discountAmount: string;
  discountValidUntil: string | null;
  surchargeAmount: string;
  finalPrice: string;
  voucherFundingAmount: string;
  parentAmount: string;
  plannedEndDate: string;
  /** Предупреждения, не блокирующие оформление. */
  notes: string[];
}

export interface ConditionSlotView {
  slotId: string;
  dayOfWeek: number;
  startMinute: number;
  endMinute: number;
}

export interface ServiceConditionView {
  id: string;
  version: number;
  kind: ConditionKind;
  validFrom: string;
  validTo: string | null;
  branch: { id: string; name: string };
  group: { id: string; name: string } | null;
  coach: { id: string; fullName: string } | null;
  tariff: { id: string; name: string; category: TariffCategory };
  /** Применённые условия тарифа на момент оформления. */
  tariffSnapshot: {
    name: string;
    category: TariffCategory;
    lessonsPerWeek: number | null;
    lessonsPerMonth: number | null;
    lessonDurationMinutes: number | null;
    validityDays: number | null;
    priceEffectiveFrom: string;
    priceScope: PriceScope;
  };
  durationMonths: number;
  slots: ConditionSlotView[];
  currency: 'KZT';
  basePrice: string;
  discountType: DiscountType;
  discountPercent: string;
  discountAmount: string;
  discountValidUntil: string | null;
  discountRelative: { id: string; fullName: string } | null;
  discountReason: string | null;
  surchargeAmount: string;
  finalPrice: string;
  voucherFundingAmount: string;
  parentAmount: string;
  reason: string | null;
  createdBy: { id: string; fullName: string } | null;
  createdAt: string;
}

export interface ServiceListItem {
  id: string;
  childId: string;
  status: ServiceStatus;
  category: TariffCategory;
  tariff: { id: string; name: string };
  branch: { id: string; name: string };
  group: { id: string; name: string } | null;
  coach: { id: string; fullName: string } | null;
  startDate: string;
  plannedEndDate: string | null;
  endedOn: string | null;
  endReason: ServiceEndReason | null;
  saleType: SaleType | null;
  /** Текущие условия (дни, стоимость). */
  current: Pick<
    ServiceConditionView,
    'slots' | 'finalPrice' | 'parentAmount' | 'voucherFundingAmount' | 'discountType' | 'validFrom'
  >;
  openChangeRequestId: string | null;
}

export interface ServiceTransferView {
  id: string;
  transferDate: string;
  from: { branch: string; group: string | null; coach: string | null };
  to: { branch: string; group: string | null; coach: string | null };
  reason: string;
  createdBy: { id: string; fullName: string } | null;
  createdAt: string;
}

export interface ChangeRequestEventView {
  id: string;
  action: string;
  fromStatus: ChangeRequestStatus | null;
  toStatus: ChangeRequestStatus;
  comment: string | null;
  actor: { id: string; fullName: string } | null;
  createdAt: string;
}

export interface ChangeRequestView {
  id: string;
  serviceId: string;
  status: ChangeRequestStatus;
  effectiveFrom: string;
  reason: string;
  proposed: ChangeConditionsInput;
  /** Предварительный расчёт новых условий на дату вступления (пересчитывается при выполнении). */
  preview: QuoteResult | null;
  previewError: string | null;
  parentNotifiedAt: string | null;
  createdBy: { id: string; fullName: string } | null;
  createdAt: string;
  events: ChangeRequestEventView[];
  abilities: {
    check: boolean;
    approve: boolean;
    execute: boolean;
    reject: boolean;
    cancel: boolean;
    notify: boolean;
  };
}

export interface ServiceSaleView {
  saleType: SaleType;
  attribution: string;
  soldBy: { id: string; fullName: string } | null;
  soldAt: string;
  gapReferenceDate: string | null;
  finalPrice: string;
}

export interface ServiceAbilities {
  change: boolean;
  approve: boolean;
  end: boolean;
  transfer: boolean;
}

export interface ServiceDetail extends ServiceListItem {
  organizationId: string;
  child: { id: string; fullName: string; status: ChildStatus };
  voucherApplicationNumber: string | null;
  comment: string | null;
  endComment: string | null;
  createdBy: { id: string; fullName: string } | null;
  createdAt: string;
  conditions: ServiceConditionView[];
  transfers: ServiceTransferView[];
  changeRequests: ChangeRequestView[];
  sale: ServiceSaleView | null;
  abilities: ServiceAbilities;
}

export interface ChildServicesView {
  active: ServiceListItem[];
  ended: ServiceListItem[];
  abilities: { enroll: boolean; expel: boolean };
}

export interface CreateEnrollmentInput extends Omit<QuoteRequest, 'serviceId'> {
  voucherApplicationNumber?: string;
  comment?: string;
}

/** Предлагаемые новые условия (ТЗ 2.1.12). Группа и филиал меняются переводом (ТЗ 2.1.13). */
export interface ChangeConditionsInput {
  tariffId: string;
  slotIds: string[];
  durationMonths: number;
  discount: DiscountInput;
  comment?: string;
}

export interface TransferInput {
  branchId: string;
  groupId?: string;
  coachId?: string;
  /** Новый тариф, если прежний несовместим с новой группой. */
  tariffId?: string;
  slotIds: string[];
  transferDate: string;
  reason: string;
}

export interface EnrollmentOptions {
  coaches: { id: string; fullName: string }[];
  groups: GroupView[];
  tariffs: (TariffListItem & { compatible: boolean; incompatibilityReason: string | null })[];
}
