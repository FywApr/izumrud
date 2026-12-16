import { PERMISSIONS } from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { Decimal, money } from '../../finance/domain/money.js';

export type Tx = Prisma.TransactionClient;

export const asDate = (s: string) => new Date(`${s}T00:00:00.000Z`);
export const dateOnly = (d: Date) => d.toISOString().slice(0, 10);

const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])(-01)?$/;

/** Месяц `ГГГГ-ММ` (или `ГГГГ-ММ-01`) → первое число месяца `ГГГГ-ММ-01`. */
export function parseMonth(raw: string, field = 'validFrom'): string {
  const m = MONTH_RE.exec((raw ?? '').trim());
  if (!m) throw AppException.validation([{ field, messages: ['Месяц в формате ГГГГ-ММ'] }]);
  return `${m[1]}-${m[2]}-01`;
}

/** Последний день месяца, предшествующего `monthStartDate` (закрытие предыдущей версии). */
export function dayBefore(monthStartDate: string): string {
  const d = asDate(monthStartDate);
  d.setUTCDate(d.getUTCDate() - 1);
  return dateOnly(d);
}

export function currentMonthStart(now = new Date()): string {
  return `${now.toISOString().slice(0, 7)}-01`;
}

interface DecimalSpec {
  intDigits: number;
  fracDigits: number;
  max?: number;
}

const SPECS = {
  /** NUMERIC(14,2) */
  money: { intDigits: 12, fracDigits: 2 },
  /** NUMERIC(7,4), 0..100 */
  percent: { intDigits: 3, fracDigits: 4, max: 100 },
  /** NUMERIC(5,2), 0..100 */
  weight: { intDigits: 3, fracDigits: 2, max: 100 },
  /** NUMERIC(14,4) */
  plan: { intDigits: 10, fracDigits: 4 },
  /** NUMERIC(6,2) */
  hours: { intDigits: 4, fracDigits: 2 },
} satisfies Record<string, DecimalSpec>;

export type DecimalKind = keyof typeof SPECS;

/** Неотрицательное десятичное число строкой (не float); точность по kind — как в колонке БД. */
export function parseDecimal(raw: unknown, kind: DecimalKind, field: string): Decimal {
  const spec: DecimalSpec = SPECS[kind];
  const value = typeof raw === 'string' ? raw.trim().replace(',', '.') : '';
  const re = new RegExp(`^\\d{1,${spec.intDigits}}(\\.\\d{1,${spec.fracDigits}})?$`);
  if (!re.test(value)) {
    throw AppException.validation([
      {
        field,
        messages: [
          `Укажите неотрицательное число строкой, до ${spec.fracDigits} знаков после точки`,
        ],
      },
    ]);
  }
  const parsed = new Decimal(value);
  if (spec.max !== undefined && parsed.gt(spec.max)) {
    throw AppException.validation([
      { field, messages: [`Значение не может быть больше ${spec.max}`] },
    ]);
  }
  return parsed;
}

export function optionalDecimal(raw: unknown, kind: DecimalKind, field: string): Decimal | null {
  return raw === undefined || raw === null || raw === '' ? null : parseDecimal(raw, kind, field);
}

export const moneyStr = (v: Prisma.Decimal | null | undefined): string | null =>
  v === null || v === undefined ? null : money(v);
/** Проценты и прочие значения — как хранятся (без лишних нулей справа не обрезаем: фиксированная точность). */
export const fixed = (v: Prisma.Decimal | null | undefined, places: number): string | null =>
  v === null || v === undefined ? null : v.toFixed(places);

/**
 * Доступ к настройкам зарплаты на уровне организации (область проверяется на сервере).
 * Чтение — `payroll.settings.read` или `payroll.settings.manage`. Филиальная область не даёт доступа:
 * зарплатные настройки относятся к организации.
 */
