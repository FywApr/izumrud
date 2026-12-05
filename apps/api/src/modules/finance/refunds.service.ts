import { Injectable } from '@nestjs/common';
import { PERMISSIONS, type RefundBasis, type RefundStatus, type RefundView } from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import type { UploadedFileLike } from '../children-parents/shared/file-validation.js';
import { ChargesService } from './charges.service.js';
import { money, parseMoney } from './domain/money.js';
import { FinanceCore, childView, person } from './finance-core.js';
import { FinanceFiles } from './finance-files.js';

const REFUND_INCLUDE = {
  child: { select: { id: true, lastName: true, firstName: true, middleName: true, code: true } },
  sourcePayment: { select: { id: true, number: true } },
  sourceCharge: { select: { id: true, number: true } },
  bankOperation: { select: { id: true, externalId: true } },
  application: { select: { id: true, originalName: true } },
  requestedBy: person,
  completedBy: person,
} satisfies Prisma.RefundInclude;

type RefundRow = Prisma.RefundGetPayload<{ include: typeof REFUND_INCLUDE }>;

/**
 * Возвраты (ТЗ 2.2.12, 2.2.18): связь с исходной операцией и основанием обязательна. Ожидающий
 * возврат резервирует сумму на лицевом счёте — она не расходуется на услуги. «Выполнен» — только
 * после подтверждения сотрудником фактического движения денег: банковской выплаты система не делает.
 */
