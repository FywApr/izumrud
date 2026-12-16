import {
  CRM_RETRYABLE_STATUSES,
  PERMISSIONS,
  type PermissionCode,
  type CrmConnectionView,
  type CrmEventStatus,
} from '@izumrud/shared';
import { z } from 'zod';
import type { CrmConnectionUpdate } from '@/shared/api/integrations-api';

/** Тот же шаблон адреса, что в UpdateCrmConnectionDto (сервер проверяет повторно). */
export const CRM_BASE_URL_PATTERN =
  /^https:\/\/[a-z0-9][a-z0-9-]{0,62}\.(amocrm\.ru|amocrm\.com|kommo\.com)$/;

export const TOKEN_MIN = 20;
export const TOKEN_MAX = 4000;

export interface CrmFormMessages {
  baseUrlInvalid: string;
  tokenTooShort: string;
  tokenTooLong: string;
}

export function crmFormSchema(m: CrmFormMessages) {
  return z.object({
    baseUrl: z
      .string()
      .trim()
      .max(255, m.baseUrlInvalid)
      .refine((v) => v === '' || CRM_BASE_URL_PATTERN.test(v), m.baseUrlInvalid),
    accessToken: z
      .string()
      .refine((v) => v === '' || v.length >= TOKEN_MIN, m.tokenTooShort)
      .refine((v) => v.length <= TOKEN_MAX, m.tokenTooLong),
    enabled: z.boolean(),
  });
}

export type CrmFormValues = z.infer<ReturnType<typeof crmFormSchema>>;

/** Начальные значения: токен никогда не подставляется (API его и не возвращает). */
export function initialCrmForm(view: CrmConnectionView): CrmFormValues {
  return { baseUrl: view.baseUrl ?? '', accessToken: '', enabled: view.status !== 'DISABLED' };
}

/** Тело PUT — только изменённые поля; null — изменений нет. */
export function buildCrmUpdate(
  view: CrmConnectionView,
  values: CrmFormValues,
): CrmConnectionUpdate | null {
  const body: CrmConnectionUpdate = { organizationId: view.organizationId };
  let changed = false;
  const baseUrl = values.baseUrl.trim();
  if (baseUrl && baseUrl !== (view.baseUrl ?? '')) {
    body.baseUrl = baseUrl;
    changed = true;
  }
  if (values.accessToken) {
    body.accessToken = values.accessToken;
    changed = true;
  }
  if (values.enabled !== (view.status !== 'DISABLED')) {
    body.enabled = values.enabled;
    changed = true;
  }
  return changed ? body : null;
}

export function isRetryable(status: CrmEventStatus): boolean {
  return (CRM_RETRYABLE_STATUSES as readonly string[]).includes(status);
}

/** Дата периода (yyyy-mm-dd) → ISO с зоной Asia/Almaty (UTC+5), как в других фильтрах. */
export const startOfDayIso = (d: string) => `${d}T00:00:00+05:00`;
export const endOfDayIso = (d: string) => `${d}T23:59:59+05:00`;

export const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Права, открывающие раздел «Интеграции» (любое из них). */
export const INTEGRATIONS_PERMISSIONS: readonly PermissionCode[] = [
  PERMISSIONS.INTEGRATIONS_CRM_CONFIGURE,
  PERMISSIONS.INTEGRATIONS_CRM_LOG_READ,
  PERMISSIONS.CLIENT_WORK_BULK_REMINDERS,
];
