import { Injectable } from '@nestjs/common';
import { PERMISSIONS, type PermissionCode } from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';

/** Минимум данных сотрудника для проверки области. */
export interface EmployeeScopeInfo {
  id: string;
  organizationId: string;
  status: 'ACTIVE' | 'ON_LEAVE' | 'DISMISSED';
  userId: string | null;
  /** Филиалы открытых назначений; у уволенного — филиалы всей истории назначений. */
  branchIds: string[];
}

interface ScopeRow {
  id: string;
  organizationId: string;
  status: 'ACTIVE' | 'ON_LEAVE' | 'DISMISSED';
  userId: string | null;
  assignments: { branchId: string; validTo: Date | null }[];
}

export function toScopeInfo(row: ScopeRow): EmployeeScopeInfo {
  const open = row.assignments.filter((a) => a.validTo === null);
  const source = row.status === 'DISMISSED' || open.length === 0 ? row.assignments : open;
  return {
    id: row.id,
    organizationId: row.organizationId,
    status: row.status,
    userId: row.userId,
    branchIds: [...new Set(source.map((a) => a.branchId))],
  };
}

/**
 * Область доступа к сотрудникам (ТЗ 2.3.1, docs/access-control.md).
 * Сотрудник принадлежит организации и филиалам своих открытых назначений. Область «организация»
 * покрывает всех; область «филиал» — сотрудников, назначенных в этот филиал (уволенных — по истории).
 * Объект вне области неотличим от несуществующего (404); нет нужного права при видимом объекте — 403.
 */
@Injectable()
export class EmployeeAccess {
  constructor(private readonly prisma: PrismaService) {}

  can(ctx: AccessContext, permission: PermissionCode, info: EmployeeScopeInfo): boolean {
    return ctx.canAccessAny(permission, info.organizationId, info.branchIds);
  }

  async load(employeeId: string, db: Prisma.TransactionClient | PrismaService = this.prisma) {
    const row = await db.employee.findUnique({
      where: { id: employeeId },
      select: {
        id: true,
        organizationId: true,
        status: true,
        userId: true,
        assignments: { select: { branchId: true, validTo: true } },
      },
    });
    return row ? toScopeInfo(row) : null;
  }

  /** Загружает сотрудника и проверяет доступ: нет `employees.read` в области → 404, нет `permission` → 403. */
  async assert(
    ctx: AccessContext,
    employeeId: string,
    permission: PermissionCode = PERMISSIONS.EMPLOYEES_READ,
  ): Promise<EmployeeScopeInfo> {
    const info = await this.load(employeeId);
    if (!info || !this.can(ctx, PERMISSIONS.EMPLOYEES_READ, info)) {
      throw AppException.notFound('Сотрудник не найден');
    }
    if (permission !== PERMISSIONS.EMPLOYEES_READ && !this.can(ctx, permission, info)) {
      throw AppException.forbidden();
    }
    return info;
  }

  /** Условие выборки сотрудников в области разрешения; null — доступа нет. */
  where(ctx: AccessContext, permission: PermissionCode): Prisma.EmployeeWhereInput | null {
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
    return { OR: or };
  }

  /**
   * Филиал из запроса проверяется по БД: организация берётся из записи филиала, а пользователь обязан
   * иметь `permission` в его области. Чужой и несуществующий филиал неразличимы (403).
   */
  async resolveBranch(ctx: AccessContext, branchId: string, permission: PermissionCode) {
    const branch = await this.prisma.branch.findUnique({
      where: { id: branchId },
      select: { id: true, name: true, organizationId: true, status: true },
    });
    if (
      !branch ||
      !ctx.canAccess(permission, { organizationId: branch.organizationId, branchId: branch.id })
    ) {
      throw AppException.forbidden('Нет прав на работу с выбранным филиалом');
    }
    if (branch.status !== 'ACTIVE') throw AppException.badRequest('Филиал находится в архиве');
    return branch;
  }

  /**
   * Организации, справочники которых видны пользователю (для списков подразделений/должностей):
   * организации области и организации филиалов области.
   */
  async visibleOrganizationIds(
    ctx: AccessContext,
    permission: PermissionCode,
  ): Promise<string[] | 'all'> {
    const scope = ctx.scopeFilter(permission);
    if (scope.kind === 'none') return [];
    if (scope.kind === 'all') return 'all';
    const ids = new Set(scope.organizationIds);
    if (scope.branchIds.length) {
      const branches = await this.prisma.branch.findMany({
        where: { id: { in: scope.branchIds } },
        select: { organizationId: true },
      });
      for (const branch of branches) ids.add(branch.organizationId);
    }
    return [...ids];
  }

  /**
   * Организация для операции с организационным справочником. Явно указанная организация
   * проверяется правом уровня организации; без указания берётся единственная доступная.
   */
  async resolveOrganization(
    ctx: AccessContext,
    permission: PermissionCode,
    requested?: string,
  ): Promise<string> {
    if (requested) {
      if (!ctx.canAccess(permission, { organizationId: requested })) {
        throw AppException.forbidden('Нет прав на работу с выбранной организацией');
      }
      const exists = await this.prisma.organization.findUnique({
        where: { id: requested },
        select: { id: true },
      });
      if (!exists) throw AppException.forbidden('Нет прав на работу с выбранной организацией');
      return requested;
    }
    const scope = ctx.scopeFilter(permission);
    if (scope.kind === 'none') throw AppException.forbidden();
    if (scope.kind === 'scoped') {
      if (scope.organizationIds.length === 1) return scope.organizationIds[0] as string;
      throw AppException.validation([
        { field: 'organizationId', messages: ['Укажите организацию'] },
      ]);
    }
    const organizations = await this.prisma.organization.findMany({
      select: { id: true },
      take: 2,
    });
    if (organizations.length === 1) return (organizations[0] as { id: string }).id;
    throw AppException.validation([{ field: 'organizationId', messages: ['Укажите организацию'] }]);
  }
}
