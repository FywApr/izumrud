import type {
  CoachAttentionReason,
  CoachCertificateStatus,
  EmployeeDocumentStatus,
  RetentionMetric,
} from '@izumrud/shared';
import { COACH_REQUIRED_DOCUMENT_TYPES } from '@izumrud/shared';
import { computeDocumentStatus } from '../../employees/document-status.js';

/**
 * «Зона внимания» тренера (ТЗ 2.3.9, B13). Критерии ТЗ не перечислены (Q-HR-01) — только сигналы
 * из реальных данных, без порогов, придуманных здесь:
 *  - удержание: нет данных (NO_DATA) или ниже цели организации (`meetsTarget === false`);
 *  - справки тренера (ТЗ 2.3.3): статусы истёк/истекает/отсутствует — только если справки оценены
 *    (видны зрителю), иначе `certificates = null` и причина не выводится;
 *  - задачи: есть просроченные открытые задачи (то же правило, что `isOverdue` в модуле задач).
 */
export function coachAttentionReasons(input: {
  retention: RetentionMetric;
  certificates: readonly EmployeeDocumentStatus[] | null;
  overdueTasks: number | null;
}): CoachAttentionReason[] {
  const out: CoachAttentionReason[] = [];
  if (input.retention.status !== 'OK' || input.retention.percent === null)
    out.push('RETENTION_NO_DATA');
  else if (input.retention.meetsTarget === false) out.push('RETENTION_BELOW_TARGET');
  if (input.certificates) {
    if (input.certificates.includes('EXPIRED')) out.push('CERTIFICATE_EXPIRED');
    if (input.certificates.includes('EXPIRING')) out.push('CERTIFICATE_EXPIRING');
    if (input.certificates.includes('MISSING')) out.push('CERTIFICATE_MISSING');
  }
  if (input.overdueTasks !== null && input.overdueTasks > 0) out.push('TASKS_OVERDUE');
  return out;
}

export interface CertificateRow {
  type: string;
  validUntil: string | null;
}

/**
 * Статусы 4 справок тренера (ТЗ 2.3.3) — как во вкладке «Документы» сотрудника: по каждому типу
 * берётся последний загруженный неархивный документ (`rows` упорядочены от новых к старым);
 * нет документа — «отсутствует». Только статус и срок — без файлов и реквизитов.
 */
export function coachCertificateStatuses(
  rows: readonly CertificateRow[],
  today: string,
  expiringDays: number,
): CoachCertificateStatus[] {
  return COACH_REQUIRED_DOCUMENT_TYPES.map((type) => {
    const doc = rows.find((r) => r.type === type);
    return doc
      ? {
          type,
          status: computeDocumentStatus(doc.validUntil, today, expiringDays),
          validUntil: doc.validUntil,
        }
      : { type, status: 'MISSING' as const, validUntil: null };
  });
}
