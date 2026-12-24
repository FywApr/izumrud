/**
 * Модуль «Зачисление и услуги» (ТЗ 2.1.7–2.1.13), справочник тарифов (ТЗ 2.2.1–2.2.2) и
 * минимальные справочники групп (ТЗ 2.1.18–2.1.20): константы и контракты API.
 * Денежные суммы передаются строками NUMERIC(14,2); расчёт выполняет только сервер.
 */
import type { Paginated } from './api.js';
import type { ChildStatus, MedicalStatus } from './children.js';
import type {
  AwaitingStatus,
  SalePaymentInput,
  SalePaymentResult,
} from './finance-sale-payment.js';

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

/** Категория (уровень) тренера — справочник сети (ТЗ 2.2.3). */
export interface CoachCategoryView {
  id: string;
  name: string;
  sortOrder: number;
  status: 'ACTIVE' | 'ARCHIVED';
}

export interface CoachView {
  id: string;
  organizationId: string;
  fullName: string;
  phone: string | null;
  category: { id: string; name: string } | null;
  /** Учётная запись тренера: «свои» группы и занятия (ТЗ 2.1.21). */
  user: { id: string; fullName: string } | null;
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
  /** Дополнительные допустимые уровни (смешанная группа, ТЗ 2.1.19; Q-G1). */
  additionalLevels: TrainingLevel[];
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
 * Тип оплаты групповой услуги (Замечания 30.11.2026, 1.6; ADR-050): ваучер — не категория тарифа,
 * а способ оплаты услуги по групповому тарифу. Прежние категории тарифов VOUCHER/VOUCHER_WITH_SURCHARGE
 * оставлены только для истории: новые тарифы в них не создаются.
 */
export const SERVICE_PAYMENT_TYPES = ['REGULAR', 'VOUCHER', 'VOUCHER_WITH_SURCHARGE'] as const;
export type ServicePaymentType = (typeof SERVICE_PAYMENT_TYPES)[number];
export const SERVICE_PAYMENT_TYPE_LABELS: Record<ServicePaymentType, string> = {
  REGULAR: 'Обычная оплата',
  VOUCHER: 'Ваучер',
  VOUCHER_WITH_SURCHARGE: 'Ваучер с доплатой',
};
/** Шаг начала занятия ребёнка внутри занятия группы, минут (Замечания 1.4; ADR-049). */
export const CHILD_TIME_STEP_MINUTES = 15;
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
  /** Категория тренера, к которой относится цена (ТЗ 2.2.3); null — без категории. */
  coachCategory: { id: string; name: string } | null;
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
  /** Цена зависит от категории тренера (ТЗ 2.2.3). */
  priceByCoachCategory: boolean;
  status: 'ACTIVE' | 'ARCHIVED';
  /**
   * Прежняя ваучерная категория (Замечания 1.6): действующие тарифы остаются рабочими, но новые
   * не создаются. Для интерфейса — отметка «устаревший», вкладка LEGACY_VOUCHER.
   */
  legacy: boolean;
  /** Цена сетевого уровня, действующая сегодня (для справочника); null — не задана. */
  currentNetworkPrice: string | null;
  versionsCount: number;
  updatedAt: string;
}

/** Вкладки справочника тарифов (Замечания 1.6). ARCHIVE — тарифы в архиве любой категории. */
export const TARIFF_TABS = [
  'GROUP',
  'INDIVIDUAL',
  'ADDITIONAL',
  'TRIAL',
  'PROGRAM_STAGING',
  'SINGLE',
  'ARCHIVE',
  'LEGACY_VOUCHER',
] as const;
export type TariffTab = (typeof TARIFF_TABS)[number];

/** Текущая и будущая цена по области действия (Замечания 1.2). */
export interface PriceScopeSummary {
  scope: PriceScope;
  city: string | null;
  branches: { id: string; name: string }[];
  coachCategory: { id: string; name: string } | null;
  current: { versionId: string; amount: string; effectiveFrom: string } | null;
  future: { versionId: string; amount: string; effectiveFrom: string } | null;
}

export interface TariffDetail extends TariffListItem {
  priceVersions: PriceVersionView[];
  /** Текущая и будущая цена по каждой области (сеть / город / филиалы, категория тренера). */
  priceSummary: PriceScopeSummary[];
  createdAt: string;
}

