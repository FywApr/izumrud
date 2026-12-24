/**
 * «Мои группы» сотрудника отдела учёта (У1, Доработки 17.12.2026; ADR-089).
 *
 * Мои тренеры — тренеры из закреплений `accounting_coach_assignments`, действующих на момент запроса
 * (`valid_from <= at AND (valid_to IS NULL OR valid_to > at)`). Мои группы — группы этих тренеров; мои дети —
 * дети с действующей услугой, у которой тренер (услуги, иначе группы) — мой.
 *
 * Это ФИЛЬТР удобства, а не граница доступа: он только СУЖАЕТ выборку и всегда применяется вместе с
 * обычной проверкой области (`scopeFilter` / `childScopeWhere`). Без закреплений «мои» = пусто.
 */
import { Transform } from 'class-transformer';
import type { PrismaService } from '../../database/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';

type Db = Prisma.TransactionClient | PrismaService;

/** Query-флаг `true|false` → boolean (как остальные булевы фильтры API). */
export const MineFlag = Transform(({ value }: { value: unknown }) =>
  value === 'true' || value === true
    ? true
    : value === 'false' || value === false
      ? false
      : undefined,
);

export interface AssignmentWindow {
  coachId: string;
  validFrom: Date;
  validTo: Date | null;
}

/** Тренеры закреплений, действующих на момент `at` (история с `valid_to` не учитывается после закрытия). */
export function activeAssignmentCoachIds(rows: readonly AssignmentWindow[], at: Date): string[] {
  return [
    ...new Set(
      rows
        .filter((r) => r.validFrom <= at && (r.validTo === null || r.validTo > at))
        .map((r) => r.coachId),
    ),
  ];
}

/** Тренеры, закреплённые за сотрудником учёта. */
export async function myCoachIds(db: Db, userId: string, at = new Date()): Promise<string[]> {
  const rows = await db.accountingCoachAssignment.findMany({
    where: { userId, validFrom: { lte: at }, OR: [{ validTo: null }, { validTo: { gt: at } }] },
    select: { coachId: true, validFrom: true, validTo: true },
  });
  return activeAssignmentCoachIds(rows, at);
}

/** Услуги моих тренеров (тренер услуги, иначе тренер группы — как в подборе ответственного). */
export function myServiceWhere(
  coachIds: readonly string[],
  opts: { activeOnly?: boolean } = {},
): Prisma.ChildServiceWhereInput {
  const ids = [...coachIds];
  return {
    ...(opts.activeOnly ? { status: 'ACTIVE' as const } : {}),
    OR: [{ coachId: { in: ids } }, { coachId: null, group: { coachId: { in: ids } } }],
  };
}

/** Дети с действующей услугой моего тренера. */
export function myChildWhere(coachIds: readonly string[]): Prisma.ChildWhereInput {
  return { services: { some: myServiceWhere(coachIds, { activeOnly: true }) } };
}

/** Группы моих тренеров. */
export function myGroupWhere(coachIds: readonly string[]): Prisma.GroupWhereInput {
  return { coachId: { in: [...coachIds] } };
}
