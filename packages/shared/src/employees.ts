/**
 * Контракты модуля «Сотрудники» — кадры (ТЗ 2.3.1–2.3.3). Только безопасные типы и константы.
 * Должность (кадровое название) и роль доступа — независимые поля (ТЗ 2.3.2).
 */

export const EMPLOYEE_STATUSES = ['ACTIVE', 'ON_LEAVE', 'DISMISSED'] as const;
export type EmployeeStatus = (typeof EMPLOYEE_STATUSES)[number];

/** Перечень значений в ТЗ не задан — Q-HR-01. */
export const EMPLOYEE_WORK_FORMATS = ['ON_SITE', 'REMOTE', 'HYBRID'] as const;
export type EmployeeWorkFormat = (typeof EMPLOYEE_WORK_FORMATS)[number];

export const EMPLOYEE_DOCUMENT_TYPES = [
  'PSYCHONEURO_CERT',
  'TB_CERT',
  'NARCO_CERT',
  'NO_CRIMINAL_RECORD',
  'MED_BOOK',
  'CONTRACT',
  'OTHER',
] as const;
export type EmployeeDocumentType = (typeof EMPLOYEE_DOCUMENT_TYPES)[number];

/** 4 справки тренера (ТЗ 2.3.3): ПНД, тубдиспансер, наркодиспансер, справка о несудимости. */
export const COACH_REQUIRED_DOCUMENT_TYPES = [
  'PSYCHONEURO_CERT',
  'TB_CERT',
  'NARCO_CERT',
  'NO_CRIMINAL_RECORD',
] as const satisfies readonly EmployeeDocumentType[];

/** Чувствительные типы: доступны только с employees.documents.medical.read. */
export const EMPLOYEE_SENSITIVE_DOCUMENT_TYPES = [
  ...COACH_REQUIRED_DOCUMENT_TYPES,
  'MED_BOOK',
] as const satisfies readonly EmployeeDocumentType[];

export const EMPLOYEE_DOCUMENT_TYPE_LABELS: Record<EmployeeDocumentType, string> = {
  PSYCHONEURO_CERT: 'Справка психоневрологического диспансера',
  TB_CERT: 'Справка тубдиспансера',
  NARCO_CERT: 'Справка наркодиспансера',
  NO_CRIMINAL_RECORD: 'Справка о несудимости',
  MED_BOOK: 'Медицинская книжка',
  CONTRACT: 'Договор',
  OTHER: 'Иной документ',
};

export const isSensitiveEmployeeDocumentType = (type: EmployeeDocumentType): boolean =>
  (EMPLOYEE_SENSITIVE_DOCUMENT_TYPES as readonly string[]).includes(type);

/** Вычисляемый статус документа: действует / истекает / истёк / отсутствует (ТЗ 2.3.3). */
export const EMPLOYEE_DOCUMENT_STATUSES = ['VALID', 'EXPIRING', 'EXPIRED', 'MISSING'] as const;
export type EmployeeDocumentStatus = (typeof EMPLOYEE_DOCUMENT_STATUSES)[number];

export const EMPLOYEE_DOCUMENT_STATUS_LABELS: Record<EmployeeDocumentStatus, string> = {
  VALID: 'Действует',
  EXPIRING: 'Истекает',
  EXPIRED: 'Истёк',
  MISSING: 'Отсутствует',
};

/** Порог «истекает» по умолчанию (дней). Значение не задано ТЗ — Q-HR-02; настраивается в организации. */
export const DEFAULT_DOCUMENT_EXPIRING_DAYS = 30;

export const EMPLOYEE_ABSENCE_KINDS = ['VACATION', 'SICK_LEAVE', 'OTHER'] as const;
export type EmployeeAbsenceKind = (typeof EMPLOYEE_ABSENCE_KINDS)[number];

export const EMPLOYEE_ABSENCE_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const;
export type EmployeeAbsenceStatus = (typeof EMPLOYEE_ABSENCE_STATUSES)[number];

export const EMPLOYEE_ACHIEVEMENT_KINDS = ['ACHIEVEMENT', 'QUALIFICATION'] as const;
export type EmployeeAchievementKind = (typeof EMPLOYEE_ACHIEVEMENT_KINDS)[number];

export const EMPLOYEE_SORT_FIELDS = ['name', 'hiredOn', 'personnelNumber'] as const;
export type EmployeeSortField = (typeof EMPLOYEE_SORT_FIELDS)[number];

export interface EmployeeRef {
  id: string;
  name: string;
}

export interface EmployeeRoleRef {
  code: string;
  name: string;
}

export interface EmployeeAssignmentView {
  id: string;
  branch: EmployeeRef;
  department: EmployeeRef | null;
  position: EmployeeRef;
  manager: EmployeeRef | null;
  isPrimary: boolean;
  validFrom: string;
  validTo: string | null;
  reason: string | null;
  createdAt: string;
}

