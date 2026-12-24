import {
  CHILD_STATUS_LABELS,
  PARENT_RELATION_LABELS,
  isChildStatus,
  type HistoryField,
  type ParentRelationType,
} from '@izumrud/shared';

/**
 * Читаемые подписи записей журнала аудита карточки (Доработки 17.12.2026, Д3): технические ключи и
 * значения (`MOTHER`, `automatic`, `isPrimaryContact`) превращаются в русский текст на сервере.
 * Идентификаторы, размеры файлов и прочие служебные поля не показываются. ИИН — только факт.
 */
export const HISTORY_ACTION_TITLES: Record<string, string> = {
  'child.created': 'Карточка создана',
  'child.updated': 'Изменены данные карточки',
  'child.status_changed': 'Изменён статус',
  'child.archived': 'Переведён в архив',
  'child.restored': 'Восстановлен из архива',
  'child.parent_linked': 'Привязан родитель',
  'child.parent_unlinked': 'Удалена связь с родителем',
  'child.parent_relation_updated': 'Изменена связь с родителем',
  'child.photo_updated': 'Обновлено фото',
  'child.document_uploaded': 'Загружен документ',
  'child.document_updated': 'Изменён документ',
  'child.comment_added': 'Добавлен комментарий',
  'child.comment_edited': 'Изменён комментарий',
  'child.responsible_assigned': 'Назначен ответственный администратор',
  'child.responsible_unassigned': 'Снят ответственный администратор',
  'child.work_status_set': 'Изменён рабочий статус',
  'child.contact_logged': 'Зафиксирован контакт',
  'parent.created': 'Карточка создана',
  'parent.updated': 'Изменены данные',
  'parent.child_linked': 'Привязан ребёнок',
  'parent.child_unlinked': 'Удалена связь с ребёнком',
  'parent.consent_granted': 'Предоставлено согласие',
  'parent.consent_revoked': 'Отозвано согласие',
};

export const HISTORY_FIELD_LABELS: Record<string, string> = {
  lastName: 'Фамилия',
  firstName: 'Имя',
  middleName: 'Отчество',
  birthDate: 'Дата рождения',
  status: 'Статус',
  notes: 'Дополнительные сведения',
  iin: 'ИИН',
  phone: 'Телефон',
  whatsappPhone: 'WhatsApp',
  email: 'Email',
  relationshipType: 'Тип связи',
  isPrimaryContact: 'Основной контакт',
  isLegalRepresentative: 'Законный представитель',
  reason: 'Причина',
  branch: 'Филиал',
  hasPhoto: 'Фото',
};

/** Служебные ключи: идентификаторы, размеры, флаги автоматизации — в историю не выводятся. */
const HIDDEN_KEYS = new Set([
  'relationId',
  'childId',
  'parentId',
  'sizeBytes',
  'length',
  'automatic',
  'code',
  'updatedAt',
  'createdAt',
]);

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

function isSensitive(key: string): boolean {
  return /iin/i.test(key) || /medical|diagnos/i.test(key);
}

function humanValue(key: string, value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'boolean') return value ? 'Да' : 'Нет';
  if (typeof value === 'string') {
    if (key === 'relationshipType' && value in PARENT_RELATION_LABELS)
      return PARENT_RELATION_LABELS[value as ParentRelationType];
    if (isChildStatus(value)) return CHILD_STATUS_LABELS[value];
    if (ISO_DATETIME.test(value)) return value.slice(0, 10).split('-').reverse().join('.');
    if (ISO_DATE.test(value)) return value.split('-').reverse().join('.');
    return value;
  }
  if (typeof value === 'number') return String(value);
  return null;
}

function isChange(v: unknown): v is { from: unknown; to: unknown } {
  return Boolean(v) && typeof v === 'object' && 'from' in (v as object) && 'to' in (v as object);
}

/** Преобразует `diff` записи аудита в читаемые поля. Неизвестные и служебные ключи отбрасываются. */
export function humanizeAuditChanges(diff: unknown): HistoryField[] {
  if (!diff || typeof diff !== 'object' || Array.isArray(diff)) return [];
  const fields: HistoryField[] = [];
  for (const [key, raw] of Object.entries(diff as Record<string, unknown>)) {
    if (HIDDEN_KEYS.has(key)) continue;
    const label = HISTORY_FIELD_LABELS[key];
    if (!label) continue;
    if (isSensitive(key)) {
      fields.push({ field: 'sensitive', label, from: null, to: 'изменён' });
      continue;
    }
    if (isChange(raw)) {
      const nested = typeof raw.to === 'object' && raw.to !== null;
      if (nested) continue;
      fields.push({
        field: key,
        label,
        from: humanValue(key, raw.from),
        to: humanValue(key, raw.to),
      });
    } else {
      fields.push({ field: key, label, from: null, to: humanValue(key, raw) });
    }
  }
  return fields;
}

export function historyTitle(action: string): string {
  return HISTORY_ACTION_TITLES[action] ?? 'Изменение карточки';
}

/** Записи аудита карточки, которые показываются в общей истории (медицинские и служебные — нет). */
export const CARD_HISTORY_ACTIONS = [
  'child.updated',
  'child.parent_linked',
  'child.parent_unlinked',
  'child.parent_relation_updated',
  'child.photo_updated',
] as const;
