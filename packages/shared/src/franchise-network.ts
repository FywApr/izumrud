/**
 * Контроль сети ГО, карточка франчайзи, рекомендации/обращения, API для CRM франчайзи
 * (ТЗ 2.5.10, 2.5.11, 2.5.13; этап 7, пакет L; ADR-075…ADR-078). Только контракты API.
 */

// ---------------------------------------------------------------- API-клиенты (2.5.10)

export const API_CLIENT_SCOPES = [
  'children.read',
  'contacts.read',
  'trials.read',
  'payments.read',
  'changes.read',
] as const;
export type ApiClientScope = (typeof API_CLIENT_SCOPES)[number];

export const API_CLIENT_STATUSES = ['ACTIVE', 'REVOKED', 'EXPIRED'] as const;
export type ApiClientStatus = (typeof API_CLIENT_STATUSES)[number];

export interface ApiClientView {
  id: string;
  organizationId: string;
  name: string;
  keyPrefix: string;
  scopes: ApiClientScope[];
  status: ApiClientStatus;
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

/** Токен показывается один раз при выпуске/ротации; хранится только SHA-256. */
export interface ApiClientIssued extends ApiClientView {
  token: string;
}

export interface ExternalPage<T> {
  items: T[];
  nextCursor: string | null;
}

export interface ExternalChild {
  id: string;
  code: string;
  lastName: string;
  firstName: string;
  middleName: string | null;
  birthDate: string;
  status: string;
  branchIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ExternalContact {
  id: string;
  lastName: string;
  firstName: string;
  middleName: string | null;
  phone: string;
  whatsappPhone: string | null;
  email: string | null;
  children: { childId: string; relationshipType: string; isPrimaryContact: boolean }[];
  createdAt: string;
  updatedAt: string;
}

export interface ExternalTrial {
  id: string;
  childId: string;
  branchId: string;
  groupId: string | null;
  lessonDate: string;
  status: string;
  attempt: number;
  createdAt: string;
  updatedAt: string;
}

export interface ExternalPayment {
  id: string;
  number: string;
  childId: string;
  branchId: string;
  /** Сумма — строка (NUMERIC(14,2)). */
  amount: string;
  currency: string;
  paidOn: string;
  methodName: string;
  createdAt: string;
}

/** Выполненный возврат (ТЗ 2.5.10: «оплаты»); сумма — строка (NUMERIC(14,2)); причины и заявления не отдаются. */
export interface ExternalRefund {
  id: string;
  number: string;
  childId: string | null;
  branchId: string | null;
  amount: string;
  paymentId: string | null;
  completedAt: string;
}

export interface ExternalChange {
  entityType: 'child' | 'contact' | 'trial' | 'payment' | 'refund';
  entityId: string;
  changedAt: string;
}

// ---------------------------------------------------------------- Контроль сети (2.5.11)

export const NETWORK_BRANCH_TYPES = ['OWN', 'FRANCHISE'] as const;
export type NetworkBranchType = (typeof NETWORK_BRANCH_TYPES)[number];

/** Показатель: число либо null с причиной (данные недоступны/не рассчитываются). */
export interface NetworkMetric {
  value: string | number | null;
  /** Почему значения нет; для значения — null. */
  reason: string | null;
  /** Источник числа (сервис/набор данных), чтобы значение можно было сверить. */
  source: string;
}

export const NETWORK_METRIC_KEYS = [
  'activeChildren',
  'revenue',
  'newSales',
  'renewals',
  'trialConversion',
  'debt',
  'attendance',
  'auditsCompleted',
  'openCriticalFindings',
  'parentFeedback',
  'trainingOverdue',
  'checklistRuns',
  'franchiseKpi',
] as const;
export type NetworkMetricKey = (typeof NETWORK_METRIC_KEYS)[number];

export interface NetworkOrganizationRow {
  organizationId: string;
  organizationName: string;
  type: NetworkBranchType;
  cities: string[];
  metrics: Record<NetworkMetricKey, NetworkMetric>;
}

export interface NetworkProblem {
  kind:
    'CRITICAL_FINDING' | 'OVERDUE_REPORT' | 'RESTRICTED_MODE' | 'ROYALTY_DEBT' | 'LAUNCH_BLOCKED';
  organizationId: string;
  organizationName: string;
  title: string;
  count: number;
  /** Относительный путь UI/API для перехода к источнику. */
  link: string;
}

export interface NetworkOverview {
  period: { from: string; to: string };
  filters: {
    organizationId: string | null;
    branchId: string | null;
    city: string | null;
    type: NetworkBranchType | null;
  };
  rows: NetworkOrganizationRow[];
  /** Сравнение: сумма по организациям каждого типа только для показателей-счётчиков/денег; прочее — null. */
  comparison: Record<NetworkBranchType, Record<NetworkMetricKey, NetworkMetric>>;
  problems: NetworkProblem[];
  notes: string[];
  generatedAt: string;
}

// ---------------------------------------------------------------- Карточка (2.5.13)

export interface OverviewSection {
  /** NO_ACCESS — нет права на источник; NO_DATA — источник пуст/не подключён. */
  status: 'OK' | 'NO_ACCESS' | 'NO_DATA';
  reason: string | null;
  data: Record<string, string | number | boolean | null> | null;
  source: string;
}

export interface FranchiseOverviewView {
  organizationId: string;
  organizationName: string;
  period: { from: string; to: string };
  sections: {
    revenue: OverviewSection;
    attendance: OverviewSection;
    sales: OverviewSection;
    quality: OverviewSection;
    training: OverviewSection;
    documents: OverviewSection;
    reporting: OverviewSection;
    obligations: OverviewSection;
  };
  warnings: { kind: string; title: string; link: string }[];
  generatedAt: string;
}

// ---------------------------------------------------------------- Рекомендации ГО и обращения

export const RECOMMENDATION_STATUSES = [
  'NOT_ANSWERED',
  'ACCEPTED',
  'REJECTED',
  'ACCEPTED_WITH_CHANGES',
] as const;
export type RecommendationStatus = (typeof RECOMMENDATION_STATUSES)[number];

/** Статусы ответа — формулировки ТЗ 2.5.12. */
export const RECOMMENDATION_STATUS_LABELS: Record<RecommendationStatus, string> = {
  NOT_ANSWERED: 'Не отвечено',
  ACCEPTED: 'Принято',
  REJECTED: 'Отклонено',
  ACCEPTED_WITH_CHANGES: 'Принято с корректировками',
};

export const APPEAL_STATUSES = ['NEW', 'IN_PROGRESS', 'ANSWERED', 'CLOSED'] as const;
export type AppealStatus = (typeof APPEAL_STATUSES)[number];
/** Набор статусов обращений ТЗ не задаёт — предложение разработки (Q-FR-32). */
export const APPEAL_STATUS_LABELS: Record<AppealStatus, string> = {
  NEW: 'Новое',
  IN_PROGRESS: 'В работе',
  ANSWERED: 'Дан ответ',
  CLOSED: 'Закрыто',
};

export interface AttachmentView {
  id: string;
  originalName: string;
  contentType: string;
  sizeBytes: number;
  createdAt: string;
}

export interface RecommendationEventView {
  id: string;
  kind: 'CREATED' | 'RESPONDED' | 'WITHDRAWN';
  status: RecommendationStatus | null;
  comment: string | null;
  actorUserId: string | null;
  createdAt: string;
}

export interface RecommendationView {
  id: string;
  number: string;
  organizationId: string;
  title: string;
  body: string;
  status: RecommendationStatus;
  statusLabel: string;
  dueAt: string | null;
  respondedAt: string | null;
  withdrawnAt: string | null;
  createdAt: string;
  attachments: AttachmentView[];
  history?: RecommendationEventView[];
}

export interface AppealMessageView {
  id: string;
  side: 'FRANCHISEE' | 'HQ';
  kind: 'MESSAGE' | 'STATUS';
  body: string | null;
  statusTo: AppealStatus | null;
  actorUserId: string | null;
  createdAt: string;
}

export interface AppealView {
  id: string;
  number: string;
  organizationId: string;
  subject: string;
  body: string;
  status: AppealStatus;
  statusLabel: string;
  createdAt: string;
  answeredAt: string | null;
  closedAt: string | null;
  attachments: AttachmentView[];
  messages?: AppealMessageView[];
}
