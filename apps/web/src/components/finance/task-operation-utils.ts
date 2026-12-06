import type { TaskOperationKind } from '@izumrud/shared';
import type { RecalcPreset } from './RecalcDialog';

/** Параметры «Выполнить из запроса» (Замечания 30.11, 1.9): передаются в URL карточкой запроса. */
export interface TaskOperationParams {
  taskId: string;
  op: TaskOperationKind;
  kind: string | null;
  serviceId: string | null;
  periodFrom: string | null;
  periodTo: string | null;
  amount: string | null;
  paymentRef: string | null;
  debtRef: string | null;
}

export const TASK_OPERATION_PARAM_KEYS = [
  'fromTask',
  'op',
  'kind',
  'serviceId',
  'periodFrom',
  'periodTo',
  'amount',
  'paymentRef',
  'debtRef',
] as const;

const OPS: readonly string[] = [
  'RECALCULATION',
  'REFUND',
  'DEBT_WRITE_OFF',
  'CHARGE_CORRECTION',
  'PAYMENT',
];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONEY = /^\d{1,12}(\.\d{1,2})?$/;

/** Разбор и проверка параметров URL; недопустимые значения отбрасываются. */
export function parseTaskOperation(params: URLSearchParams): TaskOperationParams | null {
  const taskId = params.get('fromTask');
  const op = params.get('op');
  if (!taskId || !UUID.test(taskId) || !op || !OPS.includes(op)) return null;
  const pick = (k: string, re: RegExp) => {
    const v = params.get(k);
    return v && re.test(v) ? v : null;
  };
  return {
    taskId,
    op: op as TaskOperationKind,
    kind: params.get('kind') || null,
    serviceId: pick('serviceId', UUID),
    periodFrom: pick('periodFrom', DATE),
    periodTo: pick('periodTo', DATE),
    amount: pick('amount', MONEY),
    paymentRef: params.get('paymentRef') || null,
    debtRef: params.get('debtRef') || null,
  };
}

const RECALC_KINDS = {
  RECALC_SICK: 'SICK',
  RECALC_VACATION: 'VACATION',
  RECALC_INDIVIDUAL: 'INDIVIDUAL',
} as const;

export function recalcPresetFrom(op: TaskOperationParams): RecalcPreset {
  const kind = RECALC_KINDS[op.kind as keyof typeof RECALC_KINDS];
  return {
    taskId: op.taskId,
    ...(kind ? { kind } : {}),
    ...(op.serviceId ? { serviceId: op.serviceId } : {}),
    ...(op.periodFrom ? { periodFrom: op.periodFrom } : {}),
    ...(op.periodTo ? { periodTo: op.periodTo } : {}),
    ...(op.amount ? { amount: op.amount } : {}),
  };
}
