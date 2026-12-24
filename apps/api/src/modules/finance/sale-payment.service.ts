import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { PERMISSIONS, type SalePaymentInput, type SalePaymentResult } from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext } from '../access-control/access-context.js';
import {
  SalePaymentRegistry,
  type SalePaymentHandler,
  type ServicePaymentState,
} from '../enrollments-services/services/sale-payment.registry.js';
import { ChargesService } from './charges.service.js';
import { awaitingState } from './domain/awaiting.js';
import { D, ZERO, money, parseMoney } from './domain/money.js';
import { FinanceCore, today } from './finance-core.js';
import { PaymentsService, normalizeReference } from './payments.service.js';

/**
 * Оплата последним шагом оформления абонемента и записи на платное пробное (Доработки 17.12.2026,
 * А1/П2, ADR-087). Шаги последовательны, у каждого свой ключ повтора: оформление (`requestKey`) →
 * начисление (`source_key`, идемпотентно) → оплата (`enr-<serviceId>-pay` / `trial-<bookingId>-pay`).
 * Ошибка оплаты услугу/запись не откатывает (требование заказчика): результат — `FAILED`, а
 * «Без оплаты» остаётся вычисляемым признаком. `PAID` возвращается только после сохранения оплаты.
 */
@Injectable()
export class SalePaymentService implements SalePaymentHandler, OnModuleInit {
  private readonly logger = new Logger(SalePaymentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly core: FinanceCore,
    private readonly payments: PaymentsService,
    private readonly charges: ChargesService,
    private readonly registry: SalePaymentRegistry,
  ) {}

  onModuleInit() {
    this.registry.register(this);
  }

  static serviceKey(serviceId: string) {
    return `enr-${serviceId}-pay`;
  }
  static trialKey(bookingId: string) {
    return `trial-${bookingId}-pay`;
  }

  async preflight(
    ctx: AccessContext,
    input: { childId: string; branchId: string; payment: SalePaymentInput },
  ): Promise<void> {
    const child = await this.prisma.child.findUnique({
      where: { id: input.childId },
      select: { organizationId: true },
    });
    if (!child) throw AppException.notFound('Ребёнок не найден');
    if (
      !ctx.canAccess(PERMISSIONS.FINANCE_PAYMENTS_CREATE, {
        organizationId: child.organizationId,
        branchId: input.branchId,
      })
    )
      throw AppException.forbidden('Нет права принимать оплату в этом филиале');
    let amount;
    try {
      amount = parseMoney(input.payment.amount);
    } catch (error) {
      throw AppException.validation([
        { field: 'payment.amount', messages: [(error as Error).message] },
      ]);
    }
    if (amount.lte(0))
      throw AppException.validation([
        { field: 'payment.amount', messages: ['Сумма оплаты должна быть больше нуля'] },
      ]);
    const method = await this.prisma.paymentMethod.findUnique({
      where: { id: input.payment.methodId },
    });
    if (!method || method.organizationId !== child.organizationId)
      throw AppException.validation([
        { field: 'payment.methodId', messages: ['Способ оплаты не найден'] },
      ]);
    if (method.status !== 'ACTIVE')
      throw AppException.validation([
        { field: 'payment.methodId', messages: ['Способ оплаты в архиве'] },
      ]);
    try {
      normalizeReference(method, input.payment.externalReference);
    } catch (error) {
      if (error instanceof AppException && error.details)
        throw AppException.validation(
          error.details.map((d) => ({ ...d, field: `payment.${d.field}` })),
        );
      throw error;
    }
  }

  async payForService(
    ctx: AccessContext,
    user: RequestUser,
    input: { serviceId: string; payment: SalePaymentInput },
    client: ClientInfo,
  ): Promise<SalePaymentResult> {
    const service = await this.prisma.childService.findUniqueOrThrow({
      where: { id: input.serviceId },
      select: { id: true, childId: true, branchId: true },
    });
    const key = SalePaymentService.serviceKey(service.id);
    try {
      // Начисление первого месяца — тем же идемпотентным механизмом, что и фоновое задание.
      await this.charges.accrueAfterEnrollment(ctx, user, service.id);
      const states = await this.core.chargeStates(this.prisma, { serviceId: service.id });
      const open = awaitingState(states).openChargeIds;
      const chargeIds = open.length ? [open[0]!] : [];
      return await this.pay(ctx, user, {
        childId: service.childId,
        branchId: service.branchId,
        payment: input.payment,
        chargeIds,
        requestKey: key,
        purpose: 'Оплата абонемента при оформлении',
        chargeId: chargeIds[0] ?? null,
        client,
      });
    } catch (error) {
      return this.failed(key, error);
    }
  }

  async payForTrial(
    ctx: AccessContext,
    user: RequestUser,
    input: { bookingId: string; payment: SalePaymentInput },
    client: ClientInfo,
  ): Promise<SalePaymentResult> {
    const key = SalePaymentService.trialKey(input.bookingId);
    try {
      const booking = await this.prisma.trialBooking.findUniqueOrThrow({
        where: { id: input.bookingId },
        select: { id: true, childId: true, branchId: true },
      });
      const charge = await this.prisma.charge.findUnique({
        where: { trialBookingId: booking.id },
        select: { id: true },
      });
      if (!charge) throw AppException.conflict('Начисление пробного не сформировано');
      return await this.pay(ctx, user, {
        childId: booking.childId,
        branchId: booking.branchId,
        payment: input.payment,
        chargeIds: [charge.id],
        requestKey: key,
        purpose: 'Оплата пробного занятия при записи',
        chargeId: charge.id,
        client,
      });
    } catch (error) {
      return this.failed(key, error);
    }
  }

