import {
  COACH_REQUIRED_DOCUMENT_TYPES,
  isSensitiveEmployeeDocumentType,
  type EmployeeDocumentStatus,
  type EmployeeDocumentType,
} from '@izumrud/shared';

/** Целое число дней от `from` до `to` (оба — YYYY-MM-DD); отрицательное, если `to` раньше. */
export function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00.000Z`);
  const b = Date.parse(`${to}T00:00:00.000Z`);
  return Math.round((b - a) / 86_400_000);
}

/**
 * Статус одного документа (ТЗ 2.3.3): «действует» / «истекает» / «истёк».
 *  - без срока действия — действует;
 *  - срок включительно: в последний день документ ещё действует (и уже «истекает»);
 *  - «истекает» — осталось не более `expiringDays` дней (порог настраивается, Q-HR-02).
 * Никаких блокировок и штрафов статус не влечёт.
 */
export function computeDocumentStatus(
  validUntil: string | null,
  today: string,
  expiringDays: number,
): Exclude<EmployeeDocumentStatus, 'MISSING'> {
  if (!validUntil) return 'VALID';
  const left = daysBetween(today, validUntil);
  if (left < 0) return 'EXPIRED';
  if (left <= expiringDays) return 'EXPIRING';
  return 'VALID';
}

const SEVERITY: Record<EmployeeDocumentStatus, number> = {
  VALID: 0,
  EXPIRING: 1,
  MISSING: 2,
  EXPIRED: 3,
};

export function worstStatus(
  statuses: readonly EmployeeDocumentStatus[],
): EmployeeDocumentStatus | null {
  let worst: EmployeeDocumentStatus | null = null;
  for (const status of statuses) {
    if (worst === null || SEVERITY[status] > SEVERITY[worst]) worst = status;
  }
  return worst;
}

export interface ActiveDocument {
  type: EmployeeDocumentType;
  validUntil: string | null;
}

/**
 * Итоговый статус документов сотрудника. Чувствительные типы учитываются только если
 * `includeSensitive` (у зрителя есть employees.documents.medical.read). Для тренера недостающая из
 * четырёх справок (ТЗ 2.3.3) даёт «отсутствует». Нет оцениваемых документов — null.
 */
export function aggregateDocumentStatus(params: {
  documents: readonly ActiveDocument[];
  isCoach: boolean;
  includeSensitive: boolean;
  /** Учитывать обычные документы (право employees.documents.read); по умолчанию — да. */
  includeGeneral?: boolean;
  today: string;
  expiringDays: number;
}): EmployeeDocumentStatus | null {
  const { documents, isCoach, includeSensitive, today, expiringDays } = params;
  const includeGeneral = params.includeGeneral ?? true;
  const visible = documents.filter((doc) =>
    isSensitiveEmployeeDocumentType(doc.type) ? includeSensitive : includeGeneral,
  );
  const statuses: EmployeeDocumentStatus[] = visible.map((doc) =>
    computeDocumentStatus(doc.validUntil, today, expiringDays),
  );
  if (isCoach && includeSensitive) {
    for (const type of COACH_REQUIRED_DOCUMENT_TYPES) {
      if (!documents.some((doc) => doc.type === type)) statuses.push('MISSING');
    }
  }
  return worstStatus(statuses);
}
