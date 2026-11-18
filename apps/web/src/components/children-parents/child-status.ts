import type { ChildStatus } from '@izumrud/shared';

/** Короткие подписи для таблиц и бейджей (как в макетах ТЗ); полные — в CHILD_STATUS_LABELS. */
export const CHILD_STATUS_SHORT: Record<ChildStatus, string> = {
  TRIAL: 'Пробное',
  COLD: 'Холодная база',
  ACTIVE: 'Действующий',
  EXPELLED: 'Отчислен',
  ARCHIVED: 'Архив',
};
