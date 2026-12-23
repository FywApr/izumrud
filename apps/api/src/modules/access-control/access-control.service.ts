import { Injectable } from '@nestjs/common';
import type {
  AccessAssignmentView,
  AccessibleOrganizationView,
  PermissionCode,
  RoleView,
  ScopeType,
} from '@izumrud/shared';
import type { Request } from 'express';
import { AppException } from '../../common/errors/app.exception.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import {
  AccessContext,
  type AccessGrant,
  type AccessScope,
  type ResourceScope,
} from './access-context.js';
import { applyPackageGating } from './package-gating.js';

/** Условие «назначение действует сейчас». */
export function activeAssignmentWhere(now: Date): Prisma.AccessAssignmentWhereInput {
  return {
    validFrom: { lte: now },
    OR: [{ validTo: null }, { validTo: { gt: now } }],
  };
}

/** Условие «назначение пакета франчайзи действует сейчас». */
export function activeFranchiseAssignmentWhere(
  now: Date,
): Prisma.FranchisePackageAssignmentWhereInput {
  return { validFrom: { lte: now }, OR: [{ validTo: null }, { validTo: { gt: now } }] };
}

@Injectable()
export class AccessControlService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Контекст доступа текущего запроса. Загружается из БД на каждый запрос (без кэширования
   * прав в JWT), поэтому отзыв роли/назначения действует немедленно.
   */
  async getContext(request: Request): Promise<AccessContext> {
    if (request.accessContext) return request.accessContext;
    if (!request.user) throw AppException.unauthorized();
    const context = await this.loadContext(request.user.id);
    request.accessContext = context;
    return context;
  }

  async loadContext(userId: string, now = new Date()): Promise<AccessContext> {
    const assignments = await this.prisma.accessAssignment.findMany({
      where: { userId, ...activeAssignmentWhere(now) },
      select: {
        scopeType: true,
        organizationId: true,
        branchId: true,
        role: { select: { permissions: { select: { permission: { select: { code: true } } } } } },
      },
    });

    const grants: AccessGrant[] = [];
    for (const assignment of assignments) {
      const scope = toScope(assignment.scopeType, assignment.organizationId, assignment.branchId);
      if (!scope) continue;
      for (const { permission } of assignment.role.permissions) {
        grants.push({ permission: permission.code as PermissionCode, scope });
      }
    }
    return new AccessContext(userId, await this.gateByPackage(grants, now));
  }

  /**
   * Гейтинг пакета франшизы (ADR-061): один запрос на загрузку контекста, только если среди грантов есть
   * организации-франчайзи. Действующая версия — назначение с valid_from <= now < valid_to.
   */
  private async gateByPackage(grants: AccessGrant[], now: Date): Promise<AccessGrant[]> {
    const orgIds = new Set<string>();
    for (const g of grants) if (g.scope.type !== 'NETWORK') orgIds.add(g.scope.organizationId);
    if (orgIds.size === 0) return grants;
    const franchises = await this.prisma.organization.findMany({
      where: { id: { in: [...orgIds] }, type: 'FRANCHISE' },
      select: {
        id: true,
        franchiseAssignments: {
          where: activeFranchiseAssignmentWhere(now),
          orderBy: { validFrom: 'desc' },
          take: 1,
          select: { packageVersion: { select: { features: true } } },
        },
      },
    });
    const features = new Map<string, ReadonlySet<string>>();
    for (const f of franchises) {
      features.set(f.id, new Set(f.franchiseAssignments[0]?.packageVersion.features ?? []));
    }
    return applyPackageGating(grants, features);
  }

  /** Бросает 403, если ресурс вне области пользователя по данному разрешению. */
  assertCanAccess(
    context: AccessContext,
    permission: PermissionCode,
    resource: ResourceScope,
  ): void {
    if (!context.canAccess(permission, resource)) {
      throw AppException.forbidden();
    }
  }

  async listAssignments(userId: string, now = new Date()): Promise<AccessAssignmentView[]> {
    const rows = await this.prisma.accessAssignment.findMany({
      where: { userId, ...activeAssignmentWhere(now) },
      orderBy: { validFrom: 'asc' },
      select: {
        id: true,
        scopeType: true,
        validFrom: true,
        validTo: true,
        role: { select: { code: true, name: true } },
        organization: { select: { id: true, name: true, type: true } },
        branch: { select: { id: true, name: true } },
      },
    });
    return rows.map((row) => ({
      id: row.id,
      role: row.role,
      scopeType: row.scopeType,
      organization: row.organization,
      branch: row.branch,
      validFrom: row.validFrom.toISOString(),
      validTo: row.validTo?.toISOString() ?? null,
    }));
  }

  /** Активные филиалы, в которых у пользователя есть указанное разрешение. */
  async listBranches(context: AccessContext, permission: PermissionCode) {
    const scope = context.scopeFilter(permission);
    if (scope.kind === 'none') return [];
    const where: Prisma.BranchWhereInput =
      scope.kind === 'all'
        ? { status: 'ACTIVE' }
        : {
            status: 'ACTIVE',
            OR: [
              ...(scope.organizationIds.length
                ? [{ organizationId: { in: scope.organizationIds } }]
                : []),
              ...(scope.branchIds.length ? [{ id: { in: scope.branchIds } }] : []),
            ],
          };
    return this.prisma.branch.findMany({
      where,
      orderBy: [{ organization: { name: 'asc' } }, { name: 'asc' }],
      select: {
        id: true,
        name: true,
        organization: { select: { id: true, name: true, type: true } },
      },
    });
  }

  /** Активные организации, в которых у пользователя есть указанное разрешение (с учётом гейтинга пакета). */
  async listOrganizations(
    context: AccessContext,
    permission: PermissionCode,
  ): Promise<AccessibleOrganizationView[]> {
    const scope = context.scopeFilter(permission);
    if (scope.kind === 'none') return [];
    const where: Prisma.OrganizationWhereInput =
      scope.kind === 'all'
        ? { status: 'ACTIVE' }
        : {
            status: 'ACTIVE',
            OR: [
              ...(scope.organizationIds.length ? [{ id: { in: scope.organizationIds } }] : []),
              ...(scope.branchIds.length
                ? [{ branches: { some: { id: { in: scope.branchIds } } } }]
                : []),
            ],
          };
    return this.prisma.organization.findMany({
      where,
      orderBy: [{ type: 'asc' }, { name: 'asc' }],
      select: { id: true, name: true, type: true },
    });
  }

  async listRoles(): Promise<RoleView[]> {
    const roles = await this.prisma.role.findMany({
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        code: true,
        name: true,
        description: true,
        isSystem: true,
        permissions: { select: { permission: { select: { code: true } } } },
      },
    });
    return roles.map((role) => ({
      id: role.id,
      code: role.code,
      name: role.name,
      description: role.description,
      isSystem: role.isSystem,
      permissions: role.permissions.map((p) => p.permission.code as PermissionCode).sort(),
    }));
  }
}

function toScope(
  type: ScopeType,
  organizationId: string | null,
  branchId: string | null,
): AccessScope | null {
  if (type === 'NETWORK') return { type: 'NETWORK' };
  if (type === 'ORGANIZATION' && organizationId) return { type: 'ORGANIZATION', organizationId };
  if (type === 'BRANCH' && organizationId && branchId) {
    return { type: 'BRANCH', organizationId, branchId };
  }
  // Несогласованные назначения отсекаются CHECK-ограничением БД; здесь — защита в глубину.
  return null;
}
