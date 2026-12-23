/**
 * Академия (ТЗ 2.5.6, 2.5.12; этап 7, пакет K; ADR-072): курсы = упорядоченные материалы библиотеки + тест,
 * назначения сотрудникам, прогресс, попытки, внутренние сертификаты, ручная аттестация.
 * Порог прохождения теста задаёт администратор; без него тест информационный (без «сдал/не сдал»).
 */

export const ACADEMY_COURSE_STATUSES = ['DRAFT', 'PUBLISHED', 'ARCHIVED'] as const;
export type AcademyCourseStatus = (typeof ACADEMY_COURSE_STATUSES)[number];

export const ACADEMY_QUESTION_KINDS = ['SINGLE', 'MULTI'] as const;
export type AcademyQuestionKind = (typeof ACADEMY_QUESTION_KINDS)[number];

export const ACADEMY_ASSIGNMENT_STATUSES = ['NOT_STARTED', 'IN_PROGRESS', 'COMPLETED'] as const;
export type AcademyAssignmentStatus = (typeof ACADEMY_ASSIGNMENT_STATUSES)[number];

export const ACADEMY_ASSIGNMENT_STATUS_LABELS: Record<AcademyAssignmentStatus, string> = {
  NOT_STARTED: 'Не начато',
  IN_PROGRESS: 'В процессе',
  COMPLETED: 'Завершено',
};

export const ACADEMY_ASSIGNMENT_TARGETS = ['EMPLOYEE', 'ROLE', 'BRANCH', 'ORGANIZATION'] as const;
export type AcademyAssignmentTarget = (typeof ACADEMY_ASSIGNMENT_TARGETS)[number];

export const ATTESTATION_RESULTS = ['PASSED', 'FAILED'] as const;
export type AttestationResult = (typeof ATTESTATION_RESULTS)[number];

export const ACADEMY_LIMITS = {
  itemsPerCourse: 100,
  questionsPerTest: 100,
  optionsPerQuestion: 10,
  assignmentTargetsMax: 2000,
} as const;

/** Пояснение на сертификате и в API: документ внутренний. */
export const ACADEMY_CERTIFICATE_NOTICE =
  'Внутренний сертификат IZUMRUD. Не является документом государственного образца об образовании или квалификации.';

export interface AcademyTestOptionView {
  id: string;
  text: string;
  /** Только для academy.manage; обучающемуся не передаётся. */
  isCorrect?: boolean;
}
export interface AcademyTestQuestionView {
  id: string;
  position: number;
  text: string;
  kind: AcademyQuestionKind;
  options: AcademyTestOptionView[];
}
export interface AcademyTestView {
  id: string;
  title: string;
  /** Порог в процентах; null — тест информационный (без «сдал/не сдал»). */
  passingPercent: number | null;
  maxAttempts: number | null;
  questions: AcademyTestQuestionView[];
}

export interface AcademyCourseItemView {
  id: string;
  position: number;
  material: {
    id: string;
    title: string;
    kind: string;
    archived: boolean;
    currentVersion: number | null;
    updatedAt: string;
  };
}

export interface AcademyCourseView {
  id: string;
  organizationId: string | null;
  scope: 'NETWORK' | 'ORGANIZATION';
  title: string;
  description: string | null;
  status: AcademyCourseStatus;
  publishedAt: string | null;
  itemsCount: number;
  hasTest: boolean;
  /** Порог теста; null — нет теста или тест информационный. */
  passingPercent: number | null;
  createdAt: string;
}
export interface AcademyCourseDetailView extends AcademyCourseView {
  items: AcademyCourseItemView[];
  test: AcademyTestView | null;
}

export interface AcademyAttemptView {
  id: string;
  attemptNo: number;
  submittedAt: string;
  correctCount: number;
  totalCount: number;
  scorePercent: string;
  /** null — порог не задан: результат информационный. */
  passed: boolean | null;
}

export interface AcademyAssignmentView {
  id: string;
  courseId: string;
  courseTitle: string;
  organizationId: string;
  branchId: string | null;
  employee: { id: string; fullName: string };
  source: AcademyAssignmentTarget;
  status: AcademyAssignmentStatus;
  dueAt: string | null;
  overdue: boolean;
  assignedAt: string;
  startedAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  itemsTotal: number;
  itemsCompleted: number;
  hasTest: boolean;
  attemptsCount: number;
  certificateId: string | null;
}

export interface AcademyAssignmentDetailView extends AcademyAssignmentView {
  items: (AcademyCourseItemView & {
    completedAt: string | null;
    /** Вид содержимого текущей версии материала: файл (скачивание через API) или внешняя ссылка. */
    contentType: 'FILE' | 'LINK' | null;
    externalUrl: string | null;
  })[];
  test: AcademyTestView | null;
  attempts: AcademyAttemptView[];
}

export interface AcademyCertificateView {
  id: string;
  number: string;
  assignmentId: string;
  organizationId: string;
  employeeId: string;
  employeeName: string;
  courseId: string;
  courseTitle: string;
  completedAt: string;
  issuedAt: string;
  scorePercent: string | null;
  passed: boolean | null;
  notice: string;
}

export interface AcademyAttestationView {
  id: string;
  organizationId: string;
  employee: { id: string; fullName: string };
  courseId: string | null;
  result: AttestationResult;
  comment: string | null;
  attestedOn: string;
  recordedBy: { id: string; fullName: string };
  createdAt: string;
}

/** Сводка выполнения обучения (только факты, без оценок) для панели ГО. */
export interface AcademySummaryRow {
  organizationId: string;
  organizationName: string;
  branchId: string | null;
  branchName: string | null;
  assignments: number;
  notStarted: number;
  inProgress: number;
  completed: number;
  overdue: number;
}
export interface AcademySummaryView {
  generatedAt: string;
  totals: Omit<
    AcademySummaryRow,
    'organizationId' | 'organizationName' | 'branchId' | 'branchName'
  >;
  rows: AcademySummaryRow[];
}
