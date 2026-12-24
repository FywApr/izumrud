import { PERMISSIONS } from '@izumrud/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';

/**
 * Заявления на перерасчёт видны при finance.read, finance.charges.read или finance.recalc.request:
 * отдел учёта без finance.read видит перерасчёты и начисления, но не платежи, счета и возвраты.
 */
export const RECALC_READ_PERMISSIONS = [
  PERMISSIONS.FINANCE_READ,
  PERMISSIONS.FINANCE_CHARGES_READ,
  PERMISSIONS.FINANCE_RECALC_REQUEST,
] as const;

export function canReadRecalc(
  ctx: AccessContext,
  r: { organizationId: string; branchId: string | null },
): boolean {
  return RECALC_READ_PERMISSIONS.some((p) =>
    r.branchId
      ? ctx.canAccess(p, { organizationId: r.organizationId, branchId: r.branchId })
      : ctx.canAccess(p, { organizationId: r.organizationId }),
  );
}

/** Условие области выборки заявлений: `null` — нет доступа; `{}` — вся сеть. */
export function recalcScopeWhere(ctx: AccessContext): Prisma.RecalculationRequestWhereInput | null {
  const scopes = RECALC_READ_PERMISSIONS.map((p) => ctx.scopeFilter(p)).filter(
    (f) => f.kind !== 'none',
  );
  if (scopes.length === 0) return null;
  if (scopes.some((f) => f.kind === 'all')) return {};
  return {
    OR: scopes.flatMap((f) =>
      f.kind === 'scoped'
        ? [{ organizationId: { in: f.organizationIds } }, { branchId: { in: f.branchIds } }]
        : [],
    ),
  };
}
