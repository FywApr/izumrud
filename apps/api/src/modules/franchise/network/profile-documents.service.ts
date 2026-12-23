import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  type FranchiseDocumentKind,
  type FranchiseProfileDocumentsView,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AuditService } from '../../audit/audit.service.js';
import { StorageService } from '../../storage/storage.service.js';
import type { AttachmentOwner } from './franchise-attachments.service.js';

const P = PERMISSIONS;

/**
 * Документы организации-франчайзи после подтверждения заявки (ТЗ 2.5.13): загрузка/просмотр организацией
 * (файлы — FranchiseAttachment PROFILE_DOCUMENT, приватное хранилище) и документы заявки только для чтения.
 * Чужая организация и несуществующая — одинаковый 404.
 */
@Injectable()
export class ProfileDocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
  ) {}

  /** Область организации обязательна всегда (в том числе для «Сети» — организация должна существовать). */
  async owner(
    ctx: AccessContext,
    organizationId: string,
    write: boolean,
  ): Promise<AttachmentOwner> {
    if (!ctx.canAccess(P.FRANCHISE_READ, { organizationId }))
      throw ctx.has(P.FRANCHISE_READ)
        ? AppException.notFound('Франчайзи не найден')
        : AppException.forbidden();
    if (write && !ctx.canAccess(P.FRANCHISE_PROFILE_MANAGE, { organizationId }))
      throw AppException.forbidden();
    const exists = await this.prisma.franchiseProfile.findUnique({
      where: { organizationId },
      select: { organizationId: true },
    });
    if (!exists) throw AppException.notFound('Франчайзи не найден');
    return { type: 'PROFILE_DOCUMENT', id: organizationId, organizationId };
  }

  async list(ctx: AccessContext, organizationId: string): Promise<FranchiseProfileDocumentsView> {
    const owner = await this.owner(ctx, organizationId, false);
    const [links, application] = await Promise.all([
      this.prisma.franchiseAttachment.findMany({
        where: { ownerType: owner.type, ownerId: owner.id, organizationId },
        include: { file: true },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.franchiseRegistrationDocument.findMany({
        where: { registration: { organizationId } },
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    return {
      organizationId,
      documents: links.map((l) => ({
        id: l.fileId,
        originalName: l.file.originalName,
        contentType: l.file.contentType,
        sizeBytes: l.file.sizeBytes,
        createdAt: l.createdAt.toISOString(),
      })),
      applicationDocuments: application.map((d) => ({
        id: d.id,
        kind: d.kind as FranchiseDocumentKind,
        originalName: d.originalName,
        contentType: d.contentType,
        sizeBytes: d.sizeBytes,
        createdAt: d.createdAt.toISOString(),
      })),
    };
  }

  /** Документ заявки — только чтение, в области организации (а не реестра заявок «Сети»). */
  async downloadApplicationDocument(
    ctx: AccessContext,
    user: RequestUser,
    organizationId: string,
    documentId: string,
    client: ClientInfo,
  ) {
    await this.owner(ctx, organizationId, false);
    const doc = await this.prisma.franchiseRegistrationDocument.findFirst({
      where: { id: documentId, registration: { organizationId } },
    });
    if (!doc) throw AppException.notFound('Документ не найден');
    await this.audit.record({
      actorUserId: user.id,
      action: 'franchise.registration.document_downloaded',
      entityType: 'FranchiseRegistration',
      entityId: doc.registrationId,
      organizationId,
      data: { documentId },
      client,
    });
    const { stream } = await this.storage.getObjectStream(doc.storageKey);
    return { stream, contentType: doc.contentType, fileName: doc.originalName };
  }
}
