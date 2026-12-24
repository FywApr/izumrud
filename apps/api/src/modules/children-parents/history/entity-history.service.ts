import { Injectable } from '@nestjs/common';
import { PERMISSIONS, type HistoryEntry, type Paginated } from '@izumrud/shared';
import { PrismaService } from '../../../database/prisma.service.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { ChildrenAccessPolicy } from '../shared/access.policy.js';
import { historyTitle, humanizeAuditChanges } from './history-labels.js';

/**
 * История изменений строится только из фактических событий журнала аудита (ТЗ 2.1.5).
 * Доступ: children.history.read в области ребёнка/родителя.
 */
@Injectable()
export class EntityHistoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: ChildrenAccessPolicy,
  ) {}

  async forChild(
    ctx: AccessContext,
    childId: string,
    page: number,
    pageSize: number,
  ): Promise<Paginated<HistoryEntry>> {
    await this.policy.assertChild(ctx, childId, PERMISSIONS.CHILDREN_HISTORY_READ);
    return this.query('Child', childId, page, pageSize);
  }

  async forParent(
    ctx: AccessContext,
    parentId: string,
    page: number,
    pageSize: number,
  ): Promise<Paginated<HistoryEntry>> {
    await this.policy.assertParent(ctx, parentId, PERMISSIONS.CHILDREN_HISTORY_READ);
    return this.query('Parent', parentId, page, pageSize);
  }

  private async query(
    entityType: string,
    entityId: string,
    page: number,
    pageSize: number,
  ): Promise<Paginated<HistoryEntry>> {
    const where = { entityType, entityId };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          action: true,
          diff: true,
          createdAt: true,
          actor: { select: { id: true, fullName: true } },
        },
      }),
    ]);
    return {
      items: rows.map((row) => ({
        id: row.id,
        action: row.action,
        title: historyTitle(row.action),
        actor: row.actor,
        changes: row.diff,
        fields: humanizeAuditChanges(row.diff),
        createdAt: row.createdAt.toISOString(),
      })),
      meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    };
  }
}
