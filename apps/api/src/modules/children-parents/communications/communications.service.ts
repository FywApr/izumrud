import { Injectable } from '@nestjs/common';
import { PERMISSIONS, type CommunicationAudiencePreview } from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AuditService } from '../../audit/audit.service.js';
import { ChildrenAccessPolicy } from '../shared/access.policy.js';
import { fullName } from '../shared/normalize.js';
import type { AudiencePreviewDto } from './dto/audience.dto.js';

const MAX_CANDIDATES = 5_000;
const SAMPLE_SIZE = 50;

/**
 * Подготовка массовых коммуникаций (ТЗ 2.1.6): формирование выборки получателей с проверкой
 * согласия на рассылки и наличия контакта. Сообщения НЕ отправляются — провайдер и сценарии
 * рассылок не согласованы (см. docs/open-questions.md, Q-B9).
 */
@Injectable()
export class CommunicationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: ChildrenAccessPolicy,
    private readonly audit: AuditService,
  ) {}

  async previewAudience(
    ctx: AccessContext,
    user: RequestUser,
    dto: AudiencePreviewDto,
    client: ClientInfo,
  ): Promise<CommunicationAudiencePreview> {
    const parentScope = this.policy.parentScopeWhere(ctx, PERMISSIONS.COMMUNICATIONS_MANAGE);
    const readScope = this.policy.parentScopeWhere(ctx, PERMISSIONS.PARENTS_READ);
    if (!parentScope || !readScope) throw AppException.forbidden();

    const childFilter: Prisma.ChildWhereInput = {
      ...(dto.childStatuses?.length
        ? { status: { in: dto.childStatuses } }
        : { status: { not: 'ARCHIVED' } }),
      ...(dto.branchIds?.length ? { branches: { some: { branchId: { in: dto.branchIds } } } } : {}),
    };
    const where: Prisma.ParentWhereInput = {
      AND: [
        parentScope,
        readScope,
        { archivedAt: null },
        { children: { some: { child: childFilter } } },
      ],
    };

    const total = await this.prisma.parent.count({ where });
    if (total > MAX_CANDIDATES) {
      throw AppException.badRequest(
        `Выборка слишком велика (${total}). Уточните фильтры (максимум ${MAX_CANDIDATES}).`,
      );
    }
    const rows = await this.prisma.parent.findMany({
      where,
      orderBy: { searchName: 'asc' },
      select: {
        id: true,
        lastName: true,
        firstName: true,
        middleName: true,
        phone: true,
        whatsappPhone: true,
        email: true,
        _count: { select: { children: true } },
        consents: {
          where: { consentType: 'COMMUNICATIONS' },
          orderBy: [{ effectiveAt: 'desc' }, { createdAt: 'desc' }],
          take: 1,
          select: { action: true },
        },
      },
    });

    let excludedNoConsent = 0;
    let excludedNoContact = 0;
    const eligible = rows.filter((row) => {
      if (row.consents[0]?.action !== 'GRANTED') {
        excludedNoConsent += 1;
        return false;
      }
      if (!row.phone && !row.whatsappPhone && !row.email) {
        excludedNoContact += 1;
        return false;
      }
      return true;
    });

    await this.audit.record({
      actorUserId: user.id,
      action: 'communications.audience_previewed',
      entityType: 'CommunicationAudience',
      data: { filters: dto, total, eligible: eligible.length },
      client,
    });

    return {
      totalParents: total,
      eligible: eligible.length,
      excludedNoConsent,
      excludedNoContact,
      recipients: eligible.slice(0, SAMPLE_SIZE).map((row) => ({
        parentId: row.id,
        fullName: fullName(row),
        childrenCount: row._count.children,
      })),
    };
  }
}
