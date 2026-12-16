import type { Prisma } from '../../generated/prisma/client.js';

type Tx = Prisma.TransactionClient;

const toDate = (s: string) => new Date(`${s}T00:00:00.000Z`);
const dateOnly = (d: Date) => d.toISOString().slice(0, 10);

/**
 * История тренеров группы (ТЗ 2.3.10, M6): запись в ТОЙ ЖЕ транзакции, что и изменение `groups.coach_id`.
 * Дата вступления в силу — «сегодня» (UTC), как и перенос будущих занятий на нового тренера.
 */
export async function recordGroupCoachCreated(
  tx: Tx,
  input: { organizationId: string; groupId: string; coachId: string; userId: string | null },
  today = dateOnly(new Date()),
): Promise<void> {
  await tx.groupCoachAssignment.create({
    data: {
      organizationId: input.organizationId,
      groupId: input.groupId,
      coachId: input.coachId,
      validFrom: toDate(today),
      source: 'CREATED',
      createdById: input.userId,
    },
  });
}

/**
 * Смена тренера группы: открытый интервал закрывается днём ранее, открывается новый.
 * Если открытый интервал начался сегодня — тренер в нём заменяется (интервал нулевой длины не создаётся).
 * Группа без истории (создана до M6, backfill не запускался) — открывается интервал с «сегодня».
 */
export async function recordGroupCoachChange(
  tx: Tx,
  input: { organizationId: string; groupId: string; coachId: string; userId: string | null },
  today = dateOnly(new Date()),
): Promise<void> {
  const open = await tx.groupCoachAssignment.findFirst({
    where: { groupId: input.groupId, validTo: null },
  });
  if (open) {
    if (open.coachId === input.coachId) return;
    if (dateOnly(open.validFrom) >= today) {
      await tx.groupCoachAssignment.update({
        where: { id: open.id },
        data: { coachId: input.coachId, source: 'CHANGED' },
      });
      return;
    }
    const prev = new Date(toDate(today).getTime() - 24 * 3600 * 1000);
    await tx.groupCoachAssignment.update({ where: { id: open.id }, data: { validTo: prev } });
  }
  await tx.groupCoachAssignment.create({
    data: {
      organizationId: input.organizationId,
      groupId: input.groupId,
      coachId: input.coachId,
      validFrom: toDate(today),
      source: 'CHANGED',
      createdById: input.userId,
    },
  });
}
