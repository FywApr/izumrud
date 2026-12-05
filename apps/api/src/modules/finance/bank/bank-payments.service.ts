import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  PERMISSIONS,
  type BankOperationStatus,
  type BankOperationView,
  type MatchBasis,
  type NormalizedBankOperation,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AuditService } from '../../audit/audit.service.js';
import { PiiCryptoService } from '../../children-parents/shared/pii-crypto.service.js';
import {
  extractReferences,
  maskIin,
  matchOperation,
  type MatchCandidates,
} from '../domain/matching.js';
import { D, money, parseMoney } from '../domain/money.js';
import { FinanceCore, asDate, childView, dateOnly, person, today } from '../finance-core.js';
import { FinanceOps } from '../finance-ops.js';
import { BANK_ADAPTERS, BankAdapter, bankStatus } from './bank-adapter.js';

const OP_INCLUDE = {
  suggestedChild: {
    select: { id: true, lastName: true, firstName: true, middleName: true, code: true },
  },
  child: { select: { id: true, lastName: true, firstName: true, middleName: true, code: true } },
  payment: { select: { id: true, number: true } },
  processedBy: person,
  events: { include: { actor: person }, orderBy: { createdAt: 'asc' } },
} satisfies Prisma.BankOperationInclude;
type OpRow = Prisma.BankOperationGetPayload<{ include: typeof OP_INCLUDE }>;

/**
 * Получение → нормализация (адаптер) → сопоставление → проведение → разбор исключений
 * (ТЗ 2.2.20–2.2.21). Банковский идентификатор операции (UNIQUE источник × ID) защищает от
 * повторного зачисления, в т.ч. после ручной привязки и повторного импорта.
 */
@Injectable()
export class BankPaymentsService {
  private readonly logger = new Logger(BankPaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly core: FinanceCore,
    private readonly ops: FinanceOps,
    private readonly pii: PiiCryptoService,
    private readonly audit: AuditService,
    @Inject(BANK_ADAPTERS) private readonly adapters: BankAdapter[],
  ) {}

  status() {
    return bankStatus(this.adapters);
  }

  /** Фоновый опрос подключённых адаптеров. Без адаптеров — ничего не делает. */
  async poll(since = new Date(Date.now() - 3 * 86_400_000)) {
    let imported = 0;
    for (const adapter of this.adapters) {
      try {
        const ops = await adapter.fetch(since);
        imported += (await this.import(adapter.organizationId, ops)).created;
      } catch (error) {
        this.logger.warn(
          { adapter: adapter.code, err: error },
          'Ошибка получения банковских операций',
        );
      }
    }
    return { imported };
  }

  /** Импорт нормализованных операций (адаптер или явно маркированные тестовые операции). */
  async import(organizationId: string, ops: readonly NormalizedBankOperation[]) {
    let created = 0;
    let duplicates = 0;
    for (const op of ops) {
      const exists = await this.prisma.bankOperation.findUnique({
        where: { source_externalId: { source: op.source, externalId: op.externalId } },
        select: { id: true },
      });
      if (exists) {
        duplicates++;
        continue;
      }
      const amount = parseMoney(op.amount);
      const row = await this.prisma.bankOperation
        .create({
          data: {
            organizationId,
            source: op.source,
            externalId: op.externalId,
            amount,
            operationDate: asDate(op.operationDate),
            purpose: maskIin(op.purpose),
            payerName: op.payerName,
            payerIinHash: op.payerIin ? this.pii.hashIin(op.payerIin) : null,
            invoiceNumber: op.invoiceNumber,
            methodId: op.methodId,
            isTest: op.isTest,
            events: {
              create: { action: 'imported', comment: op.isTest ? 'Тестовая операция' : null },
            },
          },
        })
        .catch((error: unknown) => {
          if ((error as { code?: string }).code === 'P2002') return null; // параллельный импорт
          throw error;
        });
      if (!row) {
        duplicates++;
        continue;
      }
      created++;
      const match = matchOperation(await this.candidates(organizationId, op));
      if (match.matched) {
        await this.post(row.id, match.childId, match.basis, match.note, null);
      } else {
        await this.prisma.bankOperationEvent.create({
          data: { operationId: row.id, action: 'unmatched', comment: match.note },
        });
        if (match.suggestedChildId)
          await this.prisma.bankOperation.update({
            where: { id: row.id },
            data: { suggestedChildId: match.suggestedChildId },
          });
      }
    }
    return { created, duplicates };
  }

