import {
  AMOUNT_NATURE_LABELS,
  CHILD_STATUS_LABELS,
  SALE_TYPE_LABELS,
  SERVICE_PAYMENT_TYPE_LABELS,
} from '@izumrud/shared';
import type {
  KpiCard,
  KpiCell,
  KpiComponent,
  KpiDrill,
  KpiMethodology,
  KpiPeriod,
  KpiStatus,
  KpiUnit,
} from '@izumrud/shared';
import { D, Decimal, money } from '../../finance/domain/money.js';
import { percent, formatPercent } from '../domain/client-metrics.js';

/**
 * Чистые функции панели KPI (ТЗ 2.5.2–2.5.7): период сравнения, карточки, ячейки, статусы.
 * Нет доступа к БД. Показатель с неутверждённой методикой — только статус и причина, без числа.
 */

const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const ms = (d: string) => Date.parse(`${d}T00:00:00Z`);

const lastDayOfMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/**
 * Предыдущий период для динамики: если период — целые календарные месяцы (n штук), то n месяцев до него;
 * иначе — такой же длины в днях, непосредственно перед началом.
 */
export function previousPeriod(period: KpiPeriod): KpiPeriod {
  const [fy, fm, fd] = period.from.split('-').map(Number) as [number, number, number];
  const [ty, tm, td] = period.to.split('-').map(Number) as [number, number, number];
  const wholeMonths = fd === 1 && td === lastDayOfMonth(ty, tm);
  if (wholeMonths) {
    const n = (ty - fy) * 12 + (tm - fm) + 1;
    const startIdx = fy * 12 + (fm - 1) - n;
    const endIdx = fy * 12 + (fm - 1) - 1;
    const sy = Math.floor(startIdx / 12);
    const sm = (startIdx % 12) + 1;
    const ey = Math.floor(endIdx / 12);
    const em = (endIdx % 12) + 1;
    const p = (x: number) => String(x).padStart(2, '0');
    return {
      from: `${sy}-${p(sm)}-01`,
      to: `${ey}-${p(em)}-${p(lastDayOfMonth(ey, em))}`,
    };
  }
  const days = Math.round((ms(period.to) - ms(period.from)) / DAY) + 1;
  const to = iso(ms(period.from) - DAY);
  return { from: iso(ms(to) - (days - 1) * DAY), to };
}

/** Разность `value − previous` (оба числа-строки); иначе null. Проценты — 1 знак, деньги — 2, счётчики — целое. */
export function deltaOf(
  value: string | null,
  previous: string | null,
  unit: KpiUnit,
): string | null {
  if (value === null || previous === null) return null;
  const d = D(value).sub(D(previous));
  if (unit === 'MONEY_KZT') return money(d);
  if (unit === 'PERCENT') return d.toDecimalPlaces(1, Decimal.ROUND_HALF_UP).toFixed(1);
  return d.toFixed(0);
}

export const cell = (value: string | number | null, reason: string | null = null): KpiCell =>
  value === null
    ? { status: 'NO_DATA', value: null, reason: reason ?? 'Нет данных за период', questionId: null }
    : { status: 'OK', value: String(value), reason: null, questionId: null };

export const pendingCell = (questionId: string, reason: string): KpiCell => ({
  status: 'METHODOLOGY_PENDING',
  value: null,
  reason,
  questionId,
});
export const noAccessCell = (reason = 'Недостаточно прав для показателя'): KpiCell => ({
  status: 'NO_ACCESS',
  value: null,
  reason,
  questionId: null,
});
export const notConnectedCell = (reason: string, questionId: string | null = null): KpiCell => ({
  status: 'NOT_CONNECTED',
  value: null,
  reason,
  questionId,
});

/** Отношение в процентах: знаменатель 0 → «нет данных», а не «0 %». */
export function ratioPercent(
  numerator: number | string,
  denominator: number | string,
): string | null {
  const p = percent(D(numerator), D(denominator));
  return formatPercent(p);
}

export interface CardInit {
  code: string;
  label: string;
  unit: KpiUnit;
  period: KpiPeriod;
  source: string;
  methodology: KpiMethodology;
  drills?: KpiDrill[];
}

export interface CardValue {
  status: KpiStatus;
  value: string | null;
  reason?: string | null;
  components?: KpiComponent[];
}

