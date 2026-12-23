/**
 * Конструктор чек-листов, стандарты и аудиты (ТЗ 2.5.8, 2.5.11, 2.5.12; этап 7, пакет J; ADR-070).
 * Только безопасные типы и константы; формулы рейтинга в ТЗ нет (Q-FR-11) — контракт содержит только факты.
 */

export const CHECKLIST_ANSWER_TYPES = [
  'CHECKBOX',
  'PHOTO',
  'COMMENT',
  'SIGNATURE',
  'DATE',
  'TEXT',
  'SELECT',
] as const;
export type ChecklistAnswerType = (typeof CHECKLIST_ANSWER_TYPES)[number];
export const CHECKLIST_ANSWER_TYPE_LABELS: Record<ChecklistAnswerType, string> = {
  CHECKBOX: 'Чекбокс',
  PHOTO: 'Фото',
  COMMENT: 'Комментарий',
  SIGNATURE: 'Подпись-подтверждение (не электронная подпись)',
  DATE: 'Дата',
  TEXT: 'Текст',
  SELECT: 'Выбор из списка',
};

export const CHECKLIST_PURPOSES = ['GENERAL', 'AUDIT'] as const;
export type ChecklistPurpose = (typeof CHECKLIST_PURPOSES)[number];

export const CHECKLIST_VERSION_STATUSES = ['DRAFT', 'PUBLISHED'] as const;
export type ChecklistVersionStatus = (typeof CHECKLIST_VERSION_STATUSES)[number];

export const CHECKLIST_ASSIGNMENT_TARGETS = ['ORGANIZATION', 'BRANCH', 'ROLE', 'EMPLOYEE'] as const;
export type ChecklistAssignmentTarget = (typeof CHECKLIST_ASSIGNMENT_TARGETS)[number];

export const CHECKLIST_RUN_STATUSES = ['IN_PROGRESS', 'COMPLETED', 'CANCELLED'] as const;
export type ChecklistRunStatus = (typeof CHECKLIST_RUN_STATUSES)[number];

/** Результат пункта аудита. Только для аудитов; в чек-листах общего назначения не используется. */
export const CHECKLIST_VERDICTS = ['PASS', 'FAIL', 'NOT_APPLICABLE'] as const;
export type ChecklistVerdict = (typeof CHECKLIST_VERDICTS)[number];

/** Уровни серьёзности нарушения: перечень предложен разработкой, ТЗ его не задаёт (Q-FR-26). */
export const FINDING_SEVERITIES = ['MINOR', 'MAJOR', 'CRITICAL'] as const;
export type FindingSeverity = (typeof FINDING_SEVERITIES)[number];
export const FINDING_SEVERITY_LABELS: Record<FindingSeverity, string> = {
  MINOR: 'Незначительное',
  MAJOR: 'Существенное',
  CRITICAL: 'Критическое',
};

export const FINDING_STATUSES = ['OPEN', 'FIXED', 'ACCEPTED'] as const;
export type FindingStatus = (typeof FINDING_STATUSES)[number];

export const CHECKLIST_FILE_KINDS = ['PHOTO', 'SIGNATURE', 'ATTACHMENT'] as const;
export type ChecklistFileKind = (typeof CHECKLIST_FILE_KINDS)[number];

export const SIGNATURE_KINDS = ['DRAWN_IMAGE', 'ACKNOWLEDGEMENT'] as const;
export type SignatureKind = (typeof SIGNATURE_KINDS)[number];

/**
 * Подпись в чек-листе — изображение росчерка либо отметка «подписано/подтверждаю» с автором и временем.
 * Это НЕ электронная цифровая подпись и не имеет юридической значимости (как ADR-029).
 */
export const CHECKLIST_SIGNATURE_NOTICE =
  'Подпись-подтверждение: изображение или отметка с автором и временем. Не является электронной цифровой подписью и не имеет юридической значимости.';

export const CHECKLIST_LIMITS = {
  sections: 50,
  itemsPerSection: 100,
  itemsTotal: 500,
  selectOptions: 30,
  photosPerAnswer: 10,
  filesPerRun: 100,
  filesPerFinding: 10,
  findingsPerRun: 200,
  textLength: 4000,
} as const;

export interface ChecklistItemInput {
  title: string;
  description?: string | null;
  answerType: ChecklistAnswerType;
  required: boolean;
  options?: string[];
  /** Вес пункта: хранится, но рейтинг не считается, пока методика не утверждена (Q-FR-11). */
  weight?: string | null;
}
export interface ChecklistSectionInput {
  title: string;
  items: ChecklistItemInput[];
}

export interface ChecklistItemView extends Omit<ChecklistItemInput, 'options' | 'weight'> {
  id: string;
  position: number;
  options: string[];
  weight: string | null;
}
export interface ChecklistSectionView {
  id: string;
  position: number;
  title: string;
  items: ChecklistItemView[];
}
export interface ChecklistVersionView {
  id: string;
  version: number;
  status: ChecklistVersionStatus;
  title: string;
  description: string | null;
  publishedAt: string | null;
  sections: ChecklistSectionView[];
}