  /** Кандидаты сопоставления: счёт, код ребёнка, ИИН ребёнка (HMAC), ИИН родителя (не хранится). */
  private async candidates(
    organizationId: string,
    op: NormalizedBankOperation,
  ): Promise<MatchCandidates> {
    const refs = extractReferences(op.purpose);
    const invoiceNumbers = [
      ...new Set([op.invoiceNumber, ...refs.invoiceNumbers].filter((x): x is string => Boolean(x))),
    ];
    const invoice = invoiceNumbers.length
      ? await this.prisma.paymentInvoice.findFirst({
          where: { organizationId, number: { in: invoiceNumbers.map((n) => n.toUpperCase()) } },
          select: { childId: true },
        })
      : null;
    const byCode = refs.childCodes.length
      ? await this.prisma.child.findMany({
          where: { organizationId, code: { in: refs.childCodes } },
          select: { id: true },
        })
      : [];
    const iins = [...new Set([op.payerIin, ...refs.iins].filter((x): x is string => Boolean(x)))];
    const byIin = iins.length
      ? await this.prisma.child.findMany({
          where: { organizationId, iinHash: { in: iins.map((i) => this.pii.hashIin(i)) } },
          select: { id: true },
        })
      : [];
    return {
      invoiceChildId: invoice?.childId ?? null,
      childCodeIds: byCode.map((c) => c.id),
      childIinIds: byIin.map((c) => c.id),
      // ИИН родителей в системе не хранится (модуль «Дети и родители») — сопоставление недоступно.
      parentIinLinks: [],
    };
  }

