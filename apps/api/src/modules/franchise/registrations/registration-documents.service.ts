import { createHash, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  type FranchiseDocumentKind,
  type FranchiseRegistrationDocumentView,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AuditService } from '../../audit/audit.service.js';
import {
  assertUpload,
  sanitizeFileName,
  type UploadedFileLike,
} from '../../children-parents/shared/file-validation.js';
import { ImageProcessingService } from '../../storage/image-processing.service.js';
import { StorageService } from '../../storage/storage.service.js';
import { assertNetworkScope } from '../franchise-scope.js';

const P = PERMISSIONS;
const MAX_DOCUMENTS = 30;

type DocRow = {
  id: string;
  kind: string;
  originalName: string;
  contentType: string;
  sizeBytes: number;
  createdAt: Date;
};

function view(r: DocRow): FranchiseRegistrationDocumentView {
  return {
    id: r.id,
    kind: r.kind as FranchiseDocumentKind,
    originalName: r.originalName,
    contentType: r.contentType,
    sizeBytes: r.sizeBytes,
    createdAt: r.createdAt.toISOString(),
  };
}

/**
 * Документы заявки для проверки. Тот же защищённый контур, что и прочие файлы (сигнатура, размер, приватный
 * bucket), но ключ вне `org/…` и запись вне реестра `files` — организации ещё нет. Отдача только через API
 * с проверкой права области «Сеть»; публичных ссылок нет.
 */
@Injectable()
export class RegistrationDocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
    private readonly images: ImageProcessingService,
  ) {}

  private async registration(id: string) {
    const r = await this.prisma.franchiseRegistration.findUnique({
      where: { id },
      select: { id: true, status: true },
    });
    if (!r) throw AppException.notFound('Заявка не найдена');
    return r;
  }

  async list(ctx: AccessContext, registrationId: string) {
    assertNetworkScope(ctx, P.FRANCHISE_REGISTRATIONS_READ);
    await this.registration(registrationId);
    const rows = await this.prisma.franchiseRegistrationDocument.findMany({
      where: { registrationId },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map(view);
  }

  async upload(
    ctx: AccessContext,
    user: RequestUser,
    registrationId: string,
    kind: FranchiseDocumentKind,
    file: UploadedFileLike | undefined,
    client: ClientInfo,
  ) {
    assertNetworkScope(ctx, P.FRANCHISE_REGISTRATIONS_MANAGE);
    const reg = await this.registration(registrationId);
    if (!['DRAFT', 'SUBMITTED', 'IN_REVIEW'].includes(reg.status))
      throw AppException.conflict('Документы закрытой заявки изменять нельзя');
    const count = await this.prisma.franchiseRegistrationDocument.count({
      where: { registrationId },
    });
    if (count >= MAX_DOCUMENTS)
      throw AppException.badRequest(`Не более ${MAX_DOCUMENTS} документов в заявке`);
    const detected = assertUpload(file);
    const f = file as UploadedFileLike;
    const processed = await this.images.process(f.buffer, detected, 'document');
    const key = `franchise-registration/${registrationId}/${randomUUID()}`;
    await this.storage.putObject(key, processed.buffer, processed.mime);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const created = await tx.franchiseRegistrationDocument.create({
          data: {
            registrationId,
            kind,
            storageKey: key,
            originalName: sanitizeFileName(f.originalname, `document-${randomUUID()}`),
            contentType: processed.mime,
            sizeBytes: processed.buffer.length,
            checksumSha256: createHash('sha256').update(processed.buffer).digest('hex'),
            uploadedById: user.id,
          },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'franchise.registration.document_added',
            entityType: 'FranchiseRegistration',
            entityId: registrationId,
            data: { documentId: created.id, kind },
            client,
          },
          tx,
        );
        return created;
      });
      return view(row);
    } catch (e) {
      await this.storage.deleteObject(key).catch(() => undefined);
      throw e;
    }
  }

  async remove(
    ctx: AccessContext,
    user: RequestUser,
    registrationId: string,
    documentId: string,
    client: ClientInfo,
  ) {
    assertNetworkScope(ctx, P.FRANCHISE_REGISTRATIONS_MANAGE);
    const reg = await this.registration(registrationId);
    if (reg.status !== 'DRAFT')
      throw AppException.conflict('Удалять документы можно только в черновике');
    const doc = await this.prisma.franchiseRegistrationDocument.findFirst({
      where: { id: documentId, registrationId },
    });
    if (!doc) throw AppException.notFound('Документ не найден');
    await this.prisma.$transaction(async (tx) => {
      await tx.franchiseRegistrationDocument.delete({ where: { id: documentId } });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'franchise.registration.document_removed',
          entityType: 'FranchiseRegistration',
          entityId: registrationId,
          data: { documentId, kind: doc.kind },
          client,
        },
        tx,
      );
    });
    await this.storage.deleteObject(doc.storageKey).catch(() => undefined);
  }

  async download(
    ctx: AccessContext,
    user: RequestUser,
    registrationId: string,
    documentId: string,
    client: ClientInfo,
  ) {
    assertNetworkScope(ctx, P.FRANCHISE_REGISTRATIONS_READ);
    const doc = await this.prisma.franchiseRegistrationDocument.findFirst({
      where: { id: documentId, registrationId },
    });
    if (!doc) throw AppException.notFound('Документ не найден');
    await this.audit.record({
      actorUserId: user.id,
      action: 'franchise.registration.document_downloaded',
      entityType: 'FranchiseRegistration',
      entityId: registrationId,
      data: { documentId },
      client,
    });
    const { stream } = await this.storage.getObjectStream(doc.storageKey);
    return { stream, contentType: doc.contentType, fileName: doc.originalName };
  }
}
