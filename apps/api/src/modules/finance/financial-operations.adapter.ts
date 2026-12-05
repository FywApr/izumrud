import { Injectable } from '@nestjs/common';
import type { FinancialOperationLink } from '@izumrud/shared';
import { PrismaService } from '../../database/prisma.service.js';
import { FinancialOperationsPort } from '../tasks/financial-operations.port.js';
import { money } from './domain/money.js';

/**
 * Реальный адаптер порта (ADR-027 → ADR-043): выполнение финансового запроса в задачах учёта
 * требует ссылки на проведённую операцию модуля «Финансы» (ТЗ 2.1.29). Принимаются только
 * проведённые операции: корректировка/перерасчёт/списание начисления или выполненный возврат.
 * Заглушка «модуль не подключён» больше не используется.
 */
@Injectable()
export class FinanceOperationsAdapter extends FinancialOperationsPort {
  readonly connected = true;

  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async findOperation(operationId: string): Promise<FinancialOperationLink | null> {
    if (!/^[0-9a-f-]{36}$/i.test(operationId)) return null;
    const adj = await this.prisma.chargeAdjustment.findUnique({ where: { id: operationId } });
    if (adj)
      return {
        operationId: adj.id,
        operationType:
          adj.kind === 'WRITE_OFF'
            ? 'DEBT_WRITE_OFF'
            : adj.kind === 'CORRECTION'
              ? 'CHARGE_CORRECTION'
              : 'RECALCULATION',
        amount: money(adj.amount),
        performedAt: adj.createdAt.toISOString(),
      };
    const refund = await this.prisma.refund.findUnique({ where: { id: operationId } });
    if (refund?.status === 'DONE')
      return {
        operationId: refund.id,
        operationType: 'REFUND',
        amount: money(refund.amount),
        performedAt: (refund.completedAt as Date).toISOString(),
      };
    const payment = await this.prisma.payment.findUnique({ where: { id: operationId } });
    if (payment)
      return {
        operationId: payment.id,
        operationType: 'PAYMENT_ALLOCATION',
        amount: money(payment.amount),
        performedAt: payment.createdAt.toISOString(),
      };
    return null;
  }
}
