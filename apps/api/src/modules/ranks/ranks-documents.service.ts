import { Injectable } from '@nestjs/common';
import {
  DOCUMENT_TEMPLATE_TYPE_LABELS,
  TEMPLATE_PLACEHOLDERS,
  type DocumentTemplateType,
  type RankApplicationDetail,
  type RankDocumentKind,
  type RankDocumentPreview,
  type TemplatePlaceholder,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { dateOnly, fullName, todayIso } from '../children-parents/shared/normalize.js';
import { DocumentTemplatesService } from '../document-templates/document-templates.service.js';
import type {
  DocumentFieldsDto,
  GenerateRankDocumentsDto,
  PreviewRankDocumentsDto,
} from './ranks.dto.js';
import { mergeOverrides, parseOverrides, RanksService } from './ranks.service.js';

type Values = Partial<Record<TemplatePlaceholder, string | null>>;
type Overrides = Record<string, string>;

const ru = (iso: string | null) => (iso ? iso.split('-').reverse().join('.') : null);
const OPTIONAL_PLACEHOLDERS = new Set<string>(['rank.notes']);
const KINDS: Record<RankDocumentKind, DocumentTemplateType> = {
  application: 'RANK_APPLICATION',
  petition: 'RANK_PETITION',
};

/**
 * Документы заявки на разряды (ТЗ 2.3.7): «Заявление» и «Ходатайство / Қолдау хат» по шаблонам
 * модуля document-templates, оба за одно действие по одному ребёнку. Текст официальных форм не
 * зашит: нет активного шаблона типа — 409 «Шаблон не загружен». Пара документов, привязка к
 * позиции, история и аудит пишутся в одной транзакции; PDF в хранилище при сбое удаляются.
 */
@Injectable()
export class RanksDocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ranks: RanksService,
    private readonly templates: DocumentTemplatesService,
    private readonly audit: AuditService,
  ) {}

  /** Сохранение ручных реквизитов: уровня заявки и/или позиций (только IN_REVIEW). */
  async saveFields(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: DocumentFieldsDto,
    client: ClientInfo,
  ): Promise<RankApplicationDetail> {
    const pre = await this.ranks.loadForProcess(ctx, id);
    const appPatch = parseOverrides(dto.application, 'application');
    const itemPatches = (dto.items ?? []).map((entry, index) => {
      if (!entry || typeof entry.itemId !== 'string')
        throw AppException.validation([{ field: `items.${index}`, messages: ['Укажите itemId'] }]);
      if (!pre.items.some((i) => i.id === entry.itemId))
        throw AppException.notFound('Позиция заявки не найдена');
      return { itemId: entry.itemId, patch: parseOverrides(entry.fields, `items.${index}.fields`) };
    });
    await this.prisma.$transaction(async (tx) => {
      await this.ranks.lock(tx, id);
      const row = await tx.rankApplication.findUniqueOrThrow({
        where: { id },
        include: { items: true },
      });
      if (row.status !== 'IN_REVIEW')
        throw AppException.conflict('Поля документов заполняются на рассмотрении заявки');
      if (Object.keys(appPatch).length)
        await tx.rankApplication.update({
          where: { id },
          data: { overrides: mergeOverrides(row.overrides, appPatch) },
        });
      for (const { itemId, patch } of itemPatches) {
        const item = row.items.find((i) => i.id === itemId);
        if (!item) throw AppException.notFound('Позиция заявки не найдена');
        await tx.rankApplicationItem.update({
          where: { id: itemId },
          data: { overrides: mergeOverrides(item.overrides, patch) },
        });
      }
      const keys = {
        application: Object.keys(appPatch),
        items: itemPatches.map((p) => ({ itemId: p.itemId, keys: Object.keys(p.patch) })),
      };
      await this.ranks.record(tx, id, user.id, {
        action: 'overrides_updated',
        from: 'IN_REVIEW',
        to: 'IN_REVIEW',
        data: keys,
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'rank_application.fields_updated',
          entityType: 'RankApplication',
          entityId: id,
          organizationId: row.organizationId,
          branchId: row.branchId,
          data: keys,
          client,
        },
        tx,
      );
    });
    return this.ranks.detail(ctx, id);
  }

  private async values(
    user: RequestUser,
    row: Awaited<ReturnType<RanksService['loadForProcess']>>,
    itemId: string,
    extra: Record<string, string | null>,
  ) {
    const item = row.items.find((i) => i.id === itemId);
    if (!item) throw AppException.notFound('Позиция заявки не найдена');
    const [org, branch, author] = await Promise.all([
      this.prisma.organization.findUniqueOrThrow({
        where: { id: row.organizationId },
        select: { name: true },
      }),
      this.prisma.branch.findUniqueOrThrow({
        where: { id: row.branchId },
        select: { name: true, address: true },
      }),
      this.prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { fullName: true } }),
    ]);
    const itemOverrides = mergeOverrides(item.overrides, extra);
    const o: Overrides = { ...(row.overrides as Overrides), ...itemOverrides };
    const values: Values = {
      'child.fullName': o['child.fullName'] ?? fullName(item.child),
      'child.birthDate': o['child.birthDate'] ?? ru(dateOnly(item.child.birthDate)),
      'child.code': item.child.code,
      'rank.competition': o['rank.competition'] ?? item.competitionName,
      'rank.competitionDate':
        o['rank.competitionDate'] ??
        ru(item.competitionDate ? dateOnly(item.competitionDate) : null),
      'rank.result': o['rank.result'] ?? item.result,
      'rank.requested': o['rank.requested'] ?? item.requestedRank,
      'rank.notes': item.notes,
      'rank.addressee': o['rank.addressee'] ?? null,
      'school.name': o['school.name'] ?? org.name,
      'school.address': o['school.address'] ?? branch.address,
      'school.directorName': o['school.directorName'] ?? null,
      'branch.name': branch.name,
      'branch.address': branch.address,
      'employee.fullName': row.coach.fullName,
      'author.fullName': author.fullName,
      'document.date': ru(todayIso()),
    };
    return { item, values, itemOverrides };
  }

  private async templatePair(organizationId: string) {
    // Сначала оба шаблона: если какого-то нет — 409 без частичного результата.
    const application = await this.templates.requireTemplateByType(
      organizationId,
      'RANK_APPLICATION',
    );
    const petition = await this.templates.requireTemplateByType(organizationId, 'RANK_PETITION');
    return { application, petition };
  }

  private missingOf(...lists: string[][]) {
    return [...new Set(lists.flat())].filter((k) => !OPTIONAL_PLACEHOLDERS.has(k));
  }

  async preview(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    itemId: string,
    dto: PreviewRankDocumentsDto,
  ): Promise<RankDocumentPreview> {
    const row = await this.ranks.loadForProcess(ctx, id);
    if (row.status === 'DRAFT') throw AppException.conflict('Заявка ещё не отправлена тренером');
    const extra = parseOverrides(dto.fields);
    const { values } = await this.values(user, row, itemId, extra);
    const pair = await this.templatePair(row.organizationId);
    const [a, p] = await Promise.all(
      [pair.application, pair.petition].map((tpl) =>
        this.templates.renderDocument(tpl.t, tpl.version, values, String(values['child.fullName'])),
      ),
    );
    return {
      application: { content: a!.text, missing: this.missingOf(a!.missing) },
      petition: { content: p!.text, missing: this.missingOf(p!.missing) },
    };
  }

  async generate(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    itemId: string,
    dto: GenerateRankDocumentsDto,
    client: ClientInfo,
  ): Promise<RankApplicationDetail> {
    const row = await this.ranks.loadForProcess(ctx, id);
    if (row.status !== 'IN_REVIEW')
      throw AppException.conflict('Документы формируются по заявке на рассмотрении');
    const extra = parseOverrides(dto.fields);
    const { item, values, itemOverrides } = await this.values(user, row, itemId, extra);
    const pair = await this.templatePair(row.organizationId);
    const titleName = String(values['child.fullName']);
    const [a, p] = await Promise.all(
      [pair.application, pair.petition].map((tpl) =>
        this.templates.renderDocument(tpl.t, tpl.version, values, titleName),
      ),
    );
    const missing = this.missingOf(a!.missing, p!.missing);
    if (missing.length && !dto.allowMissing)
      throw AppException.validation([
        {
          field: 'fields',
          messages: [
            `Не заполнены поля: ${missing
              .map((k) => TEMPLATE_PLACEHOLDERS[k as TemplatePlaceholder] ?? k)
              .join(', ')}. Заполните вручную или подтвердите формирование с прочерками.`,
          ],
        },
      ]);
    const keys: string[] = [];
    try {
      keys.push(await this.templates.putGeneratedPdf(row.organizationId, row.branchId, a!.pdf));
      keys.push(await this.templates.putGeneratedPdf(row.organizationId, row.branchId, p!.pdf));
      await this.prisma.$transaction(async (tx) => {
        await this.ranks.lock(tx, id);
        const fresh = await tx.rankApplication.findUniqueOrThrow({
          where: { id },
          include: { items: { where: { id: itemId } } },
        });
        if (fresh.status !== 'IN_REVIEW')
          throw AppException.conflict('Документы формируются по заявке на рассмотрении');
        const current = fresh.items[0];
        if (!current) throw AppException.notFound('Позиция заявки не найдена');
        const common = {
          userId: user.id,
          client,
          organizationId: row.organizationId,
          branchId: row.branchId,
          childId: item.childId,
          childCode: item.child.code,
          values,
          operationRef: `rank-application:${id}`.slice(0, 100),
          auditExtra: { rankApplicationId: id, rankItemId: itemId },
        };
        const applicationDocumentId = await this.templates.recordGeneratedInTx(tx, {
          ...common,
          template: pair.application.t,
          version: pair.application.version,
          text: a!.text,
          pdf: a!.pdf,
          key: keys[0] as string,
        });
        const petitionDocumentId = await this.templates.recordGeneratedInTx(tx, {
          ...common,
          template: pair.petition.t,
          version: pair.petition.version,
          text: p!.text,
          pdf: p!.pdf,
          key: keys[1] as string,
        });
        // Прежняя пара (пересоздание) остаётся в журнале ребёнка, но уходит в архив.
        const previous = [current.applicationDocumentId, current.petitionDocumentId].filter(
          (d): d is string => Boolean(d),
        );
        if (previous.length)
          await tx.generatedDocument.updateMany({
            where: { id: { in: previous } },
            data: { status: 'ARCHIVED' },
          });
        await tx.rankApplicationItem.update({
          where: { id: itemId },
          data: {
            applicationDocumentId,
            petitionDocumentId,
            documentsGeneratedAt: new Date(),
            overrides: itemOverrides,
          },
        });
        const data = {
          itemId,
          childId: item.childId,
          applicationDocumentId,
          petitionDocumentId,
          regenerated: previous.length > 0,
          missing,
        };
        await this.ranks.record(tx, id, user.id, {
          action: 'documents_generated',
          from: 'IN_REVIEW',
          to: 'IN_REVIEW',
          data,
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'rank_application.documents_generated',
            entityType: 'RankApplication',
            entityId: id,
            organizationId: row.organizationId,
            branchId: row.branchId,
            data,
            client,
          },
          tx,
        );
      });
    } catch (error) {
      await Promise.all(keys.map((k) => this.templates.deleteStoredObject(k)));
      throw error;
    }
    return this.ranks.detail(ctx, id);
  }

  /** Скачивание/печать PDF документа позиции (inline — для печати браузером). */
  async open(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    itemId: string,
    kind: RankDocumentKind,
    client: ClientInfo,
  ) {
    if (!(kind in KINDS)) throw AppException.notFound('Документ не найден');
    const row = await this.ranks.loadForRead(ctx, id);
    const item = row.items.find((i) => i.id === itemId);
    const documentId =
      kind === 'application' ? item?.applicationDocumentId : item?.petitionDocumentId;
    if (!item || !documentId) throw AppException.notFound('Документ не сформирован');
    const file = await this.templates.openGeneratedPdf(documentId);
    await this.audit.record({
      actorUserId: user.id,
      action: 'rank_application.document_downloaded',
      entityType: 'RankApplication',
      entityId: id,
      organizationId: row.organizationId,
      branchId: row.branchId,
      data: { itemId, kind, generatedDocumentId: documentId },
      client,
    });
    return file;
  }

  /** Подпись типа для UI/ошибок. */
  static label(kind: RankDocumentKind) {
    return DOCUMENT_TEMPLATE_TYPE_LABELS[KINDS[kind]];
  }
}
