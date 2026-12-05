import { Injectable } from '@nestjs/common';
import { PERMISSIONS, type InvoiceView } from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { ZERO, money } from './domain/money.js';
import { FinanceCore, childView, person, ym } from './finance-core.js';

/**
 * Единый счёт к оплате по ребёнку с расшифровкой по услугам, периодам и начислениям (ТЗ 2.2.10).
 * Снимок неизменяем; уникальный номер счёта — первый ключ банковского сопоставления (ТЗ 2.2.21).
 */
@Injectable()
export class InvoicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly core: FinanceCore,
    private readonly audit: AuditService,
  ) {}

  async create(
    ctx: AccessContext,
    user: RequestUser,
    childId: string,
    client: ClientInfo,
  ): Promise<InvoiceView> {
    const child = await this.core.childInScope(ctx, PERMISSIONS.FINANCE_PAYMENTS_CREATE, childId);
    const states = (await this.core.chargeStates(this.prisma, { childId })).filter((s) =>
      s.remaining.gt(0),
    );
    if (!states.length) throw AppException.conflict('Нет неоплаченных начислений — счёт не нужен');
    const titles = await this.prisma.charge.findMany({
      where: { id: { in: states.map((s) => s.id) } },
      select: { id: true, tariff: { select: { name: true } } },
    });
    const tm = new Map(titles.map((t) => [t.id, t.tariff.name]));
    const lines = states.map((s) => ({
      chargeId: s.id,
      number: s.number,
      period: ym(s.period),
      title: tm.get(s.id) ?? '',
      remaining: money(s.remaining),
    }));
    const amount = states.reduce((a, s) => a.add(s.remaining), ZERO);
    const row = await this.prisma.$transaction(async (tx) => {
      const inv = await tx.paymentInvoice.create({
        data: {
          organizationId: child.organizationId,
          childId,
          amount,
          lines: lines as unknown as Prisma.InputJsonValue,
          createdById: user.id,
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'finance.invoice_created',
          entityType: 'Child',
          entityId: childId,
          organizationId: child.organizationId,
          data: { invoiceId: inv.id, number: inv.number, amount: money(amount) },
          client,
        },
        tx,
      );
      return inv;
    });
    return this.get(ctx, row.id);
  }

  async list(ctx: AccessContext, childId: string): Promise<InvoiceView[]> {
    await this.core.childInScope(ctx, PERMISSIONS.FINANCE_READ, childId);
    const rows = await this.prisma.paymentInvoice.findMany({
      where: { childId },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    return Promise.all(rows.map((r) => this.get(ctx, r.id)));
  }

  async get(ctx: AccessContext, id: string): Promise<InvoiceView> {
    const r = await this.prisma.paymentInvoice.findUnique({
      where: { id },
      include: {
        child: {
          select: { id: true, lastName: true, firstName: true, middleName: true, code: true },
        },
        createdBy: person,
      },
    });
    if (!r) throw AppException.notFound('Счёт не найден');
    await this.core.childInScope(ctx, PERMISSIONS.FINANCE_READ, r.childId);
    return {
      id: r.id,
      number: r.number,
      child: childView(r.child),
      amount: money(r.amount),
      lines: r.lines as unknown as InvoiceView['lines'],
      createdAt: r.createdAt.toISOString(),
      author: r.createdBy,
    };
  }
}
