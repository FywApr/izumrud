/**
 * Отдел учёта и главная под роль (Доработки 17.12.2026: У1, Д5). Только агрегаты и короткие списки без
 * чувствительных данных (без ИИН, контактов, документов).
 */
import type { Paginated } from './api.js';
import type { ServicePaymentType } from './enrollments.js';

// ---------------------------------------------------------------------------
// У1. Реестр переводов и счётчики сотрудника учёта
// ---------------------------------------------------------------------------
export interface ServiceTransferRegistryItem {
  transferId: string;
  serviceId: string;
  /** Дата перевода (первый день новых условий), `YYYY-MM-DD`. */
  transferDate: string;
  child: { id: string; fullName: string; code: string };
  paymentType: ServicePaymentType;
  from: {
    branch: { id: string; name: string };
    group: { id: string; name: string } | null;
    coach: { id: string; fullName: string } | null;
  };
  to: {
    branch: { id: string; name: string };
    group: { id: string; name: string } | null;
    coach: { id: string; fullName: string } | null;
  };
  reason: string;
  createdAt: string;
}
export type ServiceTransferRegistryPage = Paginated<ServiceTransferRegistryItem>;

/** `GET /tasks/accounting/summary`: счётчики текущего сотрудника учёта. `null` — нет права на раздел. */
export interface AccountingSummary {
  /** Тренеры из действующих закреплений («мои группы», ADR-089). */
  assignedCoaches: { id: string; fullName: string }[];
  hasAssignments: boolean;
  tasks: { open: number; overdue: number };
  /** Заявления на перерасчёт «На согласовании» по моим тренерам (нужно finance.read). */
  recalculations: { pending: number } | null;
  /** Переводы, оформленные за последние 30 дней (по дате оформления, включая будущие даты перевода), по моим тренерам (нужно services.read). */
  transfers: { last30Days: number } | null;
  /** Дети с действующей ваучерной услугой: моих тренеров или (для ответственного по ваучерам) всей области. */
  voucherChildren: number | null;
}

// ---------------------------------------------------------------------------
// Д5. Главная под роль: виджеты выбираются по разрешениям, а не по коду роли
// ---------------------------------------------------------------------------
export const HOME_WIDGET_KEYS = ['MOP', 'ADMIN', 'MANAGER', 'ACCOUNTING'] as const;
export type HomeWidgetKey = (typeof HOME_WIDGET_KEYS)[number];

export interface HomeTrialItem {
  bookingId: string;
  startsAt: string;
  child: { id: string; fullName: string };
  group: { id: string; name: string } | null;
  branch: { id: string; name: string };
}

export interface HomeSummary {
  /** МОП (trials.manage или services.enroll): мои пробные, «Не записаны», мои неоплаченные. */
  mop: {
    upcomingTrials: HomeTrialItem[];
    upcomingTrialsTotal: number;
    /** Дети со статусом «Пробное» без действующей записи (Д4) в моей области. */
    notBooked: number;
    /** «Ожидают оплаты» (Ф4) по моим продажам; null — нет права finance.read. */
    awaitingPayment: { count: number; amount: string } | null;
  } | null;
  /** Администратор филиала (finance.read): должники и продления. */
  admin: {
    debtors: { count: number; amount: string };
    /** Услуги, плановое окончание которых в текущем месяце (зона сети); null — нет права services.read. */
    renewalsDue: number | null;
  } | null;
  /** Руководитель (любое analytics.*): флаги доступных разделов аналитики для ссылок. */
  manager: { kpi: boolean; reports: boolean; employees: boolean } | null;
  /** Отдел учёта: см. `AccountingSummary` (нужны закрепления или права tasks/finance/services). */
  accounting: AccountingSummary | null;
  /** Какие блоки показаны (для простого рендера). */
  widgets: HomeWidgetKey[];
  generatedAt: string;
}
