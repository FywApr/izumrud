/**
 * Контракты «Заявки на разряды и шаблоны» (ТЗ 2.3.6–2.3.7). Только безопасные типы и константы.
 * Текст официальных форм «Заявление» и «Ходатайство» заказчик не передал: шаблоны загружает школа
 * (document-templates), системного шаблона по умолчанию нет.
 */

/** Хранимые статусы заявки. Возврат в черновик — переход в DRAFT с записью причины в историю. */
export const RANK_APPLICATION_STATUSES = [
  'DRAFT',
  'SUBMITTED',
  'IN_REVIEW',
  'FILED',
  'CLOSED',
] as const;
export type RankApplicationStatus = (typeof RANK_APPLICATION_STATUSES)[number];

export const RANK_APPLICATION_STATUS_LABELS: Record<RankApplicationStatus, string> = {
  DRAFT: 'Черновик',
  SUBMITTED: 'Отправлена на разряды',
  IN_REVIEW: 'На рассмотрении',
  FILED: 'Подана в комиссию',
  CLOSED: 'Закрыта',
};

export const RANK_ITEM_OUTCOMES = ['PENDING', 'RANK_ASSIGNED', 'REJECTED'] as const;
export type RankItemOutcome = (typeof RANK_ITEM_OUTCOMES)[number];

export const RANK_ITEM_OUTCOME_LABELS: Record<RankItemOutcome, string> = {
  PENDING: 'Ожидает решения',
  RANK_ASSIGNED: 'Разряд присвоен',
  REJECTED: 'Отказ',
};

export const RANK_EVENT_ACTIONS = [
  'created',
  'updated',
  'submitted',
  'review_started',
  'returned',
  'overrides_updated',
  'documents_generated',
  'filed',
  'decided',
  'closed',
] as const;
export type RankEventAction = (typeof RANK_EVENT_ACTIONS)[number];

/**
 * Поля документов, которые менеджер может задать вручную (белый список). Значение «поверх»
 * данных системы: реквизиты уровня заявки (адресат, школа, руководитель) и значения позиции.
 */
export const RANK_OVERRIDE_KEYS = [
  'child.fullName',
  'child.birthDate',
  'rank.competition',
  'rank.competitionDate',
  'rank.result',
  'rank.requested',
  'rank.notes',
  'rank.addressee',
  'school.name',
  'school.address',
  'school.directorName',
] as const;
export type RankOverrideKey = (typeof RANK_OVERRIDE_KEYS)[number];
export type RankOverrides = Partial<Record<RankOverrideKey, string>>;

export const RANK_DOCUMENT_KINDS = ['application', 'petition'] as const;
export type RankDocumentKind = (typeof RANK_DOCUMENT_KINDS)[number];

export type RankChildSearchScope = 'own' | 'all';

/** Результат поиска детей: только данные, необходимые для выбора (без ИИН и контактов). */
export interface RankChildOption {
  id: string;
  code: string;
  fullName: string;
  birthDate: string;
  branchNames: string[];
  /** Ребёнок занимается в группе этого тренера. */
  inOwnGroup: boolean;
}

export interface RankDocumentRef {
  id: string;
  fileName: string;
  generatedAt: string;
  templateName: string;
  templateVersion: number;
  isOfficialTemplate: boolean;
}

export interface RankItemView {
  id: string;
  childId: string;
  childCode: string;
  childFullName: string;
  birthDate: string;
  competitionName: string | null;
  competitionDate: string | null;
  result: string | null;
  requestedRank: string | null;
  notes: string | null;
  overrides: RankOverrides;
  applicationDocument: RankDocumentRef | null;
  petitionDocument: RankDocumentRef | null;
  outcome: RankItemOutcome;
  assignedRank: string | null;
  decidedOn: string | null;
  decidedAt: string | null;
  decisionComment: string | null;
}

export interface RankEventView {
  id: string;
  action: RankEventAction | string;
  fromStatus: RankApplicationStatus | null;
  toStatus: RankApplicationStatus | null;
  reason: string | null;
  actor: { id: string; fullName: string } | null;
  createdAt: string;
}

export interface RankApplicationActions {
  edit: boolean;
  submit: boolean;
  startReview: boolean;
  returnToDraft: boolean;
  editOverrides: boolean;
  generateDocuments: boolean;
  file: boolean;
  decide: boolean;
}

export interface RankApplicationView {
  id: string;
  organizationId: string;
  branchId: string;
  branchName: string;
  coach: { id: string; fullName: string };
  status: RankApplicationStatus;
  statusLabel: string;
  note: string | null;
  overrides: RankOverrides;
  itemCount: number;
  decidedCount: number;
  submittedAt: string | null;
  reviewStartedAt: string | null;
  filedAt: string | null;
  closedAt: string | null;
  returnCount: number;
  createdAt: string;
  updatedAt: string;
  actions: RankApplicationActions;
}

export interface RankApplicationDetail extends RankApplicationView {
  items: RankItemView[];
  events: RankEventView[];
}

export interface RankDocumentPreview {
  application: { content: string; missing: string[] };
  petition: { content: string; missing: string[] };
}
