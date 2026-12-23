import type { EmployeeCategory } from '@izumrud/shared';
import type { PrismaService } from '../../../database/prisma.service.js';

/**
 * Вкладки сотрудников ТЗ 2.5.6: Тренеры / Администраторы (включая функции продления) / МОПы / Другие.
 * Основание (должность или роль доступа) не утверждено — Q-AN-03; временное правило из существующих данных:
 *  1. есть карточка тренера (`coaches.employee_id`) или роль `coach` → «Тренеры»;
 *  2. роль `administrator` или `renewal_manager` (ТЗ: «администраторы, включая функции продления») → «Администраторы»;
 *  3. роль `sales_manager` → «МОПы»;
 *  4. иначе «Другие». Сотрудник попадает ровно в одну вкладку (приоритет по порядку).
 */
export function classifyEmployee(input: {
  isCoach: boolean;
  roleCodes: readonly string[];
}): EmployeeCategory {
  const has = (code: string) => input.roleCodes.includes(code);
  if (input.isCoach || has('coach')) return 'COACH';
  if (has('administrator') || has('renewal_manager')) return 'ADMINISTRATOR';
  if (has('sales_manager')) return 'MOP';
  return 'OTHER';
}

/** Категории сотрудников организации на дату `asOf` (назначения доступа действуют на конец суток). */
export async function loadEmployeeCategories(
  prisma: PrismaService,
  organizationId: string,
  employees: readonly { id: string; userId: string | null }[],
  asOf: string,
): Promise<Map<string, EmployeeCategory>> {
  const result = new Map<string, EmployeeCategory>();
  if (employees.length === 0) return result;
  const instant = new Date(`${asOf}T23:59:59.999Z`);
  const [coaches, assignments] = await Promise.all([
    prisma.coach.findMany({
      where: { organizationId, employeeId: { in: employees.map((e) => e.id) } },
      select: { employeeId: true },
    }),
    prisma.accessAssignment.findMany({
      where: {
        userId: { in: employees.flatMap((e) => (e.userId ? [e.userId] : [])) },
        validFrom: { lte: instant },
        AND: [
          { OR: [{ validTo: null }, { validTo: { gt: instant } }] },
          // Назначения этой организации и сетевые (organization_id IS NULL).
          { OR: [{ organizationId }, { organizationId: null }] },
        ],
      },
      select: { userId: true, role: { select: { code: true } } },
    }),
  ]);
  const coachIds = new Set(coaches.map((c) => c.employeeId));
  const rolesByUser = new Map<string, string[]>();
  for (const a of assignments) {
    const list = rolesByUser.get(a.userId) ?? [];
    list.push(a.role.code);
    rolesByUser.set(a.userId, list);
  }
  for (const e of employees)
    result.set(
      e.id,
      classifyEmployee({
        isCoach: coachIds.has(e.id),
        roleCodes: e.userId ? (rolesByUser.get(e.userId) ?? []) : [],
      }),
    );
  return result;
}
