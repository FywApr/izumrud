import type { FeatureCode } from './features.js';

/** Контракты ядра франчайзинга (ТЗ 2.5.9, 2.5.13; этап 7, пакет F). Деньги — строки (NUMERIC(14,2)). */

export const FRANCHISE_LEGAL_FORMS = ['TOO', 'IP'] as const;
export type FranchiseLegalForm = (typeof FRANCHISE_LEGAL_FORMS)[number];
export const FRANCHISE_LEGAL_FORM_LABELS: Record<FranchiseLegalForm, string> = {
  TOO: 'ТОО',
  IP: 'ИП',
};

export const FRANCHISE_STATUSES = ['ACTIVE', 'SUSPENDED', 'ARCHIVED'] as const;
export type FranchiseStatus = (typeof FRANCHISE_STATUSES)[number];
export const FRANCHISE_STATUS_LABELS: Record<FranchiseStatus, string> = {
  ACTIVE: 'Активен',
  SUSPENDED: 'Приостановлен',
  ARCHIVED: 'Архив',
};

export const FRANCHISE_REGISTRATION_STATUSES = [
  'DRAFT',
  'SUBMITTED',
  'IN_REVIEW',
  'APPROVED',
  'REJECTED',
] as const;
export type FranchiseRegistrationStatus = (typeof FRANCHISE_REGISTRATION_STATUSES)[number];
export const FRANCHISE_REGISTRATION_STATUS_LABELS: Record<FranchiseRegistrationStatus, string> = {
  DRAFT: 'Черновик',
  SUBMITTED: 'Отправлена',
  IN_REVIEW: 'На проверке',
  APPROVED: 'Подтверждена',
  REJECTED: 'Отклонена',
};

/** Шаги регистрации (ТЗ 2.5.9) — порядок отображения. */
export const FRANCHISE_REGISTRATION_STEPS = [
  'company',
  'head',
  'contacts',
  'branches',
  'bank',
  'licenses',
  'package',
  'documents',
] as const;
export type FranchiseRegistrationStep = (typeof FRANCHISE_REGISTRATION_STEPS)[number];

export const FRANCHISE_DOCUMENT_KINDS = [
  'REGISTRATION_CERTIFICATE',
  'CHARTER',
  'LICENSE',
  'BANK_CONFIRMATION',
  'HEAD_DOCUMENT',
  'OTHER',
] as const;
export type FranchiseDocumentKind = (typeof FRANCHISE_DOCUMENT_KINDS)[number];

export const ROYALTY_MODELS = [
  'NONE',
  'FIXED',
  'PERCENT_OF_PAID_MAIN_REVENUE',
  'FIXED_PLUS_PERCENT',
] as const;
export type RoyaltyModel = (typeof ROYALTY_MODELS)[number];
export const ROYALTY_MODEL_LABELS: Record<RoyaltyModel, string> = {
  NONE: 'Не начисляется',
  FIXED: 'Фиксированная месячная сумма',
  PERCENT_OF_PAID_MAIN_REVENUE: 'Процент от оплаченной выручки основных услуг',
  FIXED_PLUS_PERCENT: 'Фиксированная сумма + процент',
};

export interface FranchiseContactPerson {
  fullName: string;
  position?: string | null;
  phone?: string | null;
  email?: string | null;
}

export interface FranchiseBankDetails {
  bankName: string;
  bik: string;
  iban: string;
  kbe?: string | null;
}

export interface FranchiseLicense {
  name: string;
  number?: string | null;
  issuedAt?: string | null;
  validUntil?: string | null;
}

export interface FranchiseBranchDraft {
  name: string;
  city: string;
  address: string;
  phone?: string | null;
  timeZone?: string | null;
}

