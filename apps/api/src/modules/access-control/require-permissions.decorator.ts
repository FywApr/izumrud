import { applyDecorators, SetMetadata } from '@nestjs/common';
import { ApiForbiddenResponse } from '@nestjs/swagger';
import type { PermissionCode } from '@izumrud/shared';

export const REQUIRED_PERMISSIONS_KEY = 'izumrud:requiredPermissions';

/**
 * Требует наличия всех перечисленных разрешений хотя бы в одной области.
 * Это грубая проверка на уровне endpoint; проверка конкретного ресурса (организация/филиал)
 * выполняется в сервисе через AccessContext.canAccess / scopeFilter.
 */
export const RequirePermissions = (...permissions: PermissionCode[]) =>
  applyDecorators(
    SetMetadata(REQUIRED_PERMISSIONS_KEY, permissions),
    ApiForbiddenResponse({ description: `Требуются разрешения: ${permissions.join(', ')}` }),
  );

export const REQUIRED_ANY_PERMISSIONS_KEY = 'izumrud:requiredAnyPermissions';

/**
 * Требует хотя бы одно из перечисленных разрешений (в любой области); применяется вместе с
 * `@RequirePermissions` (все обязательные) — например, «attendance.read И (finance.read ИЛИ finance.charges.read)».
 * Область ресурса по-прежнему проверяется в сервисе.
 */
export const RequireAnyPermission = (...permissions: PermissionCode[]) =>
  applyDecorators(
    SetMetadata(REQUIRED_ANY_PERMISSIONS_KEY, permissions),
    ApiForbiddenResponse({ description: `Требуется одно из: ${permissions.join(', ')}` }),
  );