/** Справочник сумм доплаты «Ваучер с доплатой» (Замечания 1.6). Архив, без удаления. */
export interface VoucherSurchargeOptionView {
  id: string;
  name: string;
  amount: string;
  status: 'ACTIVE' | 'ARCHIVED';
  createdAt: string;
  updatedAt: string;
}

/** Активная услуга, плановая дата окончания которой не совпадает с концом месяца (Q-CF-01). */
export interface CalendarMismatchItem {
  serviceId: string;
  childId: string;
  childName: string;
  branch: { id: string; name: string };
  tariffName: string;
  startDate: string;
  plannedEndDate: string;
  /** Последний день месяца плановой даты — для справки. */
  monthEnd: string;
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

/** Категории, для которых цена может задаваться по категории тренера (ТЗ 2.2.3). */
export const COACH_CATEGORY_PRICED_CATEGORIES: readonly TariffCategory[] = [
  'INDIVIDUAL',
  'ADDITIONAL',
];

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
  /**
   * С1: основание профиля (`rootId`), из которого подставлена скидка — только для трассировки и проверки
   * (основание должно быть действующим основанием этого ребёнка того же вида). Параметры скидки
   * берутся из остальных полей: в условиях услуги сохраняется снимок, а не ссылка на профиль.
   */
  basisId?: string;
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
  /** Время ребёнка по дням (Замечания 1.4): по умолчанию — начало занятия группы. */
  childTimes?: ChildSlotTimeInput[];
  /** Тип оплаты (только групповые тарифы); по умолчанию REGULAR. */
  paymentType?: ServicePaymentType;
  /** Сумма доплаты из справочника — обязательна для VOUCHER_WITH_SURCHARGE; ручной ввод суммы запрещён. */
  surchargeOptionId?: string;
  /** Для перерасчёта существующей услуги (изменение условий): исключает её из классификации. */
  serviceId?: string;
}

/** Время ребёнка в одном дне занятия: начало с шагом 15 минут от начала занятия группы. */
export interface ChildSlotTimeInput {
  slotId: string;
  /** Минуты от полуночи в зоне филиала. */
  childStartMinute: number;
}

export interface OpenTrialRef {
  bookingId: string;
  date: string;
  startsAt: string;
  group: { id: string; name: string } | null;
  coach: { id: string; fullName: string };
  branch: { id: string; name: string };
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
  /** Медицинский допуск ребёнка — только предупреждение, оформление не блокирует (ТЗ 2.1.28). */
  medical: { status: MedicalStatus; validUntil: string | null };
  /**
   * Ответственный администратор филиала, которому будет атрибутирована продажа (ТЗ 2.1.10);
   * null — не назначен (продажа сохранится без атрибуции администратору).
   */
  responsibleAdmin: { id: string; fullName: string } | null;
  /**
   * Категория тренера, по которой определена цена (ТЗ 2.2.3). Только для тарифов с ценой по
   * категории тренера (индивидуальные/дополнительные); для групповых — null.
   */
  coachCategory: { id: string; name: string } | null;
  paymentType: ServicePaymentType;
  /**
   * Только в ответе `POST /enrollments/quote`. ИИН (Доработки 17.12.2026, К2): `required` — для этого нового оформления (абонемент или ваучер,
   * не продление) ИИН обязателен; `present` — в карточке ребёнка он указан. Если required и не
   * present, `POST /enrollments` вернёт 400 (поле iin); ИИН вводится через `PATCH /children/:id`.
   */
  iin?: { required: boolean; present: boolean };
  /**
   * Открытые записи на пробное (К3): форма может предложить их отменить (`POST /trials/:id/cancel`).
   * Автоматически не закрываются и не отмечаются посещёнными. Пусто без права trials.read.
   */
  openTrials?: OpenTrialRef[];
  /**
   * С1–С4: предложенные скидки (действующие основания профиля на дату начала + «Семейная» при брате/сестре с
   * действующей услугой). Только подсказка для подстановки: суммирование не определено (Q-FB17-21) — при
   * нескольких предложениях ничего не выбирается и не складывается, действует правило «одна скидка».
   */
  suggestedDiscounts?: SuggestedDiscount[];
  /** Основания, которые не предложены (просрочены, нет документа, нет прав) — для подсказок в форме. */
  unavailableDiscounts?: UnavailableDiscount[];
  /** Время ребёнка по дням (после применения шага и длительности тарифа). */
  slots: ConditionSlotView[];
}

