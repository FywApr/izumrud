import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  DOCUMENT_TEMPLATE_TYPE_LABELS,
  PERMISSIONS,
  type DocumentStageInput,
  type DocumentTemplateType,
  type PermissionCode,
  type DocumentPreview,
  type DocumentTemplateDetail,
  type DocumentTemplateView,
  type GeneratedDocumentView,
  type TemplatePlaceholder,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { accessibleOrganizationIds } from '../access-control/resolve-organization.js';
import { AuditService } from '../audit/audit.service.js';
import { ChildrenAccessPolicy } from '../children-parents/shared/access.policy.js';
import { assertUpload, type UploadedFileLike } from '../children-parents/shared/file-validation.js';
import { dateOnly, fullName, todayIso } from '../children-parents/shared/normalize.js';
import { ImageProcessingService } from '../storage/image-processing.service.js';
import { StorageService } from '../storage/storage.service.js';
import { TasksService } from '../tasks/tasks.service.js';
import type {
  CreateTemplateDto,
  GenerateDocumentDto,
  NewVersionDto,
  UpdateTemplateDto,
} from './document-templates.dto.js';
import { renderPdf } from './pdf-renderer.js';
import { renderTemplate, toBlocks, unknownPlaceholders } from './template-renderer.js';

const person = { select: { id: true, fullName: true } } as const;
const GENERATED_INCLUDE = {
  template: { select: { name: true, isOfficial: true } },
  generatedBy: person,
  readyBy: person,
  signedBy: person,
  attachments: { select: { taskId: true } },
} satisfies Prisma.GeneratedDocumentInclude;
type GeneratedRow = Prisma.GeneratedDocumentGetPayload<{ include: typeof GENERATED_INCLUDE }>;

function toGeneratedView(d: GeneratedRow, memoTaskId?: string): GeneratedDocumentView {
  return {
    id: d.id,
    type: d.type,
    templateName: d.template.name,
    templateVersion: d.templateVersion,
    isOfficialTemplate: d.template.isOfficial,
    childId: d.childId,
    relatedTaskId: memoTaskId ?? d.relatedTaskId ?? d.attachments[0]?.taskId ?? null,
    relatedServiceId: d.relatedServiceId,
    basis: d.basis,
    status: d.status,
    generatedBy: d.generatedBy,
    generatedAt: d.generatedAt.toISOString(),
    expulsionId: d.expulsionId,
    stage: d.stage,
    readyAt: d.readyAt?.toISOString() ?? null,
    readyBy: d.readyBy,
    signedAt: d.signedAt?.toISOString() ?? null,
    signedBy: d.signedBy,
    signatureNote: d.signatureNote,
  };
}

/** Параметры системного формирования (например, при отчислении — ТЗ 2.1.8). */
export interface GenerateOptions {
  /** Разрешение, которым авторизована операция (по умолчанию documents.generate). */
  permission?: PermissionCode;
  /** Отчисление: документ типа формируется один раз (уникальность в БД). */
  expulsionId?: string;
}
const VERSION_INCLUDE = { createdBy: person } satisfies Prisma.DocumentTemplateVersionInclude;
type VersionRow = Prisma.DocumentTemplateVersionGetPayload<{ include: typeof VERSION_INCLUDE }>;

const ru = (iso: string | null) => (iso ? iso.split('-').reverse().join('.') : null);

async function streamToBuffer(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk as Buffer));
  return Buffer.concat(chunks);
}

/**
 * Единый механизм документов по шаблонам (ТЗ 2.1.30): заявление, приказ на отчисление,
 * открепительный лист, докладная. Изменение шаблона — новая версия; сформированный документ
 * хранит снимок текста, данных и PDF и не меняется. Утверждённых форм заказчик пока не передал —
 * шаблоны создаёт уполномоченный сотрудник, документы помечаются как сформированные по
 * неутверждённой форме, пока шаблон не отмечен как официальный (Q-D1).
 * ЭЦП не реализуется: в шаблоне предусмотрены строка подписи и изображение печати.
 */
