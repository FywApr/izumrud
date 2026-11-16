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
