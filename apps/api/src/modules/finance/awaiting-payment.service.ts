import { Injectable, Logger } from '@nestjs/common';
import {
  PERMISSIONS,
  type AwaitingPaymentQuery,
  type AwaitingPaymentResponse,
  type AwaitingPaymentRow,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { fullName, normalizeSearch } from '../children-parents/shared/normalize.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { awaitingState } from './domain/awaiting.js';
import { ZERO, money, type Decimal } from './domain/money.js';
import { FinanceCore, dateOnly, today } from './finance-core.js';

interface Scope {
  /** Prisma-условие области на начисление (организация/филиал). */
  charge: Prisma.ChargeWhereInput;
}

/**
 * «Ожидают оплаты» (Ф4) и напоминание продавцу (А1). Список вычисляется из начислений
 * (`FinanceCore.chargeStates` — единая формула остатка), а не хранится. Оплата из строки — обычный
 * `POST /finance/payments` с `chargeIds` строки.
 */
@Injectable()
export class AwaitingPaymentService {
  private readonly logger = new Logger(AwaitingPaymentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly core: FinanceCore,
    private readonly notifications: NotificationsService,
  ) {}

  async list(
    ctx: AccessContext,
    user: RequestUser,
    q: AwaitingPaymentQuery,
  ): Promise<AwaitingPaymentResponse> {
    const scope = ctx.scopeFilter(PERMISSIONS.FINANCE_READ);
    if (scope.kind === 'none') throw AppException.forbidden();
    const where: Prisma.ChargeWhereInput =
      scope.kind === 'all'
        ? {}
        : {
            OR: [
              ...(scope.organizationIds.length
                ? [{ organizationId: { in: scope.organizationIds } }]
                : []),
              ...(scope.branchIds.length ? [{ branchId: { in: scope.branchIds } }] : []),
            ],
          };
    const rows = await this.collect({ charge: where }, q, q.mine ? user.id : null);
    const filtered = q.status ? rows.filter((r) => r.status === q.status) : rows;
    const page = Math.max(1, q.page ?? 1);
    const pageSize = Math.min(200, Math.max(1, q.pageSize ?? 50));
    const total = filtered.length;
    return {
      items: filtered.slice((page - 1) * pageSize, page * pageSize),
      meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
      totals: {
        amountDue: money(filtered.reduce((a, r) => a.add(r.amountDue), ZERO)),
        rows: total,
      },
    };
  }

  /**
   * Строки «Ожидают оплаты» в заданной области. Не-пользовательский вызов (задание напоминаний)
   * использует область организации.
   */
  private async collect(
    scope: Scope,
    q: Pick<AwaitingPaymentQuery, 'branchId' | 'search'>,
    sellerId: string | null,
  ): Promise<AwaitingPaymentRow[]> {
    const childFilter: Prisma.ChildWhereInput | undefined = q.search?.trim()
      ? {
          OR: [
            ...normalizeSearch(q.search)
              .split(' ')
              .filter(Boolean)
              .slice(0, 5)
              .map((t) => ({ searchName: { contains: t } })),
            { code: { equals: q.search.trim().toUpperCase() } },
          ],
        }
      : undefined;
    const base: Prisma.ChargeWhereInput = {
      AND: [
        scope.charge,
        q.branchId ? { branchId: q.branchId } : {},
        childFilter ? { child: childFilter } : {},
      ],
    };
    const [serviceStates, trialStates] = await Promise.all([
      this.core.chargeStates(this.prisma, {
        AND: [
          base,
          { serviceId: { not: null }, service: { status: 'ACTIVE' } },
          sellerId ? { service: { sale: { soldById: sellerId } } } : {},
        ],
      }),
      this.core.chargeStates(this.prisma, {
        AND: [
          base,
          { trialBookingId: { not: null }, trialBooking: { status: { not: 'CANCELLED' } } },
          sellerId
            ? {
                trialBooking: {
                  OR: [{ responsibleUserId: sellerId }, { createdById: sellerId }],
                },
              }
            : {},
        ],
      }),
    ]);

    const byService = new Map<string, typeof serviceStates>();
    for (const s of serviceStates)
      if (s.serviceId) byService.set(s.serviceId, [...(byService.get(s.serviceId) ?? []), s]);
    const awaitingServices = [...byService.entries()]
      .map(([id, list]) => ({ id, list, a: awaitingState(list) }))
      .filter((x) => x.a.status !== null);
    const awaitingTrials = trialStates
      .map((s) => ({ s, a: awaitingState([s]) }))
      .filter((x) => x.a.status !== null);
    if (!awaitingServices.length && !awaitingTrials.length) return [];

    const [services, trials] = await Promise.all([
      this.prisma.childService.findMany({
        where: { id: { in: awaitingServices.map((x) => x.id) } },
        select: {
          id: true,
          startDate: true,
          category: true,
          tariff: { select: { name: true } },
          child: {
            select: { id: true, code: true, lastName: true, firstName: true, middleName: true },
          },
          branch: { select: { id: true, name: true } },
          sale: { select: { soldBy: { select: { id: true, fullName: true } } } },
        },
      }),
      this.prisma.trialBooking.findMany({
        where: { charge: { id: { in: awaitingTrials.map((x) => x.s.id) } } },
        select: {
          id: true,
          lesson: { select: { date: true } },
          child: {
            select: { id: true, code: true, lastName: true, firstName: true, middleName: true },
          },
          branch: { select: { id: true, name: true } },
          responsible: { select: { id: true, fullName: true } },
          createdBy: { select: { id: true, fullName: true } },
          charge: { select: { id: true } },
        },
      }),
    ]);
    const serviceById = new Map(services.map((s) => [s.id, s]));
    const trialByCharge = new Map(trials.map((t) => [t.charge!.id, t]));
    const out: AwaitingPaymentRow[] = [];
    for (const x of awaitingServices) {
      const s = serviceById.get(x.id);
      if (!s) continue;
      out.push({
        rowId: s.id,
        kind: 'SERVICE',
        child: { id: s.child.id, fullName: fullName(s.child), code: s.child.code },
        service: {
          id: s.id,
          tariff: s.tariff.name,
          category: s.category,
          startDate: dateOnly(s.startDate),
        },
        trial: null,
        branch: s.branch,
        amountDue: money(x.a.payable),
        status: x.a.status!,
        responsible: s.sale?.soldBy ?? null,
        since: x.a.since!,
        chargeIds: x.a.openChargeIds,
      });
    }
    for (const x of awaitingTrials) {
      const t = trialByCharge.get(x.s.id);
      if (!t) continue;
      out.push({
        rowId: t.id,
        kind: 'TRIAL',
        child: { id: t.child.id, fullName: fullName(t.child), code: t.child.code },
        service: null,
        trial: { bookingId: t.id, date: dateOnly(t.lesson.date) },
        branch: t.branch,
        amountDue: money(x.a.payable),
        status: x.a.status!,
        responsible: t.responsible ?? t.createdBy ?? null,
        since: x.a.since!,
        chargeIds: x.a.openChargeIds,
      });
    }
    out.sort(
      (a, b) => a.since.localeCompare(b.since) || a.child.fullName.localeCompare(b.child.fullName),
    );
    return out;
  }

  // -------------------------------------------------------------------------
  // Напоминание продавцу в конце дня (А1; Q-FB17-09) — только внутри системы
  // -------------------------------------------------------------------------
  /**
   * Идемпотентно по (день, пользователь): ключ уведомления `awaiting-payment:<день>` + получатель.
   * Включается настройкой организации (по умолчанию выключено); время — местное сети (Asia/Almaty).
   * Содержимое — только число абонементов и сумма (без имён детей).
   */
  async runReminders(now = new Date()) {
    const settings = await this.prisma.organizationFinanceSettings.findMany({
      where: { awaitingReminderEnabled: true },
      select: { organizationId: true, awaitingReminderTime: true },
    });
    const day = today(now);
    const clock = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Almaty',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(now);
    let notified = 0;
    for (const s of settings) {
      if (clock < s.awaitingReminderTime) continue;
      try {
        const rows = await this.collect({ charge: { organizationId: s.organizationId } }, {}, null);
        const bySeller = new Map<string, { count: number; due: Decimal }>();
        for (const r of rows) {
          if (!r.responsible) continue;
          const acc = bySeller.get(r.responsible.id) ?? { count: 0, due: ZERO };
          acc.count++;
          acc.due = acc.due.add(r.amountDue);
          bySeller.set(r.responsible.id, acc);
        }
        const active = await this.prisma.user.findMany({
          where: { id: { in: [...bySeller.keys()] }, status: 'ACTIVE' },
          select: { id: true },
        });
        for (const u of active) {
          const acc = bySeller.get(u.id)!;
          notified += await this.notifications.notifyUsers([u.id], {
            organizationId: s.organizationId,
            kind: 'finance.awaiting_payment',
            title: 'Есть абонементы без оплаты',
            body: `Без оплаты: ${acc.count} на сумму ${money(acc.due)} ₸. Примите оплату или свяжитесь с родителями.`,
            link: '/finance?tab=awaiting&mine=1',
            dedupeKey: `awaiting-payment:${day}`,
          });
        }
      } catch (error) {
        this.logger.warn(
          { organizationId: s.organizationId, err: error instanceof Error ? error.message : error },
          'Напоминание о неоплаченных абонементах не сформировано',
        );
      }
    }
    return { organizations: settings.length, notified };
  }
}
