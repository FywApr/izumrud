import {
  ADJUSTMENT_KIND_LABELS,
  ATTENDANCE_STATUS_LABELS,
  CHARGE_KIND_LABELS,
  CHILD_STATUS_LABELS,
  LESSON_KIND_LABELS,
  PAYMENT_SOURCE_LABELS,
  PAYROLL_PERIOD_STATUS_LABELS,
  PAY_TYPE_LABELS,
  PERMISSIONS,
  RECALC_KIND_LABELS,
  RECALC_STATUS_LABELS,
  REFUND_BASIS_LABELS,
  REFUND_STATUS_LABELS,
  TARIFF_CATEGORY_LABELS,
  type CatalogUnavailable,
  type PermissionCode,
  type ReportFilterOp,
} from '@izumrud/shared';
import { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import type { DatasetDef, DimensionDef, JoinDef, MeasureDef, ScopeDeps, Sql } from './types.js';

/**
 * Белый список наборов данных конструктора (ADR-064, ТЗ 2.5.1, 2.5.8). Измерения — только то, что
 * выводится из реальных связей БД. Показатели переиспользуют формулы существующих отчётов
 * (`ReportsService`, `FinanceCore.ledgerSql`) — второй реализации бизнес-правил здесь нет.
 * ИИН, контакты, медицинские данные и свободный текст в каталог не входят (CLAUDE.md, п. 5).
 */
const S = Prisma.sql;
const P = PERMISSIONS;
const raw = (s: string) => Prisma.raw(s);
const EQ: ReportFilterOp[] = ['eq', 'in'];
const RANGE: ReportFilterOp[] = ['eq', 'in', 'between'];

const Q = {
  kpi: 'Q-AN-01',
  fot: 'Q-AN-05',
} as const;

function enumValues(labels: Record<string, string>) {
  return Object.entries(labels).map(([value, label]) => ({ value, label }));
}

const enumDim = (
  key: string,
  label: string,
  column: string,
  labels: Record<string, string>,
  needs?: string[],
): DimensionDef => ({
  key,
  label,
  type: 'enum',
  value: S`${raw(column)}::text`,
  cast: 'text',
  filterOps: EQ,
  enumValues: enumValues(labels),
  ...(needs ? { needs } : {}),
});

const idDim = (
  key: string,
  label: string,
  idColumn: string,
  displayColumn: string,
  needs: string[],
  lookup?: string,
): DimensionDef => ({
  key,
  label,
  type: 'id',
  value: S`${raw(idColumn)}`,
  display: S`${raw(displayColumn)}`,
  cast: 'uuid',
  filterOps: EQ,
  needs,
  ...(lookup ? { lookup } : {}),
});

/** Месяц `ГГГГ-ММ` и день `ГГГГ-ММ-ДД` из столбца-даты. */
const monthDim = (column: string, label = 'Месяц'): DimensionDef => ({
  key: 'month',
  label,
  type: 'month',
  value: S`to_char(date_trunc('month', ${raw(column)}), 'YYYY-MM')`,
  cast: 'text',
  filterOps: RANGE,
});
const dayDim = (column: string, label = 'День'): DimensionDef => ({
  key: 'day',
  label,
  type: 'date',
  value: S`to_char(${raw(column)}, 'YYYY-MM-DD')`,
  cast: 'text',
  filterOps: RANGE,
});

const orgJoin = (column: string): JoinDef => ({
  key: 'org',
  sql: S`JOIN organizations o ON o.id = ${raw(column)}`,
});
const branchJoin = (column: string, left = false): JoinDef => ({
  key: 'branch',
  sql: left
    ? S`LEFT JOIN branches b ON b.id = ${raw(column)}`
    : S`JOIN branches b ON b.id = ${raw(column)}`,
});
const orgDim = (): DimensionDef =>
  idDim('organization', 'Организация', 'o.id', 'o.name', ['org'], '/organizations');
const branchDim = (): DimensionDef =>
  idDim('branch', 'Филиал', 'b.id', 'b.name', ['branch'], '/branches');

const ALMATY_DATE = (column: string) => `(${column} AT TIME ZONE 'Asia/Almaty')::date`;

const betweenDates = (column: string) => (from: string, to: string) =>
  S`${raw(column)} BETWEEN ${from}::date AND ${to}::date`;

const money = (
  key: string,
  label: string,
  sql: Sql,
  nature: MeasureDef['nature'],
  extra: Partial<MeasureDef> = {},
): MeasureDef => ({ key, label, type: 'money', aggregator: 'sum', nature, sql, ...extra });
const count = (
  key: string,
  label: string,
  sql: Sql,
  extra: Partial<MeasureDef> = {},
): MeasureDef => ({
  key,
  label,
  type: 'int',
  aggregator: 'count',
  nature: 'COUNT',
  sql,
  ...extra,
});

/** Область по организации/филиалу таблицы с `organization_id` и `branch_id` (как финансовые отчёты). */
const financeScope =
  (permission: PermissionCode, alias: string) => (ctx: AccessContext, deps: ScopeDeps) =>
    deps.core.scopeSql(ctx, permission, alias);

/** Область только по организации (зарплатные ведомости не имеют филиала — Q-AN-05). */
export function organizationOnlyScope(
  ctx: AccessContext,
  permission: PermissionCode,
  alias: string,
): Sql | null {
  const f = ctx.scopeFilter(permission);
  if (f.kind === 'none') return null;
  if (f.kind === 'all') return S`TRUE`;
  if (!f.organizationIds.length) return S`FALSE`;
  return S`${raw(alias)}.organization_id IN (${Prisma.join(f.organizationIds.map((id) => S`${id}::uuid`))})`;
}

/**
 * Область только по организации для набора прав одновременно: организация должна входить в область КАЖДОГО
 * права (пересечение, как `canFot` в P&L). Нет хотя бы одного права — `null` (набор недоступен).
 */
export function organizationOnlyScopeAll(
  ctx: AccessContext,
  permissions: PermissionCode[],
  alias: string,
): Sql | null {
  const parts: Sql[] = [];
  for (const permission of permissions) {
    const part = organizationOnlyScope(ctx, permission, alias);
    if (part === null) return null;
    parts.push(part);
  }
  if (!parts.length) return null;
  return Prisma.join(
    parts.map((part) => S`(${part})`),
    ' AND ',
  );
}

const childJoin = (column: string): JoinDef => ({
  key: 'child',
  sql: S`JOIN children ch ON ch.id = ${raw(column)}`,
});

// ---------------------------------------------------------------------------------------------
// payments — оплаты (ТЗ 2.2.8–2.2.9; отчёт «Поступления по способам оплаты», 2.5.1)
// ---------------------------------------------------------------------------------------------
const payments: DatasetDef = {
  key: 'payments',
  label: 'Оплаты',
  description:
    'Поступления денег по датам оплаты (природа суммы — «деньги»). Совпадает с отчётами «Оплаты по способам» и «Поступления».',
  permissions: [P.FINANCE_REPORTS_READ],
  from: S`payments p`,
  joins: [
    orgJoin('p.organization_id'),
    branchJoin('p.branch_id'),
    { key: 'method', sql: S`JOIN payment_methods m ON m.id = p.method_id` },
    { key: 'author', sql: S`LEFT JOIN users u ON u.id = p.created_by_id` },
    childJoin('p.child_id'),
  ],
  organization: S`p.organization_id`,
  scope: financeScope(P.FINANCE_REPORTS_READ, 'p'),
  time: { kind: 'range', label: 'Дата оплаты', range: betweenDates('p.paid_on') },
  dimensions: [
    monthDim('p.paid_on', 'Месяц оплаты'),
    dayDim('p.paid_on', 'Дата оплаты'),
    orgDim(),
    branchDim(),
    idDim('method', 'Способ оплаты', 'm.id', 'm.name', ['method']),
    idDim('author', 'Кто внёс оплату', 'u.id', 'u.full_name', ['author']),
    enumDim('source', 'Источник', 'p.source', PAYMENT_SOURCE_LABELS),
  ],
  measures: [
    money('amount', 'Сумма оплат, ₸', S`SUM(p.amount)`, 'CASH', { drillValue: S`p.amount` }),
    count('count', 'Количество оплат', S`COUNT(p.id)`),
    {
      key: 'children',
      label: 'Плательщиков (уникальных детей)',
      type: 'int',
      aggregator: 'count_distinct',
      nature: 'COUNT',
      sql: S`COUNT(DISTINCT p.child_id)`,
    },
  ],
  unavailable: [],
  defaultMeasures: ['amount', 'count'],
  drill: {
    needs: ['child', 'method', 'branch'],
    orderBy: S`p.paid_on, p.number`,
    columns: [
      { key: 'id', label: 'ID оплаты', type: 'id', sql: S`p.id::text` },
      { key: 'number', label: 'Номер', type: 'text', sql: S`p.number` },
      {
        key: 'paidOn',
        label: 'Дата оплаты',
        type: 'date',
        sql: S`to_char(p.paid_on, 'YYYY-MM-DD')`,
      },
      { key: 'childId', label: 'ID ребёнка', type: 'id', sql: S`p.child_id::text` },
      { key: 'childCode', label: 'Код ребёнка', type: 'text', sql: S`ch.code` },
      { key: 'branch', label: 'Филиал', type: 'text', sql: S`b.name` },
      { key: 'method', label: 'Способ', type: 'text', sql: S`m.name` },
      { key: 'amount', label: 'Сумма, ₸', type: 'money', sql: S`p.amount` },
    ],
  },
};

// ---------------------------------------------------------------------------------------------
// charges — начисления (ТЗ 2.2.4–2.2.6; отчёт «Начисления», 2.5.1)
// ---------------------------------------------------------------------------------------------
// Суммы корректировок и распределений считаются один раз на начисление предагрегированными LEFT JOIN
// (`adj`, `paid`; включаются через `needs`), а не коррелированными подзапросами на каждое выражение.
// Формулы те же: сумма всех корректировок и сумма непогашенных (не отозванных) распределений.
const ADJ_SUM = S`COALESCE(adj.s, 0)`;
const PAID_SUM = S`COALESCE(paid.s, 0)`;
const ADJ_NEEDS = ['adj'];
const PAID_NEEDS = ['paid'];

const charges: DatasetDef = {
  key: 'charges',
  label: 'Начисления',
  description:
    'Начисления за расчётные месяцы (природа суммы — «начислено/доход»). Формулы — как в отчёте «Начисления».',
  permissions: [P.FINANCE_REPORTS_READ],
  from: S`charges c`,
  joins: [
    orgJoin('c.organization_id'),
    branchJoin('c.branch_id'),
    { key: 'tariff', sql: S`JOIN tariffs t ON t.id = c.tariff_id` },
    {
      key: 'direction',
      sql: S`LEFT JOIN directions d ON d.id = t.direction_id`,
      requires: ['tariff'],
    },
    { key: 'service', sql: S`LEFT JOIN child_services cs ON cs.id = c.service_id` },
    { key: 'group', sql: S`LEFT JOIN groups g ON g.id = cs.group_id`, requires: ['service'] },
    { key: 'coach', sql: S`LEFT JOIN coaches co ON co.id = cs.coach_id`, requires: ['service'] },
    childJoin('c.child_id'),
    {
      key: 'adj',
      sql: S`LEFT JOIN (SELECT charge_id, SUM(amount) AS s FROM charge_adjustments GROUP BY charge_id) adj ON adj.charge_id = c.id`,
    },
    {
      key: 'paid',
      sql: S`LEFT JOIN (SELECT charge_id, SUM(amount) AS s FROM payment_allocations WHERE revoked_at IS NULL GROUP BY charge_id) paid ON paid.charge_id = c.id`,
    },
  ],
  organization: S`c.organization_id`,
  scope: financeScope(P.FINANCE_REPORTS_READ, 'c'),
  time: {
    kind: 'range',
    label: 'Расчётный месяц начисления',
    // Как в отчёте «Начисления»: расчётный месяц начинается с первого числа месяца даты «с».
    range: (from, to) =>
      S`c.period BETWEEN date_trunc('month', ${from}::date)::date AND ${to}::date`,
  },
  dimensions: [
    monthDim('c.period', 'Расчётный месяц'),
    orgDim(),
    branchDim(),
    enumDim('category', 'Категория услуги', 'c.category', TARIFF_CATEGORY_LABELS),
    idDim('direction', 'Направление', 'd.id', 'd.name', ['tariff', 'direction']),
    enumDim('kind', 'Вид начисления', 'c.kind', CHARGE_KIND_LABELS),
    idDim('group', 'Группа', 'g.id', 'g.name', ['service', 'group']),
    idDim('coach', 'Тренер', 'co.id', 'co.full_name', ['service', 'coach']),
  ],
  measures: [
    money('charged', 'Начислено, ₸', S`SUM(c.amount)`, 'ACCRUAL', { drillValue: S`c.amount` }),
    money(
      'adjustments',
      'Перерасчёты и списания, ₸ (со знаком)',
      S`SUM(${ADJ_SUM})`,
      'ADJUSTMENT',
      {
        drillValue: ADJ_SUM,
        needs: ADJ_NEEDS,
      },
    ),
    money('net', 'Итого к оплате, ₸', S`SUM(c.amount + ${ADJ_SUM})`, 'ACCRUAL', {
      drillValue: S`c.amount + ${ADJ_SUM}`,
      needs: ADJ_NEEDS,
    }),
    money('paid', 'Оплачено (распределено), ₸', S`SUM(${PAID_SUM})`, 'CASH', {
      drillValue: PAID_SUM,
      needs: PAID_NEEDS,
    }),
    money('remaining', 'Остаток долга, ₸', S`SUM(c.amount + ${ADJ_SUM} - ${PAID_SUM})`, 'DEBT', {
      drillValue: S`c.amount + ${ADJ_SUM} - ${PAID_SUM}`,
      needs: [...ADJ_NEEDS, ...PAID_NEEDS],
    }),
    money('voucher', 'Ваучерное финансирование, ₸', S`SUM(c.voucher_funding_amount)`, 'ACCRUAL', {
      drillValue: S`c.voucher_funding_amount`,
    }),
    count('count', 'Количество начислений', S`COUNT(c.id)`),
  ],
  unavailable: [
    {
      key: 'main_services_turnover',
      label: 'Оборот основных услуг',
      questionId: 'Q-AN-01',
      reason:
        'Не определено, считается ли оборот по начислениям или оплатам, и какие категории входят; методика не утверждена',
    },
  ],
  defaultMeasures: ['charged', 'adjustments', 'net', 'paid', 'remaining'],
  drill: {
    needs: ['child', 'branch', ...ADJ_NEEDS, ...PAID_NEEDS],
    orderBy: S`c.period, c.number`,
    columns: [
      { key: 'id', label: 'ID начисления', type: 'id', sql: S`c.id::text` },
      { key: 'number', label: 'Номер', type: 'text', sql: S`c.number` },
      {
        key: 'period',
        label: 'Расчётный месяц',
        type: 'date',
        sql: S`to_char(c.period, 'YYYY-MM-DD')`,
      },
      { key: 'childId', label: 'ID ребёнка', type: 'id', sql: S`c.child_id::text` },
      { key: 'childCode', label: 'Код ребёнка', type: 'text', sql: S`ch.code` },
      { key: 'branch', label: 'Филиал', type: 'text', sql: S`b.name` },
      { key: 'category', label: 'Категория', type: 'text', sql: S`c.category::text` },
      { key: 'amount', label: 'Начислено, ₸', type: 'money', sql: S`c.amount` },
      { key: 'adjustments', label: 'Перерасчёты, ₸', type: 'money', sql: ADJ_SUM },
      { key: 'paid', label: 'Оплачено, ₸', type: 'money', sql: PAID_SUM },
    ],
  },
};

// ---------------------------------------------------------------------------------------------
// adjustments — проведённые перерасчёты и списания (ТЗ 2.2.15–2.2.17)
// ---------------------------------------------------------------------------------------------
const adjustments: DatasetDef = {
  key: 'adjustments',
  label: 'Перерасчёты и списания',
  description:
    'Проведённые корректировки начислений (журнал `charge_adjustments`) по периоду проведения; отрицательная сумма уменьшает начисление.',
  permissions: [P.FINANCE_REPORTS_READ],
  from: S`charge_adjustments j`,
  joins: [
    orgJoin('j.organization_id'),
    branchJoin('j.branch_id'),
    childJoin('j.child_id'),
    { key: 'charge', sql: S`JOIN charges c ON c.id = j.charge_id` },
  ],
  organization: S`j.organization_id`,
  scope: financeScope(P.FINANCE_REPORTS_READ, 'j'),
  time: { kind: 'range', label: 'Период проведения', range: betweenDates('j.posting_period') },
  dimensions: [
    monthDim('j.posting_period', 'Период проведения'),
    orgDim(),
    branchDim(),
    enumDim('kind', 'Вид корректировки', 'j.kind', ADJUSTMENT_KIND_LABELS),
    enumDim('prior_period', 'Корректировка прошлого периода', 'j.prior_period', {
      true: 'Да',
      false: 'Нет',
    }),
  ],
  measures: [
    money('amount', 'Сумма корректировок, ₸ (со знаком)', S`SUM(j.amount)`, 'ADJUSTMENT', {
      drillValue: S`j.amount`,
    }),
    count('count', 'Количество корректировок', S`COUNT(j.id)`),
    {
      key: 'children',
      label: 'Затронуто детей',
      type: 'int',
      aggregator: 'count_distinct',
      nature: 'COUNT',
      sql: S`COUNT(DISTINCT j.child_id)`,
    },
  ],
  unavailable: [],
  defaultMeasures: ['amount', 'count'],
  drill: {
    needs: ['child', 'charge', 'branch'],
    orderBy: S`j.posting_period, j.number`,
    columns: [
      { key: 'id', label: 'ID корректировки', type: 'id', sql: S`j.id::text` },
      { key: 'number', label: 'Номер', type: 'text', sql: S`j.number` },
      {
        key: 'postingPeriod',
        label: 'Период проведения',
        type: 'date',
        sql: S`to_char(j.posting_period, 'YYYY-MM-DD')`,
      },
      { key: 'kind', label: 'Вид', type: 'text', sql: S`j.kind::text` },
      { key: 'childId', label: 'ID ребёнка', type: 'id', sql: S`j.child_id::text` },
      { key: 'childCode', label: 'Код ребёнка', type: 'text', sql: S`ch.code` },
      { key: 'chargeNumber', label: 'Начисление', type: 'text', sql: S`c.number` },
      { key: 'amount', label: 'Сумма, ₸', type: 'money', sql: S`j.amount` },
    ],
  },
};

// ---------------------------------------------------------------------------------------------
// recalculations — заявления на перерасчёт (ТЗ 2.2.15–2.2.17, 2.1.13)
// ---------------------------------------------------------------------------------------------
const RC_DATE = ALMATY_DATE('r.created_at');
const recalculations: DatasetDef = {
  key: 'recalculations',
  label: 'Заявления на перерасчёт',
  description:
    'Заявления на перерасчёт по дате создания: количество и суммы (заявленная/одобренная).',
  permissions: [P.FINANCE_REPORTS_READ],
  from: S`recalculation_requests r`,
  joins: [orgJoin('r.organization_id'), branchJoin('r.branch_id'), childJoin('r.child_id')],
  organization: S`r.organization_id`,
  scope: financeScope(P.FINANCE_REPORTS_READ, 'r'),
  time: {
    kind: 'range',
    label: 'Дата заявления',
    range: (from, to) => S`${raw(RC_DATE)} BETWEEN ${from}::date AND ${to}::date`,
  },
  dimensions: [
    monthDim(RC_DATE, 'Месяц заявления'),
    orgDim(),
    branchDim(),
    enumDim('kind', 'Основание', 'r.kind', RECALC_KIND_LABELS),
    enumDim('status', 'Статус', 'r.status', RECALC_STATUS_LABELS),
  ],
  measures: [
    count('count', 'Количество заявлений', S`COUNT(r.id)`),
    money('requested', 'Заявлено, ₸', S`SUM(r.requested_amount)`, 'ADJUSTMENT', {
      drillValue: S`r.requested_amount`,
    }),
    money('approved', 'Одобрено, ₸', S`SUM(r.approved_amount)`, 'ADJUSTMENT', {
      drillValue: S`r.approved_amount`,
    }),
  ],
  unavailable: [],
  defaultMeasures: ['count', 'approved'],
  drill: {
    needs: ['child', 'branch'],
    orderBy: S`r.created_at, r.number`,
    columns: [
      { key: 'id', label: 'ID заявления', type: 'id', sql: S`r.id::text` },
      { key: 'number', label: 'Номер', type: 'text', sql: S`r.number` },
      {
        key: 'createdOn',
        label: 'Дата заявления',
        type: 'date',
        sql: S`to_char(${raw(RC_DATE)}, 'YYYY-MM-DD')`,
      },
      { key: 'kind', label: 'Основание', type: 'text', sql: S`r.kind::text` },
      { key: 'status', label: 'Статус', type: 'text', sql: S`r.status::text` },
      { key: 'childId', label: 'ID ребёнка', type: 'id', sql: S`r.child_id::text` },
      { key: 'childCode', label: 'Код ребёнка', type: 'text', sql: S`ch.code` },
      { key: 'requested', label: 'Заявлено, ₸', type: 'money', sql: S`r.requested_amount` },
      { key: 'approved', label: 'Одобрено, ₸', type: 'money', sql: S`r.approved_amount` },
    ],
  },
};

// ---------------------------------------------------------------------------------------------
// refunds — возвраты (ТЗ 2.2.12, 2.2.18)
// ---------------------------------------------------------------------------------------------
const RF_DATE = ALMATY_DATE('rf.requested_at');
const refunds: DatasetDef = {
  key: 'refunds',
  label: 'Возвраты',
  description:
    'Возвраты по дате оформления (природа суммы — «обязательства школы»): ожидающие резервируют сумму, выполненные — деньги вышли.',
  permissions: [P.FINANCE_REPORTS_READ],
  from: S`refunds rf`,
  joins: [
    orgJoin('rf.organization_id'),
    branchJoin('rf.branch_id', true),
    childJoin('rf.child_id'),
  ],
  organization: S`rf.organization_id`,
  scope: financeScope(P.FINANCE_REPORTS_READ, 'rf'),
  time: {
    kind: 'range',
    label: 'Дата оформления',
    range: (from, to) => S`${raw(RF_DATE)} BETWEEN ${from}::date AND ${to}::date`,
  },
  dimensions: [
    monthDim(RF_DATE, 'Месяц оформления'),
    orgDim(),
    branchDim(),
    enumDim('status', 'Статус', 'rf.status', REFUND_STATUS_LABELS),
    enumDim('basis', 'Основание', 'rf.basis', REFUND_BASIS_LABELS),
  ],
  measures: [
    money('amount', 'Сумма возвратов, ₸', S`SUM(rf.amount)`, 'LIABILITY', {
      drillValue: S`rf.amount`,
    }),
    money(
      'done',
      'Выполнено, ₸',
      S`SUM(rf.amount) FILTER (WHERE rf.status = 'DONE')`,
      'LIABILITY',
      { drillValue: S`rf.amount`, drillWhere: S`rf.status = 'DONE'` },
    ),
    count('count', 'Количество возвратов', S`COUNT(rf.id)`),
  ],
  unavailable: [],
  defaultMeasures: ['amount', 'done', 'count'],
  drill: {
    needs: ['child', 'branch'],
    orderBy: S`rf.requested_at, rf.number`,
    columns: [
      { key: 'id', label: 'ID возврата', type: 'id', sql: S`rf.id::text` },
      { key: 'number', label: 'Номер', type: 'text', sql: S`rf.number` },
      {
        key: 'requestedOn',
        label: 'Дата оформления',
        type: 'date',
        sql: S`to_char(${raw(RF_DATE)}, 'YYYY-MM-DD')`,
      },
      { key: 'status', label: 'Статус', type: 'text', sql: S`rf.status::text` },
      { key: 'basis', label: 'Основание', type: 'text', sql: S`rf.basis::text` },
      { key: 'childId', label: 'ID ребёнка', type: 'id', sql: S`rf.child_id::text` },
      { key: 'childCode', label: 'Код ребёнка', type: 'text', sql: S`ch.code` },
      { key: 'amount', label: 'Сумма, ₸', type: 'money', sql: S`rf.amount` },
    ],
  },
};

// ---------------------------------------------------------------------------------------------
// debts — задолженность на дату (ТЗ 2.2.13–2.2.14), формула `FinanceCore.ledgerSql`
// ---------------------------------------------------------------------------------------------
const DEBT_EXPR = S`GREATEST(fc.net - fc.paid, 0)`;
const debts: DatasetDef = {
  key: 'debts',
  label: 'Задолженность на дату',
  description:
    'Задолженность по начислениям на конец выбранной даты («по»); построена на том же журнале, что отчёт «Должники» (`ledgerSql`), с разбивкой по филиалу начисления.',
  permissions: [P.FINANCE_REPORTS_READ],
  from: S`fin_charges fc JOIN charges c ON c.id = fc.id`,
  joins: [orgJoin('c.organization_id'), branchJoin('c.branch_id'), childJoin('c.child_id')],
  organization: S`c.organization_id`,
  scope: financeScope(P.FINANCE_REPORTS_READ, 'c'),
  cte: (asOf, deps) => S`WITH ${deps.core.ledgerSql(asOf)}`,
  time: { kind: 'asof', label: 'Дата среза («по»)' },
  dimensions: [
    orgDim(),
    branchDim(),
    enumDim('child_status', 'Статус ребёнка', 'ch.status', CHILD_STATUS_LABELS, ['child']),
    enumDim('category', 'Категория услуги', 'c.category', TARIFF_CATEGORY_LABELS),
    monthDim('c.period', 'Расчётный месяц начисления'),
  ],
  measures: [
    money('debt', 'Задолженность, ₸', S`SUM(${DEBT_EXPR})`, 'DEBT', {
      drillValue: DEBT_EXPR,
      drillWhere: S`fc.net > fc.paid`,
    }),
    {
      key: 'debtors',
      label: 'Должников (уникальных детей)',
      type: 'int',
      aggregator: 'count_distinct',
      nature: 'COUNT',
      sql: S`COUNT(DISTINCT c.child_id) FILTER (WHERE fc.net > fc.paid)`,
      drillWhere: S`fc.net > fc.paid`,
    },
    {
      key: 'debt_charges',
      label: 'Неоплаченных начислений',
      type: 'int',
      aggregator: 'count',
      nature: 'COUNT',
      sql: S`COUNT(c.id) FILTER (WHERE fc.net > fc.paid)`,
      drillWhere: S`fc.net > fc.paid`,
    },
  ],
  unavailable: [],
  defaultMeasures: ['debt', 'debtors'],
  drill: {
    needs: ['child', 'branch'],
    orderBy: S`c.period, c.number`,
    columns: [
      { key: 'id', label: 'ID начисления', type: 'id', sql: S`c.id::text` },
      { key: 'number', label: 'Начисление', type: 'text', sql: S`c.number` },
      {
        key: 'period',
        label: 'Расчётный месяц',
        type: 'date',
        sql: S`to_char(c.period, 'YYYY-MM-DD')`,
      },
      { key: 'childId', label: 'ID ребёнка', type: 'id', sql: S`c.child_id::text` },
      { key: 'childCode', label: 'Код ребёнка', type: 'text', sql: S`ch.code` },
      { key: 'branch', label: 'Филиал', type: 'text', sql: S`b.name` },
      { key: 'debt', label: 'Долг, ₸', type: 'money', sql: DEBT_EXPR },
    ],
  },
};

// ---------------------------------------------------------------------------------------------
// accounts — остатки лицевых счетов на дату (ТЗ 2.2.11); «обязательства», не выручка (ТЗ 2.5.4)
// ---------------------------------------------------------------------------------------------
const BALANCE_EXPR = S`(f.paid - f.allocated - f.refunded + f.acc)`;
const accounts: DatasetDef = {
  key: 'accounts',
  label: 'Лицевые счета на дату',
  description:
    'Остатки лицевых счетов детей на конец даты «по» (природа суммы — «обязательства школы», в выручку не входят).',
  permissions: [P.FINANCE_REPORTS_READ],
  from: S`fin f JOIN children ch ON ch.id = f.child_id`,
  joins: [orgJoin('ch.organization_id')],
  organization: S`ch.organization_id`,
  scope: (ctx, deps) => deps.core.childScopeSql(ctx, P.FINANCE_REPORTS_READ, 'ch'),
  cte: (asOf, deps) => S`WITH ${deps.core.ledgerSql(asOf)}`,
  time: { kind: 'asof', label: 'Дата среза («по»)' },
  dimensions: [
    orgDim(),
    enumDim('child_status', 'Статус ребёнка', 'ch.status', CHILD_STATUS_LABELS),
    {
      key: 'branch',
      label: 'Филиал (прикрепление ребёнка)',
      type: 'id',
      value: S`NULL::uuid`,
      cast: 'uuid',
      filterOps: EQ,
      groupable: false,
      lookup: '/branches',
      filterSql: (ids) =>
        S`EXISTS (SELECT 1 FROM child_branches cb WHERE cb.child_id = ch.id AND cb.branch_id IN (${Prisma.join(ids.map((id) => S`${id}::uuid`))}))`,
    },
  ],
  measures: [
    money('balance', 'Остаток на счетах, ₸', S`SUM(${BALANCE_EXPR})`, 'LIABILITY', {
      drillValue: BALANCE_EXPR,
    }),
    money(
      'positive_balance',
      'Положительные остатки, ₸ (обязательства, не выручка)',
      S`SUM(GREATEST(${BALANCE_EXPR}, 0))`,
      'LIABILITY',
      { drillValue: S`GREATEST(${BALANCE_EXPR}, 0)`, drillWhere: S`${BALANCE_EXPR} > 0` },
    ),
    money('reserved', 'Резерв возвратов, ₸', S`SUM(f.reserved)`, 'LIABILITY', {
      drillValue: S`f.reserved`,
    }),
    {
      key: 'holders',
      label: 'Детей с положительным остатком',
      type: 'int',
      aggregator: 'count',
      nature: 'COUNT',
      sql: S`COUNT(*) FILTER (WHERE ${BALANCE_EXPR} > 0)`,
      drillWhere: S`${BALANCE_EXPR} > 0`,
    },
  ],
  unavailable: [],
  defaultMeasures: ['balance', 'reserved', 'holders'],
  drill: {
    orderBy: S`ch.code`,
    columns: [
      { key: 'childId', label: 'ID ребёнка', type: 'id', sql: S`ch.id::text` },
      { key: 'childCode', label: 'Код ребёнка', type: 'text', sql: S`ch.code` },
      { key: 'status', label: 'Статус ребёнка', type: 'text', sql: S`ch.status::text` },
      { key: 'balance', label: 'Остаток, ₸', type: 'money', sql: BALANCE_EXPR },
      { key: 'reserved', label: 'Резерв, ₸', type: 'money', sql: S`f.reserved` },
    ],
  },
};

// ---------------------------------------------------------------------------------------------
// children — дети по статусам, филиалам и группам (ТЗ 2.5.1); только счётчики и коды
// ---------------------------------------------------------------------------------------------
const children: DatasetDef = {
  key: 'children',
  label: 'Дети',
  description:
    'Текущее состояние: дети по статусам, филиалам и группам (только количество и коды; ФИО, ИИН и контакты в каталог не входят). Ребёнок с несколькими филиалами/группами учитывается в каждой, итог — по уникальным детям.',
  permissions: [P.CHILDREN_READ],
  from: S`children ch JOIN child_branches cb ON cb.child_id = ch.id`,
  joins: [
    { key: 'org', sql: S`JOIN organizations o ON o.id = ch.organization_id` },
    { key: 'branch', sql: S`JOIN branches b ON b.id = cb.branch_id` },
    {
      key: 'service',
      sql: S`LEFT JOIN child_services cs ON cs.child_id = ch.id AND cs.branch_id = cb.branch_id AND cs.status = 'ACTIVE'`,
    },
    { key: 'group', sql: S`LEFT JOIN groups g ON g.id = cs.group_id`, requires: ['service'] },
  ],
  organization: S`ch.organization_id`,
  scope: financeScope(P.CHILDREN_READ, 'cb'),
  time: { kind: 'none', label: null },
  dimensions: [
    orgDim(),
    branchDim(),
    enumDim('status', 'Статус ребёнка', 'ch.status', CHILD_STATUS_LABELS),
    idDim('group', 'Группа (действующая услуга)', 'g.id', 'g.name', ['service', 'group']),
  ],
  measures: [
    {
      key: 'children',
      label: 'Детей',
      type: 'int',
      aggregator: 'count_distinct',
      nature: 'COUNT',
      sql: S`COUNT(DISTINCT ch.id)`,
    },
  ],
  unavailable: [
    {
      key: 'new_clients',
      label: 'Новые клиенты',
      questionId: Q.kpi,
      reason:
        'Не определено, что считать «новым клиентом» и как учитывать ребёнка с карточками в двух организациях; методика не утверждена',
    },
  ],
  defaultMeasures: ['children'],
  drill: {
    needs: ['branch'],
    orderBy: S`ch.code, b.name`,
    columns: [
      { key: 'childId', label: 'ID ребёнка', type: 'id', sql: S`ch.id::text` },
      { key: 'childCode', label: 'Код ребёнка', type: 'text', sql: S`ch.code` },
      { key: 'status', label: 'Статус', type: 'text', sql: S`ch.status::text` },
      { key: 'branch', label: 'Филиал', type: 'text', sql: S`b.name` },
    ],
  },
};

// ---------------------------------------------------------------------------------------------
// attendance — посещаемость (ТЗ 2.1.21–2.1.24): только счётчики отметок
// ---------------------------------------------------------------------------------------------
const attFilter = (status: string) =>
  S`COUNT(am.id) FILTER (WHERE am.status = ${status}::attendance_status)`;
const attMeasure = (key: string, label: string, status: string): MeasureDef =>
  count(key, label, attFilter(status), { drillWhere: S`am.status = ${status}::attendance_status` });

const attendance: DatasetDef = {
  key: 'attendance',
  label: 'Посещаемость',
  description:
    'Отметки посещаемости проведённых занятий (запланированных и не отменённых) по дате занятия — те же отметки, что в табеле; проценты не вычисляются (методика не утверждена).',
  permissions: [P.ATTENDANCE_READ],
  from: S`attendance_marks am JOIN lessons l ON l.id = am.lesson_id`,
  where: S`l.status = 'SCHEDULED'`,
  joins: [
    orgJoin('am.organization_id'),
    branchJoin('am.branch_id'),
    { key: 'group', sql: S`LEFT JOIN groups g ON g.id = l.group_id` },
    { key: 'coach', sql: S`JOIN coaches co ON co.id = l.coach_id` },
    childJoin('am.child_id'),
  ],
  organization: S`am.organization_id`,
  scope: financeScope(P.ATTENDANCE_READ, 'am'),
  time: { kind: 'range', label: 'Дата занятия', range: betweenDates('l.date') },
  dimensions: [
    monthDim('l.date', 'Месяц занятия'),
    dayDim('l.date', 'Дата занятия'),
    orgDim(),
    branchDim(),
    idDim('group', 'Группа', 'g.id', 'g.name', ['group']),
    idDim('coach', 'Тренер занятия', 'co.id', 'co.full_name', ['coach']),
    enumDim('status', 'Отметка', 'am.status', ATTENDANCE_STATUS_LABELS),
    enumDim('lesson_kind', 'Вид занятия', 'l.kind', LESSON_KIND_LABELS),
  ],
  measures: [
    count('marks', 'Всего отметок', S`COUNT(am.id)`),
    attMeasure('present', 'Присутствовали', 'PRESENT'),
    attMeasure('absent', 'Отсутствовали', 'ABSENT'),
    attMeasure('sick', 'Болели', 'SICK'),
    attMeasure('vacation', 'В отпуске', 'VACATION'),
    attMeasure('not_admitted', 'Не допущены', 'NOT_ADMITTED'),
    {
      key: 'children',
      label: 'Детей с отметками',
      type: 'int',
      aggregator: 'count_distinct',
      nature: 'COUNT',
      sql: S`COUNT(DISTINCT am.child_id)`,
    },
  ],
  unavailable: [
    {
      key: 'attendance_rate',
      label: 'Средняя посещаемость, %',
      questionId: Q.kpi,
      reason: '«Средняя посещаемость» не определена в ТЗ; методика не утверждена',
    },
  ],
  defaultMeasures: ['marks', 'present', 'absent'],
  drill: {
    needs: ['child', 'branch', 'group'],
    orderBy: S`l.date, l.start_minute, ch.code`,
    columns: [
      { key: 'id', label: 'ID отметки', type: 'id', sql: S`am.id::text` },
      { key: 'date', label: 'Дата занятия', type: 'date', sql: S`to_char(l.date, 'YYYY-MM-DD')` },
      { key: 'branch', label: 'Филиал', type: 'text', sql: S`b.name` },
      { key: 'group', label: 'Группа', type: 'text', sql: S`g.name` },
      { key: 'childId', label: 'ID ребёнка', type: 'id', sql: S`am.child_id::text` },
      { key: 'childCode', label: 'Код ребёнка', type: 'text', sql: S`ch.code` },
      { key: 'status', label: 'Отметка', type: 'text', sql: S`am.status::text` },
    ],
  },
};

// ---------------------------------------------------------------------------------------------
// payroll_fot — ФОТ по утверждённым ведомостям (ТЗ 2.3.16, 2.5.4); отдельное право analytics.fot.read
// ---------------------------------------------------------------------------------------------
const fotUnavailable: CatalogUnavailable[] = [
  {
    key: 'withheld',
    label: 'Удержано',
    questionId: Q.fot,
    reason:
      'Не определено, что входит в «удержано» (налоги сотрудника и/или удержания); методика не утверждена',
  },
  {
    key: 'branch',
    label: 'ФОТ по филиалам',
    questionId: Q.fot,
    reason:
      'Ведомости не имеют филиала; правило отнесения ФОТ к филиалу не утверждено — «Правило отнесения не утверждено»',
  },
  {
    key: 'fot_to_turnover',
    label: 'ФОТ / оборот',
    questionId: Q.kpi,
    reason: 'Знаменатель «оборот основных услуг» не определён; методика не утверждена',
  },
  {
    key: 'paid_out',
    label: 'Выплачено / невыплачено',
    questionId: null,
    reason:
      'Статус выплат определяется модулем зарплаты (`derivePayout`); не дублируется в каталоге — используйте реестр выплат payroll',
  },
];

const FOT_PERMS: PermissionCode[] = [P.PAYROLL_READ, P.ANALYTICS_FOT_READ];
const payrollFot: DatasetDef = {
  key: 'payroll_fot',
  label: 'ФОТ (утверждённые ведомости)',
  description:
    'Фонд оплаты труда: сумма ведомостей актуального запуска утверждённых и выплаченных периодов. Только по организации (область — организация/сеть).',
  permissions: FOT_PERMS,
  from: S`payroll_statements ps
    JOIN payroll_runs pr ON pr.id = ps.run_id
    JOIN payroll_periods pp ON pp.id = pr.period_id AND pp.current_run_id = pr.id`,
  where: S`pp.status IN ('APPROVED', 'PAID')`,
  joins: [orgJoin('ps.organization_id')],
  organization: S`ps.organization_id`,
  scope: (ctx) => organizationOnlyScopeAll(ctx, FOT_PERMS, 'ps'),
  time: { kind: 'range', label: 'Месяц ведомости', range: betweenDates('ps.month') },
  dimensions: [
    monthDim('ps.month', 'Месяц ведомости'),
    orgDim(),
    enumDim('period_status', 'Статус периода', 'pp.status', PAYROLL_PERIOD_STATUS_LABELS),
    enumDim('pay_type', 'Тип оплаты', 'ps.pay_type', PAY_TYPE_LABELS),
  ],
  measures: [
    money('accrued', 'Начислено, ₸', S`SUM(ps.accrued)`, 'PAYROLL', {
      sensitive: true,
      permissions: FOT_PERMS,
      drillValue: S`ps.accrued`,
    }),
    money('net', 'К выплате, ₸', S`SUM(ps.net)`, 'PAYROLL', {
      sensitive: true,
      permissions: FOT_PERMS,
      drillValue: S`ps.net`,
    }),
    {
      key: 'employees',
      label: 'Сотрудников в ведомостях',
      type: 'int',
      aggregator: 'count_distinct',
      nature: 'COUNT',
      sql: S`COUNT(DISTINCT ps.employee_id)`,
      sensitive: true,
      permissions: FOT_PERMS,
    },
  ],
  unavailable: fotUnavailable,
  defaultMeasures: ['accrued', 'net'],
  drill: {
    orderBy: S`ps.month, ps.id`,
    columns: [
      { key: 'id', label: 'ID ведомости', type: 'id', sql: S`ps.id::text` },
      { key: 'month', label: 'Месяц', type: 'date', sql: S`to_char(ps.month, 'YYYY-MM-DD')` },
      { key: 'employeeId', label: 'ID сотрудника', type: 'id', sql: S`ps.employee_id::text` },
      { key: 'accrued', label: 'Начислено, ₸', type: 'money', sql: S`ps.accrued` },
      { key: 'net', label: 'К выплате, ₸', type: 'money', sql: S`ps.net` },
    ],
  },
};

// ---------------------------------------------------------------------------------------------
// pnl, kpi — наборы данных, вычисляемые существующими сервисами (ТЗ 2.5.8, 2.5.16; пакет G)
// ---------------------------------------------------------------------------------------------
const NO_SQL = S`TRUE`;
const placeholderDrill: DatasetDef['drill'] = { columns: [], orderBy: NO_SQL };
const FOT_PNL_PERMS: PermissionCode[] = [P.ANALYTICS_FOT_READ, P.PAYROLL_READ];

const computedMoney = (
  key: string,
  label: string,
  nature: MeasureDef['nature'],
  extra: Partial<MeasureDef> = {},
): MeasureDef => money(key, label, NO_SQL, nature, extra);

/**
 * ОПиУ (ТЗ 2.5.16): показатели — поля `PnlFigureSet` из `PnlService.report()`; период — месяцы «с — по»
 * (каждый месяц считается отдельно, по месяцам суммируется). Показатели с ФОТ требуют `analytics.fot.read` и
 * `payroll.read` (как страница ОПиУ). Фильтры не поддерживаются; детализация — на странице ОПиУ.
 */
const pnl: DatasetDef = {
  key: 'pnl',
  label: 'ОПиУ (отчёт о прибылях и убытках)',
  description:
    'Доходы по методу начисления, корректировки, расходы и финансовый результат (ТЗ 2.5.16) — значения страницы «ОПиУ»; период — месяцы. Классификация величин не утверждена.',
  computed: { provider: 'pnl' },
  permissions: [P.PNL_READ],
  from: NO_SQL,
  joins: [],
  organization: NO_SQL,
  scope: () => NO_SQL,
  time: { kind: 'range', label: 'Месяцы периода', range: () => NO_SQL },
  dimensions: [
    { key: 'month', label: 'Месяц', type: 'month', value: NO_SQL, cast: 'text', filterOps: [] },
    {
      key: 'branch',
      label: 'Филиал',
      type: 'id',
      value: NO_SQL,
      cast: 'uuid',
      filterOps: [],
      lookup: '/branches',
    },
  ],
  measures: [
    computedMoney('charged', 'Начислено за оказанные услуги, ₸', 'ACCRUAL'),
    computedMoney('recalculations', 'Перерасчёты, ₸', 'ADJUSTMENT'),
    computedMoney('otherAdjustments', 'Прочие корректировки, ₸', 'ADJUSTMENT'),
    computedMoney('incomeAfterCorrections', 'Доход после корректировок, ₸', 'ACCRUAL'),
    computedMoney('discounts', 'Скидки (справочно), ₸', 'ACCRUAL'),
    computedMoney('writeOffs', 'Списания долгов (справочно), ₸', 'DEBT'),
    computedMoney('debt', 'Задолженность по начислениям месяца, ₸', 'DEBT'),
    computedMoney('paid', 'Оплаты месяца (деньги), ₸', 'CASH'),
    computedMoney('refunds', 'Возвраты месяца (деньги), ₸', 'CASH'),
    computedMoney('expensesRegistry', 'Расходы реестра, ₸', 'ACCRUAL'),
    computedMoney('expensesPayrollManual', 'Зарплата (ручной ввод), ₸', 'PAYROLL'),
    computedMoney('expensesNetworkWide', 'Общесетевые расходы, ₸', 'ACCRUAL'),
    computedMoney('expensesFot', 'ФОТ проведённого расчёта, ₸', 'PAYROLL', {
      sensitive: true,
      permissions: FOT_PNL_PERMS,
    }),
    computedMoney('expensesTotal', 'Расходы всего (включая ФОТ), ₸', 'ACCRUAL', {
      sensitive: true,
      permissions: FOT_PNL_PERMS,
    }),
    computedMoney('financialResult', 'Финансовый результат (предварительный), ₸', 'ACCRUAL', {
      sensitive: true,
      permissions: FOT_PNL_PERMS,
    }),
  ],
  unavailable: [
    {
      key: 'chargedQuestioned',
      label: 'Начислено «под вопросом»',
      questionId: 'Q-FIN-OPIU-02',
      reason: 'Критерий «под вопросом» не утверждён',
    },
  ],
  defaultMeasures: ['charged', 'incomeAfterCorrections'],
  drill: placeholderDrill,
};

/**
 * Ключевые показатели (ТЗ 2.5.2): значения карточек панели KPI за период (`KpiDashboardService.dashboard()`),
 * без второй формулы. Период — не более 366 дней (как у панели). Нет числа (нет права/данных/методика не
 * утверждена) — пустая ячейка. «ФОТ» требует `analytics.fot.read`.
 */
const kpi: DatasetDef = {
  key: 'kpi',
  label: 'Ключевые показатели (KPI)',
  description:
    'Карточки панели ключевых показателей организации за период: дети, продление, удержание, отток, оборот, долг, посещаемость, заполняемость групп.',
  computed: { provider: 'kpi' },
  permissions: [P.ANALYTICS_KPI_READ],
  from: NO_SQL,
  joins: [],
  organization: NO_SQL,
  scope: () => NO_SQL,
  time: { kind: 'range', label: 'Период', range: () => NO_SQL },
  dimensions: [],
  measures: [
    {
      key: 'ACTIVE_CHILDREN',
      label: 'Действующие дети',
      type: 'int',
      aggregator: 'count',
      nature: 'COUNT',
      sql: NO_SQL,
    },
    {
      key: 'RENEWAL',
      label: 'Продление, %',
      type: 'decimal',
      aggregator: 'sum',
      nature: 'COUNT',
      sql: NO_SQL,
    },
    {
      key: 'RETENTION',
      label: 'Удержание, %',
      type: 'decimal',
      aggregator: 'sum',
      nature: 'COUNT',
      sql: NO_SQL,
    },
    {
      key: 'CHURN',
      label: 'Отток, клиентов',
      type: 'int',
      aggregator: 'count',
      nature: 'COUNT',
      sql: NO_SQL,
    },
    computedMoney('MAIN_SERVICES_TURNOVER', 'Оборот по основным услугам, ₸', 'CASH'),
    computedMoney('DEBT', 'Задолженность, ₸', 'DEBT'),
    {
      key: 'AVG_ATTENDANCE',
      label: 'Средняя посещаемость, %',
      type: 'decimal',
      aggregator: 'sum',
      nature: 'COUNT',
      sql: NO_SQL,
    },
    {
      key: 'GROUP_FILL',
      label: 'Заполняемость групп, %',
      type: 'decimal',
      aggregator: 'sum',
      nature: 'COUNT',
      sql: NO_SQL,
    },
    computedMoney('FOT', 'ФОТ, ₸', 'PAYROLL', {
      sensitive: true,
      permissions: [P.ANALYTICS_FOT_READ],
    }),
  ],
  unavailable: [
    {
      key: 'NEW_CLIENTS',
      label: 'Новые клиенты',
      questionId: 'Q-AN-01',
      reason: 'Определение «нового клиента» не утверждено',
    },
  ],
  defaultMeasures: ['ACTIVE_CHILDREN', 'RENEWAL', 'RETENTION'],
  drill: placeholderDrill,
};

export const DATASETS: readonly DatasetDef[] = [
  payments,
  charges,
  adjustments,
  recalculations,
  refunds,
  debts,
  accounts,
  children,
  attendance,
  payrollFot,
  pnl,
  kpi,
];

/** Наборы данных ТЗ, которых нет в конструкторе: где смотреть и почему. */
export const DEFERRED_DATASETS: CatalogUnavailable[] = [
  {
    key: 'client_work',
    label: 'Продление и удержание',
    questionId: null,
    reason:
      'Считается доменным кодом ТЗ 2.4.3 — базовый отчёт «Продления и удержание» (без второй реализации)',
  },
  {
    key: 'capacity',
    label: 'Загрузка филиалов',
    questionId: null,
    reason: 'Считается модулем «Филиалы» (мощность) — базовый отчёт «Загрузка филиалов»',
  },
  {
    key: 'trials',
    label: 'Пробные занятия и конверсии',
    questionId: 'Q-AN-12',
    reason:
      'Аналитика пробных и первых продаж — отдельный раздел «Аналитика → Пробные» (ТЗ 2.5.7); в конструктор не включена',
  },
  {
    key: 'franchise',
    label: 'Отчётность франчайзи и роялти',
    questionId: null,
    reason:
      'Базовые отчёты «Отчётность франчайзи» и «Роялти франчайзи» (ТЗ 2.5.9, 2.5.12, 2.5.18); в конструктор не включены',
  },
];

export const DATASET_BY_KEY: ReadonlyMap<string, DatasetDef> = new Map(
  DATASETS.map((d) => [d.key, d]),
);
