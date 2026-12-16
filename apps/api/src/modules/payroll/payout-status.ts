import type { PayoutStatus, PayoutSummary } from '@izumrud/shared';
import { PrismaService } from '../../database/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { D, Decimal, ZERO, money } from '../finance/domain/money.js';

type Db = PrismaService | Prisma.TransactionClient;

/**
 * Статус выплаты ведомости — производный от действующих операций (ТЗ 2.3.16, ADR-057):
 * нет выплат → «К выплате»; 0 < выплачено < «К выплате» → «В обработке»; выплачено = «К выплате» → «Выплачено».
 * «К выплате» ≤ 0 → выплата не требуется.
 */
export function derivePayout(
  netValue: Decimal | string | number,
  paidValue: Decimal | string | number,
): PayoutSummary {
  const net = D(netValue);
  const paid = D(paidValue);
  let status: PayoutStatus;
  if (net.lte(0)) status = 'NOT_REQUIRED';
  else if (paid.lte(0)) status = 'TO_PAY';
  else if (paid.lt(net)) status = 'IN_PROGRESS';
  else status = 'PAID';
  const remaining = net.sub(paid);
  return {
    status,
    paid: money(paid),
    remaining: money(remaining.lt(0) ? ZERO : remaining),
  };
}

/** Σ действующих операций (выплаты минус отмены) по ведомостям. */
export async function paidByStatement(
  db: Db,
  statementIds: string[],
): Promise<Map<string, Decimal>> {
  const map = new Map<string, Decimal>();
  if (!statementIds.length) return map;
  const rows = await db.payrollPayout.groupBy({
    by: ['statementId'],
    where: { statementId: { in: statementIds } },
    _sum: { amount: true },
  });
  for (const r of rows) map.set(r.statementId, D(r._sum.amount));
  return map;
}
