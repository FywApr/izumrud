import { Injectable } from '@nestjs/common';
import { PERMISSIONS, type AuditLogView, type Paginated } from '@izumrud/shared';
import type { ClientInfo } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { buildAuditDiff, sanitizeForAudit } from './audit-sanitizer.js';
import type { AuditLogQueryDto } from './dto/audit-log-query.dto.js';

export interface AuditEntry {
  actorUserId: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  organizationId?: string | null;
  branchId?: string | null;
  /** Снимки сущности: в журнал пишется только diff изменённых полей. */
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  /** Произвольные данные события (будут очищены). Используется, если нет before/after. */
  data?: Record<string, unknown>;
  client?: Partial<ClientInfo>;
}

type Db = Prisma.TransactionClient | PrismaService;

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Записать событие аудита. Для атомарности с бизнес-изменением передавайте `tx`
   * из той же транзакции Prisma.
   */
  async record(entry: AuditEntry, tx?: Db): Promise<void> {
    const db = tx ?? this.prisma;
    const diff =
      entry.before !== undefined || entry.after !== undefined
        ? buildAuditDiff(entry.before, entry.after)
        : entry.data
          ? sanitizeForAudit(entry.data)
          : null;

    await db.auditLog.create({
      data: {
        actorUserId: entry.actorUserId,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId ?? null,
        organizationId: entry.organizationId ?? null,
        branchId: entry.branchId ?? null,
        diff: diff === null ? Prisma.DbNull : (diff as Prisma.InputJsonValue),
        ipAddress: entry.client?.ipAddress ?? null,
        userAgent: entry.client?.userAgent ?? null,
        requestId: entry.client?.requestId ?? null,
      },
    });
  }

  /** Журнал в пределах области пользователя по разрешению audit.read. */
  async list(context: AccessContext, query: AuditLogQueryDto): Promise<Paginated<AuditLogView>> {
    const scope = context.scopeFilter(PERMISSIONS.AUDIT_READ);
    const page = query.page;
    const pageSize = query.pageSize;

    if (scope.kind === 'none') {
      return { items: [], meta: { page, pageSize, total: 0, totalPages: 0 } };
    }

    const where: Prisma.AuditLogWhereInput = {
      ...(query.action ? { action: query.action } : {}),
      ...(query.entityType ? { entityType: query.entityType } : {}),
      ...(query.entityId ? { entityId: query.entityId } : {}),
      ...(query.actorUserId ? { actorUserId: query.actorUserId } : {}),
      ...(query.organizationId ? { organizationId: query.organizationId } : {}),
      ...(query.branchId ? { branchId: query.branchId } : {}),
      ...(query.from || query.to
        ? {
            createdAt: {
              ...(query.from ? { gte: new Date(query.from) } : {}),
              ...(query.to ? { lt: new Date(query.to) } : {}),
            },
          }
        : {}),
    };

    if (scope.kind === 'scoped') {
      // Ресурсы уровня сети (без организации) в ограниченную область не попадают.
      where.AND = [
        {
          OR: [
            ...(scope.organizationIds.length
              ? [{ organizationId: { in: scope.organizationIds } }]
              : []),
            ...(scope.branchIds.length ? [{ branchId: { in: scope.branchIds } }] : []),
          ],
        },
      ];
    }

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { actor: { select: { id: true, fullName: true } } },
      }),
    ]);

    return {
      items: rows.map((row) => ({
        id: row.id,
        action: row.action,
        entityType: row.entityType,
        entityId: row.entityId,
        actor: row.actor,
        organizationId: row.organizationId,
        branchId: row.branchId,
        diff: row.diff,
        requestId: row.requestId,
        createdAt: row.createdAt.toISOString(),
      })),
      meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    };
  }
}
