/**
 * Модуль «Дети и родители» (ТЗ 2.1.1–2.1.6): справочники и контракты API.
 */

// ---------------------------------------------------------------------------
// Статусы ребёнка (ТЗ 2.1.9)
// ---------------------------------------------------------------------------
export const CHILD_STATUSES = ['TRIAL', 'COLD', 'ACTIVE', 'EXPELLED', 'ARCHIVED'] as const;
export type ChildStatus = (typeof CHILD_STATUSES)[number];

export const CHILD_STATUS_LABELS: Record<ChildStatus, string> = {
  TRIAL: 'Пробное занятие',
  COLD: 'Холодная база',
  ACTIVE: 'Действующий клиент',
  EXPELLED: 'Отчислен',
  ARCHIVED: 'Архив',
};

export function isChildStatus(value: string): value is ChildStatus {
  return (CHILD_STATUSES as readonly string[]).includes(value);
}

/** Статусы, допустимые при ручном создании ребёнка. ACTIVE появляется только при оформлении услуги (модуль 2). */
export const CHILD_CREATE_STATUSES = ['TRIAL', 'COLD'] as const satisfies readonly ChildStatus[];

/**
 * Ручные переходы статуса (до реализации автоматических переходов ТЗ 2.1.9 в модуле 2).
 * ACTIVE и EXPELLED устанавливаются только операциями зачисления/отчисления.
 * Архивация и восстановление — отдельными операциями. См. docs/open-questions.md (Q-C1).
 */
export const CHILD_MANUAL_STATUS_TRANSITIONS: Record<ChildStatus, readonly ChildStatus[]> = {
  TRIAL: ['COLD'],
  COLD: ['TRIAL'],
  ACTIVE: [],
  EXPELLED: [],
  ARCHIVED: [],
};

/** Из каких статусов допускается архивация (активный ребёнок сначала отчисляется в модуле 2). */
export const CHILD_ARCHIVABLE_STATUSES: readonly ChildStatus[] = ['TRIAL', 'COLD', 'EXPELLED'];
/** Статус после восстановления из архива. */
export const CHILD_RESTORE_STATUS: ChildStatus = 'COLD';

// ---------------------------------------------------------------------------
// Родители и связи
// ---------------------------------------------------------------------------
export const PARENT_RELATION_TYPES = [
  'MOTHER',
  'FATHER',
  'GUARDIAN',
  'GRANDPARENT',
  'OTHER',
] as const;
export type ParentRelationType = (typeof PARENT_RELATION_TYPES)[number];

export const PARENT_RELATION_LABELS: Record<ParentRelationType, string> = {
  MOTHER: 'Мать',
  FATHER: 'Отец',
  GUARDIAN: 'Опекун / попечитель',
  GRANDPARENT: 'Бабушка / дедушка',
  OTHER: 'Другое',
};

// ---------------------------------------------------------------------------
// Документы
// ---------------------------------------------------------------------------
export const CHILD_DOCUMENT_TYPES = [
  'MEDICAL_CERTIFICATE',
  'MEDICAL_OTHER',
  'BIRTH_CERTIFICATE',
  'IDENTITY_DOCUMENT',
  'CONTRACT',
  'CONSENT',
  'OTHER',
] as const;
export type ChildDocumentType = (typeof CHILD_DOCUMENT_TYPES)[number];

export const CHILD_DOCUMENT_TYPE_LABELS: Record<ChildDocumentType, string> = {
  MEDICAL_CERTIFICATE: 'Медицинская справка (допуск)',
  MEDICAL_OTHER: 'Иной медицинский документ',
  BIRTH_CERTIFICATE: 'Свидетельство о рождении',
  IDENTITY_DOCUMENT: 'Удостоверение личности',
  CONTRACT: 'Договор',
  CONSENT: 'Согласие',
  OTHER: 'Другое',
};

/** Медицинские документы требуют разрешения documents.medical.read (ТЗ 2.1.11). */
export const MEDICAL_DOCUMENT_TYPES: readonly ChildDocumentType[] = [
  'MEDICAL_CERTIFICATE',
  'MEDICAL_OTHER',
];