export interface FranchiseRegistrationView {
  id: string;
  status: FranchiseRegistrationStatus;
  organizationId: string | null;
  organizationName: string | null;
  company: {
    legalForm: FranchiseLegalForm | null;
    legalName: string | null;
    bin: string | null;
    city: string | null;
    address: string | null;
    phone: string | null;
  };
  head: FranchiseContactPerson | null;
  contacts: FranchiseContactPerson[];
  branches: FranchiseBranchDraft[];
  bank: FranchiseBankDetails | null;
  licenses: FranchiseLicense[];
  packageVersionId: string | null;
  /** Пакет выбранной версии (для отображения без отдельного запроса). */
  packageId: string | null;
  contract: { number: string | null; date: string | null };
  documentsCount: number;
  /** Незаполненные шаги — нужны для отправки. */
  missingSteps: FranchiseRegistrationStep[];
  submittedAt: string | null;
  reviewStartedAt: string | null;
  decidedAt: string | null;
  decisionComment: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FranchiseRegistrationDocumentView {
  id: string;
  kind: FranchiseDocumentKind;
  originalName: string;
  contentType: string;
  sizeBytes: number;
  createdAt: string;
}

export interface FranchisePackageVersionView {
  id: string;
  packageId: string;
  version: number;
  features: FeatureCode[];
  royaltyModel: RoyaltyModel;
  fixedAmount: string | null;
  percent: string | null;
  royaltyStartDate: string | null;
  paymentTermDays: number | null;
  comment: string | null;
  createdAt: string;
}

export interface FranchisePackageView {
  id: string;
  code: string;
  name: string;
  description: string | null;
  status: 'ACTIVE' | 'ARCHIVED';
  latestVersion: FranchisePackageVersionView | null;
  createdAt: string;
}

export interface FranchisePackageAssignmentView {
  id: string;
  organizationId: string;
  packageVersion: FranchisePackageVersionView & { packageCode: string; packageName: string };
  validFrom: string;
  validTo: string | null;
  reason: string | null;
}

export interface FranchiseProfileView {
  organizationId: string;
  organizationName: string;
  status: FranchiseStatus;
  legalForm: FranchiseLegalForm;
  legalName: string;
  bin: string;
  city: string | null;
  address: string | null;
  phone: string | null;
  /** Часы работы (ТЗ 2.5.13, шапка) — свободный текст. */
  workingHours: string | null;
  contractNumber: string | null;
  contractDate: string | null;
  territory: string | null;
  exclusiveZone: boolean;
  responsibleAdminUserId: string | null;
  responsibleAdminName: string | null;
  /** Реквизиты банка (ТЗ 2.5.13, «юридические данные»); после подтверждения заявки редактируются в карточке. */
  bank: FranchiseBankDetails | null;
  licenses: FranchiseLicense[];
  /** Руководитель и контакты скопированы из заявки при подтверждении; заявка остаётся неизменяемой. */
  head: FranchiseContactPerson | null;
  contacts: FranchiseContactPerson[];
  logoFileId: string | null;
  /** Логотип отдаёт `GET /franchise/organizations/:id/logo` (приватный файл, без публичных ссылок). */
  hasLogo: boolean;
  hallsCount: number;
  branchesCount: number;
  currentPackage: FranchisePackageAssignmentView | null;
  createdAt: string;
  updatedAt: string;
}

export interface FranchiseStatusHistoryView {
  id: string;
  fromStatus: FranchiseStatus | null;
  toStatus: FranchiseStatus;
  reason: string | null;
  changedById: string | null;
  changedByName: string | null;
  changedAt: string;
}

export interface AccessibleOrganizationView {
  id: string;
  name: string;
  type: 'OWN' | 'FRANCHISE';
}

/** Кандидат на роль «ответственный администратор франчайзи»: пользователь с действующим доступом в организации. */
export interface FranchiseResponsibleCandidateView {
  userId: string;
  fullName: string;
}

/** Поля карточки, которые меняет только область «Сеть» (договор, территория, эксклюзивность, БИН). */
export const FRANCHISE_NETWORK_ONLY_PROFILE_FIELDS = [
  'bin',
  'contractNumber',
  'contractDate',
  'territory',
  'exclusiveZone',
] as const;

/** Документы организации-франчайзи: загруженные после подтверждения + документы заявки (только чтение). */
export interface FranchiseProfileDocumentsView {
  organizationId: string;
  documents: Array<{
    id: string;
    originalName: string;
    contentType: string;
    sizeBytes: number;
    createdAt: string;
  }>;
  applicationDocuments: FranchiseRegistrationDocumentView[];
}

/** Результат массового перевода организаций на новую версию пакета (ТЗ 2.5.9). */
export interface PackageReassignResultView {
  fromVersion: number;
  toVersion: number;
  totals: { reassigned: number; skipped: number; failed: number };
  rows: Array<{
    organizationId: string;
    organizationName: string | null;
    outcome: 'REASSIGNED' | 'SKIPPED' | 'FAILED';
    message: string | null;
  }>;
}
