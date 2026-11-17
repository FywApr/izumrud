import { Injectable } from '@nestjs/common';
import { PERMISSIONS, type ChildCommentView } from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AuditService } from '../../audit/audit.service.js';
import { ChildrenAccessPolicy } from '../shared/access.policy.js';

/**
 * Комментарии к карточке ребёнка (ТЗ 2.1.2). Создание — при праве на изменение ребёнка;
 * редактирование — только автором (при сохранении права). Текст в журнал аудита не дублируется.
 */
@Injectable()
export class ChildCommentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: ChildrenAccessPolicy,
    private readonly audit: AuditService,
  ) {}

  async list(ctx: AccessContext, user: RequestUser, childId: string): Promise<ChildCommentView[]> {
    const scope = await this.policy.assertChild(ctx, childId);
    const canWrite = this.policy.canAccessChild(ctx, PERMISSIONS.CHILDREN_UPDATE, scope);
    const rows = await this.prisma.childComment.findMany({
      where: { childId },
      orderBy: { createdAt: 'desc' },
      take: 200,
      select: {
        id: true,
        text: true,
        createdAt: true,
        updatedAt: true,
        editedAt: true,
        author: { select: { id: true, fullName: true } },
      },
    });
    return rows.map((row) => ({
      id: row.id,
      text: row.text,
      author: row.author,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      edited: row.editedAt !== null,
      canEdit: canWrite && row.author?.id === user.id,
    }));
  }

  async create(
    ctx: AccessContext,
    user: RequestUser,
    childId: string,
    text: string,
    client: ClientInfo,
  ) {
    const scope = await this.policy.assertChild(ctx, childId, PERMISSIONS.CHILDREN_UPDATE);
    await this.prisma.$transaction(async (tx) => {
      const comment = await tx.childComment.create({
        data: { childId, authorId: user.id, text: text.trim() },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'child.comment_added',
          entityType: 'Child',
          entityId: childId,
          organizationId: scope.organizationId,
          branchId: scope.branchIds[0] ?? null,
          data: { commentId: comment.id, length: comment.text.length },
          client,
        },
        tx,
      );
    });
    return this.list(ctx, user, childId);
  }

  async update(
    ctx: AccessContext,
    user: RequestUser,
    childId: string,
    commentId: string,
    text: string,
    client: ClientInfo,
  ) {
    const scope = await this.policy.assertChild(ctx, childId, PERMISSIONS.CHILDREN_UPDATE);
    const comment = await this.prisma.childComment.findFirst({ where: { id: commentId, childId } });
    if (!comment) throw AppException.notFound('Комментарий не найден');
    if (comment.authorId !== user.id)
      throw AppException.forbidden('Редактировать комментарий может только его автор');
    await this.prisma.$transaction(async (tx) => {
      await tx.childComment.update({
        where: { id: commentId },
        data: { text: text.trim(), editedAt: new Date() },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'child.comment_edited',
          entityType: 'Child',
          entityId: childId,
          organizationId: scope.organizationId,
          branchId: scope.branchIds[0] ?? null,
          data: { commentId },
          client,
        },
        tx,
      );
    });
    return this.list(ctx, user, childId);
  }
}