export const pendingValue = (reason: string): CardValue => ({
  status: 'METHODOLOGY_PENDING',
  value: null,
  reason,
});
export const noAccessValue = (reason = 'Недостаточно прав для показателя'): CardValue => ({
  status: 'NO_ACCESS',
  value: null,
  reason,
});

/** Карточка: значение + значение предыдущего периода + дельта. Для не-OK статусов числа нет. */
export function buildCard(
  init: CardInit,
  current: CardValue,
  previous: { period: KpiPeriod; result: CardValue } | null,
): KpiCard {
  const cur = current.status === 'OK' ? current : { ...current, value: null };
  const prev = previous
    ? {
        period: previous.period,
        status: previous.result.status,
        value: previous.result.status === 'OK' ? previous.result.value : null,
      }
    : null;
  return {
    code: init.code,
    label: init.label,
    status: cur.status,
    value: cur.status === 'OK' ? cur.value : null,
    unit: init.unit,
    period: init.period,
    previous: prev,
    delta: cur.status === 'OK' && prev ? deltaOf(cur.value, prev.value, init.unit) : null,
    components: cur.components ?? [],
    source: init.source,
    methodology: init.methodology,
    reason: cur.status === 'OK' ? null : (cur.reason ?? statusReason(cur.status)),
    drills: init.drills ?? [],
  };
}

function statusReason(status: KpiStatus): string {
  switch (status) {
    case 'NO_DATA':
      return 'Нет данных за период (нулевая база)';
    case 'METHODOLOGY_PENDING':
      return 'Методика на согласовании с заказчиком';
    case 'NO_ACCESS':
      return 'Недостаточно прав для показателя';
    default:
      return 'Источник данных не подключён';
  }
}

/** Значение карточки-отношения: числитель/знаменатель, 0 в знаменателе → NO_DATA. */
export function ratioValue(
  numerator: number,
  denominator: number,
  labels: [string, string],
): CardValue {
  const components: KpiComponent[] = [
    { key: 'numerator', label: labels[0], value: String(numerator) },
    { key: 'denominator', label: labels[1], value: String(denominator) },
  ];
  const p = ratioPercent(numerator, denominator);
  return p === null
    ? { status: 'NO_DATA', value: null, components }
    : { status: 'OK', value: p, components };
}

