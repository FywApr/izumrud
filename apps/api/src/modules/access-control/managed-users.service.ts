import { Injectable } from '@nestjs/common';
import type { PermissionCode, ScopeType } from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { toScopeInfo } from '../employees/employee-access.js';
import type { AccessContext, ResourceScope } from './access-context.js';
import { activeAssignmentWhere } from './access-control.service.js';

export function resourceOf(row: {
  scopeType: ScopeType;
  organizationId: string | null;
  branchId: string | null;
}): ResourceScope {
  if (row.scopeType === 'NETWORK') return {};
  if (row.scopeType === 'ORGANIZATION') return { organizationId: row.organizationId };
  return { organizationId: row.organizationId, branchId: row.branchId };
}

export interface ManagedUser {
  id: string;
  email: string;
  status: 'ACTIVE' | 'BLOCKED';
  employee: {
    id: string;
    organizationId: string;
    status: 'ACTIVE' | 'ON_LEAVE' | 'DISMISSED';
    branchIds: string[];
  } | null;
}

/**
 * Область действия над учётными записями. Пользователь, привязанный к сотруднику, принадлежит
 * организации и филиалам сотрудника; непривязанный пользователь (например, первый администратор)
 * — объект уровня сети и доступен только при области «Сеть». Недоступный пользователь неотличим
 * от несуществующего (404).
 */
@Injectable()
export class ManagedUsersService {
  constructor(private readonly prisma: PrismaService) {}

  async resolve(
    ctx: AccessContext,
    userId: string,
    permission: PermissionCode,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<ManagedUser> {
    const row = await db.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        status: true,
        employeeProfile: {
          select: {
            id: true,
            organizationId: true,
            status: true,
            userId: true,
            assignments: { select: { branchId: true, validTo: true } },
          },
        },
      },
    });
    const employee = row?.employeeProfile ? toScopeInfo(row.employeeProfile) : null;
    const reachable =
      row !== null &&
      (employee
        ? ctx.canAccessAny(permission, employee.organizationId, employee.branchIds)
        : ctx.canAccess(permission, {}));
    if (!row || !reachable) throw AppException.notFound('Пользователь не найден');
    return {
      id: row.id,
      email: row.email,
      status: row.status,
      employee: employee
        ? {
            id: employee.id,
            organizationId: employee.organizationId,
            status: employee.status,
            branchIds: employee.branchIds,
          }
        : null,
    };
  }

  /**
   * Действия над учётной записью целиком (блокировка, сброс пароля) затрагивают все её доступы:
   * каждое действующее назначение обязано лежать в области исполнителя по `permission`.
   */
  async assertAllAssignmentsWithinScope(
    ctx: AccessContext,
    userId: string,
    permission: PermissionCode,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<void> {
    const rows = await db.accessAssignment.findMany({
      where: { userId, ...activeAssignmentWhere(new Date()) },
      select: { scopeType: true, organizationId: true, branchId: true },
    });
    if (rows.some((row) => !ctx.canAccess(permission, resourceOf(row)))) {
      throw AppException.forbidden(
        'У пользователя есть доступы за пределами вашей области: действие недоступно',
      );
    }
  }

  /** Условие выборки пользователей в области разрешения; null — доступа нет. */
  where(ctx: AccessContext, permission: PermissionCode): Prisma.UserWhereInput | null {
    const scope = ctx.scopeFilter(permission);
    if (scope.kind === 'none') return null;
    if (scope.kind === 'all') return {};
    const or: Prisma.EmployeeWhereInput[] = [];
    if (scope.organizationIds.length) or.push({ organizationId: { in: scope.organizationIds } });
    if (scope.branchIds.length) {
      or.push({ assignments: { some: { branchId: { in: scope.branchIds }, validTo: null } } });
      or.push({
        status: 'DISMISSED',
        assignments: { some: { branchId: { in: scope.branchIds } } },
      });
    }
    return { employeeProfile: { is: { OR: or } } };
  }
}
