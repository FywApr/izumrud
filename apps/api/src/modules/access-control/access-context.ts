import type { PermissionCode } from '@izumrud/shared';

/** Область действия одного назначения доступа. */
export type AccessScope =
  | { type: 'NETWORK' }
  | { type: 'ORGANIZATION'; organizationId: string }
  | { type: 'BRANCH'; organizationId: string; branchId: string };

export interface AccessGrant {
  permission: PermissionCode;
  scope: AccessScope;
}

/**
 * Принадлежность ресурса структуре сети. Ресурс уровня сети — без organizationId;
 * ресурс филиала обязан указывать и branchId, и organizationId этого филиала.
 */
export interface ResourceScope {
  organizationId?: string | null;
  branchId?: string | null;
}

/** Фильтр области для запросов к БД. `all` — без ограничений (область «Сеть»). */
export type ScopeFilter =
  | { kind: 'all' }
  | { kind: 'scoped'; organizationIds: string[]; branchIds: string[] }
  | { kind: 'none' };

/**
 * Неизменяемый контекст доступа пользователя на время запроса.
 *
 * Правила (docs/access-control.md):
 *  - NETWORK: доступ ко всем ресурсам сети;
 *  - ORGANIZATION: ко всем ресурсам организации, включая все её филиалы;
 *  - BRANCH: только к ресурсам конкретного филиала (ресурсы уровня организации недоступны).
 * Роль даёт разрешение, назначение — область. Одно без другого доступа не даёт.
 */
export class AccessContext {
  private readonly byPermission = new Map<PermissionCode, AccessScope[]>();

  constructor(
    readonly userId: string,
    grants: readonly AccessGrant[],
  ) {
    for (const grant of grants) {
      const scopes = this.byPermission.get(grant.permission) ?? [];
      scopes.push(grant.scope);
      this.byPermission.set(grant.permission, scopes);
    }
  }

  /** Разрешения, доступные хотя бы в одной области (для UI и грубой проверки). */
  get permissions(): PermissionCode[] {
    return [...this.byPermission.keys()].sort();
  }

  /** Разрешения, действующие в области «Сеть» (NETWORK). Только коды — без идентификаторов организаций. */
  get networkPermissions(): PermissionCode[] {
    return [...this.byPermission.entries()]
      .filter(([, scopes]) => scopes.some((scope) => scope.type === 'NETWORK'))
      .map(([permission]) => permission)
      .sort();
  }

  has(permission: PermissionCode): boolean {
    return (this.byPermission.get(permission)?.length ?? 0) > 0;
  }

  /** Есть ли разрешение в области, покрывающей указанный ресурс. */
  canAccess(permission: PermissionCode, resource: ResourceScope): boolean {
    const scopes = this.byPermission.get(permission);
    if (!scopes) return false;
    const organizationId = resource.organizationId ?? null;
    const branchId = resource.branchId ?? null;
    if (branchId && !organizationId) {
      // Ресурс филиала без организации — ошибка вызывающего кода; отказываем безопасно.
      return false;
    }
    return scopes.some((scope) => {
      switch (scope.type) {
        case 'NETWORK':
          return true;
        case 'ORGANIZATION':
          return organizationId !== null && scope.organizationId === organizationId;
        case 'BRANCH':
          return (
            branchId !== null &&
            scope.branchId === branchId &&
            scope.organizationId === organizationId
          );
      }
    });
  }

  /**
   * Ресурс, прикреплённый к организации и (возможно) нескольким филиалам — например, ребёнок.
   * Доступ есть, если область покрывает организацию или хотя бы один из филиалов.
   */
  canAccessAny(
    permission: PermissionCode,
    organizationId: string,
    branchIds: readonly string[],
  ): boolean {
    if (this.canAccess(permission, { organizationId })) return true;
    return branchIds.some((branchId) => this.canAccess(permission, { organizationId, branchId }));
  }

  /** Фильтр для выборок: какие организации/филиалы доступны по разрешению. */
  scopeFilter(permission: PermissionCode): ScopeFilter {
    const scopes = this.byPermission.get(permission);
    if (!scopes || scopes.length === 0) return { kind: 'none' };
    if (scopes.some((scope) => scope.type === 'NETWORK')) return { kind: 'all' };
    const organizationIds = new Set<string>();
    const branchIds = new Set<string>();
    for (const scope of scopes) {
      if (scope.type === 'ORGANIZATION') organizationIds.add(scope.organizationId);
      if (scope.type === 'BRANCH') branchIds.add(scope.branchId);
    }
    return {
      kind: 'scoped',
      organizationIds: [...organizationIds],
      branchIds: [...branchIds],
    };
  }
}