/** Предложенная скидка для подстановки в форму оформления (С1, С2). */
export interface SuggestedDiscount {
  source: 'PROFILE_BASIS' | 'FAMILY_AUTO';
  /** `rootId` основания профиля; null для автоматической «Семейной». */
  basisId: string | null;
  type: DiscountType;
  /** Процент как введён в профиле; null — не введён (поле подсвечивается, вводит сотрудник). */
  percent: string | null;
  validUntil: string | null;
  relativeChild: { id: string; fullName: string } | null;
  /** Все подходящие брат/сестра с действующей услугой (подставлен первый — `relativeChild`); только «Семейная». */
  relativeCandidates?: { id: string; fullName: string }[];
  reason: string | null;
  /** Подтверждающий документ (метаданные; сам файл — только по правам документов). */
  document: { id: string; expiresAt: string | null } | null;
  /** Незаполненные для оформления поля формы скидки (`percent`, `validUntil`, `relativeChildId`, `reason`). */
  missingFields: DiscountField[];
}

export type DiscountField = 'percent' | 'validUntil' | 'relativeChildId' | 'reason';

export interface UnavailableDiscount {
  basisId: string | null;
  type: DiscountType;
  /** Код причины и готовый текст. */
  code:
    | 'DOCUMENT_MISSING'
    | 'DOCUMENT_EXPIRED'
    | 'BASIS_EXPIRED'
    | 'BASIS_NOT_STARTED'
    | 'SPECIAL_FORBIDDEN';
  message: string;
}

export interface ConditionSlotView {
  slotId: string;
  dayOfWeek: number;
  /** Занятие группы. */
  startMinute: number;
  endMinute: number;
  /** Время ребёнка; null — всё занятие группы. */
  childStartMinute: number | null;
  childEndMinute: number | null;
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
    /** Категория тренера на дату оформления (ТЗ 2.2.3); нет у условий до ред. 1.1. */
    coachCategory?: { id: string; name: string } | null;
  };
  /** Категория тренера — только для тарифов с ценой по категории тренера (иначе null). */
  coachCategory: { id: string; name: string } | null;
  durationMonths: number;
  slots: ConditionSlotView[];
  paymentType: ServicePaymentType;
  /** Выбранная доплата из справочника (VOUCHER_WITH_SURCHARGE). */
  surchargeOption: { id: string; name: string; amount: string } | null;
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

/**
 * Сегмент услуги по версиям условий при переводе (ADR-086; Доработки 17.12.2026, ПР2). Услуга и её
 * деньги не разделяются: сегменты — только отображение. Интервалы не пересекаются: прежний сегмент
 * закрыт днём перед переводом, новый начинается в день перевода.
 */
export interface ServiceSegmentInfo {
  conditionId: string;
  version: number;
  /** Начало периода сегмента: у прежней группы — начало услуги, у новой — дата перевода. */
  validFrom: string;
  /** Конец (включительно): день перед переводом; null — сегмент продолжается. */
  validTo: string | null;
  /** true — действующий (последний) сегмент услуги. */
  isCurrent: boolean;
  /** Чем закрыт сегмент: переводом; null — не закрыт переводом (действует или услуга завершена). */
  endedBy: 'TRANSFER' | null;
  /** Перевод, который закрыл этот сегмент (для endedBy = TRANSFER). */
  endedByTransferId: string | null;
  /** Перевод, с которого начинается сегмент (у первого сегмента — null). */
  startedByTransferId: string | null;
  /** Исходная дата начала услуги (`startDate` строки в сегментных элементах — начало сегмента). */
  serviceStartDate: string;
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
  paymentType: ServicePaymentType;
  /** Ответственный администратор, которому атрибутирована продажа (снимок на дату продажи). */
  saleResponsibleAdmin: { id: string; fullName: string } | null;
  /** Текущие условия (дни, стоимость). */
  current: Pick<
    ServiceConditionView,
    'slots' | 'finalPrice' | 'parentAmount' | 'voucherFundingAmount' | 'discountType' | 'validFrom'
  >;
  openChangeRequestId: string | null;
  /**
   * А1/ADR-087: «Без оплаты» вычисляется из журнала: у услуги есть неоплаченное первое начисление.
   * Только при праве `finance.read`, иначе поля отсутствуют/null.
   */
  unpaid?: boolean;
  /** Остаток к оплате по начислениям услуги (строка NUMERIC); null — нет права finance.read или нет начислений. */
  payableAmount?: string | null;
  awaitingStatus?: AwaitingStatus | null;
  /**
   * null — услуга без переводов. Иначе — сегмент, который представляет эта строка: у услуги с
   * переводами в `ended` попадают закрытые сегменты (та же `id` услуги, прежние группа и тренер,
   * `startDate`/`endedOn` — границы сегмента, `status` = ENDED, `endReason` = null), а в `active`
   * действующая строка получает `segment.validFrom` = дата перевода.
   */
  segment: ServiceSegmentInfo | null;
}

