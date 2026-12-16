import type { CrmConnectionStatus, CrmEventStatus } from '@izumrud/shared';
import type { StatusTone } from '@/components/common/StatusBadge';
import type { ApiError } from '@/shared/api/errors';
import type { Messages } from '@/shared/i18n';

/** Цвет индикатора подключения: «не подключено» — предупреждение, не ошибка и не успех. */
export const CONNECTION_TONE: Record<CrmConnectionStatus, StatusTone> = {
  NOT_CONNECTED: 'warning',
  CONFIGURED: 'info',
  CONNECTED: 'success',
  ERROR: 'danger',
  DISABLED: 'neutral',
};

/** Успех (зелёный) — только SENT: событие действительно передано в CRM. */
export const EVENT_TONE: Record<CrmEventStatus, StatusTone> = {
  PENDING: 'info',
  PROCESSING: 'info',
  SENT: 'success',
  FAILED_RETRY: 'warning',
  FAILED: 'danger',
  NOT_CONNECTED: 'warning',
  CANCELLED: 'neutral',
};

/** Сообщение ошибки API: 403 — общий текст, остальное — текст сервера (на русском). */
export function crmErrorMessage(error: ApiError, m: Messages): string {
  if (error.status === 403) return m.crm.errors.forbidden;
  return error.message || m.common.errorText;
}
