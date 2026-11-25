import { Injectable } from '@nestjs/common';
import { PERMISSIONS, type ChildAbilities, type PermissionCode } from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';

/** Минимальные данные ребёнка для проверки области. */
export interface ChildScopeInfo {
  id: string;
  organizationId: string;
  branchIds: string[];
}

export interface ParentScopeInfo {
  id: string;
  organizationId: string;
  homeBranchId: string | null;
  childBranchIds: string[];
}

/**
 * Политики доступа модуля «Дети и родители».
 *
 * Ребёнок доступен, если область пользователя покрывает его организацию или хотя бы один
 * филиал прикрепления. Родитель — если покрывает организацию родителя, филиал его регистрации
 * или филиал любого из его детей.
 *
 * Защита от IDOR: объект вне области неотличим от несуществующего (404).
 */
@Injectable()
export class ChildrenAccessPolicy {
  constructor(private readonly prisma: PrismaService) {}

  /** Условие выборки детей в области разрешения; null — доступа нет. */
  childScopeWhere(ctx: AccessContext, permission: PermissionCode): Prisma.ChildWhereInput | null {
    const scope = ctx.scopeFilter(permission);
    if (scope.kind === 'none') return null;
    if (scope.kind === 'all') return {};
    const or: Prisma.ChildWhereInput[] = [];
    if (scope.organizationIds.length) or.push({ organizationId: { in: scope.organizationIds } });
    if (scope.branchIds.length)
      or.push({ branches: { some: { branchId: { in: scope.branchIds } } } });
    return { OR: or };
  }

  parentScopeWhere(ctx: AccessContext, permission: PermissionCode): Prisma.ParentWhereInput | null {
    const scope = ctx.scopeFilter(permission);
    if (scope.kind === 'none') return null;
    if (scope.kind === 'all') return {};
    const or: Prisma.ParentWhereInput[] = [];
    if (scope.organizationIds.length) or.push({ organizationId: { in: scope.organizationIds } });
    if (scope.branchIds.length) {
      or.push({ homeBranchId: { in: scope.branchIds } });
      or.push({
        children: {
          some: { child: { branches: { some: { branchId: { in: scope.branchIds } } } } },
        },
      });
    }
    return { OR: or };
  }

  canAccessChild(ctx: AccessContext, permission: PermissionCode, child: ChildScopeInfo): boolean {
    return ctx.canAccessAny(permission, child.organizationId, child.branchIds);
  }

  canAccessParent(
    ctx: AccessContext,
    permission: PermissionCode,
    parent: ParentScopeInfo,
  ): boolean {
    const branches = [
      ...parent.childBranchIds,
      ...(parent.homeBranchId ? [parent.homeBranchId] : []),
    ];
    return ctx.canAccessAny(permission, parent.organizationId, branches);
  }

  /**
   * Загружает область ребёнка и проверяет доступ:
   *  - нет children.read в области → 404 (существование не раскрывается);
   *  - есть чтение, но нет `permission` → 403.
   */
  async assertChild(
    ctx: AccessContext,
    childId: string,
    permission: PermissionCode = PERMISSIONS.CHILDREN_READ,
  ): Promise<ChildScopeInfo> {
    const child = await this.prisma.child.findUnique({
      where: { id: childId },
      select: { id: true, organizationId: true, branches: { select: { branchId: true } } },
    });
    if (!child) throw AppException.notFound('Ребёнок не найден');
    const info: ChildScopeInfo = {
      id: child.id,
      organizationId: child.organizationId,
      branchIds: child.branches.map((b) => b.branchId),
    };
    if (!this.canAccessChild(ctx, PERMISSIONS.CHILDREN_READ, info))
      throw AppException.notFound('Ребёнок не найден');
    if (permission !== PERMISSIONS.CHILDREN_READ && !this.canAccessChild(ctx, permission, info)) {
      throw AppException.forbidden();
    }
    return info;
  }

  async loadParentScope(parentId: string): Promise<ParentScopeInfo | null> {
    const parent = await this.prisma.parent.findUnique({
      where: { id: parentId },
      select: {
        id: true,
        organizationId: true,
        homeBranchId: true,
        children: { select: { child: { select: { branches: { select: { branchId: true } } } } } },
      },
    });
    if (!parent) return null;
    return {
      id: parent.id,
      organizationId: parent.organizationId,
      homeBranchId: parent.homeBranchId,
      childBranchIds: parent.children.flatMap((rel) => rel.child.branches.map((b) => b.branchId)),
    };
  }

  async assertParent(
    ctx: AccessContext,
    parentId: string,
    permission: PermissionCode = PERMISSIONS.PARENTS_READ,
  ): Promise<ParentScopeInfo> {
    const info = await this.loadParentScope(parentId);
    if (!info || !this.canAccessParent(ctx, PERMISSIONS.PARENTS_READ, info)) {
      throw AppException.notFound('Родитель не найден');
    }
    if (permission !== PERMISSIONS.PARENTS_READ && !this.canAccessParent(ctx, permission, info)) {
      throw AppException.forbidden();
    }
    return info;
  }

  /**
   * Филиал, указанный клиентом, проверяется по БД: организация берётся из записи филиала,
   * а не из запроса; пользователь обязан иметь `permission` в области этого филиала.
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

  childAbilities(ctx: AccessContext, child: ChildScopeInfo): ChildAbilities {
    const can = (permission: PermissionCode) => this.canAccessChild(ctx, permission, child);
    return {
      update: can(PERMISSIONS.CHILDREN_UPDATE),
      changeStatus: can(PERMISSIONS.CHILDREN_UPDATE),
      archive: can(PERMISSIONS.CHILDREN_ARCHIVE),
      viewIin: can(PERMISSIONS.CHILDREN_IIN_READ),
      readHistory: can(PERMISSIONS.CHILDREN_HISTORY_READ),
      readDocuments: can(PERMISSIONS.DOCUMENTS_READ) || can(PERMISSIONS.DOCUMENTS_MEDICAL_READ),
      readMedicalDocuments: can(PERMISSIONS.DOCUMENTS_MEDICAL_READ),
      uploadDocuments: can(PERMISSIONS.DOCUMENTS_UPLOAD),
      readParentContacts: can(PERMISSIONS.PARENTS_CONTACTS_READ),
      manageMedical: can(PERMISSIONS.MEDICAL_MANAGE),
      readTasks: can(PERMISSIONS.TASKS_READ),
      createTasks: can(PERMISSIONS.TASKS_CREATE),
      generateDocuments: can(PERMISSIONS.DOCUMENTS_GENERATE),
      assignResponsible: can(PERMISSIONS.CHILDREN_RESPONSIBLE_ASSIGN),
      manageClientWork: can(PERMISSIONS.CLIENT_WORK_MANAGE),
    };
  }
}
