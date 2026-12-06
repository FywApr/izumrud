import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';

/**
 * Точка расширения «запись на пробное = начисление» (Замечания 30.11.2026, 1.5). Модуль «Финансы»
 * регистрирует обработчик; расписание вызывает его внутри транзакции записи/отмены.
 */
export interface TrialBillingHandler {
  onBooked(tx: Prisma.TransactionClient, bookingId: string, userId: string): Promise<void>;
  onCancelled(
    tx: Prisma.TransactionClient,
    bookingId: string,
    userId: string,
    reason: string,
  ): Promise<void>;
}

@Injectable()
export class TrialBillingRegistry {
  private h: TrialBillingHandler | null = null;
  register(h: TrialBillingHandler) {
    this.h = h;
  }
  get handler() {
    return this.h;
  }
}
