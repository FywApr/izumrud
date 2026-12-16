import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Проверка входящего webhook CRM (ADR B12). AmoCRM не подписывает webhooks HMAC, поэтому
 * используется секрет подключения: 32 случайных байта, передаётся в заголовке `X-Webhook-Token`
 * или параметре `token` URL webhook. На сервере хранится только SHA-256 секрета; сравнение —
 * за постоянное время. Неверный/отсутствующий секрет → 401 без записи в БД.
 */
export const WEBHOOK_TOKEN_HEADER = 'x-webhook-token';
const TOKEN_RE = /^[A-Za-z0-9_-]{32,128}$/;

export function generateWebhookSecret(): string {
  return randomBytes(32).toString('base64url');
}

export function hashWebhookSecret(secret: string): string {
  return createHash('sha256').update(`izumrud:crm-webhook:${secret}`, 'utf8').digest('hex');
}

export function verifyWebhookToken(
  presented: string | null | undefined,
  storedHash: string | null | undefined,
): boolean {
  if (!presented || !storedHash || !TOKEN_RE.test(presented) || storedHash.length !== 64)
    return false;
  const a = Buffer.from(hashWebhookSecret(presented), 'hex');
  const b = Buffer.from(storedHash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Детерминированный дайджест тела запроса (ключи отсортированы) — для дедупликации и журнала. */
export function payloadDigest(body: unknown): string {
  return createHash('sha256').update(stableStringify(body), 'utf8').digest('hex');
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
}
