import { Injectable, Logger } from '@nestjs/common';
import {
  DOCUMENT_TEMPLATE_TYPE_LABELS,
  EXPULSION_DOCUMENT_TYPES,
  PERMISSIONS,
  type ExpulsionDocumentState,
  type ExpulsionView,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { ChildrenAccessPolicy } from '../../children-parents/shared/access.policy.js';
import { dateOnly } from '../../children-parents/shared/normalize.js';
import { DocumentTemplatesService } from '../../document-templates/document-templates.service.js';

const EXPULSION_INCLUDE = {
  branch: { select: { id: true, name: true } },
  createdBy: { select: { id: true, fullName: true } },
  services: { select: { id: true } },
  documents: { select: { id: true, type: true } },
} satisfies Prisma.ChildExpulsionInclude;
type ExpulsionRow = Prisma.ChildExpulsionGetPayload<{ include: typeof EXPULSION_INCLUDE }>;

const ru = (iso: string) => iso.split('-').reverse().join('.');

/**
 * Документы полного отчисления (ТЗ 2.1.8, 2.1.30): «Приказ на отчисление» и «Открепительный
 * лист» формируются существующим механизмом шаблонов автоматически — только по шаблонам,
 * утверждённым заказчиком. Технический образец как официальный не применяется (Q-D1): в этом
 * случае состояние «Требуется шаблон заказчика». Один документ типа на отчисление гарантирует
 * уникальный индекс БД — повтор операции дублей не создаёт.
 */
@Injectable()
export class ExpulsionsService {
  private readonly logger = new Logger(ExpulsionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: ChildrenAccessPolicy,
    private readonly documents: DocumentTemplatesService,
  ) {}

  private async states(row: ExpulsionRow): Promise<ExpulsionDocumentState[]> {
    const result: ExpulsionDocumentState[] = [];
    for (const type of EXPULSION_DOCUMENT_TYPES) {
      const doc = row.documents.find((d) => d.type === type);
      if (doc) {
        result.push({ type, status: 'GENERATED', generatedDocumentId: doc.id, message: null });
        continue;
      }
      const template = await this.documents.officialTemplate(row.organizationId, type);
      result.push(
        template
          ? {
              type,
              status: 'FAILED',
              generatedDocumentId: null,
              message: 'Документ не сформирован — повторите формирование',
            }
          : {
              type,
              status: 'TEMPLATE_REQUIRED',
              generatedDocumentId: null,
              message: `Нет утверждённого заказчиком шаблона «${DOCUMENT_TEMPLATE_TYPE_LABELS[type]}». Технический образец автоматически не применяется.`,
            },
      );
    }
    return result;
  }

  private async toView(row: ExpulsionRow): Promise<ExpulsionView> {
    return {
      id: row.id,
      expelledOn: dateOnly(row.expelledOn),
      reason: row.reason,
      branch: row.branch,
      closedServiceIds: row.services.map((s) => s.id),
      financeStatus: row.financeStatus,
      documents: await this.states(row),
      createdBy: row.createdBy,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async view(id: string): Promise<ExpulsionView> {
    return this.toView(
      await this.prisma.childExpulsion.findUniqueOrThrow({
        where: { id },
        include: EXPULSION_INCLUDE,
      }),
    );
  }

  /** Отчисления ребёнка в области services.read (по филиалу отчисления). */
  async listForChild(ctx: AccessContext, childId: string): Promise<ExpulsionView[]> {
    const rows = await this.prisma.childExpulsion.findMany({
      where: { childId },
      orderBy: { createdAt: 'desc' },
      include: EXPULSION_INCLUDE,
    });
    const visible = rows.filter((r) =>
      ctx.canAccess(PERMISSIONS.SERVICES_READ, {
        organizationId: r.organizationId,
        branchId: r.branchId,
      }),
    );
    return Promise.all(visible.map((r) => this.toView(r)));
  }

  /**
   * Формирует недостающие документы отчисления по утверждённым шаблонам. Ошибка формирования
   * не откатывает отчисление (оно уже сохранено) — состояние «повторите формирование».
   */
  async generateDocuments(
    ctx: AccessContext,
    user: RequestUser,
    expulsionId: string,
    client: ClientInfo,
  ): Promise<void> {
    const row = await this.prisma.childExpulsion.findUniqueOrThrow({
      where: { id: expulsionId },
      include: EXPULSION_INCLUDE,
    });
    for (const type of EXPULSION_DOCUMENT_TYPES) {
      if (row.documents.some((d) => d.type === type)) continue;
      const template = await this.documents.officialTemplate(row.organizationId, type);
      if (!template) continue;
      try {
        await this.documents.generate(
          ctx,
          user,
          {
            templateId: template.id,
            childId: row.childId,
            branchId: row.branchId,
            basis: row.reason,
            relatedOperationRef: `Отчисление с ${ru(dateOnly(row.expelledOn))}`,
          },
          client,
          { permission: PERMISSIONS.SERVICES_EXPEL, expulsionId: row.id },
        );
      } catch (error) {
        // Параллельный повтор: документ уже сформирован (уникальный индекс) — не ошибка.
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
          continue;
        this.logger.warn(
          `Документ отчисления ${type} не сформирован (expulsion ${row.id}): ${
            error instanceof Error ? error.message : 'ошибка'
          }`,
        );
      }
    }
  }

  /** Повтор формирования (например, после утверждения шаблона заказчиком). */
  async retryDocuments(
    ctx: AccessContext,
    user: RequestUser,
    childId: string,
    expulsionId: string,
    client: ClientInfo,
  ): Promise<ExpulsionView> {
    await this.policy.assertChild(ctx, childId);
    const row = await this.prisma.childExpulsion.findFirst({ where: { id: expulsionId, childId } });
    if (
      !row ||
      !ctx.canAccess(PERMISSIONS.SERVICES_READ, {
        organizationId: row.organizationId,
        branchId: row.branchId,
      })
    )
      throw AppException.notFound('Отчисление не найдено');
    if (
      !ctx.canAccess(PERMISSIONS.SERVICES_EXPEL, {
        organizationId: row.organizationId,
        branchId: row.branchId,
      })
    )
      throw AppException.forbidden();
    await this.generateDocuments(ctx, user, expulsionId, client);
    return this.view(expulsionId);
  }
}
