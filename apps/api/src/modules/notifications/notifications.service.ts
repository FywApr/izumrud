import { Injectable } from '@nestjs/common';
import type { NotificationView, ParentNotificationEventView } from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';

type Db = Prisma.TransactionClient | PrismaService;

export interface NotifyInput {
  organizationId?: string | null;
  kind: string;
  title: string;
  body: string;
  entityType?: string;
  entityId?: string;
  childId?: string | null;
  link?: string | null;
  /** Базовый ключ события; к нему добавляется получатель (одно уведомление на получателя). */
  dedupeKey: string;
}

/**
 * Уведомления. Внутренние (IN_APP) доставляются сразу; для родителя внешний канал (портал,
 * WhatsApp/SMS через CRM, ТЗ 2.4.5) ещё не подключён — событие сохраняется со статусом
 * PENDING_CHANNEL и показывается в системе, отправка не имитируется.
 * Идемпотентность: уникальный ключ `dedupe_key` + `skipDuplicates` — повторный запуск фоновой
 * проверки не создаёт дублей.
 */
@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Возвращает число реально созданных уведомлений (без дублей). */
  async notifyUsers(userIds: readonly string[], input: NotifyInput, db: Db = this.prisma) {
    const unique = [...new Set(userIds)];
    if (unique.length === 0) return 0;
    const result = await db.notification.createMany({
      data: unique.map((userId) => ({
        organizationId: input.organizationId ?? null,
        channel: 'IN_APP' as const,
        delivery: 'DELIVERED' as const,
        recipientUserId: userId,
        kind: input.kind,
        title: input.title,
        body: input.body,
        entityType: input.entityType ?? null,
        entityId: input.entityId ?? null,
        childId: input.childId ?? null,
        link: input.link ?? null,
        dedupeKey: `${input.dedupeKey}:u:${userId}`,
      })),
      skipDuplicates: true,
    });
    return result.count;
  }

  async notifyParents(parentIds: readonly string[], input: NotifyInput, db: Db = this.prisma) {
    const unique = [...new Set(parentIds)];
    if (unique.length === 0) return 0;
    const result = await db.notification.createMany({
      data: unique.map((parentId) => ({
        organizationId: input.organizationId ?? null,
        channel: 'PARENT_EXTERNAL' as const,
        // Канал родителю не подключён: событие сохранено для будущей интеграции.
        delivery: 'PENDING_CHANNEL' as const,
        recipientParentId: parentId,
        kind: input.kind,
        title: input.title,
        body: input.body,
        entityType: input.entityType ?? null,
        entityId: input.entityId ?? null,
        childId: input.childId ?? null,
        link: null,
        dedupeKey: `${input.dedupeKey}:p:${parentId}`,
      })),
      skipDuplicates: true,
    });
    return result.count;
  }

  async listMine(userId: string, unreadOnly: boolean): Promise<NotificationView[]> {
    const rows = await this.prisma.notification.findMany({
      where: { recipientUserId: userId, ...(unreadOnly ? { readAt: null } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return rows.map((n) => ({
      id: n.id,
      kind: n.kind,
      title: n.title,
      body: n.body,
      link: n.link,
      childId: n.childId,
      readAt: n.readAt?.toISOString() ?? null,
      createdAt: n.createdAt.toISOString(),
    }));
  }

  async unreadCount(userId: string) {
    return this.prisma.notification.count({ where: { recipientUserId: userId, readAt: null } });
  }

  async markRead(userId: string, id: string) {
    const updated = await this.prisma.notification.updateMany({
      where: { id, recipientUserId: userId, readAt: null },
      data: { readAt: new Date() },
    });
    if (updated.count === 0) {
      const exists = await this.prisma.notification.count({
        where: { id, recipientUserId: userId },
      });
      if (!exists) throw AppException.notFound('Уведомление не найдено');
    }
  }

  async markAllRead(userId: string) {
    await this.prisma.notification.updateMany({
      where: { recipientUserId: userId, readAt: null },
      data: { readAt: new Date() },
    });
  }

  /** События уведомлений родителей по ребёнку (для отображения в карточке). */
  async parentEventsForChild(childId: string): Promise<ParentNotificationEventView[]> {
    const rows = await this.prisma.notification.findMany({
      where: { childId, channel: 'PARENT_EXTERNAL' },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    const parentIds = [
      ...new Set(rows.map((r) => r.recipientParentId).filter(Boolean)),
    ] as string[];
    const parents = await this.prisma.parent.findMany({
      where: { id: { in: parentIds } },
      select: { id: true, lastName: true, firstName: true, middleName: true },
    });
    const names = new Map(
      parents.map((p) => [p.id, [p.lastName, p.firstName, p.middleName].filter(Boolean).join(' ')]),
    );
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      title: r.title,
      parent: r.recipientParentId
        ? { id: r.recipientParentId, fullName: names.get(r.recipientParentId) ?? '—' }
        : null,
      delivery: r.delivery,
      createdAt: r.createdAt.toISOString(),
    }));
  }
}