/**
 * Аудит-рейтинг (ТЗ 2.5.11; Q-FR-11). Пока нет утверждённой методики — METHODOLOGY_PENDING, числа нет, показываются
 * только факты. Утверждённая методика (`audit_rating_methodologies`) даёт CALCULATED либо NO_DATA (нет оцениваемых пунктов).
 */
export interface AuditRatingView {
  /** Рейтинг строкой (десятичное число по параметрам методики); null — не вычислен. */
  value: string | null;
  status: 'NOT_DEFINED' | 'METHODOLOGY_PENDING' | 'CALCULATED' | 'NO_DATA';
  reason: string;
  /** Версия утверждённой методики, по которой считан рейтинг. */
  methodologyVersion?: number | null;
  /** Уровень по порогам методики (если пороги заданы). */
  level?: string | null;
  /** Рейтинг ограничен правилом критического нарушения. */
  capped?: boolean;
}

export const AUDIT_RATING_FORMULAS = ['WEIGHTED_PASS_SHARE'] as const;
export type AuditRatingFormula = (typeof AUDIT_RATING_FORMULAS)[number];
export const AUDIT_RATING_FORMULA_LABELS: Record<AuditRatingFormula, string> = {
  WEIGHTED_PASS_SHARE: 'Взвешенная доля пройденных пунктов',
};

/**
 * Параметры WEIGHTED_PASS_SHARE: рейтинг = scale × Σ вес(пройденных) / Σ вес(пройденных + не пройденных);
 * «не применимо» и неотвеченные пункты не оцениваются; вес пункта — `weight` пункта чек-листа либо
 * `defaultItemWeight`. Если в аудите есть критическое нарушение, рейтинг не выше `criticalCap.maxValue`.
 * Все значения задаёт заказчик — значений по умолчанию нет.
 */
export interface WeightedPassShareParams {
  /** Верхняя граница шкалы, например "100" или "5". */
  scale: string;
  defaultItemWeight: string;
  /** Знаков после запятой в рейтинге (0–4). */
  decimals: number;
  criticalCap: { maxValue: string } | null;
}

export interface AuditRatingThreshold {
  /** Нижняя граница уровня (включительно), в единицах шкалы. */
  min: string;
  label: string;
}

export interface AuditMethodologyView {
  id: string;
  version: number;
  name: string;
  formula: AuditRatingFormula;
  params: WeightedPassShareParams;
  thresholds: AuditRatingThreshold[];
  comment: string | null;
  isApproved: boolean;
  createdByName: string | null;
  createdAt: string;
  approvedByName: string | null;
  approvedAt: string | null;
}

export interface AuditMethodologyCreateRequest {
  name: string;
  formula: AuditRatingFormula;
  params: WeightedPassShareParams;
  thresholds?: AuditRatingThreshold[];
  comment?: string | null;
}

/** Назначение аудита по шаблону организации/филиалу со сроком и аудитором (ТЗ 2.5.11). */
export const AUDIT_ASSIGNMENT_STATUSES = ['PENDING', 'COMPLETED', 'REVOKED'] as const;
export type AuditAssignmentStatus = (typeof AUDIT_ASSIGNMENT_STATUSES)[number];

export interface AuditAssignmentView {
  id: string;
  templateId: string;
  templateTitle: string;
  organizationId: string;
  organizationName: string;
  branchId: string | null;
  branchName: string | null;
  dueOn: string | null;
  auditor: { id: string; fullName: string } | null;
  createdAt: string;
  status: AuditAssignmentStatus;
  /** Срок прошёл, проверка не проведена (признак отдельный от статуса). */
  overdue: boolean;
  /** Завершённый аудит, закрывший назначение. */
  completedRunId: string | null;
}

/** Исправление нарушения при завершении аудита: исполнитель и срок задачи (по замечаниям). */
export interface AuditCorrectionInput {
  findingId: string;
  assigneeId?: string | null;
  /** YYYY-MM-DD; не раньше сегодняшнего дня (Asia/Almaty). */
  dueOn?: string | null;
}

export interface AuditFactsView {
  itemsTotal: number;
  requiredTotal: number;
  answered: number;
  requiredAnswered: number;
  passed: number;
  failed: number;
  notApplicable: number;
  findingsTotal: number;
  findingsBySeverity: Record<FindingSeverity, number>;
  openFindings: number;
  openCriticalFindings: number;
  rating: AuditRatingView;
}

export interface StandardView {
  id: string;
  code: string;
  title: string;
  description: string | null;
  archived: boolean;
  currentVersion: StandardVersionView | null;
  versionsCount: number;
}
export interface StandardVersionView {
  id: string;
  version: number;
  body: string;
  changeNote: string | null;
  effectiveFrom: string | null;
  publishedAt: string;
}

/** Кандидат в исполнители назначения чек-листа (минимум полей, без персональных данных). */
export interface ChecklistEmployeeCandidateView {
  /** Идентификатор учётной записи пользователя (то, что принимает назначение `userId`). */
  userId: string;
  name: string;
  position: string | null;
}
