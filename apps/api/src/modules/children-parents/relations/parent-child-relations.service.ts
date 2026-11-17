import { Injectable } from '@nestjs/common';
import { PERMISSIONS, type ChildParentLink } from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AuditService } from '../../audit/audit.service.js';
import { CHILD_LIST_SELECT } from '../children/children.repository.js';
import { toParentLink } from '../children/children.mapper.js';
import { ChildrenAccessPolicy, type ChildScopeInfo } from '../shared/access.policy.js';
import type { RelationAttributesDto, UpdateRelationDto } from './relation.dto.js';

type Tx = Prisma.TransactionClient;

interface LinkParams {
  child: ChildScopeInfo;
  parent: { id: string; organizationId: string };
  attributes: RelationAttributesDto;
  user: RequestUser;
  client: ClientInfo;
}

/**
 * Связи ребёнок ↔ родитель (ТЗ 2.1.6): многие-ко-многим, без дублей, родитель при удалении связи
 * не удаляется. Изменения фиксируются в аудите на стороне и ребёнка, и родителя.
 */
@Injectable()
export class ParentChildRelationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: ChildrenAccessPolicy,
    private readonly audit: AuditService,
  ) {}

  async listForChild(ctx: AccessContext, childId: string): Promise<ChildParentLink[]> {
    const child = await this.policy.assertChild(ctx, childId);
    const contactsVisible = this.policy.canAccessChild(
      ctx,
      PERMISSIONS.PARENTS_CONTACTS_READ,
      child,
    );
    const relations = await this.prisma.childParentRelation.findMany({
      where: { childId },
      select: CHILD_LIST_SELECT.parents.select,
      orderBy: CHILD_LIST_SELECT.parents.orderBy,
    });
    return relations.map((relation) => toParentLink(relation, contactsVisible));
  }

  /** Привязка в рамках внешней транзакции (используется и при создании ребёнка). */
  async linkInTx(tx: Tx, params: LinkParams): Promise<string> {
    const { child, parent, attributes, user, client } = params;
    if (child.organizationId !== parent.organizationId) {
      throw AppException.badRequest('Ребёнок и родитель относятся к разным организациям');
    }
    const existing = await tx.childParentRelation.findUnique({
      where: { childId_parentId: { childId: child.id, parentId: parent.id } },
      select: { id: true },
    });
    if (existing) throw AppException.conflict('Этот родитель уже связан с ребёнком');

    if (attributes.isPrimaryContact) {
      await tx.childParentRelation.updateMany({
        where: { childId: child.id, isPrimaryContact: true },
        data: { isPrimaryContact: false },
      });
    }
    const relation = await tx.childParentRelation.create({
      data: {
        childId: child.id,
        parentId: parent.id,
        organizationId: child.organizationId,
        relationshipType: attributes.relationshipType,
        isPrimaryContact: attributes.isPrimaryContact ?? false,
        isLegalRepresentative: attributes.isLegalRepresentative ?? false,
        createdById: user.id,
      },
    });
    const data = {
      relationId: relation.id,
      childId: child.id,
      parentId: parent.id,
      relationshipType: relation.relationshipType,
      isPrimaryContact: relation.isPrimaryContact,
      isLegalRepresentative: relation.isLegalRepresentative,
    };
    await this.recordBothSides(tx, 'linked', child, parent, user, client, data);
    return relation.id;
  }

  async link(
    ctx: AccessContext,
    user: RequestUser,
    childId: string,
    parentId: string,
    attributes: RelationAttributesDto,
    client: ClientInfo,
  ): Promise<ChildParentLink[]> {
    const child = await this.policy.assertChild(ctx, childId, PERMISSIONS.CHILDREN_UPDATE);
    const parent = await this.policy.assertParent(ctx, parentId);
    await this.prisma.$transaction((tx) =>
      this.linkInTx(tx, { child, parent, attributes, user, client }),
    );
    return this.listForChild(ctx, childId);
  }

  async update(
    ctx: AccessContext,
    user: RequestUser,
    childId: string,
    relationId: string,
    dto: UpdateRelationDto,
    client: ClientInfo,
  ): Promise<ChildParentLink[]> {
    const child = await this.policy.assertChild(ctx, childId, PERMISSIONS.CHILDREN_UPDATE);
    const current = await this.findRelation(childId, relationId);
    await this.prisma.$transaction(async (tx) => {
      if (dto.isPrimaryContact) {
        await tx.childParentRelation.updateMany({
          where: { childId, isPrimaryContact: true, NOT: { id: relationId } },
          data: { isPrimaryContact: false },
        });
      }
      const updated = await tx.childParentRelation.update({
        where: { id: relationId },
        data: {
          ...(dto.relationshipType ? { relationshipType: dto.relationshipType } : {}),
          ...(dto.isPrimaryContact !== undefined ? { isPrimaryContact: dto.isPrimaryContact } : {}),
          ...(dto.isLegalRepresentative !== undefined
            ? { isLegalRepresentative: dto.isLegalRepresentative }
            : {}),
        },
      });
      const pick = (r: typeof current) => ({
        relationshipType: r.relationshipType,
        isPrimaryContact: r.isPrimaryContact,
        isLegalRepresentative: r.isLegalRepresentative,
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'child.parent_relation_updated',
          entityType: 'Child',
          entityId: childId,
          organizationId: child.organizationId,
          branchId: child.branchIds[0] ?? null,
          before: { parentId: current.parentId, ...pick(current) },
          after: { parentId: current.parentId, ...pick(updated) },
          client,
        },
        tx,
      );
    });
    return this.listForChild(ctx, childId);
  }

  async remove(
    ctx: AccessContext,
    user: RequestUser,
    childId: string,
    relationId: string,
    client: ClientInfo,
  ): Promise<void> {
    const child = await this.policy.assertChild(ctx, childId, PERMISSIONS.CHILDREN_UPDATE);
    const relation = await this.findRelation(childId, relationId);
    const parent = await this.prisma.parent.findUniqueOrThrow({
      where: { id: relation.parentId },
      select: { id: true, organizationId: true },
    });
    await this.prisma.$transaction(async (tx) => {
      // Удаляется только связь; запись родителя сохраняется (ТЗ 2.1.6, бизнес-правило 8).
      await tx.childParentRelation.delete({ where: { id: relationId } });
      await this.recordBothSides(tx, 'unlinked', child, parent, user, client, {
        relationId,
        childId,
        parentId: relation.parentId,
        relationshipType: relation.relationshipType,
      });
    });
  }

  private async findRelation(childId: string, relationId: string) {
    const relation = await this.prisma.childParentRelation.findFirst({
      where: { id: relationId, childId },
    });
    if (!relation) throw AppException.notFound('Связь не найдена');
    return relation;
  }

  private async recordBothSides(
    tx: Tx,
    kind: 'linked' | 'unlinked',
    child: ChildScopeInfo,
    parent: { id: string; organizationId: string },
    user: RequestUser,
    client: ClientInfo,
    data: Record<string, unknown>,
  ) {
    await this.audit.record(
      {
        actorUserId: user.id,
        action: `child.parent_${kind}`,
        entityType: 'Child',
        entityId: child.id,
        organizationId: child.organizationId,
        branchId: child.branchIds[0] ?? null,
        data,
        client,
      },
      tx,
    );
    await this.audit.record(
      {
        actorUserId: user.id,
        action: `parent.child_${kind}`,
        entityType: 'Parent',
        entityId: parent.id,
        organizationId: parent.organizationId,
        data,
        client,
      },
      tx,
    );
  }
}