  /**
   * Проведение: платёж (источник «Банк») один раз на операцию — условный переход из UNMATCHED и
   * UNIQUE `payments.bank_operation_id`. Распределение — по порядку ТЗ 2.2.10.
   */
  private async post(
    operationId: string,
    childId: string,
    basis: MatchBasis,
    note: string,
    user: RequestUser | null,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const op = await tx.bankOperation.findUniqueOrThrow({ where: { id: operationId } });
      if (op.status !== 'UNMATCHED') throw AppException.conflict('Операция уже разобрана');
      const child = await this.core.lockChild(tx, childId);
      if (child.organizationId !== op.organizationId)
        throw AppException.badRequest('Ребёнок другой организации');
      const method =
        (op.methodId && (await tx.paymentMethod.findUnique({ where: { id: op.methodId } }))) ||
        (await tx.paymentMethod.findFirst({
          where: { organizationId: op.organizationId, status: 'ACTIVE' },
          orderBy: { createdAt: 'asc' },
        }));
      if (!method)
        throw AppException.conflict('В справочнике нет способа оплаты для банковских операций');
      const branch = await tx.childBranch.findFirst({
        where: { childId },
        orderBy: { createdAt: 'asc' },
        select: { branchId: true },
      });
      if (!branch) throw AppException.conflict('Ребёнок не прикреплён к филиалу');
      const updated = await tx.bankOperation.updateMany({
        where: { id: operationId, status: 'UNMATCHED' },
        data: {
          status: 'MATCHED',
          childId,
          matchBasis: basis,
          matchNote: note,
          processedById: user?.id ?? null,
          processedAt: new Date(),
        },
      });
      if (updated.count !== 1) throw AppException.conflict('Операция уже разобрана');
      const payment = await tx.payment.create({
        data: {
          organizationId: op.organizationId,
          branchId: branch.branchId,
          childId,
          methodId: method.id,
          amount: op.amount,
          paidOn: op.operationDate,
          purpose: op.purpose,
          source: 'BANK',
          bankOperationId: op.id,
          requestKey: `bank:${op.source}:${op.externalId}`,
          createdById: user?.id ?? null,
        },
      });
      const alloc = await this.ops.allocateAmount(tx, {
        organizationId: op.organizationId,
        childId,
        amount: op.amount,
        paymentId: payment.id,
        source: 'PAYMENT',
        userId: user?.id ?? null,
      });
      await tx.bankOperationEvent.create({
        data: {
          operationId,
          action: basis === 'MANUAL' ? 'linked' : 'matched',
          comment: note,
          actorId: user?.id ?? null,
        },
      });
      await this.audit.record(
        {
          actorUserId: user?.id ?? null,
          action: 'finance.bank_payment_posted',
          entityType: 'Payment',
          entityId: payment.id,
          organizationId: op.organizationId,
          branchId: branch.branchId,
          data: {
            number: payment.number,
            bankOperationId: op.id,
            basis,
            amount: money(op.amount),
            toBalance: money(alloc.rest),
            test: op.isTest,
          },
        },
        tx,
      );
      return payment;
    });
  }

  // -------------------------------------------------------------------------
  // Очередь «Нераспознанные оплаты»
  // -------------------------------------------------------------------------
  async list(
    ctx: AccessContext,
    q: { status?: BankOperationStatus; organizationId?: string },
  ): Promise<BankOperationView[]> {
    const orgs = await this.core.organizationsFor(ctx, PERMISSIONS.FINANCE_READ);
    const rows = await this.prisma.bankOperation.findMany({
      where: {
        organizationId: { in: orgs.filter((o) => !q.organizationId || o === q.organizationId) },
        ...(q.status ? { status: q.status } : {}),
      },
      include: OP_INCLUDE,
      orderBy: [{ operationDate: 'desc' }, { createdAt: 'desc' }],
      take: 500,
    });
    return rows.map((r) => this.view(r));
  }

  /** Ручная привязка к ребёнку: основание MANUAL, автор — сотрудник; повторная привязка невозможна. */
  async link(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: { childId: string; comment: string },
    client: ClientInfo,
  ) {
    const op = await this.prisma.bankOperation.findUnique({ where: { id } });
    if (!op) throw AppException.notFound('Операция не найдена');
    if (!ctx.canAccess(PERMISSIONS.FINANCE_BANK_MATCH, { organizationId: op.organizationId }))
      throw AppException.notFound('Операция не найдена');
    const child = await this.core.childInScope(ctx, PERMISSIONS.FINANCE_BANK_MATCH, dto.childId);
    if (child.organizationId !== op.organizationId)
      throw AppException.badRequest('Ребёнок другой организации');
    const comment = dto.comment?.trim();
    if (!comment)
      throw AppException.validation([
        { field: 'comment', messages: ['Укажите основание привязки'] },
      ]);
    const payment = await this.post(id, child.id, 'MANUAL', comment, user);
    await this.audit.record({
      actorUserId: user.id,
      action: 'finance.bank_operation_linked',
      entityType: 'BankOperation',
      entityId: id,
      organizationId: op.organizationId,
      data: { childId: child.id, paymentId: payment.id, comment },
      client,
    });
    return this.get(ctx, id);
  }

  /** Возврат нераспознанной оплаты (ТЗ 2.2.21): по общим правилам реестра возвратов. */
  async requestRefund(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    reason: string,
    client: ClientInfo,
  ) {
    const op = await this.prisma.bankOperation.findUnique({ where: { id } });
    if (!op) throw AppException.notFound('Операция не найдена');
    if (
      !ctx.canAccess(PERMISSIONS.FINANCE_BANK_MATCH, { organizationId: op.organizationId }) ||
      !ctx.canAccess(PERMISSIONS.FINANCE_REFUNDS_MANAGE, { organizationId: op.organizationId })
    )
      throw AppException.forbidden();
    if (op.status !== 'UNMATCHED')
      throw AppException.conflict('Возврат оформляется только по неразобранной операции');
    const text = reason?.trim();
    if (!text)
      throw AppException.validation([
        { field: 'reason', messages: ['Укажите основание возврата'] },
      ]);
    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.refund.findUnique({ where: { bankOperationId: id } });
      if (existing) throw AppException.conflict('Возврат по операции уже оформлен');
      const refund = await tx.refund.create({
        data: {
          organizationId: op.organizationId,
          bankOperationId: id,
          amount: op.amount,
          basis: 'ERRONEOUS_PAYMENT',
          reason: text,
          requestKey: `bank-refund:${id}`,
          requestedById: user.id,
        },
      });
      await tx.bankOperationEvent.create({
        data: {
          operationId: id,
          action: 'refund_requested',
          comment: `${refund.number}: ${text}`,
          actorId: user.id,
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'finance.refund_requested',
          entityType: 'Refund',
          entityId: refund.id,
          organizationId: op.organizationId,
          data: { number: refund.number, bankOperationId: id, amount: money(op.amount) },
          client,
        },
        tx,
      );
    });
    return this.get(ctx, id);
  }

  /** Ручная регистрация неопознанной оплаты в общую очередь (в т.ч. оплата пробного неявившегося). */
  async registerManual(
    ctx: AccessContext,
    user: RequestUser,
    dto: {
      organizationId: string;
      amount: string;
      operationDate: string;
      methodId: string;
      purpose: string;
      payerName?: string | null;
    },
    client: ClientInfo,
  ) {
    if (!ctx.canAccess(PERMISSIONS.FINANCE_BANK_MATCH, { organizationId: dto.organizationId }))
      throw AppException.forbidden();
    const method = await this.prisma.paymentMethod.findUnique({ where: { id: dto.methodId } });
    if (!method || method.organizationId !== dto.organizationId)
      throw AppException.badRequest('Способ оплаты не найден');
    if (dto.operationDate > today()) throw AppException.badRequest('Дата не может быть в будущем');
    const externalId = `manual-${randomUUID()}`;
    await this.import(dto.organizationId, [
      {
        source: 'MANUAL_QUEUE',
        externalId,
        amount: dto.amount,
        operationDate: dto.operationDate,
        purpose: dto.purpose?.trim() || null,
        payerName: dto.payerName?.trim() || null,
        payerIin: null,
        invoiceNumber: null,
        methodId: method.id,
        isTest: false,
      },
    ]);
    const row = await this.prisma.bankOperation.findUniqueOrThrow({
      where: { source_externalId: { source: 'MANUAL_QUEUE', externalId } },
    });
    await this.prisma.bankOperationEvent.create({
      data: { operationId: row.id, action: 'registered', actorId: user.id },
    });
    await this.audit.record({
      actorUserId: user.id,
      action: 'finance.bank_operation_registered',
      entityType: 'BankOperation',
      entityId: row.id,
      organizationId: dto.organizationId,
      data: { amount: money(D(dto.amount)) },
      client,
    });
    return this.get(ctx, row.id);
  }

  async get(ctx: AccessContext, id: string): Promise<BankOperationView> {
    const r = await this.prisma.bankOperation.findUnique({ where: { id }, include: OP_INCLUDE });
    if (!r) throw AppException.notFound('Операция не найдена');
    const orgs = await this.core.organizationsFor(ctx, PERMISSIONS.FINANCE_READ);
    if (!orgs.includes(r.organizationId)) throw AppException.notFound('Операция не найдена');
    return this.view(r);
  }

  private view(r: OpRow): BankOperationView {
    return {
      id: r.id,
      source: r.source,
      externalId: r.externalId,
      amount: money(r.amount),
      operationDate: dateOnly(r.operationDate),
      purpose: r.purpose,
      payerName: r.payerName,
      invoiceNumber: r.invoiceNumber,
      status: r.status,
      isTest: r.isTest,
      suggestedChild: r.suggestedChild ? childView(r.suggestedChild) : null,
      child: r.child ? childView(r.child) : null,
      matchBasis: r.matchBasis,
      matchNote: r.matchNote,
      payment: r.payment,
      processedBy: r.processedBy,
      processedAt: r.processedAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
      events: r.events.map((e) => ({
        at: e.createdAt.toISOString(),
        action: e.action,
        comment: e.comment,
        actor: e.actor,
      })),
    };
  }
}
