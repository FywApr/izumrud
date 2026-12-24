import { Injectable } from '@nestjs/common';
import { PERMISSIONS, type PaymentMethodView } from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { FinanceCore, person } from './finance-core.js';

/**
 * Справочник способов оплаты (ТЗ 2.2.7): добавление и редактирование без разработчика, архив без
 * удаления истории. Фильтры и отчёты берут список из справочника, не из кода интерфейса.
 */
@Injectable()
export class PaymentMethodsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly core: FinanceCore,
    private readonly audit: AuditService,
  ) {}

  async list(ctx: AccessContext, organizationId?: string): Promise<PaymentMethodView[]> {
    const orgs = await this.core.organizationsFor(ctx, PERMISSIONS.FINANCE_READ);
    const manage = await this.core.organizationsFor(
      ctx,
      PERMISSIONS.FINANCE_PAYMENT_METHODS_MANAGE,
    );
    const allowed = [...new Set([...orgs, ...manage])].filter(
      (o) => !organizationId || o === organizationId,
    );
    const rows = await this.prisma.paymentMethod.findMany({
      where: { organizationId: { in: allowed } },
      include: { createdBy: person, _count: { select: { payments: true } } },
      orderBy: [{ status: 'asc' }, { name: 'asc' }],
    });
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      channel: r.channel,
      status: r.status,
      requiresReference: r.requiresReference,
      paymentsCount: r._count.payments,
      createdBy: r.createdBy,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    }));
  }

  async create(
    ctx: AccessContext,
    user: RequestUser,
    dto: {
      organizationId: string;
      name: string;
      channel?: string | null;
      requiresReference?: boolean;
    },
    client: ClientInfo,
  ) {
    if (
      !ctx.canAccess(PERMISSIONS.FINANCE_PAYMENT_METHODS_MANAGE, {
        organizationId: dto.organizationId,
      })
    )
      throw AppException.forbidden();
    const name = dto.name.trim();
    if (!name) throw AppException.validation([{ field: 'name', messages: ['Укажите название'] }]);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const row = await tx.paymentMethod.create({
          data: {
            organizationId: dto.organizationId,
            name,
            channel: dto.channel?.trim() || null,
            requiresReference: dto.requiresReference ?? false,
            createdById: user.id,
          },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'finance.payment_method_created',
            entityType: 'PaymentMethod',
            entityId: row.id,
            organizationId: dto.organizationId,
            after: {
              name: row.name,
              channel: row.channel,
              status: row.status,
              requiresReference: row.requiresReference,
            },
            client,
          },
          tx,
        );
        return row;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
        throw AppException.conflict('Способ оплаты с таким названием уже есть');
      throw error;
    }
  }

  async update(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: {
      name?: string;
      channel?: string | null;
      status?: 'ACTIVE' | 'ARCHIVED';
      requiresReference?: boolean;
    },
    client: ClientInfo,
  ) {
    const row = await this.prisma.paymentMethod.findUnique({ where: { id } });
    if (!row) throw AppException.notFound('Способ оплаты не найден');
    if (
      !ctx.canAccess(PERMISSIONS.FINANCE_PAYMENT_METHODS_MANAGE, {
        organizationId: row.organizationId,
      })
    )
      throw AppException.notFound('Способ оплаты не найден');
    const data: Prisma.PaymentMethodUpdateInput = {};
    if (dto.name !== undefined) {
      const name = dto.name.trim();
      if (!name) throw AppException.validation([{ field: 'name', messages: ['Укажите название'] }]);
      data.name = name;
    }
    if (dto.channel !== undefined) data.channel = dto.channel?.trim() || null;
    if (dto.status !== undefined) data.status = dto.status;
    if (dto.requiresReference !== undefined) data.requiresReference = dto.requiresReference;
    try {
      return await this.prisma.$transaction(async (tx) => {
        const next = await tx.paymentMethod.update({ where: { id }, data });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'finance.payment_method_updated',
            entityType: 'PaymentMethod',
            entityId: id,
            organizationId: row.organizationId,
            before: {
              name: row.name,
              channel: row.channel,
              status: row.status,
              requiresReference: row.requiresReference,
            },
            after: {
              name: next.name,
              channel: next.channel,
              status: next.status,
              requiresReference: next.requiresReference,
            },
            client,
          },
          tx,
        );
        return next;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
        throw AppException.conflict('Способ оплаты с таким названием уже есть');
      throw error;
    }
  }

  /** История изменений — из журнала аудита (автор, дата, прежние и новые значения). */
  async history(ctx: AccessContext, id: string) {
    const row = await this.prisma.paymentMethod.findUnique({
      where: { id },
      select: { organizationId: true },
    });
    if (!row) throw AppException.notFound('Способ оплаты не найден');
    const orgs = await this.core.organizationsFor(ctx, PERMISSIONS.FINANCE_READ);
    if (!orgs.includes(row.organizationId)) throw AppException.notFound('Способ оплаты не найден');
    const logs = await this.prisma.auditLog.findMany({
      where: { entityType: 'PaymentMethod', entityId: id },
      orderBy: { createdAt: 'desc' },
      include: { actor: person },
    });
    return logs.map((l) => ({
      id: l.id,
      action: l.action,
      diff: l.diff,
      actor: l.actor,
      createdAt: l.createdAt.toISOString(),
    }));
  }
}