  private async pay(
    ctx: AccessContext,
    user: RequestUser,
    a: {
      childId: string;
      branchId: string;
      payment: SalePaymentInput;
      chargeIds: string[];
      requestKey: string;
      purpose: string;
      chargeId: string | null;
      client: ClientInfo;
    },
  ): Promise<SalePaymentResult> {
    const created = await this.payments.create(
      ctx,
      user,
      {
        childId: a.childId,
        branchId: a.branchId,
        amount: a.payment.amount,
        methodId: a.payment.methodId,
        paidOn: today(),
        purpose: a.purpose,
        sellerId: user.id,
        chargeIds: a.chargeIds,
        requestKey: a.requestKey,
        externalReference: a.payment.externalReference ?? null,
      },
      undefined,
      a.client,
    );
    const allocatedNone = D(created.allocated).lte(0);
    return {
      status: 'PAID',
      message: created.duplicate
        ? 'Оплата уже была проведена ранее'
        : allocatedNone
          ? 'Оплата проведена и зачислена на лицевой счёт: начисление ещё не сформировано'
          : 'Оплата проведена',
      paymentId: created.id,
      paymentNumber: created.number,
      allocated: created.allocated,
      toBalance: created.toBalance,
      chargeId: a.chargeId,
      warnings: created.warnings,
    };
  }

  /** Сбой оплаты: услуга сохранена. Если платёж всё же записан (сбой после коммита) — это PAID. */
  private async failed(requestKey: string, error: unknown): Promise<SalePaymentResult> {
    const saved = await this.prisma.payment
      .findUnique({
        where: { requestKey },
        select: { id: true, number: true, amount: true },
      })
      .catch(() => null);
    if (saved)
      return {
        status: 'PAID',
        message: 'Оплата проведена',
        paymentId: saved.id,
        paymentNumber: saved.number,
        allocated: null,
        toBalance: null,
        chargeId: null,
        warnings: [],
      };
    const expected = error instanceof AppException;
    if (!expected)
      this.logger.error({ err: error, requestKey }, 'Оплата при оформлении не проведена');
    return {
      status: 'FAILED',
      message: `Оплата не проведена: ${expected ? error.message : 'внутренняя ошибка'}. Услуга сохранена без оплаты — примите оплату позже.`,
      paymentId: null,
      paymentNumber: null,
      allocated: null,
      toBalance: null,
      chargeId: null,
      warnings: [],
    };
  }

  async existingResult(
    ctx: AccessContext,
    input: { serviceId?: string; bookingId?: string },
  ): Promise<SalePaymentResult> {
    const key = input.serviceId
      ? SalePaymentService.serviceKey(input.serviceId)
      : SalePaymentService.trialKey(input.bookingId ?? '');
    const p = await this.prisma.payment.findUnique({
      where: { requestKey: key },
      include: { allocations: { where: { revokedAt: null }, select: { amount: true } } },
    });
    if (!p)
      return {
        status: 'NOT_PAID',
        message: 'Оплата не принималась: услуга сохранена без оплаты',
        paymentId: null,
        paymentNumber: null,
        allocated: null,
        toBalance: null,
        chargeId: null,
        warnings: [],
      };
    // Номер и суммы — только при finance.read в области платежа; иначе лишь факт оплаты.
    if (!ctx.canAccess(PERMISSIONS.FINANCE_READ, p))
      return {
        status: 'PAID',
        message: 'Оплата уже была проведена ранее',
        paymentId: null,
        paymentNumber: null,
        allocated: null,
        toBalance: null,
        chargeId: null,
        warnings: [],
      };
    const allocated = p.allocations.reduce((a, x) => a.add(x.amount), ZERO);
    return {
      status: 'PAID',
      message: 'Оплата уже была проведена ранее',
      paymentId: p.id,
      paymentNumber: p.number,
      allocated: money(allocated),
      toBalance: money(p.amount.sub(allocated)),
      chargeId: null,
      warnings: [],
    };
  }

  /** «Без оплаты» по услугам (вычисляется из журнала; только в области `finance.read`). */
  async serviceStates(
    ctx: AccessContext,
    serviceIds: readonly string[],
  ): Promise<Map<string, ServicePaymentState>> {
    const out = new Map<string, ServicePaymentState>();
    if (!serviceIds.length) return out;
    const services = await this.prisma.childService.findMany({
      where: { id: { in: [...serviceIds] } },
      select: { id: true, organizationId: true, branchId: true },
    });
    const inScope = services.filter((s) => ctx.canAccess(PERMISSIONS.FINANCE_READ, s));
    for (const s of inScope)
      out.set(s.id, { unpaid: false, payableAmount: null, awaitingStatus: null });
    const states = await this.core.chargeStates(this.prisma, {
      serviceId: { in: inScope.map((s) => s.id) },
    });
    const byService = new Map<string, typeof states>();
    for (const s of states)
      if (s.serviceId) byService.set(s.serviceId, [...(byService.get(s.serviceId) ?? []), s]);
    for (const [id, list] of byService) {
      const a = awaitingState(list);
      out.set(id, {
        unpaid: a.status === 'UNPAID',
        payableAmount: money(a.payable),
        awaitingStatus: a.status,
      });
    }
    return out;
  }
}
