/**
 * «Моя база» администратора (ТЗ 2.4.2; фаза B10): список закреплённых детей, зона риска, плановая
 * забота, позитивные поводы, «сообщить результат родителю», NPS. Только типы и константы.
 */
import type { PageMeta } from './api.js';
import type { ChildStatus, MedicalStatus } from './children.js';
import type { ContactType, RiskReason, RiskReasonView } from './documents.js';
import type { TaskStatus } from './tasks.js';
import type { CrmEventStatus } from './integrations.js';

export const CLIENT_WORK_EVENT_CATEGORIES = ['CARE', 'POSITIVE', 'FOLLOW_UP'] as const;
export type ClientWorkEventCategory = (typeof CLIENT_WORK_EVENT_CATEGORIES)[number];
/** Разделы рабочего места: риск вычисляется, остальные — события. */
export const MY_BASE_SECTIONS = ['RISK', ...CLIENT_WORK_EVENT_CATEGORIES] as const;
export type MyBaseSection = (typeof MY_BASE_SECTIONS)[number];
export const MY_BASE_SECTION_LABELS: Record<MyBaseSection, string> = {
  RISK: 'Риски',
  CARE: 'Плановая забота',
  POSITIVE: 'Позитивные поводы',
  FOLLOW_UP: 'Сообщить результат родителю',
};

export const CARE_EVENT_TYPES = [
  'CARE_DAY3',
  'CARE_WEEK2',
  'CARE_BEFORE_FIRST_RENEWAL',
  'CARE_PAYMENT_REMINDER',
  'CARE_QUARTERLY',
] as const;
export const POSITIVE_EVENT_TYPES = [
  'POSITIVE_RANK',
  'POSITIVE_COMPETITION',
  'POSITIVE_MONTH_NO_ABSENCES',
  'POSITIVE_BIRTHDAY',
  'POSITIVE_ANNIVERSARY',
  'POSITIVE_NPS',
] as const;
export const CLIENT_WORK_EVENT_TYPES = [
  ...CARE_EVENT_TYPES,
  ...POSITIVE_EVENT_TYPES,
  'RESULT_TO_PARENT',
] as const;
export type CareEventType = (typeof CARE_EVENT_TYPES)[number];
export type PositiveEventType = (typeof POSITIVE_EVENT_TYPES)[number];
export type ClientWorkEventType = (typeof CLIENT_WORK_EVENT_TYPES)[number];

export const CLIENT_WORK_EVENT_TYPE_LABELS: Record<ClientWorkEventType, string> = {
  CARE_DAY3: 'Контакт на 3-й день обучения',
  CARE_WEEK2: 'Контакт на 2-й неделе обучения',
  CARE_BEFORE_FIRST_RENEWAL: 'Контакт перед первым продлением',
  CARE_PAYMENT_REMINDER: 'Напоминание об оплате перед началом месяца',
  CARE_QUARTERLY: 'Плановый контакт раз в квартал',
  POSITIVE_RANK: 'Получен спортивный разряд',
  POSITIVE_COMPETITION: 'Участие в соревновании',
  POSITIVE_MONTH_NO_ABSENCES: 'Месяц без пропусков',
  POSITIVE_BIRTHDAY: 'День рождения',
  POSITIVE_ANNIVERSARY: 'Годовщина обучения',
  POSITIVE_NPS: 'Хороший отзыв NPS',
  RESULT_TO_PARENT: 'Сообщить результат запроса родителю',
};

/** Рекомендуемое действие (подсказка в строке события). */
export const CLIENT_WORK_RECOMMENDED_ACTIONS: Record<ClientWorkEventType | 'RISK', string> = {
  CARE_DAY3: 'Позвонить семье: как прошли первые занятия',
  CARE_WEEK2: 'Связаться с семьёй: впечатления после первой недели',
  CARE_BEFORE_FIRST_RENEWAL: 'Связаться с семьёй до окончания первого абонемента',
  CARE_PAYMENT_REMINDER: 'Напомнить об оплате следующего месяца',
  CARE_QUARTERLY: 'Плановый контакт с семьёй',
  POSITIVE_RANK: 'Поздравить с разрядом',
  POSITIVE_COMPETITION: 'Поздравить с участием в соревновании',
  POSITIVE_MONTH_NO_ABSENCES: 'Поздравить с месяцем без пропусков',
  POSITIVE_BIRTHDAY: 'Поздравить с днём рождения',
  POSITIVE_ANNIVERSARY: 'Поздравить с годовщиной обучения',
  POSITIVE_NPS: 'Поблагодарить за отзыв',
  RESULT_TO_PARENT: 'Сообщить родителю результат запроса в отдел учёта',
  RISK: 'Связаться с семьёй и устранить причину риска',
};

/**
 * Источники данных позитивных поводов. Соревнования — только из заявок на разряд (частично, Q-ADM-10);
 * «хорошая обратная связь» вне NPS — источника нет (обратная связь после пробного — от тренера, Q-ADM-10).
 */
export const POSITIVE_SOURCE_NOTES: Partial<Record<PositiveEventType, string>> = {
  POSITIVE_COMPETITION:
    'Источник: соревнования, указанные в отправленных заявках на разряд (частично)',
};
export const POSITIVE_FEEDBACK_SOURCE_NOTE =
  'Хороший отзыв по обратной связи (кроме NPS): нет источника данных';

