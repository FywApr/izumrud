import type { EmployeeDocumentStatus, EmployeeStatus } from '@izumrud/shared';
import { StatusBadge, type StatusTone } from '@/components/common/StatusBadge';
import { useMessages } from '@/shared/i18n';

const DOC_TONES: Record<EmployeeDocumentStatus, StatusTone> = {
  VALID: 'success',
  EXPIRING: 'warning',
  EXPIRED: 'danger',
  MISSING: 'neutral',
};

/** Статус документа: цвет и текст (цвет не единственный носитель смысла). */
export function DocumentStatusBadge({ status }: { status: EmployeeDocumentStatus }) {
  const m = useMessages().emp.documents.status;
  return <StatusBadge label={m[status]} tone={DOC_TONES[status]} />;
}

const STATUS_TONES: Record<EmployeeStatus, StatusTone> = {
  ACTIVE: 'success',
  ON_LEAVE: 'info',
  DISMISSED: 'neutral',
};

export function EmployeeStatusBadge({ status }: { status: EmployeeStatus }) {
  const m = useMessages().emp.status;
  return <StatusBadge label={m[status]} tone={STATUS_TONES[status]} />;
}