export const DOCUMENT_STATUSES = ['ACTIVE', 'ARCHIVED'] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

export const ALLOWED_UPLOAD_MIME_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

// ---------------------------------------------------------------------------
// Согласия (ТЗ 2.1.6)
// ---------------------------------------------------------------------------
export const CONSENT_TYPES = ['PERSONAL_DATA_PROCESSING', 'COMMUNICATIONS'] as const;
export type ConsentType = (typeof CONSENT_TYPES)[number];
export const CONSENT_TYPE_LABELS: Record<ConsentType, string> = {
  PERSONAL_DATA_PROCESSING: 'Обработка персональных данных',
  COMMUNICATIONS: 'Информационные рассылки',
};

export const CONSENT_ACTIONS = ['GRANTED', 'REVOKED'] as const;
export type ConsentAction = (typeof CONSENT_ACTIONS)[number];

export const CONSENT_SOURCES = ['PAPER', 'ELECTRONIC', 'IMPORT', 'OTHER'] as const;
export type ConsentSource = (typeof CONSENT_SOURCES)[number];
export const CONSENT_SOURCE_LABELS: Record<ConsentSource, string> = {
  PAPER: 'Подписанный бумажный документ',
  ELECTRONIC: 'Электронное подтверждение',
  IMPORT: 'Перенос из предыдущей системы',
  OTHER: 'Другое',
};

// ---------------------------------------------------------------------------
// Контракт интеграции с будущими модулями: «нет данных» ≠ «ноль»
// ---------------------------------------------------------------------------
export const INTEGRATION_MODULES = [
  'enrollments',
  'groups',
  'attendance',
  'finance',
  'schedule',
] as const;
export type IntegrationModule = (typeof INTEGRATION_MODULES)[number];

export type IntegrationData<T> =
  { status: 'NOT_CONNECTED'; module: IntegrationModule } | { status: 'AVAILABLE'; data: T };

export interface ChildServiceSummary {
  id: string;
  title: string;
  status: string;
  branchName: string | null;
  groupName: string | null;
  coachName: string | null;
  startedAt: string | null;
  endedAt: string | null;
  /** Историческая цена — строка NUMERIC. */
  price: string | null;
}

export interface ChildFinanceSummary {
  /** Строки NUMERIC(14,2); отсутствие данных выражается NOT_CONNECTED, а не "0". */
  debt: string;
  accountBalance: string;
  amountDue: string;
}

export interface ChildIntegrations {
  services: IntegrationData<ChildServiceSummary[]>;
  groups: IntegrationData<{ id: string; name: string }[]>;
  coaches: IntegrationData<{ id: string; fullName: string }[]>;
  finance: IntegrationData<ChildFinanceSummary>;
  attendance: IntegrationData<{ attendanceRate: string | null }>;
  nextLesson: IntegrationData<{ startsAt: string; title: string } | null>;
}

// ---------------------------------------------------------------------------
// Представления API
// ---------------------------------------------------------------------------
export interface BranchRef {
  id: string;
  name: string;
}

export type MedicalStatus = 'VALID' | 'EXPIRED' | 'MISSING';

export interface ChildMedicalSummary {
  /** Вычисляется из загруженных медицинских справок (без доступа к содержимому файлов). */
  status: MedicalStatus;
  validUntil: string | null;
}

export interface ParentContacts {
  phone: string | null;
  whatsappPhone: string | null;
  email: string | null;
}

export interface ChildParentLink {
  relationId: string;
  parentId: string;
  fullName: string;
  relationshipType: ParentRelationType;
  isPrimaryContact: boolean;
  isLegalRepresentative: boolean;
  /** null, если у пользователя нет parents.contacts.read. */
  contacts: ParentContacts | null;
}

