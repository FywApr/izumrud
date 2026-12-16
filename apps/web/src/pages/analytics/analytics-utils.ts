import type { CoachMetrics, MetricStatus } from '@izumrud/shared';
import { useSearchParams } from 'react-router';
import { useMessages } from '@/shared/i18n';
import { formatPercent } from '@/shared/lib/format';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function pad(n: number) {
  return String(n).padStart(2, '0');
}

/** Период по умолчанию — текущий месяц (с 1-го числа по сегодня), локальная дата браузера. */
export function defaultPeriod(now = new Date()) {
  const y = now.getFullYear();
  const mo = pad(now.getMonth() + 1);
  return { from: `${y}-${mo}-01`, to: `${y}-${mo}-${pad(now.getDate())}` };
}

/** Последние 12 месяцев, заканчивая месяцем даты `to` (ГГГГ-ММ). */
export function seriesRange(to: string) {
  const y = Number(to.slice(0, 4));
  const mo = Number(to.slice(5, 7));
  const start = new Date(Date.UTC(y, mo - 12, 1));
  return {
    fromMonth: `${start.getUTCFullYear()}-${pad(start.getUTCMonth() + 1)}`,
    toMonth: to.slice(0, 7),
  };
}

/** Фильтры страницы в URL: период, филиал, администратор, подразделение, тренер. */
export function useAnalyticsFilters() {
  const [params, setParams] = useSearchParams();
  const def = defaultPeriod();
  const rawFrom = params.get('from') ?? '';
  const rawTo = params.get('to') ?? '';
  const from = DATE.test(rawFrom) ? rawFrom : def.from;
  const to = DATE.test(rawTo) ? rawTo : def.to;
  const set = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (!value) next.delete(key);
    else next.set(key, value);
    setParams(next, { replace: true });
  };
  return {
    from,
    to,
    branchId: params.get('branchId') ?? undefined,
    adminId: params.get('adminId') ?? undefined,
    departmentId: params.get('departmentId') ?? undefined,
    coachId: params.get('coachId') ?? undefined,
    periodInvalid: to < from,
    set,
    /** Сбросить указанные фильтры (период сохраняется). */
    clear: (keys: string[]) => {
      const next = new URLSearchParams(params);
      for (const k of keys) next.delete(k);
      setParams(next, { replace: true });
    },
  };
}

interface MetricLike {
  status: MetricStatus;
  percent: string | null;
}

/**
 * Текст показателя: NO_DATA и METHOD_NOT_APPROVED никогда не превращаются в «0 %»
 * (ADR-016, ТЗ 2.4.3). Проценты — в формате ru-KZ с запятой («71,5 %»).
 */
export function useMetricText() {
  const t = useMessages().an;
  const text = (status: MetricStatus, value: string | number | null | undefined, unit = '') => {
    if (status === 'METHOD_NOT_APPROVED') return t.methodNotApproved;
    if (status === 'NO_DATA' || value === null || value === undefined) return t.noData;
    return unit === '%' ? formatPercent(value) : `${value}${unit}`;
  };
  return {
    percent: (m: MetricLike) => text(m.status, m.percent, '%'),
    count: (m: { status: MetricStatus; value: number | null }) => text(m.status, m.value),
    isValue: (status: MetricStatus, value: unknown) =>
      status === 'OK' && value !== null && value !== undefined,
  };
}

export function fill(template: string, values: Record<string, string | number>) {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ''));
}

const PERCENT = /^\d{1,3}([.,]\d{1,2})?$/;

export function isValidTarget(v: string) {
  return PERCENT.test(v.trim()) && Number(v.trim().replace(',', '.')) <= 100;
}

/** Отток тренера: «N (P %)»; NO_DATA/METHOD_NOT_APPROVED — текстом, не «0 %». */
export function useChurnText() {
  const t = useMessages().an.coaches;
  const mt = useMetricText();
  return (churn: CoachMetrics['churn']) =>
    mt.isValue(churn.status, churn.percent)
      ? fill(t.churnValue, { c: churn.count, p: mt.percent(churn) })
      : mt.percent(churn);
}
