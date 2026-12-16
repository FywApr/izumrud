/**
 * 14 вкладок карточки сотрудника. Рабочие разделы идут первыми; разделы без серверной части
 * (обучение, обязанности, материальная ответственность, задачи) — в конце, с честной заглушкой.
 */
export const EMPLOYEE_TABS = [
  'main',
  'employment',
  'positions',
  'schedule',
  'absences',
  'documents',
  'access',
  'kpi',
  'payroll',
  'comments',
  'training',
  'duties',
  'liability',
  'tasks',
] as const;
export type Tab = (typeof EMPLOYEE_TABS)[number];
