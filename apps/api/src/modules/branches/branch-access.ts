import { Injectable } from '@nestjs/common';
import { PERMISSIONS, type PermissionCode } from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';

export interface BranchScope {
  id: string;
  name: string;
  organizationId: string;
  status: 'ACTIVE' | 'ARCHIVED';
  organizationType: 'OWN' | 'FRANCHISE';
}

/**
 * Проверка доступа к филиалу (ТЗ 2.1.15, docs/access-control.md): без branches.read в области
 * филиала — 404 (не раскрываем существование чужого филиала), без нужного разрешения — 403.
 * Решение принимается только по данным БД, а не по organizationId/branchId из запроса.
 */
@Injectable()
export class BranchAccess {
  constructor(private readonly prisma: PrismaService) {}

  scope(b: { id: string; organizationId: string }) {
    return { organizationId: b.organizationId, branchId: b.id };
  }

  can(ctx: AccessContext, permission: PermissionCode, b: { id: string; organizationId: string }) {
    return ctx.canAccess(permission, this.scope(b));
  }

  async assert(
    ctx: AccessContext,
    branchId: string,
    permission: PermissionCode = PERMISSIONS.BRANCHES_READ,
  ): Promise<BranchScope> {
    const b = await this.prisma.branch.findUnique({
      where: { id: branchId },
      select: {
        id: true,
        name: true,
        organizationId: true,
        status: true,
        organization: { select: { type: true } },
      },
    });
    if (!b || !(this.can(ctx, PERMISSIONS.BRANCHES_READ, b) || this.can(ctx, permission, b)))
      throw AppException.notFound('Филиал не найден');
    if (!this.can(ctx, permission, b)) throw AppException.forbidden();
    return {
      id: b.id,
      name: b.name,
      organizationId: b.organizationId,
      status: b.status,
      organizationType: b.organization.type,
    };
  }

  /** Фильтр выборки филиалов по области разрешения. null — нет доступа ни к одному. */
  where(ctx: AccessContext, permission: PermissionCode): Prisma.BranchWhereInput | null {
    const scope = ctx.scopeFilter(permission);
    if (scope.kind === 'none') return null;
    if (scope.kind === 'all') return {};
    return {
      OR: [{ organizationId: { in: scope.organizationIds } }, { id: { in: scope.branchIds } }],
    };
  }
}