export function assertCanRead(ctx: AccessContext, organizationId: string): void {
  if (
    !ctx.canAccess(PERMISSIONS.PAYROLL_SETTINGS_READ, { organizationId }) &&
    !ctx.canAccess(PERMISSIONS.PAYROLL_SETTINGS_MANAGE, { organizationId })
  )
    throw AppException.forbidden();
}

export function assertCanManage(ctx: AccessContext, organizationId: string): void {
  if (!ctx.canAccess(PERMISSIONS.PAYROLL_SETTINGS_MANAGE, { organizationId }))
    throw AppException.forbidden();
}

export function assertCanApprove(ctx: AccessContext, organizationId: string): void {
  if (!ctx.canAccess(PERMISSIONS.PAYROLL_TAXES_APPROVE, { organizationId }))
    throw AppException.forbidden('Утверждение налогов и удержаний требует отдельного права');
}

/** Нарушение CHECK/EXCLUDE/триггера БД → понятные ответы (защита глубже сервисных проверок). */
export function mapDbError(error: unknown): never {
  const code = (error as { code?: string } | null)?.code;
  const meta = (
    error as {
      meta?: {
        driverAdapterError?: {
          cause?: { originalCode?: string; originalMessage?: string; constraint?: string };
        };
      };
    } | null
  )?.meta;
  const cause = meta?.driverAdapterError?.cause;
  const original = cause?.originalCode;
  const message = cause?.originalMessage ?? (error as Error | null)?.message ?? '';
  if (original === '23P01' || /no_overlap|conflicting key value violates exclusion/i.test(message))
    throw AppException.conflict('Период действия пересекается с существующей версией');
  if (original === '23505' || code === 'P2002')
    throw AppException.conflict('Запись с такими данными уже существует');
  if (
    (original === '23514' || /check constraint|violates check/i.test(message)) &&
    /Период зарплаты .*(утверждён или закрыт|не в статусе черновика)/i.test(message)
  )
    throw AppException.conflictCode(
      'PAYROLL_PERIOD_LOCKED',
      'Период зарплаты утверждён или закрыт: изменение невозможно',
    );
  if (
    (original === '23514' || /check constraint|violates check/i.test(message)) &&
    /Сумма выплат по ведомости/i.test(message)
  )
    throw AppException.conflictCode(
      'PAYROLL_PAYOUT_LIMIT_EXCEEDED',
      'Сумма выплат по ведомости не может превышать «К выплате»',
    );
  if (
    (original === '23514' || /check constraint|violates check/i.test(message)) &&
    /Выплаты принимаются только/i.test(message)
  )
    throw AppException.conflictCode(
      'PAYROLL_PAYOUT_NOT_ALLOWED',
      'Выплаты принимаются только по ведомости актуального расчёта утверждённого периода',
    );
  if (original === '23514' || /check constraint|violates check/i.test(message))
    throw AppException.conflict(
      /payroll_|настроек|неизменяем|KPI|период/i.test(message)
        ? 'Изменение запрещено правилами целостности (закрытый период, неизменяемая версия или недопустимые значения)'
        : 'Недопустимые значения',
    );
  throw error;
}

/** Сериализация записи версий одного объекта (рядом с EXCLUDE-ограничением БД). */
export async function lockKey(tx: Tx, key: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
}

/**
 * Версии только «вперёд»: новая версия начинается строго позже последней. Исправление прошлого и
 * вставка «в середину» истории не поддерживаются: версии неизменяемы (ТЗ 2.3.15: закрытые месяцы
 * не пересчитываются).
 */
export function assertAppendOnly(latestValidFrom: Date | null, newValidFrom: string): void {
  if (latestValidFrom && asDate(newValidFrom) <= latestValidFrom) {
    throw AppException.conflict(
      `Новая версия должна начинаться позже последней существующей (с ${dateOnly(latestValidFrom).slice(0, 7)})`,
    );
  }
}

export function issue(field: string, message: string): never {
  throw AppException.validation([{ field, messages: [message] }]);
}
