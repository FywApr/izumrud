/**
 * Модуль «Дети и родители» (ТЗ 2.1.1–2.1.6): справочники и контракты API.
 */

// ---------------------------------------------------------------------------
// Статусы ребёнка (ТЗ 2.1.9)
// ---------------------------------------------------------------------------
export const CHILD_STATUSES = [
  'TRIAL',
  'COLD',
  'ACTIVE',
  'EXPELLED',
  'ARCHIVED',
  'ONBOARDING',
] as const;
export type ChildStatus = (typeof CHILD_STATUSES)[number];

export const CHILD_STATUS_LABELS: Record<ChildStatus, string> = {
  TRIAL: 'Пробное занятие',
  COLD: 'Холодная база',
  ACTIVE: 'Действующий клиент',
  EXPELLED: 'Отчислен',
  ARCHIVED: 'Архив',
  ONBOARDING: 'Новый, оформляется',
};

export function isChildStatus(value: string): value is ChildStatus {
  return (CHILD_STATUSES as readonly string[]).includes(value);
}

/** Статусы, допустимые при ручном создании ребёнка. ACTIVE появляется только при оформлении услуги (модуль 2). */
export const CHILD_CREATE_STATUSES = [
  'TRIAL',
  'COLD',
  'ONBOARDING',
] as const satisfies readonly ChildStatus[];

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
  // «Новый, оформляется» → «Действующий» — только оформлением абонемента (ТЗ 2.1.9, без изменений).
  ONBOARDING: ['COLD'],
};

/** Из каких статусов допускается архивация (активный ребёнок сначала отчисляется в модуле 2). */
export const CHILD_ARCHIVABLE_STATUSES: readonly ChildStatus[] = [
  'TRIAL',
  'COLD',
  'EXPELLED',
  'ONBOARDING',
];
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
  'SICK_NOTE',
  'MEDICAL_OTHER',
  'BIRTH_CERTIFICATE',
  'IDENTITY_DOCUMENT',
  'CONTRACT',
  'CONSENT',
  'OTHER',
  /** С3: удостоверение многодетной семьи; срок действия обязателен. */
  'LARGE_FAMILY_CERTIFICATE',
] as const;
export type ChildDocumentType = (typeof CHILD_DOCUMENT_TYPES)[number];

export const CHILD_DOCUMENT_TYPE_LABELS: Record<ChildDocumentType, string> = {
  MEDICAL_CERTIFICATE: 'Медицинский допуск к занятиям',
  SICK_NOTE: 'Справка о болезни (для перерасчёта)',
  MEDICAL_OTHER: 'Иной медицинский документ',
  BIRTH_CERTIFICATE: 'Свидетельство о рождении',
  IDENTITY_DOCUMENT: 'Удостоверение личности',
  CONTRACT: 'Договор',
  CONSENT: 'Согласие',
  OTHER: 'Другое',
  LARGE_FAMILY_CERTIFICATE: 'Удостоверение многодетной семьи',
};

/** Медицинские документы требуют разрешения documents.medical.read (ТЗ 2.1.11). */
export const MEDICAL_DOCUMENT_TYPES: readonly ChildDocumentType[] = [
  'MEDICAL_CERTIFICATE',
  'SICK_NOTE',
  'MEDICAL_OTHER',
];

/**
 * Назначение медицинского документа (ТЗ 2.1.28): допуск и справка о болезни для перерасчёта —
 * разные документы.
 */
export const MEDICAL_PURPOSE_LABELS: Record<
  'MEDICAL_CERTIFICATE' | 'SICK_NOTE' | 'MEDICAL_OTHER',
  string
> = {
  MEDICAL_CERTIFICATE: 'Допуск к занятиям',
  SICK_NOTE: 'Справка о болезни для перерасчёта',
  MEDICAL_OTHER: 'Другой медицинский документ',
};

export const DOCUMENT_VERIFICATION_STATUSES = ['PENDING', 'VERIFIED', 'REJECTED'] as const;
export type DocumentVerificationStatus = (typeof DOCUMENT_VERIFICATION_STATUSES)[number];
export const DOCUMENT_VERIFICATION_LABELS: Record<DocumentVerificationStatus, string> = {
  PENDING: 'Ожидает проверки',
  VERIFIED: 'Проверен',
  REJECTED: 'Отклонён',
};

export const DOCUMENT_STATUSES = ['ACTIVE', 'ARCHIVED'] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

/**
 * Форматы загрузки. ТЗ, раздел 3: JPEG, PNG, PDF; WEBP сохранён для совместимости с ранее
 * принятыми фотографиями. Тип определяется по содержимому файла.
 */
export const ALLOWED_UPLOAD_MIME_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;
/** ТЗ, раздел 3: лимит 20 МБ на файл. */
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
/** ТЗ, раздел 3: фото уменьшаются до 2000 px по длинной стороне, целевой размер — до 2 МБ. */
export const IMAGE_MAX_SIDE_PX = 2000;
export const IMAGE_TARGET_BYTES = 2 * 1024 * 1024;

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