export interface ChildListItem {
  id: string;
  code: string;
  lastName: string;
  firstName: string;
  middleName: string | null;
  fullName: string;
  birthDate: string;
  age: number;
  status: ChildStatus;
  /** Признак наличия ИИН. Сам ИИН в списках не передаётся никогда. */
  hasIin: boolean;
  branches: BranchRef[];
  primaryParent: ChildParentLink | null;
  parentsCount: number;
  medical: ChildMedicalSummary;
  integrations: Pick<ChildIntegrations, 'groups' | 'coaches' | 'services' | 'finance'>;
}

export interface ChildAbilities {
  update: boolean;
  changeStatus: boolean;
  archive: boolean;
  viewIin: boolean;
  readHistory: boolean;
  readDocuments: boolean;
  readMedicalDocuments: boolean;
  uploadDocuments: boolean;
  readParentContacts: boolean;
}

export interface ChildDetail extends Omit<ChildListItem, 'integrations' | 'primaryParent'> {
  organization: { id: string; name: string };
  notes: string | null;
  hasPhoto: boolean;
  parents: ChildParentLink[];
  integrations: ChildIntegrations;
  allowedStatusTransitions: ChildStatus[];
  abilities: ChildAbilities;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
}

export interface ParentListItem {
  id: string;
  lastName: string;
  firstName: string;
  middleName: string | null;
  fullName: string;
  contacts: ParentContacts | null;
  childrenCount: number;
  children: { id: string; fullName: string; code: string }[];
  familyDebt: IntegrationData<{ debt: string }>;
  archivedAt: string | null;
}

export interface ParentChildLink {
  relationId: string;
  childId: string;
  code: string;
  fullName: string;
  birthDate: string;
  status: ChildStatus;
  relationshipType: ParentRelationType;
  isPrimaryContact: boolean;
  isLegalRepresentative: boolean;
}

export interface ParentDetail extends Omit<ParentListItem, 'children'> {
  organization: { id: string; name: string };
  homeBranch: BranchRef | null;
  notes: string | null;
  children: ParentChildLink[];
  hasPortalAccount: boolean;
  integrations: {
    requests: IntegrationData<unknown[]>;
    feedback: IntegrationData<unknown[]>;
    payments: IntegrationData<unknown[]>;
  };
  abilities: {
    update: boolean;
    readContacts: boolean;
    readHistory: boolean;
    manageConsents: boolean;
  };
  createdAt: string;
  updatedAt: string;
}

export interface ConsentState {
  consentType: ConsentType;
  /** null — согласие никогда не фиксировалось (это не то же самое, что отзыв). */
  current: ConsentAction | null;
  effectiveAt: string | null;
}

export interface ConsentRecord {
  id: string;
  consentType: ConsentType;
  action: ConsentAction;
  effectiveAt: string;
  textVersion: string;
  source: ConsentSource;
  note: string | null;
  recordedBy: { id: string; fullName: string } | null;
  createdAt: string;
}

export interface ParentConsents {
  states: ConsentState[];
  history: ConsentRecord[];
}

export interface ChildDocumentView {
  id: string;
  documentType: ChildDocumentType;
  isMedical: boolean;
  title: string | null;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  issuedAt: string | null;
  expiresAt: string | null;
  status: DocumentStatus;
  isExpired: boolean;
  uploadedBy: { id: string; fullName: string } | null;
  createdAt: string;
}

export interface ChildDocumentsResponse {
  items: ChildDocumentView[];
  /** Сколько медицинских документов скрыто из-за отсутствия права. */
  hiddenMedicalCount: number;
}

export interface ChildCommentView {
  id: string;
  text: string;
  author: { id: string; fullName: string } | null;
  createdAt: string;
  updatedAt: string;
  edited: boolean;
  canEdit: boolean;
}

export interface HistoryEntry {
  id: string;
  action: string;
  actor: { id: string; fullName: string } | null;
  changes: unknown;
  createdAt: string;
}

export interface CommunicationAudiencePreview {
  totalParents: number;
  eligible: number;
  excludedNoConsent: number;
  excludedNoContact: number;
  recipients: { parentId: string; fullName: string; childrenCount: number }[];
}
