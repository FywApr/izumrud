import type { PermissionCode } from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { AccessContext } from '../access-control/access-context.js';

/**
 * Реестр заявок, пакеты и назначения — ресурсы сети (ADR-063): доступны только при гранте области «Сеть».
 * Грант уровня организации/филиала не даёт доступа, даже если роль содержит это разрешение.
 */
export function assertNetworkScope(ctx: AccessContext, permission: PermissionCode): void {
  if (ctx.scopeFilter(permission).kind !== 'all') throw AppException.forbidden();
}

export function isValidTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('ru-RU', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export const DEFAULT_BRANCH_TIME_ZONE = 'Asia/Almaty';

/** `YYYY-MM-DD` → Date (UTC, для колонок DATE). */
export function dateOnly(value: string | null | undefined): Date | null {
  return value ? new Date(`${value}T00:00:00.000Z`) : null;
}

export function isoDate(value: Date | null): string | null {
  return value ? value.toISOString().slice(0, 10) : null;
}
