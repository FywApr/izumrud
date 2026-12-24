import {
  type AwaitingStatus,
  type PaymentMethodView,
  type SalePaymentInput,
  type ValidationIssue,
} from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { z } from 'zod';
import { toApiError } from '@/shared/api/errors';
import { financeApi } from '@/shared/api/finance-api';
import { newRequestKey } from '@/shared/lib/request-key';

/** Состояние блока «Принять оплату сейчас» (А1, П2). `amount === null` — сумма следует за подсказкой. */
export interface AcceptPaymentValue {
  enabled: boolean;
  amount: string | null;
  methodId: string;
  externalReference: string;
}

export const EMPTY_ACCEPT_PAYMENT: AcceptPaymentValue = {
  enabled: false,
  amount: null,
  methodId: '',
  externalReference: '',
};

export type AcceptPaymentField = 'amount' | 'methodId' | 'externalReference';
export type AcceptPaymentErrors = Partial<Record<AcceptPaymentField, string>>;

export interface AcceptPaymentMessages {
  amount: string;
  methodId: string;
  reference: string;
  referenceLong: string;
}

const MONEY = /^\d{1,12}(\.\d{1,2})?$/;

/** Сумма, которая будет отправлена: введённая вручную или подсказка. */
export function effectiveAmount(value: AcceptPaymentValue, suggested: string): string {
  return (value.amount ?? suggested).trim();
}

/**
 * Проверка блока оплаты (Zod). Возвращает тело `payment` для API либо ошибки по полям.
 * Если блок выключен — `input` равен null и ошибок нет.
 */
export function validateAcceptPayment(
  value: AcceptPaymentValue,
  suggested: string,
  methods: PaymentMethodView[],
  msg: AcceptPaymentMessages,
): { input: SalePaymentInput | null; errors: AcceptPaymentErrors } {
  if (!value.enabled) return { input: null, errors: {} };
  const method = methods.find((m) => m.id === value.methodId);
  const schema = z
    .object({
      amount: z
        .string()
        .regex(MONEY, msg.amount)
        .refine((v) => Number(v) > 0, msg.amount),
      methodId: z.string().min(1, msg.methodId),
      externalReference: z.string().trim().max(100, msg.referenceLong),
    })
    .superRefine((v, ctx) => {
      if (method?.requiresReference && v.externalReference.length === 0) {
        ctx.addIssue({ code: 'custom', path: ['externalReference'], message: msg.reference });
      }
    });
  const parsed = schema.safeParse({
    amount: effectiveAmount(value, suggested),
    methodId: methods.some((m) => m.id === value.methodId) ? value.methodId : '',
    externalReference: value.externalReference.trim(),
  });
  if (parsed.success) {
    return {
      input: {
        amount: parsed.data.amount,
        methodId: parsed.data.methodId,
        ...(parsed.data.externalReference
          ? { externalReference: parsed.data.externalReference }
          : {}),
      },
      errors: {},
    };
  }
  const errors: AcceptPaymentErrors = {};
  for (const issue of parsed.error.issues) {
    const key = issue.path[0] as AcceptPaymentField | undefined;
    if (key && !errors[key]) errors[key] = issue.message;
  }
  return { input: null, errors };
}

/** Ошибки 400 сервера по полям оплаты: payment.amount / payment.methodId / (payment.)externalReference. */
export function mapPaymentFieldErrors(error: unknown): AcceptPaymentErrors {
  const details: ValidationIssue[] = toApiError(error).details ?? [];
  const out: AcceptPaymentErrors = {};
  for (const d of details) {
    const key = d.field.replace(/^payment\./, '') as AcceptPaymentField;
    if (key === 'amount' || key === 'methodId' || key === 'externalReference') {
      out[key] = d.messages.join('; ');
    }
  }
  return out;
}

/**
 * Состояние блока оплаты формы: ключ повтора создаётся один раз на экземпляр формы и сохраняется
 * между повторными отправками (двойной клик и повтор после обрыва не создают вторую операцию).
 */
export function useAcceptPayment() {
  const [value, setValue] = useState<AcceptPaymentValue>(EMPTY_ACCEPT_PAYMENT);
  const [requestKey, setRequestKey] = useState(newRequestKey);
  const [serverErrors, setServerErrors] = useState<AcceptPaymentErrors>({});
  const patch = useCallback((p: Partial<AcceptPaymentValue>) => {
    setValue((v) => ({ ...v, ...p }));
    setServerErrors({});
  }, []);
  const reset = useCallback(() => {
    setValue(EMPTY_ACCEPT_PAYMENT);
    setServerErrors({});
    setRequestKey(newRequestKey());
  }, []);
  return { value, patch, requestKey, serverErrors, setServerErrors, reset };
}

export function awaitingTone(status: AwaitingStatus): 'danger' | 'warning' {
  return status === 'UNPAID' ? 'danger' : 'warning';
}

/** Способы оплаты организации (только активные) для блока оплаты и диалогов. */
export function useActiveMethods(organizationId: string | undefined, enabled = true) {
  const q = useQuery({
    queryKey: ['finance', 'methods', organizationId],
    queryFn: () => financeApi.methods(organizationId),
    enabled: enabled && Boolean(organizationId),
  });
  return { ...q, methods: (q.data ?? []).filter((m) => m.status === 'ACTIVE') };
}

export function methodLabel(m: PaymentMethodView): string {
  return m.channel ? `${m.name} · ${m.channel}` : m.name;
}

/** Статус «Без оплаты» / «Оплачено частично» из ответа сервера (вычисляется, ADR-087). */
export function awaitingOf(s: {
  unpaid?: boolean;
  awaitingStatus?: AwaitingStatus | null;
}): AwaitingStatus | null {
  return s.awaitingStatus ?? (s.unpaid ? 'UNPAID' : null);
}

const LAST_METHOD_KEY = 'izumrud.lastPaymentMethod';

/** Способ оплаты, выбранный в прошлый раз в организации (только id, без персональных данных). */
export function readLastMethod(organizationId: string | undefined): string | null {
  if (!organizationId) return null;
  try {
    const map = JSON.parse(localStorage.getItem(LAST_METHOD_KEY) ?? '{}') as Record<string, string>;
    return map[organizationId] ?? null;
  } catch {
    return null;
  }
}

export function rememberLastMethod(organizationId: string | undefined, methodId: string): void {
  if (!organizationId) return;
  try {
    const map = JSON.parse(localStorage.getItem(LAST_METHOD_KEY) ?? '{}') as Record<string, string>;
    localStorage.setItem(LAST_METHOD_KEY, JSON.stringify({ ...map, [organizationId]: methodId }));
  } catch {
    /* хранилище недоступно — подстановка просто не работает */
  }
}

/** Организация выбранного филиала (для списка способов оплаты); undefined — филиал не выбран/не найден. */
export function organizationOfBranch(
  branches: { id: string; organization?: { id: string } }[] | undefined,
  branchId: string | undefined,
): string | undefined {
  return branches?.find((b) => b.id === branchId)?.organization?.id;
}