/** Строка списка и summary-блок карточки (ТЗ 2.3.1). */
export interface EmployeeSummaryView {
  id: string;
  personnelNumber: string;
  lastName: string;
  firstName: string;
  middleName: string | null;
  fullName: string;
  hasPhoto: boolean;
  status: EmployeeStatus;
  workFormat: EmployeeWorkFormat | null;
  hiredOn: string;
  dismissedOn: string | null;
  /** Основное (или единственное открытое) назначение. */
  branch: EmployeeRef | null;
  department: EmployeeRef | null;
  position: EmployeeRef | null;
  manager: EmployeeRef | null;
  /** Телефон и email: null без employees.contacts.read (contactsHidden = true). */
  phone: string | null;
  email: string | null;
  contactsHidden: boolean;
  /** Роли доступа (из назначений доступа, отдельно от должности). */
  roles: EmployeeRoleRef[];
  /** true — нет users.read/access.manage: `roles` пуст не потому, что ролей нет. */
  rolesHidden: boolean;
  hasSystemAccess: boolean;
  isCoach: boolean;
  /** null — у пользователя нет права видеть документы сотрудника. */
  documentStatus: EmployeeDocumentStatus | null;
}

export interface EmployeeDetailView extends EmployeeSummaryView {
  birthDate: string | null;
  /** Только с employees.manage; иначе null (dismissalReasonHidden = true). */
  dismissalReason: string | null;
  dismissalReasonHidden: boolean;
  assignments: EmployeeAssignmentView[];
  coach: { id: string; categoryName: string | null } | null;
  abilities: {
    manage: boolean;
    readContacts: boolean;
    readDocuments: boolean;
    readMedicalDocuments: boolean;
    manageDocuments: boolean;
    readAbsences: boolean;
    manageAbsences: boolean;
  };
  createdAt: string;
  updatedAt: string;
}

export interface EmployeeDocumentView {
  id: string;
  type: EmployeeDocumentType;
  isSensitive: boolean;
  title: string | null;
  issuedOn: string | null;
  validUntil: string | null;
  status: EmployeeDocumentStatus;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  verificationStatus: 'PENDING' | 'VERIFIED' | 'REJECTED';
  verifiedAt: string | null;
  verifiedBy: EmployeeRef | null;
  archivedAt: string | null;
  uploadedBy: EmployeeRef | null;
  createdAt: string;
}

/** Статус по каждой из 4 справок тренера (ТЗ 2.3.3), в т.ч. «отсутствует». */
export interface CoachCertificateStatusView {
  type: (typeof COACH_REQUIRED_DOCUMENT_TYPES)[number];
  status: EmployeeDocumentStatus;
  documentId: string | null;
  issuedOn: string | null;
  validUntil: string | null;
}

export interface EmployeeDocumentsResponse {
  items: EmployeeDocumentView[];
  /** Заполнено только для тренера и только при праве на чувствительные документы. */
  coachCertificates: CoachCertificateStatusView[] | null;
  expiringDays: number;
}

export interface EmployeeAbsenceDecisionView {
  id: string;
  fromStatus: EmployeeAbsenceStatus | null;
  toStatus: EmployeeAbsenceStatus;
  comment: string | null;
  decidedBy: EmployeeRef | null;
  createdAt: string;
}

export interface EmployeeAbsenceView {
  id: string;
  kind: EmployeeAbsenceKind;
  /** null у больничного без employees.documents.medical.read (sensitiveHidden = true, kind = OTHER). */
  dateFrom: string | null;
  dateTo: string | null;
  /** Основание и комментарий больничного скрыты без employees.documents.medical.read. */
  basis: string | null;
  comment: string | null;
  status: EmployeeAbsenceStatus;
  hasDocument: boolean;
  documentFileName: string | null;
  sensitiveHidden: boolean;
  decisions: EmployeeAbsenceDecisionView[];
  createdBy: EmployeeRef | null;
  createdAt: string;
}

export interface WeeklyPatternDay {
  dayOfWeek: number;
  intervals: { from: string; to: string }[];
}

export interface EmployeeWorkScheduleView {
  id: string;
  validFrom: string;
  validTo: string | null;
  weeklyPattern: WeeklyPatternDay[];
  plannedHoursPerMonth: string | null;
  createdAt: string;
}

export interface EmployeeCommentView {
  id: string;
  text: string;
  author: EmployeeRef | null;
  createdAt: string;
}

export interface EmployeeAchievementView {
  id: string;
  kind: EmployeeAchievementKind;
  title: string;
  year: number | null;
  description: string | null;
  archivedAt: string | null;
  createdAt: string;
}

export interface DepartmentView {
  id: string;
  organizationId: string;
  name: string;
  parentId: string | null;
  headEmployee: EmployeeRef | null;
  status: 'ACTIVE' | 'ARCHIVED';
}

export interface PositionView {
  id: string;
  organizationId: string;
  name: string;
  status: 'ACTIVE' | 'ARCHIVED';
}

export interface EmployeeHrSettingsView {
  organizationId: string;
  documentExpiringDays: number;
  /** true — значение не сохранялось, используется значение по умолчанию (Q-HR-02). */
  isDefault: boolean;
}

/** Кадровая сводка (ТЗ 2.3.2): без финансовых данных детей. */
export interface EmployeesAnalyticsView {
  period: { from: string; to: string };
  headcount: number;
  byStatus: Record<EmployeeStatus, number>;
  byRole: { code: string | null; name: string; count: number }[];
  byBranch: { branchId: string; name: string; count: number }[];
  hired: number;
  dismissed: number;
  /** Текучесть не рассчитывается: формула не задана ТЗ (Q-HR-01). */
  turnoverPercent: null;
  documentsToUpdate: {
    /** Обычные документы. */
    general: number;
    /** Чувствительные справки: null без employees.documents.medical.read. */
    medical: number | null;
  };
}
