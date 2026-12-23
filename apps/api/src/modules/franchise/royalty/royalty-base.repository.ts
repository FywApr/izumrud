import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma } from '../../../generated/prisma/client.js';
import { mainCategoriesSql } from '../../analytics/sql-fragments.js';
import { D, money, type Decimal } from '../../finance/domain/money.js';
import { enteredInMonth } from '../../management-accounting/pnl/pnl-facts.repository.js';

type Db = Prisma.TransactionClient | PrismaService;

export interface RoyaltyBase {
  appliedToMain: Decimal;
  releasedFromMain: Decimal;
  /** До усечения нулём. */
  net: Decimal;
  allocationsApplied: number;
  allocationsReleased: number;
  /** Справочно: выполненные возвраты месяца (в формулу не входят — см. ниже). */
  refundsDoneInfo: Decimal;
}

/**
 * База процентного роялти: «оплаченная выручка основных услуг за вычетом возвратов» (ТЗ 2.5.9) — источник только
 * журналы финансов (`payment_allocations`, `charges`, `refunds`), копий нет; ADR-065, методика `royalty-base-v1`
 * (Q-FR-01a: утверждение заказчиком не получено).
 *
 *   база(M) = Σ распределений на начисления основных услуг, созданных в M      (деньги, зачтённые в оплату)
 *           − Σ таких распределений, отозванных в M                              (деньги возвращены на счёт)
 *
 * Почему именно так:
 *  - неоплаченные начисления не попадают: считаются только распределения оплат/остатка на начисления;
 *  - положительный остаток лицевого счёта (нераспределённые деньги) не попадает — он не распределён;
 *  - зачёт остатка (источник BALANCE) считается один раз, в месяце зачёта; отзыв и повторное распределение тех
 *    же денег гасят друг друга (+ новая строка, − отозванная), поэтому «старые деньги» повторно не считаются;
 *  - возврат выполняется только из нераспределённого остатка (`refunds.service`: «доступно к возврату»), т.е.
 *    деньги сначала отзываются из распределения — этот отзыв и есть вычет возврата. Вычитать выполненный
 *    возврат ещё раз значило бы дважды уменьшить базу (ADR-062, «возврат после перерасчёта не уменьшает доход
 *    второй раз»), поэтому `refundsDoneInfo` — только справка;
 *  - основные услуги — `MAIN_SERVICE_CATEGORIES` (одна реализация правил, ADR-064; Q-FR-01 — состав не утверждён);
 *  - границы месяца — зона сети Asia/Almaty; события неизменяемы по времени, поэтому база закрытого месяца
 *    не «плывёт» от последующих возвратов — они уменьшают базу месяца, в котором произошли (ТЗ: «за вычетом
 *    возвратов» месяца).
 * Ограничение: зачёт остатка, образованного ручной корректировкой лицевого счёта (не деньги), не отделяется от
 * зачёта оплат — отражено в Q-FR-01a.
 */
@Injectable()
export class RoyaltyBaseRepository {
  constructor(private readonly prisma: PrismaService) {}

  async collect(organizationId: string, month: string, db: Db = this.prisma): Promise<RoyaltyBase> {
    const main = mainCategoriesSql();
    const [applied] = await db.$queryRaw<{ s: Prisma.Decimal | null; n: bigint }[]>`
      SELECT SUM(a.amount) AS s, COUNT(*) AS n
      FROM payment_allocations a JOIN charges c ON c.id = a.charge_id
      WHERE a.organization_id = ${organizationId}::uuid AND c.category IN (${main})
        AND ${enteredInMonth('a.created_at', month)}`;
    const [released] = await db.$queryRaw<{ s: Prisma.Decimal | null; n: bigint }[]>`
      SELECT SUM(a.amount) AS s, COUNT(*) AS n
      FROM payment_allocations a JOIN charges c ON c.id = a.charge_id
      WHERE a.organization_id = ${organizationId}::uuid AND c.category IN (${main})
        AND a.revoked_at IS NOT NULL AND ${enteredInMonth('a.revoked_at', month)}`;
    const [refunds] = await db.$queryRaw<{ s: Prisma.Decimal | null }[]>`
      SELECT SUM(r.amount) AS s FROM refunds r
      WHERE r.organization_id = ${organizationId}::uuid AND r.status = 'DONE'
        AND ${enteredInMonth('r.completed_at', month)}`;
    const a = D(applied?.s);
    const r = D(released?.s);
    return {
      appliedToMain: D(money(a)),
      releasedFromMain: D(money(r)),
      net: D(money(a.sub(r))),
      allocationsApplied: Number(applied?.n ?? 0),
      allocationsReleased: Number(released?.n ?? 0),
      refundsDoneInfo: D(money(refunds?.s)),
    };
  }
}
