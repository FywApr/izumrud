import type { PermissionCode } from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext } from './access-context.js';

type OrganizationReader = Pick<PrismaService, 'organization' | 'branch'>;

/**
 * Организации, доступные пользователю по разрешению. `'all'` — область «Сеть» (все организации).
 * `viaBranches=false` — только организации, на которые выдан грант уровня ОРГАНИЗАЦИЯ.
 */
export async function accessibleOrganizationIds(
  prisma: OrganizationReader,
  ctx: AccessContext,
  permission: PermissionCode,
  options: { viaBranches?: boolean } = {},
): Promise<string[] | 'all'> {
  const scope = ctx.scopeFilter(permission);
  if (scope.kind === 'none') return [];
  if (scope.kind === 'all') return 'all';
  const ids = new Set(scope.organizationIds);
  if ((options.viaBranches ?? true) && scope.branchIds.length) {
    const rows = await prisma.branch.findMany({
      where: { id: { in: scope.branchIds } },
      select: { organizationId: true },
    });
    for (const r of rows) ids.add(r.organizationId);
  }
  return [...ids];
}

/**
 * Организация по умолчанию, когда клиент не передал organizationId: единственная доступная по
 * разрешению (для области «Сеть» — единственная организация в системе). Иначе null — вызывающий
 * код обязан потребовать явный organizationId (ADR-061: никакой «первой попавшейся» организации).
 * Явно переданный organizationId всегда проверяет вызывающий код (canAccess/canAccessAny).
 */
export async function defaultOrganizationId(
  prisma: OrganizationReader,
  ctx: AccessContext,
  permission: PermissionCode,
  options: { viaBranches?: boolean } = {},
): Promise<string | null> {
  const ids = await accessibleOrganizationIds(prisma, ctx, permission, options);
  if (ids === 'all') {
    const orgs = await prisma.organization.findMany({
      select: { id: true },
      orderBy: { id: 'asc' },
      take: 2,
    });
    return orgs.length === 1 ? (orgs[0] as { id: string }).id : null;
  }
  return ids.length === 1 ? (ids[0] as string) : null;
}

/** Явная организация либо единственная доступная; иначе 400 «Укажите организацию». */
export async function resolveOrganizationForRequest(
  prisma: OrganizationReader,
  ctx: AccessContext,
  permission: PermissionCode,
  requested: string | undefined,
  options: { viaBranches?: boolean } = {},
): Promise<string> {
  if (requested) return requested;
  if (ctx.scopeFilter(permission).kind === 'none') throw AppException.forbidden();
  const id = await defaultOrganizationId(prisma, ctx, permission, options);
  if (!id)
    throw AppException.validation([{ field: 'organizationId', messages: ['Укажите организацию'] }]);
  return id;
}
