import type {
  AcademyAssignmentDetailView,
  AcademyAssignmentStatus,
  AcademyAssignmentTarget,
  AcademyAssignmentView,
  AcademyAttemptView,
  AcademyAttestationView,
  AcademyCertificateView,
  AcademyCourseDetailView,
  AcademyCourseStatus,
  AcademyCourseView,
  AcademyQuestionKind,
  AcademySummaryView,
  AttestationResult,
  Paginated,
} from '@izumrud/shared';
import { http } from './http';

const clean = <T extends object>(query: T) =>
  Object.fromEntries(
    Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );

export interface CourseListQuery {
  q?: string;
  status?: AcademyCourseStatus;
  scope?: 'NETWORK' | 'ORGANIZATION';
  organizationId?: string;
  page?: number;
  pageSize?: number;
}

export interface TestInput {
  title: string;
  /** null — порог не задан: тест информационный. Значения по умолчанию нет. */
  passingPercent: number | null;
  maxAttempts: number | null;
  questions: {
    text: string;
    kind: AcademyQuestionKind;
    options: { text: string; isCorrect: boolean }[];
  }[];
}

export interface CourseCreateInput {
  title: string;
  description?: string | null;
  organizationId?: string | null;
  materialIds?: string[];
  test?: TestInput | null;
}

export type CourseUpdateInput = Partial<Omit<CourseCreateInput, 'organizationId'>>;

export interface AssignInput {
  courseId: string;
  targetType: AcademyAssignmentTarget;
  employeeIds?: string[];
  roleCode?: string;
  branchId?: string;
  organizationId?: string;
  dueAt?: string | null;
}

export interface AssignResult {
  created: number;
  skipped: number;
  total: number;
}

export interface AssignmentListQuery {
  courseId?: string;
  employeeId?: string;
  organizationId?: string;
  branchId?: string;
  status?: AcademyAssignmentStatus;
  overdue?: boolean;
  includeCancelled?: boolean;
  page?: number;
  pageSize?: number;
}

export interface AttemptResult {
  attempt: AcademyAttemptView;
  assignment: AcademyAssignmentView;
}

export interface AttestationInput {
  employeeId: string;
  courseId?: string | null;
  result: AttestationResult;
  comment?: string | null;
  attestedOn: string;
}

/** API «Академии» (ТЗ 2.5.6, 2.5.12; ADR-072). Права и область данных проверяет сервер. */
export const academyApi = {
  async listCourses(query: CourseListQuery) {
    return (
      await http.get<Paginated<AcademyCourseView>>('/academy/courses', { params: clean(query) })
    ).data;
  },
  async getCourse(id: string) {
    return (await http.get<AcademyCourseDetailView>(`/academy/courses/${id}`)).data;
  },
  async createCourse(body: CourseCreateInput) {
    return (await http.post<AcademyCourseDetailView>('/academy/courses', body)).data;
  },
  async updateCourse(id: string, body: CourseUpdateInput) {
    return (await http.patch<AcademyCourseDetailView>(`/academy/courses/${id}`, body)).data;
  },
  async publishCourse(id: string) {
    return (await http.post<AcademyCourseDetailView>(`/academy/courses/${id}/publish`)).data;
  },
  async archiveCourse(id: string) {
    return (await http.post<AcademyCourseDetailView>(`/academy/courses/${id}/archive`)).data;
  },
  async copyCourse(id: string) {
    return (await http.post<AcademyCourseDetailView>(`/academy/courses/${id}/copy`)).data;
  },
  async assign(body: AssignInput) {
    return (await http.post<AssignResult>('/academy/assignments', body)).data;
  },
  async listAssignments(query: AssignmentListQuery) {
    return (
      await http.get<Paginated<AcademyAssignmentView>>('/academy/assignments', {
        params: clean(query),
      })
    ).data;
  },
  async cancelAssignment(id: string) {
    return (await http.post<AcademyAssignmentView>(`/academy/assignments/${id}/cancel`)).data;
  },
  async myAssignments() {
    return (await http.get<AcademyAssignmentView[]>('/academy/my/assignments')).data;
  },
  async myAssignment(id: string) {
    return (await http.get<AcademyAssignmentDetailView>(`/academy/my/assignments/${id}`)).data;
  },
  async completeItem(id: string, itemId: string) {
    return (
      await http.post<AcademyAssignmentDetailView>(
        `/academy/my/assignments/${id}/items/${itemId}/complete`,
      )
    ).data;
  },
  async downloadItem(id: string, itemId: string): Promise<Blob> {
    return (
      await http.get<Blob>(`/academy/my/assignments/${id}/items/${itemId}/download`, {
        responseType: 'blob',
      })
    ).data;
  },
  async submitAttempt(id: string, answers: { questionId: string; optionIds: string[] }[]) {
    return (
      await http.post<AttemptResult>(`/academy/my/assignments/${id}/test/attempts`, { answers })
    ).data;
  },
  async myCertificates() {
    return (await http.get<AcademyCertificateView[]>('/academy/my/certificates')).data;
  },
  async myAttestations() {
    return (await http.get<AcademyAttestationView[]>('/academy/my/attestations')).data;
  },
  async listCertificates(query: { employeeId?: string; organizationId?: string; page?: number }) {
    return (
      await http.get<Paginated<AcademyCertificateView>>('/academy/certificates', {
        params: clean(query),
      })
    ).data;
  },
  async certificatePdf(id: string): Promise<Blob> {
    return (await http.get<Blob>(`/academy/certificates/${id}/download`, { responseType: 'blob' }))
      .data;
  },
  async createAttestation(body: AttestationInput) {
    return (await http.post<AcademyAttestationView>('/academy/attestations', body)).data;
  },
  async listAttestations(query: {
    employeeId?: string;
    organizationId?: string;
    page?: number;
    pageSize?: number;
  }) {
    return (
      await http.get<Paginated<AcademyAttestationView>>('/academy/attestations', {
        params: clean(query),
      })
    ).data;
  },
  async summary(query: { organizationId?: string; courseId?: string } = {}) {
    return (await http.get<AcademySummaryView>('/academy/summary', { params: clean(query) })).data;
  },
};
