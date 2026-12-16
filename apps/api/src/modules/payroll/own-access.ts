import { PERMISSIONS } from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { PrismaService } from '../../database/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';

const P = PERMISSIONS;
type Db = Prisma.TransactionClient | PrismaService;

/**
 * Доступ к собственным расчётам (payroll.read.own). Разрешение может быть выдано на организацию или на
 * филиал: сотрудник видит свои ведомости, если область покрывает организацию его карточки либо хотя бы
 * один филиал его назначений (EmployeeAssignment.branchId, любой период) — security review L2.
 */
export function canReadOwnPayroll(
  ctx: AccessContext,
  employee: { organizationId: string; assignments: { branchId: string }[] },
): boolean {
  return ctx.canAccessAny(P.PAYROLL_READ_OWN, employee.organizationId, [
    ...new Set(employee.assignments.map((a) => a.branchId)),
  ]);
}

/** Карточки сотрудника, связанные с текущим пользователем, для которых действует payroll.read.own. */
export async function ownPayrollEmployees(
  db: Db,
  ctx: AccessContext,
): Promise<{ id: string; organizationId: string }[]> {
  if (!ctx.has(P.PAYROLL_READ_OWN)) throw AppException.forbidden();
  const emps = await db.employee.findMany({
    where: { userId: ctx.userId },
    select: { id: true, organizationId: true, assignments: { select: { branchId: true } } },
  });
  return emps
    .filter((e) => canReadOwnPayroll(ctx, e))
    .map((e) => ({ id: e.id, organizationId: e.organizationId }));
}

/**
 * Разделение обязанностей (security review M1): нельзя создавать разовые начисления/удержания,
 * корректировки и выплаты по собственной карточке сотрудника — 403 `PAYROLL_SELF_ACTION_FORBIDDEN`.
 */
export async function assertNotSelf(db: Db, userId: string, employeeId: string): Promise<void> {
  const emp = await db.employee.findUnique({
    where: { id: employeeId },
    select: { userId: true },
  });
  if (emp?.userId && emp.userId === userId)
    throw AppException.forbiddenCode(
      'PAYROLL_SELF_ACTION_FORBIDDEN',
      'Нельзя выполнять это действие по собственной ведомости: обратитесь к другому сотруднику с правами',
    );
}

/** Входы расчёта, которые можно показывать сотруднику (без идентификаторов замен, занятий и коллег). */
const SAFE_BASIS_KEYS = [
  'kpi',
  'plan',
  'fact',
  'weightPercent',
  'fund',
  'achievement',
  'baseSalary',
  'attributed',
  'items',
  'base',
  'payments',
  'refunds',
  'perChild',
  'children',
  'payer',
  'lessonDate',
  'referenceAmount',
];
export function safeBasis(raw: unknown): Record<string, string | number | null> {
  const out: Record<string, string | number | null> = {};
  if (!raw || typeof raw !== 'object') return out;
  const src = raw as Record<string, unknown>;
  for (const k of SAFE_BASIS_KEYS) {
    const v = src[k];
    if (typeof v === 'string' || typeof v === 'number' || v === null) out[k] = v;
  }
  return out;
}
