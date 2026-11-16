/**
 * Очистка данных перед записью в журнал аудита.
 * В журнал НЕ попадают: пароли и их хэши, токены, секреты, cookie, ИИН, медицинские данные.
 * Правило консервативное: при сомнении значение маскируется.
 */
export const REDACTED = '[REDACTED]';

const SENSITIVE_KEY_PATTERNS: readonly RegExp[] = [
  /pass(word)?/i,
  /hash/i,
  /token/i,
  /secret/i,
  /cookie/i,
  /authorization/i,
  /medical/i,
  /diagnos/i,
  /health_?cert/i,
  /med_?doc/i,
];

/** Чувствительные слова, которые ищутся как отдельное слово ключа (camelCase/snake_case). */
const SENSITIVE_WORDS: ReadonlySet<string> = new Set(['iin', 'иин']);

function keyWords(key: string): string[] {
  return key
    .replace(/([a-zа-яё0-9])([A-ZА-ЯЁ])/g, '$1_$2')
    .toLowerCase()
    .split(/[_\-.\s]+/)
    .filter(Boolean);
}

const MAX_DEPTH = 6;
const MAX_STRING_LENGTH = 1_000;
const MAX_ARRAY_LENGTH = 50;

export function isSensitiveKey(key: string): boolean {
  return (
    SENSITIVE_KEY_PATTERNS.some((pattern) => pattern.test(key)) ||
    keyWords(key).some((word) => SENSITIVE_WORDS.has(word))
  );
}

export function sanitizeForAudit(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value ?? null;
  if (depth > MAX_DEPTH) return '[TRUNCATED]';
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'string') {
    return value.length > MAX_STRING_LENGTH ? `${value.slice(0, MAX_STRING_LENGTH)}…` : value;
  }
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.slice(0, MAX_ARRAY_LENGTH).map((item) => sanitizeForAudit(item, depth + 1));
  }
  // Decimal (Prisma) и прочие объекты с toJSON сериализуем как строку.
  if ('toJSON' in value && typeof (value as { toJSON: unknown }).toJSON === 'function') {
    return sanitizeForAudit((value as { toJSON: () => unknown }).toJSON(), depth + 1);
  }
  const result: Record<string, unknown> = {};
  for (const [key, nested] of Object.entries(value)) {
    result[key] = isSensitiveKey(key) ? REDACTED : sanitizeForAudit(nested, depth + 1);
  }
  return result;
}

export interface FieldChange {
  from: unknown;
  to: unknown;
}

/**
 * Поверхностный diff двух снимков сущности: { поле: { from, to } } только для изменённых полей.
 * Чувствительные поля фиксируются как факт изменения без значений.
 */
export function buildAuditDiff(
  before: Record<string, unknown> | null | undefined,
  after: Record<string, unknown> | null | undefined,
): Record<string, FieldChange> {
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  const diff: Record<string, FieldChange> = {};
  for (const key of keys) {
    const from = before?.[key];
    const to = after?.[key];
    if (JSON.stringify(sanitizeForAudit(from)) === JSON.stringify(sanitizeForAudit(to))) continue;
    diff[key] = isSensitiveKey(key)
      ? { from: REDACTED, to: REDACTED }
      : { from: sanitizeForAudit(from) ?? null, to: sanitizeForAudit(to) ?? null };
  }
  return diff;
}
