import type { ChildStatus } from '@izumrud/shared';

/** Короткие подписи для таблиц и бейджей (как в макетах ТЗ); полные — в CHILD_STATUS_LABELS. */
export const CHILD_STATUS_SHORT: Record<ChildStatus, string> = {
  TRIAL: 'Пробное',
  ONBOARDING: 'Новый, оформляется',
  COLD: 'Холодная база',
  ACTIVE: 'Действующий',
  EXPELLED: 'Отчислен',
  ARCHIVED: 'Архив',
};

/** Значения фильтра медицинского допуска (ТЗ 2.1.28); HAS_CLEARANCE — «Допущен» или «Истекает». */
export const MEDICAL_FILTERS = [
  'HAS_CLEARANCE',
  'CLEARED',
  'EXPIRING',
  'NONE',
  'SUSPENDED',
] as const;
export type MedicalFilter = (typeof MEDICAL_FILTERS)[number];

/** Старые значения из сохранённых ссылок (до ТЗ 2.1.28) преобразуются в новые. */
export function parseMedicalFilter(value: string | null): MedicalFilter | undefined {
  if (value === 'VALID') return 'HAS_CLEARANCE';
  if (value === 'EXPIRED' || value === 'MISSING') return 'NONE';
  return (MEDICAL_FILTERS as readonly string[]).includes(value ?? '')
    ? (value as MedicalFilter)
    : undefined;
}
