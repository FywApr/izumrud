import type { CrmEventStatus } from '@izumrud/shared';
import type { CrmOutcome } from './crm-adapter.js';

/**
 * Политика повторов outbox CRM (ТЗ 2.4.5: «повторная отправка выполняется автоматически при временной
 * ошибке»). Экспоненциальный backoff 1 мин × 2^(n−1), не более 6 ч; после MAX_ATTEMPTS — FAILED
 * (дальше только ручной повтор). Параметры — техническое решение (ADR B12), не бизнес-правило.
 */
export const RETRY_POLICY = {
  maxAttempts: 6,
  baseDelayMs: 60_000,
  maxDelayMs: 6 * 60 * 60_000,
  /** Аренда события на время вызова адаптера; по истечении событие снова доступно (сбой воркера). */
  leaseMs: 5 * 60_000,
} as const;

export function backoffDelayMs(attempt: number, retryAfterMs?: number): number {
  const n = Math.max(1, attempt);
  const exp = Math.min(RETRY_POLICY.baseDelayMs * 2 ** (n - 1), RETRY_POLICY.maxDelayMs);
  // Retry-After от CRM (429) уважается, но в пределах общего максимума.
  return Math.min(Math.max(exp, retryAfterMs ?? 0), RETRY_POLICY.maxDelayMs);
}

export interface Transition {
  status: CrmEventStatus;
  nextAttemptAt: Date | null;
  externalId: string | null;
  lastError: string | null;
  sentAt: Date | null;
}

/**
 * Состояние события после попытки номер `attempt` (уже увеличенного счётчика).
 * Чистая функция — покрыта unit-тестами.
 */
export function transitionAfter(outcome: CrmOutcome, attempt: number, now: Date): Transition {
  switch (outcome.outcome) {
    case 'SENT':
      return {
        status: 'SENT',
        nextAttemptAt: null,
        externalId: outcome.externalId,
        lastError: null,
        sentAt: now,
      };
    case 'NOT_CONNECTED':
      return {
        status: 'NOT_CONNECTED',
        nextAttemptAt: null,
        externalId: null,
        lastError: outcome.message,
        sentAt: null,
      };
    case 'PERMANENT_ERROR':
      return {
        status: 'FAILED',
        nextAttemptAt: null,
        externalId: null,
        lastError: outcome.error,
        sentAt: null,
      };
    case 'TRANSIENT_ERROR':
      if (attempt >= RETRY_POLICY.maxAttempts)
        return {
          status: 'FAILED',
          nextAttemptAt: null,
          externalId: null,
          lastError: `${outcome.error} (исчерпано попыток: ${attempt})`,
          sentAt: null,
        };
      return {
        status: 'FAILED_RETRY',
        nextAttemptAt: new Date(now.getTime() + backoffDelayMs(attempt, outcome.retryAfterMs)),
        externalId: null,
        lastError: outcome.error,
        sentAt: null,
      };
  }
}

/** Классификация HTTP-ответа CRM: сеть/429/5xx — временная ошибка, прочие 4xx — постоянная. */
export function classifyHttpStatus(status: number): 'OK' | 'TRANSIENT' | 'PERMANENT' {
  if (status >= 200 && status < 300) return 'OK';
  if (status === 408 || status === 425 || status === 429 || status >= 500) return 'TRANSIENT';
  return 'PERMANENT';
}
