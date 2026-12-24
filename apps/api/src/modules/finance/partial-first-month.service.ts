import { Injectable, Logger } from '@nestjs/common';
import type { ChargeCalculation, PartialFirstMonthTrigger } from '@izumrud/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Decimal, D, money } from './domain/money.js';
import { FinanceCore, currentMonth } from './finance-core.js';
import { FinanceOps } from './finance-ops.js';

type Tx = Prisma.TransactionClient;

export type PartialFirstOutcome =
  'created' | 'exists' | 'not_applicable' | 'not_ready' | 'period_closed';

export const partialFirstKey = (chargeId: string) => `partial-first:${chargeId}`;

/**
 * Неполный первый месяц, режим FULL_THEN_RECALC (Доработки 17.12.2026, Ф2, ADR-085).
 * Первое начисление услуги — полная цена; в `calculation.partialFirst` сохранён снимок расчёта по
 * формуле ТЗ 2.2.5. Когда наступает момент (оплата покрыла начисление / первое занятие), создаётся
 * ОДНА неизменяемая корректировка `RECALC_PARTIAL_FIRST_MONTH` за занятия до даты начала. Излишек
 * оплаты возвращается на лицевой счёт и зачитывается в следующий месяц существующим автозачётом.
 * Идемпотентность — `source_key = partial-first:<chargeId>` (+ блокировка ребёнка): повторная
 * оплата, повтор задания и любые параллельные вызовы второй корректировки не создают.
 */
@Injectable()
export class PartialFirstMonthService {
  private readonly logger = new Logger(PartialFirstMonthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly core: FinanceCore,
    private readonly ops: FinanceOps,
  ) {}

  /** Внутри транзакции оплаты/зачёта: начисления, получившие распределение. Ребёнок уже заблокирован. */
  async afterAllocation(tx: Tx, chargeIds: readonly string[], userId: string | null) {
    for (const id of new Set(chargeIds)) await this.tryRecalc(tx, id, 'AFTER_PAYMENT', userId);
  }

  async tryRecalc(
    tx: Tx,
    chargeId: string,
    trigger: PartialFirstMonthTrigger,
    userId: string | null,
  ): Promise<PartialFirstOutcome> {
    const charge = await tx.charge.findUnique({
      where: { id: chargeId },
      select: { id: true, calculation: true, organizationId: true, serviceId: true },
    });
    const snapshot = (charge?.calculation as unknown as ChargeCalculation | undefined)
      ?.partialFirst;
    if (!charge || !snapshot || snapshot.trigger !== trigger) return 'not_applicable';
    const sourceKey = partialFirstKey(chargeId);
    if (await tx.chargeAdjustment.findUnique({ where: { sourceKey }, select: { id: true } }))
      return 'exists';
    const [state] = await this.core.chargeStates(tx, { id: chargeId });
    if (!state) return 'not_applicable';
    const recalc: Decimal = D(snapshot.expectedRecalc);
    if (recalc.lte(0) || state.net.lte(0) || recalc.gt(state.net)) return 'not_applicable';
    // «Оплата покрыла начисление»: частичная оплата перерасчёт не запускает (Q-FB17-11в).
    if (trigger === 'AFTER_PAYMENT' && state.remaining.gt(0)) return 'not_ready';
    if (await this.core.isClosed(charge.organizationId, currentMonth(), tx)) return 'period_closed';
    await this.ops.postAdjustment(tx, {
      chargeId,
      kind: 'RECALC_PARTIAL_FIRST_MONTH',
      amount: recalc.neg(),
      reason: `Неполный первый месяц: занятия до даты начала ${snapshot.from} (K=${snapshot.k ?? '—'}, N=${snapshot.n ?? '—'}; ТЗ 2.2.5)`,
      sourceKey,
      userId,
      auditAction: 'finance.partial_first_month_recalc',
      auditData: {
        trigger,
        from: snapshot.from,
        k: snapshot.k,
        n: snapshot.n,
        fullAmount: money(state.amount),
        proratedAmount: snapshot.proratedAmount,
      },
    });
    return 'created';
  }

  /**
   * Ежечасное задание: догоняет перерасчёты, которые не сработали сразу (первое занятие, оплата
   * через банк или зачёт остатка). Идемпотентно: существующий ключ пропускается.
   */
  async runSweep() {
    const rows = await this.prisma.$queryRaw<{ id: string; child_id: string; trigger: string }[]>`
      SELECT c.id, c.child_id, c.calculation #>> '{partialFirst,trigger}' AS trigger
      FROM charges c
      WHERE c.calculation ? 'partialFirst'
        AND NOT EXISTS (
          SELECT 1 FROM charge_adjustments j WHERE j.source_key = 'partial-first:' || c.id::text)`;
    let created = 0;
    for (const row of rows) {
      const trigger = row.trigger as PartialFirstMonthTrigger;
      try {
        const outcome = await this.prisma.$transaction(async (tx) => {
          await this.core.lockChild(tx, row.child_id);
          if (trigger === 'AFTER_FIRST_LESSON' && !(await this.firstLessonHeld(tx, row.id)))
            return 'not_ready' as const;
          return this.tryRecalc(tx, row.id, trigger, null);
        });
        if (outcome === 'created') created++;
      } catch (error) {
        this.logger.warn(
          { chargeId: row.id, err: error instanceof Error ? error.message : String(error) },
          'Перерасчёт неполного первого месяца не выполнен',
        );
      }
    }
    return { checked: rows.length, created };
  }

  /**
   * «Первое проведённое занятие»: у ребёнка есть отметка на уже завершившемся занятии не раньше даты
   * начала услуги (занятие состоялось и ребёнок учтён — как «проведено» в ПО1).
   */
  private async firstLessonHeld(tx: Tx, chargeId: string): Promise<boolean> {
    const rows = await tx.$queryRaw<{ ok: boolean }[]>`
      SELECT EXISTS (
        SELECT 1 FROM charges c
        JOIN child_services s ON s.id = c.service_id
        JOIN attendance_marks m ON m.child_id = c.child_id
        JOIN lessons l ON l.id = m.lesson_id
        WHERE c.id = ${chargeId}::uuid
          AND l.date >= s.start_date
          AND l.status = 'SCHEDULED'
          AND l.ends_at <= now()
          AND (s.group_id IS NULL OR l.group_id = s.group_id)
      ) AS ok`;
    return rows[0]?.ok === true;
  }
}
