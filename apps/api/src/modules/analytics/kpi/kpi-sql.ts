import { Prisma } from '../../../generated/prisma/client.js';
import { childStatusAt, serviceActiveOn, uuidList } from '../sql-fragments.js';

/**
 * SQL панели KPI. Правила «действующий ребёнок» — только через общие фрагменты `sql-fragments.ts`
 * (ADR-055): статус ACTIVE на конец суток `to` (зона филиала) и действующая основная услуга в этом филиале.
 */

/** `FROM … WHERE …` действующих детей организации на конец даты `to` (ребёнок × филиал). */
export function activeChildrenFrom(
  organizationId: string,
  branchIds: string[] | null,
  to: string,
): Prisma.Sql {
  const branch = branchIds
    ? Prisma.sql`AND cb.branch_id IN (${uuidList(branchIds)})`
    : Prisma.empty;
  return Prisma.sql`
    FROM children ch
    JOIN child_branches cb ON cb.child_id = ch.id
    JOIN branches b ON b.id = cb.branch_id AND b.organization_id = ch.organization_id
    WHERE ch.organization_id = ${organizationId}::uuid ${branch}
      AND ${childStatusAt('ch', Prisma.sql`(((${to}::date + 1))::timestamp AT TIME ZONE b.time_zone)`)} = 'ACTIVE'
      AND EXISTS (SELECT 1 FROM child_services cs
        WHERE cs.child_id = ch.id AND cs.branch_id = cb.branch_id
          AND ${serviceActiveOn('cs', Prisma.sql`${to}::date`)})`;
}

export interface RenewalRow {
  group_id: string;
  required: bigint;
  continued: bigint;
}