/** Ближайшее занятие ребёнка (Доработки 17.12.2026, К5): пробное или занятие группы по услуге. */
export interface ChildNextLesson {
  startsAt: string;
  title: string;
  kind: 'TRIAL' | 'LESSON';
  lessonId: string;
  group: { id: string; name: string } | null;
  coach: { id: string; fullName: string } | null;
  branch: { id: string; name: string };
}

export interface ChildIntegrations {
  services: IntegrationData<ChildServiceSummary[]>;
  groups: IntegrationData<{ id: string; name: string }[]>;
  coaches: IntegrationData<{ id: string; fullName: string }[]>;
  finance: IntegrationData<ChildFinanceSummary>;
  attendance: IntegrationData<{ attendanceRate: string | null }>;
  nextLesson: IntegrationData<ChildNextLesson | null>;
}

// ---------------------------------------------------------------------------
// Представления API
// ---------------------------------------------------------------------------
export interface BranchRef {
  id: string;
  name: string;
}

/**
 * Статус медицинского допуска (ТЗ 2.1.28): «Допущен», «Истекает», «Нет действующего допуска»,
 * «Временно отстранён». Это предупреждение: посещение и начисления не блокируются
 * (пометка заказчика к ТЗ 2.1.28).
 */
export const MEDICAL_STATUSES = ['CLEARED', 'EXPIRING', 'NONE', 'SUSPENDED'] as const;
export type MedicalStatus = (typeof MEDICAL_STATUSES)[number];
export const MEDICAL_STATUS_LABELS: Record<MedicalStatus, string> = {
  CLEARED: 'Допущен',
  EXPIRING: 'Истекает',
  NONE: 'Нет действующего допуска',
  SUSPENDED: 'Временно отстранён',
};
/** «Истекает» — за сколько календарных дней до окончания (совпадает с первым уведомлением). */
export const MEDICAL_EXPIRING_DAYS = 14;
/** Уведомления за 14 и за 3 календарных дня до окончания (ТЗ 2.1.28). */
export const MEDICAL_REMINDER_DAYS = [14, 3] as const;

export interface ChildMedicalSummary {
  /** Вычисляется из документов допуска и отстранений (без доступа к содержимому файлов). */
  status: MedicalStatus;
  /** Окончание действующего допуска; null — бессрочный или допуска нет. */
  validUntil: string | null;
  /** Отстранение: до какой даты (null — до отмены). Причина видна только с правом medical.manage. */
  suspendedUntil?: string | null;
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
  /** Текущий рабочий статус (последний по истории); null — не назначался. */
  workStatus: { id: string; name: string; color: string } | null;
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
  /** Проверка медицинских документов и отстранение (medical.manage). */
  manageMedical: boolean;
  readTasks: boolean;
  createTasks: boolean;
  generateDocuments: boolean;
  assignResponsible: boolean;
  manageClientWork: boolean;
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
  validFrom: string | null;
  exemptionFrom: string | null;
  exemptionTo: string | null;
  /** Только для медицинских документов. */
  verificationStatus: DocumentVerificationStatus | null;
  verifiedAt: string | null;
  verifiedBy: { id: string; fullName: string } | null;
  verificationComment: string | null;
  comment: string | null;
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

/** Читаемое изменение поля (подписи и значения подготовлены сервером, без технических токенов). */
export interface HistoryField {
  field: string;
  label: string;
  from: string | null;
  to: string | null;
}

export interface HistoryEntry {
  id: string;
  action: string;
  /** Читаемое название действия (русский текст). */
  title: string;
  actor: { id: string; fullName: string } | null;
  /** Сырой diff аудита — для обратной совместимости; для отображения используйте `fields`. */
  changes: unknown;
  /** Читаемые изменения полей; служебные ключи и идентификаторы не включаются. */
  fields: HistoryField[];
  createdAt: string;
}

export interface CommunicationAudiencePreview {
  totalParents: number;
  eligible: number;
  excludedNoConsent: number;
  excludedNoContact: number;
  recipients: { parentId: string; fullName: string; childrenCount: number }[];
}

/**
 * Параметры GET /children (реестр, ТЗ 2.1.1). `responsibleAdminId` — дети, у которых пользователь —
 * текущий ответственный администратор (закрепление без даты окончания) в филиале области доступа;
 * используется для перехода из аналитики клиентской работы по администратору (ТЗ 2.4.3).
 */
export interface ChildListQueryParams {
  page?: number;
  pageSize?: number;
  search?: string;
  status?: ChildStatus;
  branchId?: string;
  ageFrom?: number;
  ageTo?: number;
  medical?: 'HAS_CLEARANCE' | 'CLEARED' | 'EXPIRING' | 'NONE' | 'SUSPENDED';
  trial?: 'UPCOMING' | 'ANY';
  debt?: 'WITH_DEBT';
  workStatusId?: string;
  /** Текущий ответственный администратор (user id). */
  responsibleAdminId?: string;
  sortBy?: 'name' | 'birthDate' | 'createdAt' | 'code' | 'status';
  sortOrder?: 'asc' | 'desc';
}
