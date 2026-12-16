import { PERMISSIONS, type PermissionCode } from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { AccessContext } from '../access-control/access-context.js';
import type { PrismaService } from '../../database/prisma.service.js';

export interface AnalyticsScope {
  organizationId: string;
  /** null — вся организация; иначе только эти филиалы. */
  branchIds: string[] | null;
}

/**
 * Область управленческого чтения (организация + филиалы) по разрешению. Недоступная организация или
 * филиал → 404 (существование не раскрывается); нет разрешения → 403.
 */
export async function resolveScope(
  prisma: PrismaService,
  ctx: AccessContext,
  permission: PermissionCode,
  organizationId: string | undefined,
  branchId: string | undefined,
): Promise<AnalyticsScope> {
  const f = ctx.scopeFilter(permission);
  if (f.kind === 'none') throw AppException.forbidden();
  let orgId = organizationId;
  if (!orgId) {
    if (f.kind === 'scoped' && f.organizationIds.length === 1 && f.branchIds.length === 0)
      orgId = f.organizationIds[0];
    else if (f.kind === 'scoped' && f.organizationIds.length === 0 && f.branchIds.length > 0) {
      const b = await prisma.branch.findMany({
        where: { id: { in: f.branchIds } },
        select: { organizationId: true },
      });
      const orgs = [...new Set(b.map((x) => x.organizationId))];
      if (orgs.length === 1) orgId = orgs[0];
    } else {
      const orgs = await prisma.organization.findMany({ select: { id: true }, take: 2 });
      if (orgs.length === 1) orgId = orgs[0]!.id;
    }
  }
  if (!orgId)
    throw AppException.validation([{ field: 'organizationId', messages: ['Укажите организацию'] }]);
  if (!ctx.canAccessAny(permission, orgId, f.kind === 'scoped' ? f.branchIds : []))
    throw AppException.notFound('Данные не найдены');
  let branchIds: string[] | null = null;
  if (f.kind === 'scoped' && !f.organizationIds.includes(orgId)) branchIds = f.branchIds;
  if (branchId) {
    if (branchIds && !branchIds.includes(branchId)) throw AppException.notFound('Филиал не найден');
    const b = await prisma.branch.findFirst({
      where: { id: branchId, organizationId: orgId },
      select: { id: true },
    });
    if (!b) throw AppException.notFound('Филиал не найден');
    branchIds = [branchId];
  }
  if (branchIds && branchIds.length === 0) throw AppException.notFound('Данные не найдены');
  return { organizationId: orgId, branchIds };
}

export const P = PERMISSIONS;

export const MAX_PERIOD_DAYS = 366;
export const MAX_SERIES_MONTHS = 24;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Проверка периода «с — по» (включительно, даты в зоне филиала). */
export function validatePeriod(from: string, to: string): void {
  const bad = (m: string) => AppException.validation([{ field: 'from', messages: [m] }]);
  if (
    !DATE.test(from) ||
    !DATE.test(to) ||
    Number.isNaN(Date.parse(from)) ||
    Number.isNaN(Date.parse(to))
  )
    throw bad('Даты в формате ГГГГ-ММ-ДД');
  if (from > to) throw bad('Начало периода позже конца');
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
  if (days > MAX_PERIOD_DAYS) throw bad(`Период не более ${MAX_PERIOD_DAYS} дней`);
}
