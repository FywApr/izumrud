import type { AcademyAssignmentView } from '@izumrud/shared';

export const academyKeys = {
  all: ['academy'] as const,
  courses: ['academy', 'courses'] as const,
  course: (id: string) => ['academy', 'course', id] as const,
  assignments: ['academy', 'assignments'] as const,
  my: ['academy', 'my'] as const,
  myAssignment: (id: string) => ['academy', 'my', 'assignment', id] as const,
  attestations: ['academy', 'attestations'] as const,
  summary: (organizationId?: string) => ['academy', 'summary', organizationId ?? null] as const,
};

/** Процент изученных материалов для индикатора прогресса (целое, 0–100). */
export function progressPercent(a: Pick<AcademyAssignmentView, 'itemsCompleted' | 'itemsTotal'>) {
  if (a.itemsTotal <= 0) return a.itemsCompleted > 0 ? 100 : 0;
  return Math.min(100, Math.round((a.itemsCompleted / a.itemsTotal) * 100));
}

export function canEditCourse(
  scope: 'NETWORK' | 'ORGANIZATION',
  can: boolean,
  canNetwork: boolean,
): boolean {
  return scope === 'NETWORK' ? canNetwork : can;
}

/** Дата срока YYYY-MM-DD → конец этого дня в Asia/Almaty (UTC+5, без перехода на летнее время). */
export function dueDateToIso(date: string): string {
  return `${date}T23:59:59+05:00`;
}
