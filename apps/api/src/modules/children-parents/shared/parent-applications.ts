import type { ParentApplicationStatus } from '@izumrud/shared';
import type { PrismaService } from '../../../database/prisma.service.js';

/**
 * Контракт будущей заявки родителя на мероприятие (ТЗ 2.1.6, «Мои заявки»). Мероприятия и
 * родительский портал — следующие этапы; здесь — правила, которые портал обязан соблюдать.
 */
export const PARENT_APPLICATION_TRANSITIONS: Record<
  ParentApplicationStatus,
  readonly ParentApplicationStatus[]
> = {
  DRAFT: ['PENDING_CONFIRMATION', 'CANCELLED'],
  PENDING_CONFIRMATION: ['WAITLISTED', 'CONFIRMED', 'CANCELLATION_REQUESTED', 'CANCELLED'],
  WAITLISTED: ['CONFIRMED', 'CANCELLATION_REQUESTED', 'CANCELLED'],
  CONFIRMED: ['CANCELLATION_REQUESTED'],
  CANCELLATION_REQUESTED: ['CANCELLED', 'CONFIRMED'],
  CANCELLED: [],
};

/** Дети заявки: только те, с кем у родителя есть действующая связь; без повторов. */
export function invalidApplicationChildren(
  linkedChildIds: readonly string[],
  requested: readonly string[],
): string[] {
  if (requested.length === 0) return ['(пусто)'];
  const linked = new Set(linkedChildIds);
  return [...new Set(requested)].filter((id) => !linked.has(id));
}

export async function assertParentCanApply(
  prisma: PrismaService,
  parentId: string,
  childIds: readonly string[],
) {
  const links = await prisma.childParentRelation.findMany({
    where: { parentId, child: { status: { not: 'ARCHIVED' } } },
    select: { childId: true },
  });
  const invalid = invalidApplicationChildren(
    links.map((l) => l.childId),
    childIds,
  );
  if (invalid.length) throw new Error('Родитель может подать заявку только на своих детей');
}