@Injectable()
export class DocumentTemplatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: ChildrenAccessPolicy,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
    private readonly images: ImageProcessingService,
    private readonly tasks: TasksService,
  ) {}

  private versionView(v: VersionRow) {
    return {
      id: v.id,
      version: v.version,
      content: v.content,
      signatureLabel: v.signatureLabel,
      hasStamp: v.stampFileId !== null,
      comment: v.comment,
      createdBy: v.createdBy,
      createdAt: v.createdAt.toISOString(),
    };
  }

  private canManage(ctx: AccessContext, organizationId: string | null) {
    return ctx.canAccess(PERMISSIONS.TEMPLATES_MANAGE, organizationId ? { organizationId } : {});
  }

  private canUse(ctx: AccessContext) {
    return ctx.has(PERMISSIONS.DOCUMENTS_GENERATE) || ctx.has(PERMISSIONS.TEMPLATES_MANAGE);
  }

  /**
   * C2: шаблоны, видимые пользователю: сетевые (organization_id IS NULL) и шаблоны организаций
   * его области (по documents.generate / templates.manage).
   */
  private async visibleWhere(ctx: AccessContext): Promise<Prisma.DocumentTemplateWhereInput> {
    const orgs = new Set<string>();
    let all = false;
    for (const permission of [PERMISSIONS.DOCUMENTS_GENERATE, PERMISSIONS.TEMPLATES_MANAGE]) {
      const ids = await accessibleOrganizationIds(this.prisma, ctx, permission);
      if (ids === 'all') all = true;
      else ids.forEach((id) => orgs.add(id));
    }
    // Шаблон акта передачи франшизы ведётся отдельным API (/franchise/fulfillment/act-template).
    const notAct: Prisma.DocumentTemplateWhereInput = { type: { not: 'FRANCHISE_TRANSFER_ACT' } };
    if (all) return notAct;
    return {
      AND: [notAct, { OR: [{ organizationId: null }, { organizationId: { in: [...orgs] } }] }],
    };
  }

  async list(ctx: AccessContext, includeArchived = false): Promise<DocumentTemplateView[]> {
    if (!this.canUse(ctx)) throw AppException.forbidden();
    const templates = await this.prisma.documentTemplate.findMany({
      where: { AND: [await this.visibleWhere(ctx), includeArchived ? {} : { status: 'ACTIVE' }] },
      orderBy: [{ type: 'asc' }, { name: 'asc' }],
      include: { versions: { orderBy: { version: 'desc' }, take: 1, include: VERSION_INCLUDE } },
    });
    return templates.map((t) => ({
      id: t.id,
      type: t.type,
      name: t.name,
      status: t.status,
      isOfficial: t.isOfficial,
      currentVersion: t.currentVersion,
      current: this.versionView(t.versions[0] as VersionRow),
      updatedAt: t.updatedAt.toISOString(),
    }));
  }

  async get(ctx: AccessContext, id: string): Promise<DocumentTemplateDetail> {
    if (!this.canUse(ctx)) throw AppException.forbidden();
    const t = await this.prisma.documentTemplate.findFirst({
      where: { AND: [{ id }, await this.visibleWhere(ctx)] },
      include: { versions: { orderBy: { version: 'desc' }, include: VERSION_INCLUDE } },
    });
    if (!t) throw AppException.notFound('Шаблон не найден');
    const versions = t.versions.map((v) => this.versionView(v));
    return {
      id: t.id,
      type: t.type,
      name: t.name,
      status: t.status,
      isOfficial: t.isOfficial,
      currentVersion: t.currentVersion,
      current: versions[0] as DocumentTemplateDetail['current'],
      versions,
      updatedAt: t.updatedAt.toISOString(),
    };
  }

  private assertContent(content: string) {
    const unknown = unknownPlaceholders(content);
    if (unknown.length)
      throw AppException.validation([
        { field: 'content', messages: [`Неизвестные поля подстановки: ${unknown.join(', ')}`] },
      ]);
  }

  async create(ctx: AccessContext, user: RequestUser, dto: CreateTemplateDto, client: ClientInfo) {
    if (!this.canManage(ctx, dto.organizationId ?? null)) throw AppException.forbidden();
    this.assertContent(dto.content);
    const id = await this.prisma.$transaction(async (tx) => {
      const template = await tx.documentTemplate.create({
        data: {
          organizationId: dto.organizationId ?? null,
          type: dto.type,
          name: dto.name,
          createdById: user.id,
          versions: {
            create: {
              version: 1,
              content: dto.content,
              signatureLabel: dto.signatureLabel ?? null,
              comment: dto.comment ?? null,
              createdById: user.id,
            },
          },
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'template.created',
          entityType: 'DocumentTemplate',
          entityId: template.id,
          organizationId: dto.organizationId ?? null,
          data: { type: dto.type, name: dto.name },
          client,
        },
        tx,
      );
      return template.id;
    });
    return this.get(ctx, id);
  }

  /** Изменение шаблона = новая версия; прежние версии и сформированные документы не меняются. */
  async newVersion(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: NewVersionDto,
    client: ClientInfo,
  ) {
    const t = await this.prisma.documentTemplate.findUnique({ where: { id } });
    if (!t || t.type === 'FRANCHISE_TRANSFER_ACT') throw AppException.notFound('Шаблон не найден');
    if (!this.canManage(ctx, t.organizationId)) throw AppException.forbidden();
    this.assertContent(dto.content);
    const current = await this.prisma.documentTemplateVersion.findUniqueOrThrow({
      where: { templateId_version: { templateId: id, version: t.currentVersion } },
    });
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.documentTemplate.updateMany({
        where: { id, currentVersion: t.currentVersion },
        data: { currentVersion: t.currentVersion + 1 },
      });
      if (updated.count !== 1)
        throw AppException.conflict('Шаблон изменён параллельно. Обновите страницу.');
      await tx.documentTemplateVersion.create({
        data: {
          templateId: id,
          version: t.currentVersion + 1,
          content: dto.content,
          signatureLabel: dto.signatureLabel ?? current.signatureLabel,
          stampFileId: current.stampFileId,
          comment: dto.comment ?? null,
          createdById: user.id,
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'template.version_created',
          entityType: 'DocumentTemplate',
          entityId: id,
          organizationId: t.organizationId,
          data: { version: t.currentVersion + 1 },
          client,
        },
        tx,
      );
    });
    return this.get(ctx, id);
  }

  /** Изображение печати (отдельное право templates.stamp) — новая версия с тем же текстом. */
  async uploadStamp(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    file: UploadedFileLike | undefined,
    client: ClientInfo,
  ) {
    const t = await this.prisma.documentTemplate.findUnique({ where: { id } });
    if (!t || t.type === 'FRANCHISE_TRANSFER_ACT') throw AppException.notFound('Шаблон не найден');
    if (
      !ctx.canAccess(
        PERMISSIONS.TEMPLATES_STAMP,
        t.organizationId ? { organizationId: t.organizationId } : {},
      )
    )
      throw AppException.forbidden('Загрузка печати требует права templates.stamp');
    const detected = assertUpload(file, ['image/png', 'image/jpeg']);
    const processed = await this.images.process(
      (file as UploadedFileLike).buffer,
      detected,
      'photo',
    );
    // C3: печать сетевого шаблона хранится в организации головного офиса (OWN), детерминированно,
    // а не в «первой попавшейся» (в т.ч. не в префиксе франчайзи).
    const organizationId =
      t.organizationId ??
      (
        await this.prisma.organization.findFirstOrThrow({
          where: { type: 'OWN' },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: { id: true },
        })
      ).id;
    const key = this.storage.buildObjectKey({ organizationId, category: 'template-stamps' });
    await this.storage.putObject(key, processed.buffer, processed.mime);
    const current = await this.prisma.documentTemplateVersion.findUniqueOrThrow({
      where: { templateId_version: { templateId: id, version: t.currentVersion } },
    });
    try {
      await this.prisma.$transaction(async (tx) => {
        const stored = await tx.storedFile.create({
          data: {
            organizationId,
            storageKey: key,
            originalName: 'stamp',
            contentType: processed.mime,
            sizeBytes: processed.buffer.length,
            checksumSha256: createHash('sha256').update(processed.buffer).digest('hex'),
            category: 'template-stamp',
            uploadedById: user.id,
          },
        });
        const updated = await tx.documentTemplate.updateMany({
          where: { id, currentVersion: t.currentVersion },
          data: { currentVersion: t.currentVersion + 1 },
        });
        if (updated.count !== 1) throw AppException.conflict('Шаблон изменён параллельно.');
        await tx.documentTemplateVersion.create({
          data: {
            templateId: id,
            version: t.currentVersion + 1,
            content: current.content,
            signatureLabel: current.signatureLabel,
            stampFileId: stored.id,
            comment: 'Обновлено изображение печати',
            createdById: user.id,
          },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'template.stamp_updated',
            entityType: 'DocumentTemplate',
            entityId: id,
            organizationId: t.organizationId,
            data: { version: t.currentVersion + 1 },
            client,
          },
          tx,
        );
      });
    } catch (error) {
      await this.storage.deleteObject(key).catch(() => undefined);
      throw error;
    }
    return this.get(ctx, id);
  }

  async update(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: UpdateTemplateDto,
    client: ClientInfo,
  ) {
    const t = await this.prisma.documentTemplate.findUnique({ where: { id } });
    if (!t || t.type === 'FRANCHISE_TRANSFER_ACT') throw AppException.notFound('Шаблон не найден');
    if (!this.canManage(ctx, t.organizationId)) throw AppException.forbidden();
    await this.prisma.$transaction(async (tx) => {
      await tx.documentTemplate.update({ where: { id }, data: dto });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'template.updated',
          entityType: 'DocumentTemplate',
          entityId: id,
          organizationId: t.organizationId,
          data: { ...dto },
          client,
        },
        tx,
      );
    });
    return this.get(ctx, id);
  }

  // ---------------------------------------------------------------------------
  // Формирование
  // ---------------------------------------------------------------------------
  private async values(
    ctx: AccessContext,
    user: RequestUser,
    dto: GenerateDocumentDto,
    permission: PermissionCode = PERMISSIONS.DOCUMENTS_GENERATE,
  ) {
    const scope = await this.policy.assertChild(ctx, dto.childId, permission);
    const child = await this.prisma.child.findUniqueOrThrow({
      where: { id: dto.childId },
      select: {
        id: true,
        code: true,
        lastName: true,
        firstName: true,
        middleName: true,
        birthDate: true,
      },
    });
    const branchId = dto.branchId ?? scope.branchIds[0] ?? null;
    if (branchId && !scope.branchIds.includes(branchId))
      throw AppException.badRequest('Ребёнок не прикреплён к филиалу');
    const branch = branchId
      ? await this.prisma.branch.findUnique({
          where: { id: branchId },
          select: { id: true, name: true, address: true },
        })
      : null;
    const responsible = branchId
      ? await this.prisma.childResponsibleAdmin.findFirst({
          where: { childId: dto.childId, branchId, validTo: null },
          select: { user: { select: { fullName: true } } },
        })
      : null;
    const author = await this.prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { fullName: true },
    });

    let operation = dto.relatedOperationRef ?? null;
    if (dto.relatedServiceId) {
      const service = await this.prisma.childService.findFirst({
        where: { id: dto.relatedServiceId, childId: dto.childId },
        include: { tariff: { select: { name: true } } },
      });
      if (!service) throw AppException.badRequest('Услуга не относится к ребёнку');
      operation ??=
        service.status === 'ENDED' && service.endedOn
          ? `${service.endReason === 'EXPELLED' ? 'Отчисление' : 'Завершение услуги'} «${service.tariff.name}» с ${ru(dateOnly(service.endedOn))}`
          : `Услуга «${service.tariff.name}» с ${ru(dateOnly(service.startDate))}`;
    }
    if (dto.relatedTaskId) {
      const task = await this.prisma.task.findFirst({
        where: { id: dto.relatedTaskId, childId: dto.childId },
      });
      if (!task) throw AppException.badRequest('Задача не относится к ребёнку');
      operation ??= `Задача ${task.number}: ${task.title}`;
    }
    let addressee: string | null = null;
    if (dto.memo) {
      const target = await this.prisma.user.findUnique({
        where: { id: dto.memo.addresseeId },
        select: { fullName: true, status: true },
      });
      if (!target || target.status !== 'ACTIVE') throw AppException.badRequest('Адресат не найден');
      addressee = target.fullName;
    }
    const values: Partial<Record<TemplatePlaceholder, string | null>> = {
      'child.fullName': fullName(child),
      'child.birthDate': ru(dateOnly(child.birthDate)),
      'child.code': child.code,
      'branch.name': branch?.name ?? null,
      'branch.address': branch?.address ?? null,
      'employee.fullName': responsible?.user.fullName ?? author.fullName,
      'author.fullName': author.fullName,
      'document.date': ru(todayIso()),
      basis: dto.basis ?? null,
      operation,
      'memo.addressee': addressee,
      'memo.event': dto.memo?.event ?? null,
      'memo.proposals': dto.memo?.proposals ?? null,
    };
    return { scope, branchId, values, operation };
  }

  private async loadTemplate(templateId: string) {
    const t = await this.prisma.documentTemplate.findUnique({ where: { id: templateId } });
    if (!t || t.status !== 'ACTIVE') throw AppException.badRequest('Шаблон не найден или в архиве');
    const version = await this.prisma.documentTemplateVersion.findUniqueOrThrow({
      where: { templateId_version: { templateId, version: t.currentVersion } },
    });
    return { t, version };
  }

  /** Шаблон другой организации не применяется (сетевой — organization_id NULL — доступен всем). */
  private assertTemplateOfOrganization(
    t: { organizationId: string | null },
    organizationId: string,
  ) {
    if (t.organizationId && t.organizationId !== organizationId)
      throw AppException.badRequest('Шаблон не найден или в архиве');
  }

  async preview(
    ctx: AccessContext,
    user: RequestUser,
    dto: GenerateDocumentDto,
  ): Promise<DocumentPreview> {
    const { t, version } = await this.loadTemplate(dto.templateId);
    this.assertNotRankType(t.type);
    if (t.type === 'MEMO' && !dto.memo) throw AppException.badRequest('Заполните докладную');
    const { scope, values } = await this.values(ctx, user, dto);
    this.assertTemplateOfOrganization(t, scope.organizationId);
    const { text, missing } = renderTemplate(version.content, values);
    return { content: text, missing };
  }

  /**
   * Действующий утверждённый заказчиком шаблон типа для организации (сначала шаблон организации,
   * затем сетевой). Технические образцы автоматически не применяются (Q-D1).
   */
  async officialTemplate(organizationId: string, type: DocumentTemplateType) {
    return this.prisma.documentTemplate.findFirst({
      where: {
        type,
        status: 'ACTIVE',
        isOfficial: true,
        OR: [{ organizationId }, { organizationId: null }],
      },
      orderBy: [{ organizationId: { sort: 'asc', nulls: 'last' } }, { updatedAt: 'desc' }],
      select: { id: true, name: true },
    });
  }

  async generate(
    ctx: AccessContext,
    user: RequestUser,
    dto: GenerateDocumentDto,
    client: ClientInfo,
    options: GenerateOptions = {},
  ): Promise<GeneratedDocumentView> {
    const { t, version } = await this.loadTemplate(dto.templateId);
    this.assertNotRankType(t.type);
    if (t.type === 'MEMO' && !dto.memo)
      throw AppException.badRequest('Заполните докладную: адресат и описание события');
    if (t.type !== 'MEMO' && dto.memo)
      throw AppException.badRequest('Поля докладной — только для шаблона докладной');
    const { scope, branchId, values, operation } = await this.values(
      ctx,
      user,
      dto,
      options.permission,
    );
    this.assertTemplateOfOrganization(t, scope.organizationId);
    const rendered = await this.renderDocument(
      t,
      version,
      values,
      String(values['child.fullName'] ?? ''),
    );
    const { text, pdf } = rendered;
    const typeLabel = DOCUMENT_TEMPLATE_TYPE_LABELS[t.type];
    const key = this.storage.buildObjectKey({
      organizationId: scope.organizationId,
      branchId,
      category: 'generated-documents',
    });
    await this.storage.putObject(key, pdf, 'application/pdf');
    try {
      const id = await this.prisma.$transaction(async (tx) => {
        const stored = await tx.storedFile.create({
          data: {
            organizationId: scope.organizationId,
            storageKey: key,
            originalName: `${typeLabel} ${values['child.code']} ${todayIso()}.pdf`,
            contentType: 'application/pdf',
            sizeBytes: pdf.length,
            checksumSha256: createHash('sha256').update(pdf).digest('hex'),
            category: 'generated-document',
            uploadedById: user.id,
          },
        });
        const doc = await tx.generatedDocument.create({
          data: {
            organizationId: scope.organizationId,
            templateId: t.id,
            templateVersionId: version.id,
            templateVersion: version.version,
            type: t.type,
            childId: dto.childId,
            branchId,
            relatedTaskId: dto.relatedTaskId ?? null,
            relatedServiceId: dto.relatedServiceId ?? null,
            relatedOperationRef: operation,
            basis: dto.basis ?? null,
            renderedContent: text,
            data: values as Prisma.InputJsonValue,
            fileId: stored.id,
            generatedById: user.id,
            expulsionId: options.expulsionId ?? null,
          },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'child.document_generated',
            entityType: 'Child',
            entityId: dto.childId,
            organizationId: scope.organizationId,
            branchId,
            data: {
              generatedDocumentId: doc.id,
              type: t.type,
              templateId: t.id,
              templateVersion: version.version,
              ...(options.expulsionId ? { expulsionId: options.expulsionId, automatic: true } : {}),
            },
            client,
          },
          tx,
        );
        return doc.id;
      });
      if (t.type === 'MEMO' && dto.memo && branchId) {
        // Докладная передаётся адресату задачей; рассмотрение и эскалация — механизм задач (ТЗ 2.1.30).
        const task = await this.tasks.create(
          ctx,
          user,
          {
            kind: 'MEMO',
            childId: dto.childId,
            branchId,
            title: `Докладная · ${values['child.fullName']}`,
            basis: dto.basis ?? dto.memo.event,
            description: [
              dto.memo.event,
              dto.memo.proposals ? `Предложения: ${dto.memo.proposals}` : null,
            ]
              .filter(Boolean)
              .join('\n\n'),
            assigneeId: dto.memo.addresseeId,
            submit: true,
          },
          client,
        );
        await this.prisma.taskAttachment.create({
          data: { taskId: task.id, kind: 'OTHER', generatedDocumentId: id, addedById: user.id },
        });
        return this.generatedView(id, task.id);
      }
      return this.generatedView(id);
    } catch (error) {
      await this.storage.deleteObject(key).catch(() => undefined);
      throw error;
    }
  }

  // ---------------------------------------------------------------------------
  // Документы заявок на разряды (ТЗ 2.3.7): шаблоны RANK_APPLICATION / RANK_PETITION
  // формируются из заявки (модуль ranks), а не общим действием «Сформировать».
  // ---------------------------------------------------------------------------
  private assertNotRankType(type: DocumentTemplateType) {
    if (type === 'FRANCHISE_TRANSFER_ACT')
      throw AppException.badRequest(
        'Акт передачи по пакету формируется в разделе «Исполнение пакета»',
      );
    if (type === 'RANK_APPLICATION' || type === 'RANK_PETITION' || type === 'PAYSLIP')
      throw AppException.badRequest(
        type === 'PAYSLIP'
          ? 'Расчётный лист формируется из раздела зарплаты'
          : 'Документы на разряды формируются из заявки на разряды',
      );
  }

  /**
   * Действующий шаблон типа: сначала шаблон организации, затем сетевой. Утверждённость формы
   * не требуется (форма заказчиком не передана, Q-D1) — в колонтитул PDF попадает пометка.
   * Шаблона нет — 409, текст формы не придумывается.
   */
  async requireTemplateByType(organizationId: string, type: DocumentTemplateType) {
    const t = await this.prisma.documentTemplate.findFirst({
      where: { type, status: 'ACTIVE', OR: [{ organizationId }, { organizationId: null }] },
      orderBy: [{ organizationId: { sort: 'asc', nulls: 'last' } }, { updatedAt: 'desc' }],
    });
    if (!t)
      throw AppException.conflictCode(
        'TEMPLATE_NOT_UPLOADED',
        `Шаблон не загружен: «${DOCUMENT_TEMPLATE_TYPE_LABELS[type]}». Загрузите шаблон в справочнике шаблонов.`,
      );
    const version = await this.prisma.documentTemplateVersion.findUniqueOrThrow({
      where: { templateId_version: { templateId: t.id, version: t.currentVersion } },
    });
    return { t, version };
  }

  /** Подстановка и PDF без записи в БД и хранилище. */
  async renderDocument(
    t: { type: DocumentTemplateType; name: string; isOfficial: boolean },
    version: {
      content: string;
      version: number;
      signatureLabel: string | null;
      stampFileId: string | null;
    },
    values: Partial<Record<TemplatePlaceholder, string | null>>,
    titleName: string,
  ) {
    const { text, missing } = renderTemplate(version.content, values);
    let stamp: { buffer: Buffer; mime: string } | null = null;
    if (version.stampFileId) {
      const file = await this.prisma.storedFile.findUniqueOrThrow({
        where: { id: version.stampFileId },
      });
      const object = await this.storage.getObjectStream(file.storageKey);
      stamp = {
        buffer: await streamToBuffer(object.stream as NodeJS.ReadableStream),
        mime: file.contentType,
      };
    }
    const typeLabel = DOCUMENT_TEMPLATE_TYPE_LABELS[t.type];
    const pdf = await renderPdf(toBlocks(text), {
      title: `${typeLabel} — ${titleName}`,
      signatureLabel: version.signatureLabel,
      stamp,
      footer: `${t.name}, версия ${version.version}${t.isOfficial ? '' : ' · форма не утверждена заказчиком'}`,
    });
    return { text, missing, pdf };
  }

  /** Кладёт PDF в хранилище (до транзакции); при отказе транзакции вызывающий удаляет объект. */
  async putGeneratedPdf(organizationId: string, branchId: string | null, pdf: Buffer) {
    const key = this.storage.buildObjectKey({
      organizationId,
      branchId,
      category: 'generated-documents',
    });
    await this.storage.putObject(key, pdf, 'application/pdf');
    return key;
  }

  async deleteStoredObject(key: string) {
    await this.storage.deleteObject(key).catch(() => undefined);
  }

  /** Запись сформированного документа в журнал ребёнка внутри транзакции вызывающего. */
  async recordGeneratedInTx(
    tx: Prisma.TransactionClient,
    params: {
      userId: string;
      client: ClientInfo;
      organizationId: string;
      branchId: string | null;
      childId: string;
      childCode: string;
      template: { id: string; type: DocumentTemplateType };
      version: { id: string; version: number };
      text: string;
      pdf: Buffer;
      key: string;
      values: Partial<Record<TemplatePlaceholder, string | null>>;
      operationRef: string;
      auditExtra?: Record<string, unknown>;
    },
  ): Promise<string> {
    const typeLabel = DOCUMENT_TEMPLATE_TYPE_LABELS[params.template.type];
    const stored = await tx.storedFile.create({
      data: {
        organizationId: params.organizationId,
        storageKey: params.key,
        originalName: `${typeLabel} ${params.childCode} ${todayIso()}.pdf`,
        contentType: 'application/pdf',
        sizeBytes: params.pdf.length,
        checksumSha256: createHash('sha256').update(params.pdf).digest('hex'),
        category: 'generated-document',
        uploadedById: params.userId,
      },
    });
    const doc = await tx.generatedDocument.create({
      data: {
        organizationId: params.organizationId,
        templateId: params.template.id,
        templateVersionId: params.version.id,
        templateVersion: params.version.version,
        type: params.template.type,
        childId: params.childId,
        branchId: params.branchId,
        relatedOperationRef: params.operationRef,
        renderedContent: params.text,
        data: params.values as Prisma.InputJsonValue,
        fileId: stored.id,
        generatedById: params.userId,
      },
    });
    await this.audit.record(
      {
        actorUserId: params.userId,
        action: 'child.document_generated',
        entityType: 'Child',
        entityId: params.childId,
        organizationId: params.organizationId,
        branchId: params.branchId,
        data: {
          generatedDocumentId: doc.id,
          type: params.template.type,
          templateId: params.template.id,
          templateVersion: params.version.version,
          ...params.auditExtra,
        },
        client: params.client,
      },
      tx,
    );
    return doc.id;
  }

  /** Поток PDF сформированного документа (проверка прав — на вызывающем). */
  async openGeneratedPdf(id: string) {
    const doc = await this.prisma.generatedDocument.findUnique({
      where: { id },
      include: { file: true },
    });
    if (!doc) throw AppException.notFound('Документ не найден');
    const object = await this.storage.getObjectStream(doc.file.storageKey);
    return { ...object, fileName: doc.file.originalName };
  }

  private async generatedView(id: string, memoTaskId?: string): Promise<GeneratedDocumentView> {
    const d = await this.prisma.generatedDocument.findUniqueOrThrow({
      where: { id },
      include: GENERATED_INCLUDE,
    });
    return toGeneratedView(d, memoTaskId);
  }

  private assertReadGenerated(
    ctx: AccessContext,
    scope: { id: string; organizationId: string; branchIds: string[] },
  ) {
    const ok =
      this.policy.canAccessChild(ctx, PERMISSIONS.DOCUMENTS_READ, scope) ||
      this.policy.canAccessChild(ctx, PERMISSIONS.DOCUMENTS_GENERATE, scope);
    if (!ok) throw AppException.forbidden('Нет права на просмотр документов');
  }

  async listForChild(ctx: AccessContext, childId: string): Promise<GeneratedDocumentView[]> {
    const scope = await this.policy.assertChild(ctx, childId);
    this.assertReadGenerated(ctx, scope);
    const rows = await this.prisma.generatedDocument.findMany({
      where: { childId },
      orderBy: { generatedAt: 'desc' },
      include: GENERATED_INCLUDE,
    });
    return rows.map((d) => toGeneratedView(d));
  }

  /**
   * Этап документа (ТЗ 2.1.8, пометка «скачать, подписать, печать — ДА»): «Готов к печати» —
   * только для формы, утверждённой заказчиком; «Подписан» — подтверждение сотрудником факта
   * подписи на бумаге с комментарием. Автоматически «Подписан» не ставится, ЭЦП нет (Q-D2).
   */
  async setStage(
    ctx: AccessContext,
    user: RequestUser,
    childId: string,
    id: string,
    dto: DocumentStageInput,
    client: ClientInfo,
  ): Promise<GeneratedDocumentView> {
    const scope = await this.policy.assertChild(ctx, childId, PERMISSIONS.DOCUMENTS_GENERATE);
    const doc = await this.prisma.generatedDocument.findFirst({
      where: { id, childId },
      include: { template: { select: { isOfficial: true } } },
    });
    if (!doc) throw AppException.notFound('Документ не найден');
    if (doc.status !== 'ACTIVE') throw AppException.conflict('Документ в архиве');
    const note = dto.note?.trim() || null;
    const now = new Date();
    let data: Prisma.GeneratedDocumentUncheckedUpdateManyInput;
    if (dto.stage === 'READY_TO_PRINT') {
      if (doc.stage !== 'GENERATED') throw AppException.conflict('Документ уже отмечен');
      if (!doc.template.isOfficial)
        throw AppException.conflict(
          'Документ сформирован по неутверждённой форме: к печати как официальный не готовится',
        );
      data = { stage: 'READY_TO_PRINT', readyAt: now, readyById: user.id };
    } else {
      if (doc.stage !== 'READY_TO_PRINT')
        throw AppException.conflict('Подпись отмечается после статуса «Готов к печати»');
      if (!note)
        throw AppException.badRequest('Укажите, кем и как подписан документ (оригинал на бумаге)');
      data = { stage: 'SIGNED', signedAt: now, signedById: user.id, signatureNote: note };
    }
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.generatedDocument.updateMany({
        where: { id, stage: doc.stage },
        data,
      });
      if (updated.count !== 1) throw AppException.conflict('Документ изменился. Обновите список.');
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'child.generated_document_stage',
          entityType: 'Child',
          entityId: childId,
          organizationId: scope.organizationId,
          branchId: doc.branchId,
          data: { generatedDocumentId: id, stage: { from: doc.stage, to: dto.stage }, note },
          client,
        },
        tx,
      );
    });
    return this.generatedView(id);
  }

  async download(
    ctx: AccessContext,
    user: RequestUser,
    childId: string,
    id: string,
    client: ClientInfo,
  ) {
    const scope = await this.policy.assertChild(ctx, childId);
    this.assertReadGenerated(ctx, scope);
    const doc = await this.prisma.generatedDocument.findFirst({
      where: { id, childId },
      include: { file: true },
    });
    if (!doc) throw AppException.notFound('Документ не найден');
    const object = await this.storage.getObjectStream(doc.file.storageKey);
    await this.audit.record({
      actorUserId: user.id,
      action: 'child.generated_document_downloaded',
      entityType: 'Child',
      entityId: childId,
      organizationId: scope.organizationId,
      branchId: doc.branchId,
      data: { generatedDocumentId: id },
      client,
    });
    return { ...object, contentType: 'application/pdf', fileName: doc.file.originalName };
  }
}
