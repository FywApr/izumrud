import { PERMISSIONS, type PermissionCode } from '@izumrud/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';

/** Занятие или группа: область + тренер (для прав «*.own»). */
export interface OwnedResource {
  organizationId: string;
  branchId: string;
  coach: { userId: string | null } | null;
}

/**
 * Права модуля «Группы и залы» (ТЗ 2.1.21, 2.2.2, раздел 21 задания): полное право действует в
 * области назначения; право «*.own» — только для занятий и групп, где пользователь является
 * тренером (`coaches.user_id`), и тоже в пределах области. Подмена идентификатора не помогает:
 * каждая операция проверяет занятие/группу на сервере.
 */
export class ScheduleAccess {
  static scope(r: OwnedResource) {
    return { organizationId: r.organizationId, branchId: r.branchId };
  }

  static isOwn(ctx: AccessContext, r: OwnedResource) {
    return Boolean(r.coach?.userId) && r.coach?.userId === ctx.userId;
  }

  static allowed(
    ctx: AccessContext,
    full: PermissionCode,
    own: PermissionCode | null,
    r: OwnedResource,
  ): boolean {
    if (ctx.canAccess(full, ScheduleAccess.scope(r))) return true;
    return (
      own !== null && ctx.canAccess(own, ScheduleAccess.scope(r)) && ScheduleAccess.isOwn(ctx, r)
    );
  }

  static canReadLesson(ctx: AccessContext, r: OwnedResource) {
    return ScheduleAccess.allowed(ctx, PERMISSIONS.SCHEDULE_READ, PERMISSIONS.SCHEDULE_READ_OWN, r);
  }

  static canMark(ctx: AccessContext, r: OwnedResource) {
    return ScheduleAccess.allowed(
      ctx,
      PERMISSIONS.ATTENDANCE_MARK,
      PERMISSIONS.ATTENDANCE_MARK_OWN,
      r,
    );
  }

  static canFeedback(ctx: AccessContext, r: OwnedResource) {
    return ScheduleAccess.allowed(
      ctx,
      PERMISSIONS.TRIALS_FEEDBACK,
      PERMISSIONS.TRIALS_FEEDBACK_OWN,
      r,
    );
  }

  static canReadGroup(ctx: AccessContext, r: OwnedResource) {
    return ScheduleAccess.allowed(ctx, PERMISSIONS.GROUPS_READ, PERMISSIONS.SCHEDULE_READ_OWN, r);
  }

  /** Фильтр области по разрешению; null — нет доступа. */
  static branchWhere(
    ctx: AccessContext,
    permission: PermissionCode,
  ): Prisma.BranchWhereInput | null {
    const scope = ctx.scopeFilter(permission);
    if (scope.kind === 'none') return null;
    // Область «Сеть». Не `{}`: внутри OR пустой фильтр связи Prisma 7 трактует как «ложь».
    if (scope.kind === 'all') return { status: { in: ['ACTIVE', 'ARCHIVED'] } };
    return {
      OR: [{ organizationId: { in: scope.organizationIds } }, { id: { in: scope.branchIds } }],
    };
  }

  /** Фильтр «полный доступ ИЛИ свои» для выборок занятий/групп с полем `branch` и `coach`. */
  static ownedWhere(
    ctx: AccessContext,
    full: PermissionCode,
    own: PermissionCode | null,
  ): { branch: Prisma.BranchWhereInput } | { OR: object[] } | null {
    const fullScope = ScheduleAccess.branchWhere(ctx, full);
    const ownScope = own ? ScheduleAccess.branchWhere(ctx, own) : null;
    const parts: object[] = [];
    if (fullScope) parts.push({ branch: fullScope });
    if (ownScope) parts.push({ branch: ownScope, coach: { userId: ctx.userId } });
    if (parts.length === 0) return null;
    if (parts.length === 1 && fullScope) return { branch: fullScope };
    return { OR: parts };
  }
}
