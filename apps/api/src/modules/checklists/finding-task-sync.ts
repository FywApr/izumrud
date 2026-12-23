import type { TaskStatus } from '@izumrud/shared';
import { OPEN_TASK_STATUSES } from '@izumrud/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import type { AuditService } from '../audit/audit.service.js';

export const FINDING_TASK_SOURCE_PREFIX = 'checklist-finding:';
const SYNC_COMMENT = 'Статус синхронизирован с задачей на исправление';

/**
 * Синхронизация замечания аудита с задачей на исправление (ТЗ 2.5.12; Q-FR-30): общий механизм «Задачи», второй
 * системы задач нет. Задача выполнена → замечание «Исправлено»; задача снова в работе → «Исправлено» возвращается в
 * «Открыто» (принятое «Принято» не трогается). Вызывается в той же транзакции, что и переход задачи.
 */
export async function syncFindingWithTask(
  tx: Prisma.TransactionClient,
  audit: AuditService,
  task: { id: string; sourceKey: string | null },
  toStatus: TaskStatus,
  actorId: string | null,
): Promise<void> {
  if (!task.sourceKey?.startsWith(FINDING_TASK_SOURCE_PREFIX)) return;
  const finding = await tx.checklistFinding.findUnique({ where: { taskId: task.id } });
  if (!finding) return;
  let next: 'FIXED' | 'OPEN' | null = null;
  if (toStatus === 'DONE' && finding.status === 'OPEN') next = 'FIXED';
  else if (OPEN_TASK_STATUSES.includes(toStatus) && finding.status === 'FIXED') next = 'OPEN';
  if (!next) return;
  const updated = await tx.checklistFinding.updateMany({
    where: { id: finding.id, status: finding.status },
    data:
      next === 'FIXED'
        ? {
            status: 'FIXED',
            resolvedAt: new Date(),
            resolvedById: actorId,
            resolutionComment: SYNC_COMMENT,
          }
        : { status: 'OPEN', resolvedAt: null, resolvedById: null, resolutionComment: null },
  });
  if (updated.count === 0) return;
  await tx.checklistRunEvent.create({
    data: {
      runId: finding.runId,
      kind: 'FINDING_STATUS',
      actorUserId: actorId ?? finding.createdById,
      data: { findingId: finding.id, from: finding.status, to: next, taskId: task.id },
    },
  });
  await audit.record(
    {
      actorUserId: actorId,
      action: 'audits.finding_status',
      entityType: 'ChecklistFinding',
      entityId: finding.id,
      organizationId: finding.organizationId,
      branchId: finding.branchId,
      data: { from: finding.status, to: next, source: 'task', taskId: task.id },
    },
    tx,
  );
}