/** Часть расчётного месяца при переводе (ТЗ 2.1.13). Суммы не рассчитываются — правило Q-E10. */
export interface TransferPeriodPart {
  from: string;
  to: string;
  /** Месячная стоимость условий этой части (снимок). */
  monthlyPrice: string;
  tariff: string;
}

export interface ServiceTransferView {
  id: string;
  transferDate: string;
  from: { branch: string; group: string | null; coach: string | null };
  to: { branch: string; group: string | null; coach: string | null };
  /** Две части расчётного месяца: до даты перевода и с даты перевода. */
  split: { month: string; before: TransferPeriodPart | null; after: TransferPeriodPart };
  /**
   * Требуется решение по финансовому пересчёту: стоимость условий изменилась внутри месяца,
   * а правило ограничения стоимости не утверждено (Q-E10). Начисления не выполняются.
   */
  financeDecisionRequired: boolean;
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
  /** Отметка сотрудника «родитель уведомлён» (вне системы). */
  parentNotifiedAt: string | null;
  /**
   * Событие родителю, сохранённое системой при выполнении. PENDING_CHANNEL — канал не подключён,
   * уведомление НЕ доставлено (ТЗ 2.1.12, Q-M3).
   */
  parentEvent: { delivery: 'PENDING_CHANNEL' | 'DELIVERED'; createdAt: string } | null;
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

/** Атрибуция продажи (ТЗ 2.1.10): отдел продаж / ответственный администратор / возврат. */
export const SALE_ATTRIBUTION_LABELS: Record<string, string> = {
  SALES: 'Отдел продаж',
  RENEWAL: 'Ответственный администратор филиала',
  SALES_OR_RENEWAL: 'Отдел продаж или ответственный администратор (возврат клиента)',
};

export interface ServiceSaleView {
  saleType: SaleType;
  attribution: string;
  branch: { id: string; name: string } | null;
  /** Снимок ответственного администратора на дату продажи; null — не был назначен или продажа до ред. 1.1. */
  responsibleAdmin: { id: string; fullName: string } | null;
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
  /** «Информация по ваучеру» в карточке ребёнка (Замечания 1.6); null — оплата не ваучером. */
  voucherInfo: {
    paymentType: ServicePaymentType;
    applicationNumber: string | null;
    createdAt: string;
    surchargeAmount: string;
    surchargeOptionName: string | null;
    fundingAmount: string;
  } | null;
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

export const EXPULSION_DOCUMENT_TYPES = ['EXPULSION_ORDER', 'DETACHMENT_SHEET'] as const;
export type ExpulsionDocumentType = (typeof EXPULSION_DOCUMENT_TYPES)[number];

/**
 * Документ отчисления: GENERATED — сформирован по утверждённому шаблону; TEMPLATE_REQUIRED —
 * утверждённого шаблона нет (технический образец автоматически не применяется); FAILED — ошибка
 * формирования, можно повторить.
 */
export interface ExpulsionDocumentState {
  type: ExpulsionDocumentType;
  status: 'GENERATED' | 'TEMPLATE_REQUIRED' | 'FAILED';
  generatedDocumentId: string | null;
  message: string | null;
}

export interface ExpulsionView {
  id: string;
  expelledOn: string;
  reason: string;
  branch: { id: string; name: string };
  closedServiceIds: string[];
  /** Остаток/долг обрабатывает модуль «Финансы»; до подключения — PENDING_FINANCE_MODULE. */
  financeStatus: 'PENDING_FINANCE_MODULE' | 'PROCESSED';
  documents: ExpulsionDocumentState[];
  createdBy: { id: string; fullName: string } | null;
  createdAt: string;
}

export interface ChildServicesView {
  active: ServiceListItem[];
  ended: ServiceListItem[];
  /** Отчисления ребёнка (последнее — первым). */
  expulsions: ExpulsionView[];
  abilities: { enroll: boolean; expel: boolean };
}

export interface ExpelResult extends ChildServicesView {
  expulsion: ExpulsionView;
  closedServiceIds: string[];
  /** Задолженность и остаток на лицевом счёте — модуль «Финансы» (ТЗ 2.2.11, 2.2.12). */
  finance: { status: 'NOT_CONNECTED'; module: 'finance' };
}

export interface CreateEnrollmentInput extends Omit<QuoteRequest, 'serviceId'> {
  voucherApplicationNumber?: string;
  comment?: string;
  /**
   * А1: ключ повтора формы (до 64 символов, уникален в паре с ребёнком). Повторная отправка с тем же
   * ключом возвращает ту же услугу и не создаёт второй.
   */
  requestKey?: string;
  /**
   * А1: «Принять оплату сейчас» — обрабатывается после оформления и начисления первого месяца.
   * Если блок передан, сумма и способ обязательны (400). Ошибка оплаты не откатывает услугу.
   */
  payment?: SalePaymentInput;
}

/** Ответ POST /enrollments: услуга + результат оплаты (А1). */
export interface CreateEnrollmentResult extends ServiceDetail {
  /** true — повторная отправка с тем же `requestKey`: возвращена прежняя услуга. */
  duplicate: boolean;
  /** NOT_PAID, если блок оплаты не передан. Никогда не PAID, если оплата не сохранена. */
  paymentResult: SalePaymentResult;
}

/** Предлагаемые новые условия (ТЗ 2.1.12). Группа и филиал меняются переводом (ТЗ 2.1.13). */
export interface ChangeConditionsInput {
  tariffId: string;
  slotIds: string[];
  durationMonths: number;
  discount: DiscountInput;
  childTimes?: ChildSlotTimeInput[];
  comment?: string;
}

export interface TransferInput {
  branchId: string;
  groupId?: string;
  coachId?: string;
  /** Новый тариф, если прежний несовместим с новой группой. */
  tariffId?: string;
  slotIds: string[];
  childTimes?: ChildSlotTimeInput[];
  transferDate: string;
  reason: string;
  /** Ключ запроса (UUID формы): повтор того же запроса возвращает уже выполненный перевод. */
  requestKey?: string;
}

export interface EnrollmentOptions {
  coaches: { id: string; fullName: string }[];
  groups: GroupView[];
  /**
   * Порядок формы (Замечания 1.3): филиал → тренер → группа → дни → тариф. Если переданы группа и
   * дни (slotIds), compatible=false у тарифов, не подходящих по числу дней и длительности.
   */
  tariffs: (TariffListItem & { compatible: boolean; incompatibilityReason: string | null })[];
  /** Доплаты для типа оплаты «Ваучер с доплатой» (активные). */
  surchargeOptions: VoucherSurchargeOptionView[];
}

// ---------------------------------------------------------------------------
// Предпросмотр перевода (Доработки 17.12.2026, ПР3, ПР4): только чтение, ничего не сохраняется
// ---------------------------------------------------------------------------
export interface TransferPreviewInput {
  branchId: string;
  groupId?: string;
  coachId?: string;
  /** Не указан — подставляется текущий тариф, если совместим, иначе первый совместимый. */
  tariffId?: string;
  /** Не указаны — подставляются все дни группы (или первые N по тарифу). */
  slotIds?: string[];
  childTimes?: { slotId: string; childStartMinute: number }[];
  transferDate: string;
}

/** Часть месяца перевода: прежняя группа до даты перевода или новая с даты перевода. */
export interface TransferPreviewPart {
  /** Период части, включительно. */
  from: string;
  to: string;
  days: number;
  /** Занятия части и всех занятий месяца по расписанию части. */
  lessons: number;
  lessonsInMonth: number;
  group: { id: string; name: string } | null;
  coach: { id: string; fullName: string } | null;
  tariff: { id: string; name: string };
  /** Месячная цена условий части. Только при finance.read, иначе null. */
  monthlyPrice: string | null;
  /** Сумма части (части дают итог месяца). Только при finance.read, иначе null. */
  amount: string | null;
}

export interface TransferPreviewDefaults {
  /** Совместимые с группой назначения тарифы той же категории (по порядку справочника). */
  compatibleTariffs: { id: string; name: string; lessonsPerWeek: number | null }[];
  tariffId: string;
  tariffName: string;
  /** Дни группы назначения (слоты расписания) и подставленный выбор. */
  groupSlots: { slotId: string; dayOfWeek: number; startMinute: number; endMinute: number }[];
  slotIds: string[];
  /** true — выбраны все дни группы (число дней группы = занятий в неделю по тарифу). */
  allGroupDaysSelected: boolean;
  /** Тариф/дни в расчёте взяты по умолчанию, а не из запроса. */
  usedDefaultTariff: boolean;
  usedDefaultSlots: boolean;
}

export interface TransferPreview {
  serviceId: string;
  transferDate: string;
  month: string;
  daysInMonth: number;
  /** Условия до перевода (группа, тариф, цена исходного абонемента). */
  from: {
    branch: { id: string; name: string };
    group: { id: string; name: string } | null;
    coach: { id: string; fullName: string } | null;
    tariff: { id: string; name: string };
    validFrom: string;
    /** Цена исходного абонемента (после скидки) / часть родителя. Только при finance.read. */
    finalPrice: string | null;
    parentAmount: string | null;
  };
  /** Условия после перевода. */
  to: {
    branch: { id: string; name: string };
    group: { id: string; name: string } | null;
    coach: { id: string; fullName: string } | null;
    tariff: { id: string; name: string };
    validFrom: string;
    finalPrice: string | null;
    parentAmount: string | null;
  };
  /** Период до перевода и сумма за прежнюю группу; null — перевод с 1-го числа / не в месяце условий. */
  before: TransferPreviewPart | null;
  /** Период с даты перевода и сумма за новую группу. */
  after: TransferPreviewPart;
  sameTariff: boolean;
  /** Итого за месяц по правилу перевода. Только при finance.read. */
  total: string | null;
  /** Начисление месяца перевода (если уже сформировано). Только при finance.read. */
  charged: { chargeId: string; number: string; net: string } | null;
  /** total − начисление: > 0 — доплата, < 0 — остаток на лицевом счёте. null — нет начисления. */
  difference: string | null;
  /** К доплате (max(difference, 0)) и остаток (max(−difference, 0)). */
  toPay: string | null;
  remainder: string | null;
  /** Проведение разницы — как сейчас: заявление и согласование (Q-FB17-15). */
  ruleNotice: string;
  /** Расчёт денег виден (есть право finance.read). */
  moneyVisible: boolean;
  defaults: TransferPreviewDefaults;
}

// ---------------------------------------------------------------------------
// Реестр выданных абонементов (Доработки 17.12.2026, Р3)
// ---------------------------------------------------------------------------
export interface ServiceRegistryItem {
  serviceId: string;
  status: ServiceStatus;
  child: { id: string; fullName: string; code: string };
  branch: { id: string; name: string };
  group: { id: string; name: string } | null;
  coach: { id: string; fullName: string } | null;
  tariff: { id: string; name: string };
  category: TariffCategory;
  paymentType: ServicePaymentType;
  saleType: SaleType | null;
  startDate: string;
  plannedEndDate: string | null;
  endedOn: string | null;
  /** Условия: цена после скидки, часть родителя и ваучерное финансирование (строки NUMERIC). */
  finalPrice: string | null;
  parentAmount: string | null;
  voucherFundingAmount: string | null;
}

export type ServiceRegistryPage = Paginated<ServiceRegistryItem>;