/** Метаданные методик (единый реестр: идентификатор → текст, источник, вопрос). */
export const METHODOLOGY = {
  ACTIVE_CHILDREN: {
    id: 'ACTIVE_CHILDREN_ADR055',
    basis: 'EXISTING_DEFINITION',
    text: `Уникальные дети со статусом «${CHILD_STATUS_LABELS.ACTIVE}» на конец периода и действующей основной услугой (групповое занятие, ${SERVICE_PAYMENT_TYPE_LABELS.VOUCHER.toLowerCase()} или ${SERVICE_PAYMENT_TYPE_LABELS.VOUCHER_WITH_SURCHARGE.toLowerCase()}) на дату окончания; правило «действующий клиент» (ТЗ 2.4.3). Ребёнок учитывается один раз.`,
    questionId: null,
  },
  NEW_CLIENTS: {
    id: 'NEW_CLIENTS_PENDING',
    basis: 'PENDING',
    text: 'Определение «нового клиента» не утверждено (первая продажа, первое посещение, статус; ребёнок с карточками в двух организациях).',
    questionId: 'Q-AN-01',
  },
  RENEWAL: {
    id: 'RENEWAL_TZ_2_4_3',
    basis: 'TZ',
    text: 'Продолжили основную услугу / дети, которым требовалось продление (плановая дата окончания в периоде) × 100 % (ТЗ 2.4.3).',
    questionId: null,
  },
  RETENTION: {
    id: 'RETENTION_TZ_2_4_3',
    basis: 'TZ',
    text: 'Клиенты базы на начало периода, действующие на конец / база на начало × 100 % (ТЗ 2.4.3); цель — настройка организации.',
    questionId: null,
  },
  CHURN: {
    id: 'CHURN_ADR055',
    basis: 'EXISTING_DEFINITION',
    text: 'Клиенты базы на начало периода, не оставшиеся действующими на конец (правило действующего клиента, ТЗ 2.4.3).',
    questionId: null,
  },
  TURNOVER: {
    id: 'MAIN_SERVICES_TURNOVER_PENDING',
    basis: 'PENDING',
    text: 'Оборот основных услуг: не утверждено, по начислениям или по оплатам он считается, и какие категории входят (MAIN_SERVICE_CATEGORIES или PRIMARY_CATEGORIES).',
    questionId: 'Q-AN-01',
  },
  DEBT: {
    id: 'DEBT_LEDGER_TZ_2_2_13',
    basis: 'TZ',
    text: 'Задолженность по начислениям на конец периода: Σ max(к оплате − оплачено, 0) по журналу лицевых счетов (ТЗ 2.2.13–2.2.14).',
    questionId: null,
  },
  CHARGED: {
    id: 'CHARGED_TZ_2_5_4',
    basis: 'TZ',
    text: `Начислено: Σ начислений расчётных месяцев периода (природа суммы — «${AMOUNT_NATURE_LABELS.ACCRUAL}»). Не включает перерасчёты и оплаты (ТЗ 2.5.4).`,
    questionId: null,
  },
  PAID: {
    id: 'PAID_TZ_2_5_4',
    basis: 'TZ',
    text: `Оплачено: Σ платежей с датой оплаты в периоде (природа суммы — «${AMOUNT_NATURE_LABELS.CASH}»; ТЗ 2.5.4).`,
    questionId: null,
  },
  POSITIVE_BALANCES: {
    id: 'POSITIVE_BALANCES_TZ_2_5_4',
    basis: 'TZ',
    text: 'Положительные остатки лицевых счетов на конец периода: Σ max(остаток, 0) по детям. Обязательства школы перед клиентами, не выручка (ТЗ 2.5.4).',
    questionId: null,
  },
  ATTENDANCE: {
    id: 'ATTENDANCE_PRESENT_SHARE',
    basis: 'EXISTING_DEFINITION',
    text: 'Отметки «Присутствовал» / все отметки проведённых занятий периода × 100 %: то же правило, что вкладка «Мощность» филиала и табель. Формальное определение «средней посещаемости» на согласовании с заказчиком.',
    questionId: 'Q-AN-01',
  },
  GROUP_FILL: {
    id: 'GROUP_FILL_CAPACITY_SERVICE',
    basis: 'EXISTING_DEFINITION',
    text: 'Действующие записи (услуги) в активных группах / Σ лимитов активных групп × 100 % (ТЗ 2.1.19). Группа сверх лимита увеличивает числитель.',
    questionId: null,
  },
  FOT: {
    id: 'FOT_STATEMENTS_TZ_2_5_4',
    basis: 'TZ',
    text: 'ФОТ: Σ «начислено» ведомостей актуального запуска утверждённых и выплаченных периодов зарплаты (ТЗ 2.3.16, 2.5.4). Только по организации; по филиалам правило отнесения на согласовании с заказчиком.',
    questionId: 'Q-AN-05',
  },
  PEAK_LOAD: {
    id: 'PEAK_LOAD_PENDING',
    basis: 'PENDING',
    text: '«Пиковая загрузка» группы не определена в ТЗ.',
    questionId: 'Q-AN-01',
  },
  TRIAL_CONVERSION: {
    id: 'TRIAL_CONVERSION_2_1_27',
    basis: 'EXISTING_DEFINITION',
    text: `Уникальные дети с первой платной продажей («${SALE_TYPE_LABELS.FIRST_SALE}») в окне после посещённого пробного / уникальные дети с посещённым пробным. Окно атрибуции — настройка организации, значение на согласовании с заказчиком.`,
    questionId: 'Q-AN-12',
  },
  EMPLOYEE_CATEGORY: {
    id: 'EMPLOYEE_CATEGORY_ROLE_COACH',
    basis: 'PENDING',
    text: 'Вкладки сотрудников: «Тренеры» — есть карточка тренера; «Администраторы» — роль администратор/менеджер продления; «МОПы» — роль менеджера по продажам; иначе «Другие» (приоритет в этом порядке). Основание (должность или роль) не утверждено.',
    questionId: 'Q-AN-03',
  },
} as const satisfies Record<string, KpiMethodology>;

export type MethodologyKey = keyof typeof METHODOLOGY;
