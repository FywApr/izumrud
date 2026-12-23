import { PERMISSIONS, type PermissionCode } from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { PrismaService } from '../../../database/prisma.service.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { resolveOrganizationForRequest } from '../../access-control/resolve-organization.js';

const P = PERMISSIONS;

export interface PnlScope {
  organizationId: string;
  /** null — вся организация; иначе только эти филиалы. */
  branchIds: string[] | null;
  /** Право на расходы реестра в этой же области. */
  canExpenses: boolean;
  /** Право на суммы ФОТ (payroll.read + analytics.fot.read, область организации). */
  canFot: boolean;
}

/** Область по одному праву: филиалы, доступные пользователю внутри организации (null — вся организация). */
async function branchesFor(
  prisma: PrismaService,
  ctx: AccessContext,
  permission: PermissionCode,
  organizationId: string,
): Promise<string[] | null> {
  if (!ctx.has(permission)) throw AppException.forbidden();
  if (ctx.canAccess(permission, { organizationId })) return null;
  const f = ctx.scopeFilter(permission);
  if (f.kind !== 'scoped') throw AppException.notFound('Данные не найдены');
  const rows = await prisma.branch.findMany({
    where: { id: { in: f.branchIds }, organizationId },
    select: { id: true },
  });
  if (rows.length === 0) throw AppException.notFound('Данные не найдены');
  return rows.map((r) => r.id);
}

const intersect = (a: string[] | null, b: string[] | null): string[] | null => {
  if (a === null) return b;
  if (b === null) return a;
  const set = new Set(b);
  return a.filter((x) => set.has(x));
};

/**
 * Область ОПиУ: право `pnl.read` + право источника `finance.reports.read` (доходы) — берётся более узкая
 * область (организация → филиал). Недоступная организация/филиал — 404, нет права — 403. Расходы и ФОТ —
 * отдельные права: без них соответствующие суммы не возвращаются (а не подменяются нулями).
 */
export async function resolvePnlScope(
  prisma: PrismaService,
  ctx: AccessContext,
  permission: PermissionCode,
  organizationId: string | undefined,
  branchId: string | undefined,
): Promise<PnlScope> {
  const orgId = await resolveOrganizationForRequest(prisma, ctx, permission, organizationId);
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { id: true } });
  if (!org) throw AppException.notFound('Данные не найдены');
  const base = await branchesFor(prisma, ctx, permission, orgId);
  const finance = await branchesFor(prisma, ctx, P.FINANCE_REPORTS_READ, orgId);
  let branchIds = intersect(base, finance);
  if (branchIds !== null && branchIds.length === 0)
    throw AppException.notFound('Данные не найдены');
  if (branchId) {
    if (branchIds && !branchIds.includes(branchId)) throw AppException.notFound('Филиал не найден');
    const b = await prisma.branch.findFirst({
      where: { id: branchId, organizationId: orgId },
      select: { id: true },
    });
    if (!b) throw AppException.notFound('Филиал не найден');
    branchIds = [branchId];
  }

  let canExpenses = false;
  if (ctx.has(P.EXPENSES_READ)) {
    const exp: string[] | null = await branchesFor(prisma, ctx, P.EXPENSES_READ, orgId).catch(
      () => [] as string[],
    );
    canExpenses =
      branchIds === null ? exp === null : exp === null || branchIds.every((b) => exp.includes(b));
  }
  const canFot =
    branchIds === null &&
    ctx.canAccess(P.PAYROLL_READ, { organizationId: orgId }) &&
    ctx.canAccess(P.ANALYTICS_FOT_READ, { organizationId: orgId });
  return { organizationId: orgId, branchIds, canExpenses, canFot };
}

/** Фиксация и настройки — только область организации (снимок содержит данные всех филиалов). */
export async function assertOrgLevel(
  ctx: AccessContext,
  permission: PermissionCode,
  organizationId: string,
): Promise<void> {
  if (!ctx.has(permission)) throw AppException.forbidden();
  if (!ctx.canAccess(permission, { organizationId }))
    throw AppException.notFound('Данные не найдены');
}
