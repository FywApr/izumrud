import { Injectable } from '@nestjs/common';
import {
  CONSENT_TYPES,
  PERMISSIONS,
  type ConsentState,
  type ParentConsents,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AuditService } from '../../audit/audit.service.js';
import { ChildrenAccessPolicy } from '../shared/access.policy.js';
import type { RecordConsentDto } from './dto/consent.dto.js';

/**
 * Согласия родителя (ТЗ 2.1.6). Каждое предоставление/отзыв — отдельное неизменяемое событие с датой,
 * версией текста, источником и автором записи. Текущее состояние = последнее событие по типу.
 * Отсутствие событий (null) ≠ отзыв.
 */
@Injectable()
export class ParentConsentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: ChildrenAccessPolicy,
    private readonly audit: AuditService,
  ) {}

  async get(ctx: AccessContext, parentId: string): Promise<ParentConsents> {
    await this.policy.assertParent(ctx, parentId);
    const rows = await this.prisma.parentConsent.findMany({
      where: { parentId },
      orderBy: [{ effectiveAt: 'desc' }, { createdAt: 'desc' }],
      select: {
        id: true,
        consentType: true,
        action: true,
        effectiveAt: true,
        textVersion: true,
        source: true,
        note: true,
        createdAt: true,
        recordedBy: { select: { id: true, fullName: true } },
      },
    });
    const states: ConsentState[] = CONSENT_TYPES.map((consentType) => {
      const latest = rows.find((row) => row.consentType === consentType);
      return {
        consentType,
        current: latest?.action ?? null,
        effectiveAt: latest?.effectiveAt.toISOString() ?? null,
      };
    });
    return {
      states,
      history: rows.map((row) => ({
        ...row,
        effectiveAt: row.effectiveAt.toISOString(),
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }

  async record(
    ctx: AccessContext,
    user: RequestUser,
    parentId: string,
    dto: RecordConsentDto,
    client: ClientInfo,
  ): Promise<ParentConsents> {
    const scope = await this.policy.assertParent(ctx, parentId, PERMISSIONS.PARENTS_UPDATE);
    const effectiveAt = dto.effectiveAt ? new Date(dto.effectiveAt) : new Date();
    if (effectiveAt.getTime() > Date.now() + 5 * 60_000) {
      throw AppException.validation([
        { field: 'effectiveAt', messages: ['Дата согласия не может быть в будущем'] },
      ]);
    }
    await this.prisma.$transaction(async (tx) => {
      const consent = await tx.parentConsent.create({
        data: {
          parentId,
          consentType: dto.consentType,
          action: dto.action,
          effectiveAt,
          textVersion: dto.textVersion.trim(),
          source: dto.source,
          note: dto.note?.trim() || null,
          recordedById: user.id,
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: dto.action === 'GRANTED' ? 'parent.consent_granted' : 'parent.consent_revoked',
          entityType: 'Parent',
          entityId: parentId,
          organizationId: scope.organizationId,
          branchId: scope.homeBranchId,
          data: {
            consentId: consent.id,
            consentType: dto.consentType,
            textVersion: consent.textVersion,
            source: dto.source,
            effectiveAt: effectiveAt.toISOString(),
          },
          client,
        },
        tx,
      );
    });
    return this.get(ctx, parentId);
  }
}
