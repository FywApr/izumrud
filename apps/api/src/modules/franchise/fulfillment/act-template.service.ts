import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  TRANSFER_ACT_ITEMS_TABLE_MARKER,
  TRANSFER_ACT_PLACEHOLDERS,
  TRANSFER_ACT_SAMPLE_MARK,
  TRANSFER_ACT_TRANSFERS_TABLE_MARKER,
  type TransferActPlaceholder,
  type TransferActTemplateView,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AuditService } from '../../audit/audit.service.js';
import { assertNetworkScope } from '../franchise-scope.js';
import {
  DEFAULT_TRANSFER_ACT_CONTENT,
  TRANSFER_ACT_TEMPLATE_NAME,
  unknownActPlaceholders,
} from './transfer-act-template.js';
import type { ActTemplateApprovalDto, ActTemplateUpdateDto } from './fulfillment.dto.js';

const P = PERMISSIONS;
type Tx = Prisma.TransactionClient;

/**
 * Шаблон акта передачи — запись `DocumentTemplate` (type FRANCHISE_TRANSFER_ACT, сетевой) с неизменяемыми версиями;
 * отдельной сущности нет. Образец создаётся при первом обращении как is_official = false. Правит и утверждает только
 * область «Сеть». Новая версия сбрасывает утверждение: утверждается именно проверенный текст.
 */
@Injectable()
export class ActTemplateService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private findTemplate(db: PrismaService | Tx) {
    return db.documentTemplate.findFirst({
      where: { type: 'FRANCHISE_TRANSFER_ACT', organizationId: null },
      orderBy: { createdAt: 'asc' },
    });
  }

  private async createSample(tx: Tx) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('franchise:act-template', 0))`;
    return (
      (await this.findTemplate(tx)) ??
      (await tx.documentTemplate.create({
        data: {
          type: 'FRANCHISE_TRANSFER_ACT',
          organizationId: null,
          name: TRANSFER_ACT_TEMPLATE_NAME,
          isOfficial: false,
          versions: {
            create: {
              version: 1,
              content: DEFAULT_TRANSFER_ACT_CONTENT,
              comment: 'Образец (не утверждён заказчиком)',
            },
          },
        },
      }))
    );
  }

  /** Сетевой шаблон акта; при отсутствии создаётся образец (идемпотентно, под блокировкой). */
  async ensure(tx?: Tx) {
    if (tx) return (await this.findTemplate(tx)) ?? this.createSample(tx);
    return (
      (await this.findTemplate(this.prisma)) ??
      this.prisma.$transaction((t) => this.createSample(t))
    );
  }

  /** Действующая версия шаблона для формирования акта. */
  async current(tx?: Tx) {
    const db = tx ?? this.prisma;
    const t = await this.ensure(tx);
    const version = await db.documentTemplateVersion.findUniqueOrThrow({
      where: { templateId_version: { templateId: t.id, version: t.currentVersion } },
    });
    return { template: t, version };
  }

  async get(ctx: AccessContext): Promise<TransferActTemplateView> {
    // Шаблон — сетевая настройка без персональных данных; чтение — по праву на исполнение пакета.
    if (!ctx.has(P.FRANCHISE_FULFILLMENT_READ)) throw AppException.forbidden();
    return this.view();
  }

  private async view(): Promise<TransferActTemplateView> {
    const t = await this.ensure();
    const versions = await this.prisma.documentTemplateVersion.findMany({
      where: { templateId: t.id },
      orderBy: { version: 'desc' },
      include: { createdBy: { select: { fullName: true } } },
    });
    const cur = versions.find((v) => v.version === t.currentVersion) ?? versions[0];
    if (!cur) throw AppException.notFound('Шаблон акта не найден');
    return {
      id: t.id,
      name: t.name,
      isOfficial: t.isOfficial,
      currentVersion: t.currentVersion,
      content: cur.content,
      signatureLabel: cur.signatureLabel,
      versions: versions.map((v) => ({
        version: v.version,
        signatureLabel: v.signatureLabel,
        comment: v.comment,
        createdByName: v.createdBy?.fullName ?? null,
        createdAt: v.createdAt.toISOString(),
      })),
      placeholders: (Object.keys(TRANSFER_ACT_PLACEHOLDERS) as TransferActPlaceholder[]).map(
        (key) => ({ key, label: TRANSFER_ACT_PLACEHOLDERS[key] }),
      ),
      markers: [
        { marker: TRANSFER_ACT_ITEMS_TABLE_MARKER, label: 'Таблица позиций пакета' },
        { marker: TRANSFER_ACT_TRANSFERS_TABLE_MARKER, label: 'Таблица передач акта' },
        { marker: '[[подпись]]', label: 'Строка подписи' },
        { marker: '[[печать]]', label: 'Место печати' },
      ],
      sampleMark: TRANSFER_ACT_SAMPLE_MARK,
      updatedAt: t.updatedAt.toISOString(),
    };
  }

  /** Новая версия шаблона (append-only); утверждение формы сбрасывается. */
  async update(
    ctx: AccessContext,
    user: RequestUser,
    dto: ActTemplateUpdateDto,
    client: ClientInfo,
  ): Promise<TransferActTemplateView> {
    assertNetworkScope(ctx, P.FRANCHISE_FULFILLMENT_MANAGE);
    const unknown = unknownActPlaceholders(dto.content);
    if (unknown.length)
      throw AppException.validation([
        { field: 'content', messages: [`Неизвестные поля подстановки: ${unknown.join(', ')}`] },
      ]);
    await this.ensure();
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('franchise:act-template', 0))`;
      const t = await this.ensure(tx);
      const cur = await tx.documentTemplateVersion.findUniqueOrThrow({
        where: { templateId_version: { templateId: t.id, version: t.currentVersion } },
      });
      const next = t.currentVersion + 1;
      await tx.documentTemplateVersion.create({
        data: {
          templateId: t.id,
          version: next,
          content: dto.content,
          signatureLabel:
            dto.signatureLabel === undefined ? cur.signatureLabel : dto.signatureLabel,
          stampFileId: cur.stampFileId,
          comment: dto.comment ?? null,
          createdById: user.id,
        },
      });
      await tx.documentTemplate.update({
        where: { id: t.id },
        data: { currentVersion: next, isOfficial: false },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'franchise.act_template.version_created',
          entityType: 'DocumentTemplate',
          entityId: t.id,
          before: { version: t.currentVersion, isOfficial: t.isOfficial },
          after: { version: next, isOfficial: false },
          client,
        },
        tx,
      );
    });
    return this.view();
  }

  /** Отметка «форма утверждена заказчиком» — решение сети; без неё акты помечаются образцом. */
  async setApproval(
    ctx: AccessContext,
    user: RequestUser,
    dto: ActTemplateApprovalDto,
    client: ClientInfo,
  ): Promise<TransferActTemplateView> {
    assertNetworkScope(ctx, P.FRANCHISE_FULFILLMENT_MANAGE);
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('franchise:act-template', 0))`;
      const t = await this.ensure(tx);
      if (t.isOfficial === dto.isOfficial) return;
      await tx.documentTemplate.update({
        where: { id: t.id },
        data: { isOfficial: dto.isOfficial },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'franchise.act_template.approval_changed',
          entityType: 'DocumentTemplate',
          entityId: t.id,
          before: { isOfficial: t.isOfficial },
          after: { isOfficial: dto.isOfficial, version: t.currentVersion },
          client,
        },
        tx,
      );
    });
    return this.view();
  }
}
