import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { PERMISSIONS, TRANSFER_ACT_SAMPLE_MARK, type TransferActView } from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AuditService } from '../../audit/audit.service.js';
import { renderPdf } from '../../document-templates/pdf-renderer.js';
import { StorageService } from '../../storage/storage.service.js';
import { assertNetworkScope, isoDate } from '../franchise-scope.js';
import { ActTemplateService } from './act-template.service.js';
import { FulfillmentService } from './fulfillment.service.js';
import { buildActBlocks } from './transfer-act-template.js';

const P = PERMISSIONS;
export const ACT_FILE_CATEGORY = 'franchise-transfer-act';

/**
 * Акты передачи по пакету (ТЗ 2.5.17: «по записям передачи формируются акты с возможностью выгрузки»). Форма акта
 * заказчиком не утверждена (Q-FR-09) — PDF помечается как неутверждённая форма (тот же рендерер, что у выписки по
 * лицевому счёту). Файл — в приватном хранилище, владелец — организация франчайзи; отдача только через API.
 */
@Injectable()
export class TransferActService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
    private readonly fulfillment: FulfillmentService,
    private readonly template: ActTemplateService,
  ) {}

  private view(a: {
    id: string;
    number: string;
    organizationId: string;
    createdAt: Date;
    file: { originalName: string };
    templateVersion: { version: number; template: { isOfficial: boolean } } | null;
    generatedBy: { fullName: string } | null;
    deliveries: Array<{ deliveryId: string }>;
  }): TransferActView {
    return {
      id: a.id,
      number: a.number,
      organizationId: a.organizationId,
      deliveryIds: a.deliveries.map((d) => d.deliveryId),
      fileName: a.file.originalName,
      createdAt: a.createdAt.toISOString(),
      generatedByName: a.generatedBy?.fullName ?? null,
      templateVersion: a.templateVersion?.version ?? null,
      // Акты без шаблона (созданные до его появления) помечены как неутверждённая форма (Q-FR-09).
      isSampleForm: !a.templateVersion?.template.isOfficial,
    };
  }

  private static readonly INCLUDE = {
    file: { select: { originalName: true } },
    templateVersion: { select: { version: true, template: { select: { isOfficial: true } } } },
    generatedBy: { select: { fullName: true } },
    deliveries: { select: { deliveryId: true } },
  } as const;

  async list(ctx: AccessContext, organizationId: string): Promise<TransferActView[]> {
    await this.fulfillment.loadOrg(ctx, organizationId);
    const rows = await this.prisma.franchiseTransferAct.findMany({
      where: { organizationId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: TransferActService.INCLUDE,
    });
    return rows.map((r) => this.view(r));
  }

  /** Повтор создания по requestKey: тот же набор передач — уже созданный акт; иной набор — 409. */
  private async findByKey(
    organizationId: string,
    requestKey: string,
    deliveryIds: string[],
  ): Promise<TransferActView | null> {
    const row = await this.prisma.franchiseTransferAct.findFirst({
      where: { organizationId, requestKey },
      include: TransferActService.INCLUDE,
    });
    if (!row) return null;
    const have = new Set(row.deliveries.map((d) => d.deliveryId));
    if (have.size !== new Set(deliveryIds).size || deliveryIds.some((id) => !have.has(id)))
      throw AppException.conflict(
        'Ключ идемпотентности уже использован для другого набора передач',
      );
    return this.view(row);
  }

  async create(
    ctx: AccessContext,
    user: RequestUser,
    organizationId: string,
    deliveryIds: string[],
    client: ClientInfo,
    requestKey?: string,
  ): Promise<TransferActView> {
    const org = await this.fulfillment.loadOrg(ctx, organizationId);
    assertNetworkScope(ctx, P.FRANCHISE_FULFILLMENT_MANAGE);
    const replay = requestKey
      ? await this.findByKey(organizationId, requestKey, deliveryIds)
      : null;
    if (replay) return replay;
    const deliveries = await this.prisma.franchiseDelivery.findMany({
      where: { id: { in: deliveryIds }, organizationId },
      orderBy: [{ deliveredOn: 'asc' }, { id: 'asc' }],
      include: {
        item: { select: { name: true, unit: true } },
        confirmation: true,
        void: true,
      },
    });
    // Передачи другой организации неотличимы от несуществующих.
    if (deliveries.length !== new Set(deliveryIds).size)
      throw AppException.notFound('Передача не найдена');
    if (deliveries.some((d) => d.void))
      throw AppException.conflict('В акт нельзя включать аннулированные передачи');

    const seq = await this.prisma.$queryRaw<
      Array<{ n: bigint }>
    >`SELECT nextval('franchise_act_number_seq') AS n`;
    const number = `PA-${String(seq[0]?.n ?? 0).padStart(6, '0')}`;
    const generatedAt = new Date();
    const dateRu = (d: Date) => d.toLocaleDateString('ru-RU', { timeZone: 'Asia/Almaty' });
    const { template, version } = await this.template.current();
    const [summary, profile, assignment, author] = await Promise.all([
      this.fulfillment.summary(ctx, organizationId),
      this.prisma.franchiseProfile.findUnique({
        where: { organizationId },
        include: { responsibleAdmin: { select: { fullName: true } } },
      }),
      this.prisma.franchisePackageAssignment.findFirst({
        where: {
          organizationId,
          validFrom: { lte: generatedAt },
          OR: [{ validTo: null }, { validTo: { gt: generatedAt } }],
        },
        orderBy: { validFrom: 'desc' },
        include: { packageVersion: { include: { package: { select: { name: true } } } } },
      }),
      this.prisma.user.findUnique({ where: { id: user.id }, select: { fullName: true } }),
    ]);
    const itemIds = new Set(deliveries.map((d) => d.itemId));
    const itemRows = summary.items.filter((i) => itemIds.has(i.id));
    const uniq = (xs: Array<string | null | undefined>) =>
      [...new Set(xs.filter((x): x is string => !!x && x.trim() !== ''))].join(', ');
    const dates = deliveries.map((d) => isoDate(d.deliveredOn) as string).sort();
    const head = (profile?.head ?? null) as { fullName?: string } | null;
    const blocks = buildActBlocks(
      version.content,
      {
        'org.name': org.name,
        'org.bin': profile?.bin,
        'org.legalForm':
          profile?.legalForm === 'TOO' ? 'ТОО' : profile?.legalForm === 'IP' ? 'ИП' : null,
        'org.city': profile?.city,
        'org.address': profile?.address,
        'org.head': head?.fullName,
        'package.name': assignment?.packageVersion.package.name,
        'package.version': assignment ? String(assignment.packageVersion.version) : null,
        'act.number': number,
        'act.date': dateRu(generatedAt),
        'act.deliveriesCount': String(deliveries.length),
        'transfers.senders': uniq(deliveries.map((d) => d.senderName)),
        'transfers.recipients': uniq(deliveries.map((d) => d.recipientName)),
        'transfers.period': dates.length
          ? dates[0] === dates[dates.length - 1]
            ? dates[0]
            : `${dates[0]} — ${dates[dates.length - 1]}`
          : null,
        'responsible.persons': uniq(itemRows.map((i) => i.responsible)),
        'responsible.admin': profile?.responsibleAdmin?.fullName,
        'author.fullName': author?.fullName,
      },
      {
        items: {
          header: [
            'Позиция',
            'Ед.',
            'Положено',
            'Передано',
            'Получено',
            'Остаток',
            'Ответственный',
          ],
          rows: itemRows.map((i) => [
            i.name,
            i.unit,
            i.entitled,
            i.delivered,
            i.received,
            i.remaining,
            i.responsible ?? '—',
          ]),
          numeric: [2, 3, 4, 5],
        },
        transfers: {
          header: [
            'Позиция',
            'Ед.',
            'Кол-во',
            'Дата',
            'Передал',
            'Получатель',
            'Основание',
            'Получение',
          ],
          rows: deliveries.map((d) => [
            d.item.name,
            d.item.unit,
            d.quantity.toFixed(3),
            isoDate(d.deliveredOn) as string,
            d.senderName,
            d.recipientName,
            d.basis,
            d.confirmation ? `подтверждено ${dateRu(d.confirmation.createdAt)}` : 'не подтверждено',
          ]),
          numeric: [2],
        },
      },
      !template.isOfficial,
    );
    const buffer = await renderPdf(blocks, {
      title: `Акт передачи по пакету франшизы № ${number}`,
      signatureLabel: version.signatureLabel,
      stamp: null,
      footer: `IZUMRUD · акт ${number} · шаблон v${version.version}${template.isOfficial ? '' : ` · ${TRANSFER_ACT_SAMPLE_MARK}`}`,
    });
    const key = this.storage.buildObjectKey({ organizationId, category: ACT_FILE_CATEGORY });
    await this.storage.putObject(key, buffer, 'application/pdf');
    try {
      const act = await this.prisma.$transaction(async (tx) => {
        if (requestKey) {
          // Параллельный повтор с тем же ключом сериализуется; проигравший получает уже созданный акт.
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`fr-act:${organizationId}:${requestKey}`}, 0))`;
          const dup = await tx.franchiseTransferAct.findFirst({
            where: { organizationId, requestKey },
            select: { id: true },
          });
          if (dup) return null;
        }
        const stored = await tx.storedFile.create({
          data: {
            organizationId,
            storageKey: key,
            originalName: `akt-peredachi-${number}.pdf`,
            contentType: 'application/pdf',
            sizeBytes: buffer.length,
            checksumSha256: createHash('sha256').update(buffer).digest('hex'),
            category: ACT_FILE_CATEGORY,
            uploadedById: user.id,
          },
        });
        const created = await tx.franchiseTransferAct.create({
          data: {
            organizationId,
            number,
            fileId: stored.id,
            generatedById: user.id,
            templateVersionId: version.id,
            requestKey: requestKey ?? null,
            deliveries: { create: deliveries.map((d) => ({ deliveryId: d.id })) },
          },
          include: TransferActService.INCLUDE,
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'franchise.fulfillment.act_generated',
            entityType: 'FranchiseTransferAct',
            entityId: created.id,
            organizationId,
            data: {
              number,
              deliveries: deliveries.length,
              templateVersion: version.version,
              sampleForm: !template.isOfficial,
            },
            client,
          },
          tx,
        );
        return created;
      });
      if (!act) {
        await this.storage.deleteObject(key).catch(() => undefined);
        const again = await this.findByKey(organizationId, requestKey as string, deliveryIds);
        if (again) return again;
        throw AppException.conflict('Акт с таким ключом уже создаётся');
      }
      return this.view(act);
    } catch (e) {
      await this.storage.deleteObject(key).catch(() => undefined);
      throw e;
    }
  }

  /** Выгрузка акта: только через API в области чтения исполнения; чужая организация — 404; событие в аудит. */
  async download(ctx: AccessContext, user: RequestUser, actId: string, client: ClientInfo) {
    const act = await this.prisma.franchiseTransferAct.findUnique({
      where: { id: actId },
      include: { file: true },
    });
    if (
      !act ||
      !ctx.canAccess(P.FRANCHISE_FULFILLMENT_READ, { organizationId: act.organizationId })
    )
      throw AppException.notFound('Акт не найден');
    if (act.file.organizationId !== act.organizationId)
      throw AppException.notFound('Акт не найден');
    await this.audit.record({
      actorUserId: user.id,
      action: 'franchise.fulfillment.act_downloaded',
      entityType: 'FranchiseTransferAct',
      entityId: act.id,
      organizationId: act.organizationId,
      data: { number: act.number },
      client,
    });
    const { stream } = await this.storage.getObjectStream(act.file.storageKey);
    return { stream, contentType: act.file.contentType, fileName: act.file.originalName };
  }
}
