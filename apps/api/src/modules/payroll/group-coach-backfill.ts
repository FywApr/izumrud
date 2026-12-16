import type { PrismaService } from '../../database/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { reconstructCoachHistory, type BackfillInterval } from './domain/coach-history-backfill.js';

export interface BackfillGroupReport {
  groupId: string;
  organizationId: string;
  branchId: string;
  action: 'CREATE' | 'SKIP_HAS_HISTORY';
  intervals: BackfillInterval[];
  outboxEvents: number;
  auditCoachChanges: number;
  /** Занятия группы, чей тренер не совпал с историей и не объясняется заменой (подсказка для проверки). */
  lessonMismatches: number;
  uncertain: boolean;
}

export interface BackfillReport {
  apply: boolean;
  groups: number;
  created: number;
  skipped: number;
  uncertainGroups: BackfillGroupReport[];
  items: BackfillGroupReport[];
}

const toDate = (s: string) => new Date(`${s}T00:00:00.000Z`);

/**
 * Идемпотентный backfill `group_coach_assignments`: группы, у которых история уже есть, пропускаются.
 * dry-run (apply = false) ничего не пишет. Запись — по транзакции на группу + запись аудита.
 */
export async function backfillGroupCoachHistory(
  db: PrismaService,
  audit: AuditService,
  options: { apply: boolean; organizationId?: string },
): Promise<BackfillReport> {
  const groups = await db.group.findMany({
    where: options.organizationId ? { organizationId: options.organizationId } : {},
    select: {
      id: true,
      organizationId: true,
      branchId: true,
      coachId: true,
      createdAt: true,
      _count: { select: { coachHistory: true } },
    },
    orderBy: { createdAt: 'asc' },
  });
  const items: BackfillGroupReport[] = [];
  for (const g of groups) {
    if (g._count.coachHistory > 0) {
      items.push({
        groupId: g.id,
        organizationId: g.organizationId,
        branchId: g.branchId,
        action: 'SKIP_HAS_HISTORY',
        intervals: [],
        outboxEvents: 0,
        auditCoachChanges: 0,
        lessonMismatches: 0,
        uncertain: false,
      });
      continue;
    }
    const outbox = await db.scheduleOutboxEvent.findMany({
      where: { kind: 'COACH_CHANGED', payload: { path: ['groupId'], equals: g.id } },
      select: { createdAt: true, payload: true },
    });
    const events = outbox.map((o) => {
      const p = o.payload as { from?: string | null; to?: string | null };
      return { at: o.createdAt, from: p.from ?? null, to: p.to ?? null };
    });
    const auditRows = await db.$queryRaw<{ n: bigint }[]>`
      SELECT count(*)::bigint AS n FROM audit_logs
      WHERE action = 'group.updated' AND entity_id = ${g.id}
        AND diff ? 'coachId' AND jsonb_typeof(diff->'coachId') <> 'null'`;
    const auditCoachChanges = Number(auditRows[0]?.n ?? 0);
    const intervals = reconstructCoachHistory({
      currentCoachId: g.coachId,
      createdAt: g.createdAt,
      events,
      auditCoachChanges,
    });
    const lessons = await db.lesson.findMany({
      where: { groupId: g.id, substitutions: { none: {} } },
      select: { date: true, coachId: true },
    });
    const lessonMismatches = lessons.filter((l) => {
      const d = l.date.toISOString().slice(0, 10);
      const iv = intervals.find((i) => i.from <= d && (i.to === null || i.to >= d));
      return iv ? iv.coachId !== l.coachId : false;
    }).length;
    const uncertain = intervals.some((i) => i.uncertain) || lessonMismatches > 0;
    items.push({
      groupId: g.id,
      organizationId: g.organizationId,
      branchId: g.branchId,
      action: 'CREATE',
      intervals,
      outboxEvents: events.length,
      auditCoachChanges,
      lessonMismatches,
      uncertain,
    });
    if (!options.apply) continue;
    await db.$transaction(async (tx) => {
      // Повторная проверка внутри транзакции: параллельный запуск/смена тренера не дублируют историю.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`group-coach:${g.id}`}))`;
      if ((await tx.groupCoachAssignment.count({ where: { groupId: g.id } })) > 0) return;
      for (const i of intervals) {
        await tx.groupCoachAssignment.create({
          data: {
            organizationId: g.organizationId,
            groupId: g.id,
            coachId: i.coachId,
            validFrom: toDate(i.from),
            validTo: i.to ? toDate(i.to) : null,
            source: i.source,
            uncertain: i.uncertain || lessonMismatches > 0,
            note:
              i.note ??
              (lessonMismatches > 0 ? `Занятий с иным тренером: ${lessonMismatches}` : null),
          },
        });
      }
      await audit.record(
        {
          actorUserId: null,
          action: 'payroll.group_coach_history_backfilled',
          entityType: 'Group',
          entityId: g.id,
          organizationId: g.organizationId,
          branchId: g.branchId,
          data: { intervals: intervals.length, uncertain, lessonMismatches },
        },
        tx,
      );
    });
  }
  const created = items.filter((i) => i.action === 'CREATE').length;
  return {
    apply: options.apply,
    groups: groups.length,
    created,
    skipped: items.length - created,
    uncertainGroups: items.filter((i) => i.uncertain),
    items,
  };
}
