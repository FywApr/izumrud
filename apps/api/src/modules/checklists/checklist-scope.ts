import type { PermissionCode } from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext } from '../access-control/access-context.js';
import { accessibleOrganizationIds } from '../access-control/resolve-organization.js';

/** Условие области для таблиц с organizationId/branchId (прохождения, замечания). `null` — нет доступа. */
export type ScopeWhere = { organizationId?: { in: string[] }; branchId?: { in: string[] } };

export function scopeWhere(
  ctx: AccessContext,
  ...permissions: PermissionCode[]
): ScopeWhere[] | null {
  const parts: ScopeWhere[] = [];
  for (const permission of permissions) {
    const f = ctx.scopeFilter(permission);
    if (f.kind === 'all') return [{}];
    if (f.kind === 'scoped') {
      if (f.organizationIds.length) parts.push({ organizationId: { in: f.organizationIds } });
      if (f.branchIds.length) parts.push({ branchId: { in: f.branchIds } });
    }
  }
  return parts.length ? parts : null;
}

export function hasAny(ctx: AccessContext, ...permissions: PermissionCode[]): boolean {
  return permissions.some((p) => ctx.has(p));
}

export function canAccessAny(
  ctx: AccessContext,
  permissions: readonly PermissionCode[],
  resource: { organizationId: string; branchId?: string | null },
): boolean {
  return permissions.some((p) => ctx.canAccess(p, resource));
}

/** Организации области по любому из разрешений; `'all'` — «Сеть». */
export async function organizationsFor(
  prisma: PrismaService,
  ctx: AccessContext,
  permissions: readonly PermissionCode[],
): Promise<string[] | 'all'> {
  const ids = new Set<string>();
  for (const p of permissions) {
    const r = await accessibleOrganizationIds(prisma, ctx, p);
    if (r === 'all') return 'all';
    r.forEach((id) => ids.add(id));
  }
  return [...ids];
}

/** Филиал существует и принадлежит организации; чужой/несуществующий — одинаковый 404 (не раскрываем наличие). */
export async function loadBranch(prisma: PrismaService, branchId: string) {
  const branch = await prisma.branch.findUnique({
    where: { id: branchId },
    select: { id: true, organizationId: true, name: true },
  });
  if (!branch) throw AppException.notFound('Филиал не найден');
  return branch;
}

export const ALMATY = 'Asia/Almaty';

/** Сегодняшняя дата в зоне Asia/Almaty как `YYYY-MM-DD` (рабочий календарь сети). */
export function todayIso(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: ALMATY }).format(now);
}