export const CLIENT_WORK_EVENT_STATUSES = ['OPEN', 'DONE', 'DISMISSED'] as const;
export type ClientWorkEventStatus = (typeof CLIENT_WORK_EVENT_STATUSES)[number];
export const CLIENT_WORK_EVENT_STATUS_LABELS: Record<ClientWorkEventStatus, string> = {
  OPEN: 'Открыто',
  DONE: 'Выполнено',
  DISMISSED: 'Скрыто',
};

/** Порядок показа: риск и «сообщить родителю» — HIGH, забота — NORMAL, позитив — LOW. */
export const CLIENT_WORK_PRIORITIES = ['HIGH', 'NORMAL', 'LOW'] as const;
export type ClientWorkPriority = (typeof CLIENT_WORK_PRIORITIES)[number];

export interface PersonRef {
  id: string;
  fullName: string;
}

export interface MyBaseRow {
  child: { id: string; fullName: string; code: string; status: ChildStatus };
  /** Филиалы закрепления (за выбранным администратором или всеми — для руководителя). */
  branches: { id: string; name: string }[];
  responsible: PersonRef[];
  groups: { id: string; name: string }[];
  services: { id: string; name: string; category: string; groupName: string | null }[];
  /** Остаток неоплаченных начислений, строка Decimal ("0.00" — долга нет). */
  debt: string;
  /** Посещаемость за окно настроек риска: присутствовал / отметки на проведённых занятиях. */
  attendance: { present: number; total: number; percent: string | null; windowDays: number };
  /** Только статус допуска — без документов и причин отстранения. */
  medical: { status: MedicalStatus; validUntil: string | null };
  lastContact: {
    at: string;
    type: ContactType;
    result: string;
    admin: PersonRef | null;
  } | null;
  nextAction: {
    title: string;
    dueOn: string | null;
    source: 'CONTACT' | 'EVENT';
    eventId: string | null;
    overdue: boolean;
  } | null;
  riskReasons: RiskReasonView[];
  workStatus: {
    id: string;
    name: string;
    color: string;
    setAt: string;
    task: { id: string; number: string; status: TaskStatus } | null;
  } | null;
  openEvents: { care: number; positive: number; followUp: number };
}

export interface MyBaseScopeView {
  organizationId: string;
  /** null — все администраторы области (только с `client_work.analytics.read`). */
  adminId: string | null;
  canChooseAdmin: boolean;
}

export interface MyBaseList {
  items: MyBaseRow[];
  meta: PageMeta;
  scope: MyBaseScopeView;
  /** Правила риска, выключенные настройками (риск по ним не считается, а не «нет риска»). */
  disabledRiskRules: { reason: RiskReason; message: string }[];
}

export interface MyBaseCounters {
  scope: MyBaseScopeView;
  total: number;
  /** Дети с хотя бы одной причиной риска. */
  risks: number;
  care: number;
  positive: number;
  followUp: number;
  overdueActions: number;
  byRiskReason: Partial<Record<RiskReason, number>>;
}

export interface MyBaseEventView {
  /** Для риска — `risk:<childId>` (вычисляется, не хранится). */
  id: string;
  section: MyBaseSection;
  type: ClientWorkEventType | 'RISK';
  typeLabel: string;
  child: { id: string; fullName: string };
  branch: { id: string; name: string } | null;
  responsible: PersonRef | null;
  /** Причина: метка вида + несекретная деталь, у риска — отдельные отметки. */
  reason: string;
  riskReasons: RiskReasonView[];
  occasionOn: string | null;
  dueOn: string | null;
  overdue: boolean;
  priority: ClientWorkPriority;
  lastContact: { at: string; type: ContactType } | null;
  recommendedAction: string;
  status: ClientWorkEventStatus;
  task: { id: string; number: string; status: TaskStatus } | null;
  crmEvent: { id: string; status: CrmEventStatus } | null;
  sourceNote: string | null;
}

export interface MyBaseEventList {
  items: MyBaseEventView[];
  meta: PageMeta;
  scope: MyBaseScopeView;
}

export interface ClientCareSettingsView {
  organizationId: string;
  day3Enabled: boolean;
  day3Day: number;
  week2Enabled: boolean;
  week2Day: number;
  beforeRenewalEnabled: boolean;
  beforeRenewalDays: number;
  paymentReminderEnabled: boolean;
  paymentReminderDays: number;
  quarterlyEnabled: boolean;
  /** null — повод «хороший отзыв NPS» не создаётся. */
  npsPositiveThreshold: number | null;
}

export const NPS_TRIGGERS = ['CARE_EVENT', 'TRIAL', 'OTHER'] as const;
export type NpsTrigger = (typeof NPS_TRIGGERS)[number];

export interface NpsResponseView {
  id: string;
  childId: string;
  parentId: string | null;
  trigger: NpsTrigger;
  eventId: string | null;
  score: number;
  comment: string | null;
  source: 'MANUAL' | 'CRM';
  recordedBy: PersonRef | null;
  recordedAt: string;
}

export interface ClientWorkGenerationResult {
  organizationId: string;
  date: string;
  created: Partial<Record<ClientWorkEventType, number>>;
  tasksCreated: number;
}

export interface ClientWorkEventActionResult {
  event: MyBaseEventView;
  /** Сообщение о результате CRM (честно: «Интеграция не подключена» и т. п.). */
  message: string | null;
}