@Injectable()
export class RefundsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly core: FinanceCore,
    private readonly files: FinanceFiles,
    private readonly charges: ChargesService,
    private readonly audit: AuditService,
  ) {}

  async create(
    ctx: AccessContext,
    user: RequestUser,
    dto: {
      childId: string;
      amount: string;
      basis: RefundBasis;
      reason: string;
      sourcePaymentId?: string | null;
      sourceChargeId?: string | null;
      taskId?: string | null;
      requestKey: string;
    },
    file: UploadedFileLike | undefined,
    client: ClientInfo,
  ): Promise<RefundView> {
    const repeat = await this.prisma.refund.findUnique({
      where: { requestKey: dto.requestKey },
      select: { id: true },
    });
    if (repeat) return this.get(ctx, repeat.id);
    const child = await this.core.childInScope(
      ctx,
      PERMISSIONS.FINANCE_REFUNDS_MANAGE,
      dto.childId,
    );
    let amount;
    try {
      amount = parseMoney(dto.amount);
    } catch (error) {
      throw AppException.validation([{ field: 'amount', messages: [(error as Error).message] }]);
    }
    const reason = dto.reason?.trim();
    if (!reason)
      throw AppException.validation([{ field: 'reason', messages: ['Укажите основание'] }]);
    if (!dto.sourcePaymentId && !dto.sourceChargeId)
      throw AppException.validation([
        { field: 'sourcePaymentId', messages: ['Укажите исходную оплату или начисление'] },
      ]);
    if (dto.sourcePaymentId) {
      const p = await this.prisma.payment.findUnique({
        where: { id: dto.sourcePaymentId },
        select: { childId: true },
      });
      if (!p || p.childId !== child.id)
        throw AppException.badRequest('Исходная оплата относится к другому ребёнку');
    }
    if (dto.sourceChargeId) {
      const c = await this.prisma.charge.findUnique({
        where: { id: dto.sourceChargeId },
        select: { childId: true },
      });
      if (!c || c.childId !== child.id)
        throw AppException.badRequest('Исходное начисление относится к другому ребёнку');
    }
    const branchId = child.branchIds[0] ?? null;
    const upload = await this.files.prepare(
      file,
      { organizationId: child.organizationId, branchId },
      'refund-applications',
    );
    try {
      const id = await this.prisma.$transaction(async (tx) => {
        await this.core.lockChild(tx, child.id);
        const again = await tx.refund.findUnique({
          where: { requestKey: dto.requestKey },
          select: { id: true },
        });
        if (again) return again.id;
        const t = await this.core.accountTotals(tx, child.id);
        // Не больше доступного остатка: зарезервированное и уже возвращённое повторно не возвращается.
        if (amount.gt(t.available))
          throw AppException.badRequest(
            `Доступно к возврату ${money(t.available)} ₸ (с учётом резерва)`,
          );
        const task = dto.taskId
          ? await this.charges.linkableTask(tx, dto.taskId, child.id, 'REFUND')
          : null;
        const applicationFileId = upload
          ? await this.files.record(tx, upload, child.organizationId, 'refund-application', user.id)
          : null;
        const row = await tx.refund.create({
          data: {
            organizationId: child.organizationId,
            branchId,
            childId: child.id,
            amount,
            basis: dto.basis,
            reason,
            sourcePaymentId: dto.sourcePaymentId ?? null,
            sourceChargeId: dto.sourceChargeId ?? null,
            applicationFileId,
            requestKey: dto.requestKey,
            taskId: task?.id ?? null,
            requestedById: user.id,
          },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'finance.refund_requested',
            entityType: 'Refund',
            entityId: row.id,
            organizationId: child.organizationId,
            branchId,
            data: {
              number: row.number,
              childId: child.id,
              amount: money(amount),
              basis: dto.basis,
              reason,
              reserved: true,
            },
            client,
          },
          tx,
        );
        return row.id;
      });
      return this.get(ctx, id);
    } catch (error) {
      await this.files.discard(upload);
      throw error;
    }
  }

  /** «Выполнен» — после подтверждения фактического движения денег (номер документа/комментарий). */
  async complete(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    note: string,
    client: ClientInfo,
  ) {
    const r = await this.load(ctx, id, PERMISSIONS.FINANCE_REFUNDS_MANAGE);
    const text = note?.trim();
    if (!text)
      throw AppException.validation([
        { field: 'note', messages: ['Укажите подтверждение выплаты (документ, дата, способ)'] },
      ]);
    await this.prisma.$transaction(async (tx) => {
      if (r.childId) await this.core.lockChild(tx, r.childId);
      const updated = await tx.refund.updateMany({
        where: { id, status: 'PENDING' },
        data: {
          status: 'DONE',
          completedAt: new Date(),
          completedById: user.id,
          completionNote: text,
        },
      });
      if (updated.count !== 1) throw AppException.conflict('Возврат уже обработан');
      if (r.taskId) {
        const task = await tx.task.findUnique({
          where: { id: r.taskId },
          select: { status: true, financialOperationRef: true },
        });
        if (
          task &&
          !task.financialOperationRef &&
          ['SUBMITTED', 'IN_PROGRESS', 'ON_APPROVAL'].includes(task.status)
        )
          await this.charges.completeTask(tx, r.taskId, task.status, id, user.id);
      }
      if (r.bankOperationId)
        await tx.bankOperation.update({
          where: { id: r.bankOperationId },
          data: { status: 'REFUNDED', processedById: user.id, processedAt: new Date() },
        });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'finance.refund_completed',
          entityType: 'Refund',
          entityId: id,
          organizationId: r.organizationId,
          branchId: r.branchId,
          data: { number: r.number, amount: money(r.amount), note: text },
          client,
        },
        tx,
      );
    });
    return this.get(ctx, id);
  }

  async cancel(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    reason: string,
    client: ClientInfo,
  ) {
    const r = await this.load(ctx, id, PERMISSIONS.FINANCE_REFUNDS_MANAGE);
    const text = reason?.trim();
    if (!text)
      throw AppException.validation([{ field: 'reason', messages: ['Укажите причину отмены'] }]);
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.refund.updateMany({
        where: { id, status: 'PENDING' },
        data: {
          status: 'CANCELLED',
          cancelledAt: new Date(),
          cancelledById: user.id,
          cancelReason: text,
        },
      });
      if (updated.count !== 1) throw AppException.conflict('Возврат уже обработан');
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'finance.refund_cancelled',
          entityType: 'Refund',
          entityId: id,
          organizationId: r.organizationId,
          branchId: r.branchId,
          data: { number: r.number, reason: text, releasedReserve: money(r.amount) },
          client,
        },
        tx,
      );
    });
    return this.get(ctx, id);
  }

  async list(
    ctx: AccessContext,
    q: { childId?: string; branchId?: string; status?: RefundStatus; from?: string; to?: string },
  ): Promise<RefundView[]> {
    const scope = this.core.branchWhere(ctx, PERMISSIONS.FINANCE_READ);
    const orgs = await this.core.organizationsFor(ctx, PERMISSIONS.FINANCE_READ);
    if (!scope) throw AppException.forbidden();
    const s = ctx.scopeFilter(PERMISSIONS.FINANCE_READ);
    const where: Prisma.RefundWhereInput = {
      ...(s.kind === 'scoped'
        ? { OR: [{ organizationId: { in: s.organizationIds } }, { branchId: { in: s.branchIds } }] }
        : { organizationId: { in: orgs } }),
      ...(q.childId ? { childId: q.childId } : {}),
      ...(q.branchId ? { branchId: q.branchId } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.from || q.to
        ? {
            requestedAt: {
              ...(q.from ? { gte: new Date(`${q.from}T00:00:00+05:00`) } : {}),
              ...(q.to ? { lte: new Date(`${q.to}T23:59:59.999+05:00`) } : {}),
            },
          }
        : {}),
    };
    const rows = await this.prisma.refund.findMany({
      where,
      include: REFUND_INCLUDE,
      orderBy: { requestedAt: 'desc' },
      take: 500,
    });
    const branches = await this.prisma.branch.findMany({
      where: { id: { in: rows.map((r) => r.branchId).filter((x): x is string => Boolean(x)) } },
      select: { id: true, name: true },
    });
    const bm = new Map(branches.map((b) => [b.id, b]));
    return rows.map((r) => this.view(r, r.branchId ? (bm.get(r.branchId) ?? null) : null));
  }

  async get(ctx: AccessContext, id: string): Promise<RefundView> {
    const r = await this.prisma.refund.findUnique({ where: { id }, include: REFUND_INCLUDE });
    if (!r) throw AppException.notFound('Возврат не найден');
    this.core.assertResource(ctx, PERMISSIONS.FINANCE_READ, r);
    const branch = r.branchId
      ? await this.prisma.branch.findUnique({
          where: { id: r.branchId },
          select: { id: true, name: true },
        })
      : null;
    return this.view(r, branch);
  }

  async application(ctx: AccessContext, id: string) {
    const r = await this.prisma.refund.findUnique({
      where: { id },
      include: { application: true },
    });
    if (!r || !r.application) throw AppException.notFound('Заявление не найдено');
    this.core.assertResource(ctx, PERMISSIONS.FINANCE_READ, r);
    const object = await this.files.stream(r.application.storageKey);
    return {
      stream: object.stream,
      contentType: r.application.contentType,
      fileName: r.application.originalName,
    };
  }

  private async load(
    ctx: AccessContext,
    id: string,
    permission: typeof PERMISSIONS.FINANCE_REFUNDS_MANAGE,
  ) {
    const r = await this.prisma.refund.findUnique({ where: { id } });
    if (!r) throw AppException.notFound('Возврат не найден');
    this.core.assertResource(ctx, permission, r);
    return r;
  }

  private view(r: RefundRow, branch: { id: string; name: string } | null): RefundView {
    return {
      id: r.id,
      number: r.number,
      child: r.child ? childView(r.child) : null,
      branch,
      amount: money(r.amount),
      basis: r.basis,
      reason: r.reason,
      status: r.status,
      source: r.sourcePayment
        ? { type: 'PAYMENT', id: r.sourcePayment.id, number: r.sourcePayment.number }
        : r.sourceCharge
          ? { type: 'CHARGE', id: r.sourceCharge.id, number: r.sourceCharge.number }
          : {
              type: 'BANK_OPERATION',
              id: r.bankOperation?.id ?? '',
              number: r.bankOperation?.externalId ?? null,
            },
      application: r.application
        ? { fileId: r.application.id, name: r.application.originalName }
        : null,
      requestedBy: r.requestedBy,
      requestedAt: r.requestedAt.toISOString(),
      completedBy: r.completedBy,
      completedAt: r.completedAt?.toISOString() ?? null,
      completionNote: r.completionNote,
      cancelReason: r.cancelReason,
      taskId: r.taskId,
    };
  }
}
