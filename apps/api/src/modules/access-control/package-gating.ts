import { isPermissionEnabledByFeatures } from '@izumrud/shared';
import type { AccessGrant } from './access-context.js';

/**
 * Гейтинг функций пакета франшизы (ТЗ 2.5.9; ADR-061). Чистая функция: из грантов областей ORGANIZATION/BRANCH
 * организаций-франчайзи убираются разрешения, чья функция не включена в действующей версии пакета.
 *
 * @param franchiseFeatures организации FRANCHISE → включённые функции действующей версии пакета
 *   (пустое множество — пакет не назначен: опциональные функции закрыты, остаётся только ядро, Q-FR-07).
 * Гранты области «Сеть» и организаций вне карты (OWN) не затрагиваются.
 */
export function applyPackageGating(
  grants: readonly AccessGrant[],
  franchiseFeatures: ReadonlyMap<string, ReadonlySet<string>>,
): AccessGrant[] {
  if (franchiseFeatures.size === 0) return [...grants];
  return grants.filter((grant) => {
    if (grant.scope.type === 'NETWORK') return true;
    const enabled = franchiseFeatures.get(grant.scope.organizationId);
    if (!enabled) return true;
    return isPermissionEnabledByFeatures(grant.permission, enabled);
  });
}
