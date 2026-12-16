import type { PermissionCode } from '@izumrud/shared';
import type { PrismaService } from '../../database/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';

type Db = Prisma.TransactionClient | PrismaService;

/** Активные сотрудники с разрешением в области, покрывающей филиал. */
export async function usersWithPermission(
  db: Db,
  permission: PermissionCode,
  branch: { id: string; organizationId: string },
): Promise<string[]> {
  const now = new Date();
  const rows = await db.user.findMany({
    where: {
      status: 'ACTIVE',
      assignments: {
        some: {
          validFrom: { lte: now },
          OR: [{ validTo: null }, { validTo: { gt: now } }],
          role: { permissions: { some: { permission: { code: permission } } } },
          AND: [
            {
              OR: [
                { scopeType: 'NETWORK' },
                { scopeType: 'ORGANIZATION', organizationId: branch.organizationId },
                { scopeType: 'BRANCH', branchId: branch.id },
              ],
            },
          ],
        },
      },
    },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

export type OutboxKind =
  | 'ATTENDANCE_MARKED'
  | 'ATTENDANCE_CORRECTED'
  | 'LESSON_CANCELLED'
  | 'LESSON_HOLIDAY'
  | 'LESSON_RESCHEDULED'
  | 'REPLACEMENT_SCHEDULED'
  | 'COACH_CHANGED'
  | 'COACH_SUBSTITUTED'
  | 'COACH_SUBSTITUTION_CONFIRMED'
  | 'COACH_SUBSTITUTION_CANCELLED'
  | 'ONE_OFF_CREATED'
  | 'TRIAL_BOOKED'
  | 'TRIAL_CANCELLED'
  | 'TRIAL_FEEDBACK_SAVED';

/**
 * Исходящее событие для будущих модулей «Финансы», «Зарплата» и интеграции с CRM (ТЗ 2.1.23,
 * 2.1.24, 2.4.4). Контракт: `recalculation: false` — событие не запускает перерасчёт и не создаёт
 * начислений; праздник и отмена по вине школы не уменьшают месячное начисление.
 */
export async function recordOutbox(
  db: Db,
  event: {
    organizationId: string;
    branchId: string;
    kind: OutboxKind;
    lessonId?: string | null;
    childId?: string | null;
    payload: Record<string, unknown>;
    dedupeKey: string;
  },
) {
  await db.scheduleOutboxEvent.createMany({
    data: [
      {
        organizationId: event.organizationId,
        branchId: event.branchId,
        kind: event.kind,
        lessonId: event.lessonId ?? null,
        childId: event.childId ?? null,
        payload: { ...event.payload, recalculation: false } as Prisma.InputJsonValue,
        dedupeKey: event.dedupeKey.slice(0, 160),
      },
    ],
    skipDuplicates: true,
  });
}

/** Родители детей (для событий уведомления — канал родителю пока не подключён). */
export async function parentIdsOf(db: Db, childIds: readonly string[]): Promise<string[]> {
  if (childIds.length === 0) return [];
  const rows = await db.childParentRelation.findMany({
    where: { childId: { in: [...childIds] } },
    select: { parentId: true },
  });
  return [...new Set(rows.map((r) => r.parentId))];
}
