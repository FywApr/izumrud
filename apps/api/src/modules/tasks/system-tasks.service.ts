import { Injectable } from '@nestjs/common';
import { OPEN_TASK_STATUSES } from '@izumrud/shared';
import { PrismaService } from '../../database/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';

type Db = Prisma.TransactionClient | PrismaService;

export interface SystemTaskInput {
  /** Ключ источника: одна задача на событие (повторные фоновые запуски не создают дублей). */
  sourceKey: string;
  organizationId: string;
  branchId: string;
  kind: 'ATTENDANCE_MISSING' | 'TRIAL_FEEDBACK';
  title: string;
  basis: string;
  description?: string;
  assigneeId: string | null;
  dueAt: Date | null;
  childId?: string | null;
  lessonId?: string | null;
}

/**
 * Системные задачи общего механизма «Задачи» (ТЗ 2.1.21, 2.1.26, 2.1.29): та же таблица,
 * история и реестр. Создаются фоновыми проверками и закрываются автоматически, когда данные
 * заполнены. Второго механизма задач нет.
 */
@Injectable()
export class SystemTasksService {
  constructor(private readonly prisma: PrismaService) {}

  async ensure(
    input: SystemTaskInput,
    db: Db = this.prisma,
  ): Promise<{ id: string; created: boolean }> {
    const existing = await db.task.findUnique({
      where: { sourceKey: input.sourceKey },
      select: { id: true },
    });
    if (existing) return { id: existing.id, created: false };
    const now = new Date();
    const created = await db.task.createManyAndReturn({
      data: [
        {
          organizationId: input.organizationId,
          branchId: input.branchId,
          kind: input.kind,
          title: input.title.slice(0, 255),
          basis: input.basis,
          description: input.description ?? null,
          assigneeId: input.assigneeId,
          status: 'SUBMITTED',
          submittedAt: now,
          dueAt: input.dueAt,
          childId: input.childId ?? null,
          lessonId: input.lessonId ?? null,
          sourceKey: input.sourceKey,
        },
      ],
      skipDuplicates: true,
      select: { id: true },
    });
    if (created.length === 0) {
      // Параллельный запуск создал задачу раньше — возвращаем её.
      const row = await db.task.findUniqueOrThrow({
        where: { sourceKey: input.sourceKey },
        select: { id: true },
      });
      return { id: row.id, created: false };
    }
    const id = created[0]!.id;
    await db.taskEvent.create({
      data: {
        taskId: id,
        action: 'system_created',
        toStatus: 'SUBMITTED',
        comment: input.basis,
      },
    });
    return { id, created: true };
  }

  /** Автозакрытие: только открытая задача; повторный вызов ничего не меняет. */
  async close(sourceKey: string, comment: string, actorId: string | null, db: Db = this.prisma) {
    const task = await db.task.findUnique({
      where: { sourceKey },
      select: { id: true, status: true },
    });
    if (!task || !OPEN_TASK_STATUSES.includes(task.status)) return false;
    const updated = await db.task.updateMany({
      where: { id: task.id, status: task.status },
      data: { status: 'DONE', closedAt: new Date() },
    });
    if (updated.count === 0) return false;
    await db.taskEvent.create({
      data: {
        taskId: task.id,
        action: 'auto_closed',
        fromStatus: task.status,
        toStatus: 'DONE',
        comment,
        actorId,
      },
    });
    return true;
  }

  async isOpen(sourceKey: string, db: Db = this.prisma) {
    const task = await db.task.findUnique({ where: { sourceKey }, select: { status: true } });
    return task ? OPEN_TASK_STATUSES.includes(task.status) : false;
  }
}
