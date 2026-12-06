import { randomUUID } from 'node:crypto';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import {
  PERMISSIONS,
  type TrialOffsetCandidate,
  type TrialOffsetInput,
  type TrialOffsetResult,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import {
  TrialBillingRegistry,
  type TrialBillingHandler,
} from '../schedule/trial-billing.registry.js';
import { addDays, computeTrialCharge, monthStart } from './domain/billing.js';
import { D, minD, money } from './domain/money.js';
import { FinanceCore, asDate, currentMonth, dateOnly, today, todayIn, ym } from './finance-core.js';
import { FinanceOps } from './finance-ops.js';

/**
 * Платное пробное (Замечания 30.11, 1.5; Q-CF-06/07): запись = начисление (kind TRIAL, услуги нет);
 * оплата — только реальным платежом; отмена обнуляет начисление (оплаченное возвращается на
 * лицевой счёт); зачёт оплаты в абонемент — один раз на ребёнка, в окне, позже — по решению
 * руководителя с причиной.
 */
@Injectable()
export class TrialBillingService implements TrialBillingHandler, OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly core: FinanceCore,
    private readonly ops: FinanceOps,
    private readonly audit: AuditService,
    private readonly registry: TrialBillingRegistry,
  ) {}

  onModuleInit() {
    this.registry.register(this);
  }

  /** Внутри транзакции записи на пробное. Цена 0 или нет цены — начисления нет. */
  async onBooked(tx: Prisma.TransactionClient, bookingId: string, userId: string) {
    const b = await tx.trialBooking.findUnique({
      where: { id: bookingId },
      include: { lesson: { select: { date: true } } },
    });
    if (!b || !b.price || !b.tariffId || !b.priceVersionId || b.price.lte(0)) return;
    await this.core.lockChild(tx, b.childId);
    const sourceKey = `trial:${b.id}`;
    if (await tx.charge.findUnique({ where: { sourceKey }, select: { id: true } })) return;
    const lessonDate = dateOnly(b.lesson.date);
    const notes: string[] = [];
    let period = monthStart(lessonDate);
    // Закрытый период не изменяется: начисляем в текущем открытом месяце.
    if (await this.core.isClosed(b.organizationId, period, tx)) {
      await this.core.assertOpen(b.organizationId, currentMonth(), tx);
      period = currentMonth();
      notes.push(`Месяц занятия ${ym(lessonDate)} закрыт — начислено в текущем периоде`);
    }
    const computed = computeTrialCharge(lessonDate, b.price, notes);
    const charge = await tx.charge.create({
      data: {
        organizationId: b.organizationId,
        branchId: b.branchId,
        childId: b.childId,
        serviceId: null,
        conditionId: null,
        trialBookingId: b.id,
        tariffId: b.tariffId,
        priceVersionId: b.priceVersionId,
        category: 'TRIAL',
        kind: 'TRIAL',
        period: asDate(period),
        accrualDate: asDate(today()),
        amount: b.price,
        calculation: computed.calculation as unknown as Prisma.InputJsonValue,
        sourceKey,
        createdById: userId,
      },
    });
    await this.audit.record(
      {
        actorUserId: userId,
        action: 'finance.trial_charge_created',
        entityType: 'Charge',
        entityId: charge.id,
        organizationId: b.organizationId,
        branchId: b.branchId,
        data: { number: charge.number, trialBookingId: b.id, amount: money(b.price) },
      },
      tx,
    );
  }

  /** Внутри транзакции отмены записи: итог начисления обнуляется, оплаченное — на лицевой счёт. */
  async onCancelled(
    tx: Prisma.TransactionClient,
    bookingId: string,
    userId: string,
    reason: string,
  ) {
    const charge = await tx.charge.findUnique({
      where: { trialBookingId: bookingId },
      select: { id: true, childId: true },
    });
    if (!charge) return;
    await this.core.lockChild(tx, charge.childId);
    const sourceKey = `trial-cancel:${bookingId}`;
    if (await tx.chargeAdjustment.findUnique({ where: { sourceKey }, select: { id: true } }))
      return;
    const [state] = await this.core.chargeStates(tx, { id: charge.id });
    if (!state || state.net.lte(0)) return;
    await this.ops.postAdjustment(tx, {
      chargeId: charge.id,
      kind: 'TRIAL_CANCEL',
      amount: state.net.neg(),
      reason: `Отмена записи на пробное: ${reason}`,
      sourceKey,
      userId,
      auditAction: 'finance.trial_charge_cancelled',
      auditData: { trialBookingId: bookingId },
    });
  }

  // -------------------------------------------------------------------------
  // Зачёт оплаты пробного в абонемент
  // -------------------------------------------------------------------------
  private async windowDays(organizationId: string): Promise<number> {
    const row = await this.prisma.organizationTaskSettings.findUnique({
      where: { organizationId },
      select: { trialOffsetWindowDays: true },
    });
    return row?.trialOffsetWindowDays ?? 1;
  }

  private async scopedChild(ctx: AccessContext, childId: string) {
    const perm = ctx.has(PERMISSIONS.FINANCE_PAYMENTS_CREATE)
      ? PERMISSIONS.FINANCE_PAYMENTS_CREATE
      : PERMISSIONS.SERVICES_ENROLL;
    return this.core.childInScope(ctx, perm, childId);
  }

  /** Кандидат на зачёт: оплаченное пробное без зачёта (в окне или поздно). */
  async candidate(ctx: AccessContext, childId: string): Promise<TrialOffsetCandidate | null> {
    const child = await this.scopedChild(ctx, childId);
    if (await this.prisma.trialOffset.findUnique({ where: { childId }, select: { id: true } }))
      return null;
    const window = await this.windowDays(child.organizationId);
    const charges = await this.prisma.charge.findMany({
      where: { childId, kind: 'TRIAL', trialBooking: { status: { not: 'CANCELLED' } } },
      include: { trialBooking: { include: { lesson: { select: { date: true } }, branch: true } } },
      orderBy: { createdAt: 'desc' },
    });
    const canLate = ctx.has(PERMISSIONS.FINANCE_TRIAL_OFFSET_LATE);
    let best: TrialOffsetCandidate | null = null;
    for (const c of charges) {
      const [state] = await this.core.chargeStates(this.prisma, { id: c.id });
      if (!state || state.net.lte(0) || state.remaining.gt(0) || state.paid.lte(0)) continue;
      const booking = c.trialBooking!;
      const lessonDate = dateOnly(booking.lesson.date);
      const windowEnd = addDays(lessonDate, window);
      const late = todayIn(booking.branch.timeZone) > windowEnd;
      const cand: TrialOffsetCandidate = {
        trialBookingId: booking.id,
        chargeId: c.id,
        chargeNumber: c.number,
        lessonDate,
        amount: money(state.paid),
        windowEnd,
        late,
        canApplyLate: canLate,
      };
      if (!late) return cand;
      best ??= cand;
    }
    return best;
  }

  async offset(
    ctx: AccessContext,
    user: RequestUser,
    dto: TrialOffsetInput,
    client: ClientInfo,
  ): Promise<TrialOffsetResult> {
    if (!ctx.has(PERMISSIONS.FINANCE_PAYMENTS_CREATE)) throw AppException.forbidden();
    const booking = await this.prisma.trialBooking.findUnique({
      where: { id: dto.trialBookingId },
      include: { lesson: { select: { date: true } }, branch: { select: { timeZone: true } } },
    });
    if (!booking) throw AppException.notFound('Запись на пробное не найдена');
    const child = await this.core.childInScope(
      ctx,
      PERMISSIONS.FINANCE_PAYMENTS_CREATE,
      booking.childId,
    );
    const service = await this.prisma.childService.findUnique({
      where: { id: dto.serviceId },
      select: { id: true, childId: true, organizationId: true, status: true },
    });
    if (!service || service.childId !== child.id)
      throw AppException.badRequest('Услуга не относится к ребёнку');
    if (service.status !== 'ACTIVE') throw AppException.conflict('Услуга не действует');
    const window = await this.windowDays(child.organizationId);
    const windowEnd = addDays(dateOnly(booking.lesson.date), window);
    const late = todayIn(booking.branch.timeZone) > windowEnd;
    const reason = dto.reason?.trim() || null;
    if (late) {
      if (!ctx.has(PERMISSIONS.FINANCE_TRIAL_OFFSET_LATE))
        throw AppException.forbidden('Зачёт после срока — только по решению руководителя');
      if (!reason)
        throw AppException.validation([
          { field: 'reason', messages: ['Укажите причину зачёта после срока'] },
        ]);
    }
    const adjKey = `trial-offset:${child.id}:${dto.requestKey}`;
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.core.lockChild(tx, child.id);
        const existing = await tx.trialOffset.findUnique({
          where: { childId: child.id },
          include: { adjustment: { select: { sourceKey: true } } },
        });
        if (existing) {
          if (existing.adjustment.sourceKey === adjKey)
            return this.result(existing, existing.amount, true);
          throw AppException.conflict('Зачёт оплаты пробного уже выполнен (один раз на ребёнка)');
        }
        const trialCharge = await tx.charge.findUnique({
          where: { trialBookingId: booking.id },
          select: { id: true },
        });
        if (!trialCharge) throw AppException.conflict('Пробное не оплачено');
        const [state] = await this.core.chargeStates(tx, { id: trialCharge.id });
        if (!state || state.net.lte(0) || state.remaining.gt(0) || state.paid.lte(0))
          throw AppException.conflict('Пробное не оплачено полностью — зачёт невозможен');
        const subCharge = await this.firstServiceCharge(tx, service.id);
        if (!subCharge)
          throw AppException.conflict(
            'Начисление абонемента ещё не сформировано — выполните начисление и повторите зачёт',
          );
        const amount = state.paid;
        const posted = await this.ops.postAdjustment(tx, {
          chargeId: trialCharge.id,
          kind: 'TRIAL_OFFSET',
          amount: amount.neg(),
          reason: 'Зачёт оплаты пробного в абонемент',
          sourceKey: adjKey,
          userId: user.id,
          client,
          auditAction: 'finance.trial_offset_adjustment',
          auditData: { serviceId: service.id, late },
        });
        const totals = await this.core.accountTotals(tx, child.id);
        if (totals.available.lt(amount))
          throw AppException.conflict(
            'Доступный остаток меньше оплаты пробного (часть зарезервирована под возврат)',
          );
        const allocated = minD(amount, subCharge.remaining);
        const operationId = randomUUID();
        // Нулевое распределение не создаётся (ограничение БД): излишек остаётся на счёте.
        if (allocated.gt(0))
          await tx.paymentAllocation.create({
            data: {
              organizationId: child.organizationId,
              childId: child.id,
              chargeId: subCharge.id,
              paymentId: null,
              source: 'BALANCE',
              amount: allocated,
              explicit: true,
              automatic: false,
              operationId,
              createdById: user.id,
            },
          });
        const row = await tx.trialOffset.create({
          data: {
            organizationId: child.organizationId,
            childId: child.id,
            trialBookingId: booking.id,
            serviceId: service.id,
            chargeId: subCharge.id,
            amount,
            late,
            reason,
            adjustmentId: posted.adjustment.id,
            allocationOperationId: operationId,
            createdById: user.id,
          },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'finance.trial_offset',
            entityType: 'Child',
            entityId: child.id,
            organizationId: child.organizationId,
            data: {
              trialBookingId: booking.id,
              serviceId: service.id,
              chargeId: subCharge.id,
              amount: money(amount),
              allocated: money(allocated),
              late,
              reasonProvided: Boolean(reason),
            },
            client,
          },
          tx,
        );
        return this.result(row, allocated, false);
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
        throw AppException.conflict('Зачёт оплаты пробного уже выполнен (один раз на ребёнка)');
      throw error;
    }
  }

  /** Первое начисление абонемента (самое раннее) — именно в него засчитывается пробное. */
  /**
   * Начисление абонемента для зачёта: самое раннее неоплаченное начисление услуги; если все
   * оплачены — самое раннее (деньги остаются на лицевом счёте). null — начислений нет.
   */
  private async firstServiceCharge(tx: Prisma.TransactionClient, serviceId: string) {
    const states = await this.core.chargeStates(tx, { serviceId, kind: { not: 'TRIAL' } });
    const pick = states.find((x) => x.remaining.gt(0)) ?? states[0];
    return pick ? { id: pick.id, remaining: pick.remaining } : null;
  }

  private result(
    row: {
      id: string;
      trialBookingId: string;
      serviceId: string;
      chargeId: string;
      amount: Prisma.Decimal;
      late: boolean;
    },
    allocated: Prisma.Decimal,
    duplicate: boolean,
  ): TrialOffsetResult {
    return {
      id: row.id,
      trialBookingId: row.trialBookingId,
      serviceId: row.serviceId,
      chargeId: row.chargeId,
      amount: money(row.amount),
      allocated: money(allocated),
      toBalance: money(D(row.amount).sub(allocated)),
      late: row.late,
      duplicate,
    };
  }
}
