import { HttpStatus } from '@nestjs/common';
import type { PermissionCode } from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { PrismaService } from '../../../database/prisma.service.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { resolveScope, type AnalyticsScope } from '../scope.js';

/** Пересечение ограничений по филиалам: null = без ограничения; `[]` = пусто (доступа нет). */
export function intersectBranches(a: string[] | null, b: string[] | null): string[] | null {
  if (a === null) return b;
  if (b === null) return a;
  const set = new Set(b);
  return a.filter((x) => set.has(x));
}

/**
 * Область для источника показателя: область панели ∩ область права источника. Нет права, чужая организация
 * или пустое пересечение → null (карточка «Нет доступа»; значение не раскрывается).
 */
export async function sourceScope(
  prisma: PrismaService,
  ctx: AccessContext,
  permission: PermissionCode,
  base: AnalyticsScope,
): Promise<AnalyticsScope | null> {
  if (!ctx.has(permission)) return null;
  try {
    const own = await resolveScope(prisma, ctx, permission, base.organizationId, undefined);
    const branchIds = intersectBranches(base.branchIds, own.branchIds);
    if (branchIds !== null && branchIds.length === 0) return null;
    return { organizationId: base.organizationId, branchIds };
  } catch (e) {
    if (isDenied(e)) return null;
    throw e;
  }
}

export function isDenied(e: unknown): boolean {
  return (
    e instanceof AppException &&
    (e.getStatus() === HttpStatus.FORBIDDEN || e.getStatus() === HttpStatus.NOT_FOUND)
  );
}

/** Право на уровне организации (для зарплатных сумм: по филиалам ФОТ не отдаётся, Q-AN-05). */
export function hasOrgLevel(
  ctx: AccessContext,
  permission: PermissionCode,
  organizationId: string,
): boolean {
  return ctx.canAccess(permission, { organizationId });
}
