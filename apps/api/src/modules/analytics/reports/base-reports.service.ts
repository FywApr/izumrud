import { Injectable } from '@nestjs/common';
import {
  FRANCHISE_REPORT_STATUS_LABELS,
  PERMISSIONS,
  type BaseReportInfo,
  type BaseReportRunRequest,
  type CatalogUnavailable,
  type PermissionCode,
  type ReportFilter,
  type ReportQuery,
  type ReportResult,
  type ReportResultColumn,
  type ReportResultRow,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { resolveOrganizationForRequest } from '../../access-control/resolve-organization.js';
import { CapacityService, resolvePeriod } from '../../branches/capacity.service.js';
import { monthStart } from '../../finance/domain/billing.js';
import { currentMonth, today } from '../../finance/finance-core.js';
import { ReportingService } from '../../franchise/reporting/reporting.service.js';
import { RoyaltyService } from '../../franchise/royalty/royalty.service.js';
import { ClientWorkMetricsService } from '../client-work-metrics.service.js';
import { DATASET_BY_KEY } from '../catalog/datasets.js';
import { ReportEngineService } from './report-engine.service.js';

const P = PERMISSIONS;

interface BuilderPreset {
  kind: 'builder';
  key: string;
  title: string;
  description: string;
  dataset: string;
  measures: string[];
  rows: string[];
  columns?: string[];
}

interface ServicePreset {
  kind: 'service';
  key: string;
  title: string;
  description: string;
  permissions: PermissionCode[];
}

interface ExistingReport {
  kind: 'existing';
  key: string;
  title: string;
  description: string;
  permissions: PermissionCode[];
  /** Маршрут страницы в веб-приложении, где живёт отчёт (ТЗ 2.5.1; не API-путь). */
  webPath: string;
  /** Устаревшее: путь API (оставлен для обратной совместимости клиентов). */
  path: string;
}

interface PendingReport {
  kind: 'pending';
  key: string;
  title: string;
  description: string;
  reason: CatalogUnavailable;
}

type Entry = BuilderPreset | ServicePreset | ExistingReport | PendingReport;

/**
 * Базовые операционные отчёты ТЗ 2.5.1. Новые отчёты — предустановки конструктора над тем же каталогом
 * (одна реализация, ADR-064); продления/удержание и загрузка филиалов — адаптеры существующих сервисов;
 * уже существующие отчёты (финансы, табель, зарплата) не дублируются — в списке даётся их маршрут.
 */
const ENTRIES: Entry[] = [
  {
    kind: 'builder',
    key: 'children-by-status',
    title: 'Дети по статусам',
    description:
      'Количество детей по статусам (пробный, холодная база, действующий, отчислен, архив).',
    dataset: 'children',
    rows: ['status'],
    measures: ['children'],
  },
  {
    kind: 'builder',
    key: 'children-by-branch-group',
    title: 'Дети по филиалам, группам и статусам',
    description: 'Сводная таблица: филиал и группа (строки), статусы детей (столбцы).',
    dataset: 'children',
    rows: ['branch', 'group'],
    columns: ['status'],
    measures: ['children'],
  },
  {
    kind: 'builder',
    key: 'charges-period',
    title: 'Начисления за период',
    description:
      'Начислено, перерасчёты, к оплате, оплачено и остаток долга по филиалам и категориям.',
    dataset: 'charges',
    rows: ['branch', 'category'],
    measures: ['charged', 'adjustments', 'net', 'paid', 'remaining', 'count'],
  },
  {
    kind: 'builder',
    key: 'payments-period',
    title: 'Оплаты за период',
    description: 'Поступления по месяцам и филиалам.',
    dataset: 'payments',
    rows: ['month', 'branch'],
    measures: ['amount', 'count'],
  },
  {
    kind: 'builder',
    key: 'payments-by-method',
    title: 'Оплаты по способам',
    description: 'Поступления по способам оплаты.',
    dataset: 'payments',
    rows: ['method'],
    measures: ['amount', 'count'],
  },
  {
    kind: 'builder',
    key: 'debtors-on-date',
    title: 'Должники на дату',
    description: 'Задолженность и число должников на конец выбранной даты по филиалам.',
    dataset: 'debts',
    rows: ['branch'],
    measures: ['debt', 'debtors', 'debt_charges'],
  },
  {
    kind: 'builder',
    key: 'account-balances',
    title: 'Остатки лицевых счетов',
    description:
      'Остатки лицевых счетов и резервы возвратов на дату (обязательства школы, не выручка).',
    dataset: 'accounts',
    rows: ['child_status'],
    measures: ['balance', 'reserved', 'holders'],
  },
  {
    kind: 'builder',
    key: 'recalculations-period',
    title: 'Перерасчёты и списания',
    description: 'Проведённые корректировки начислений по видам и филиалам.',
    dataset: 'adjustments',
    rows: ['kind', 'branch'],
    measures: ['amount', 'count', 'children'],
  },
  {
    kind: 'builder',
    key: 'recalculation-requests',
    title: 'Заявления на перерасчёт',
    description: 'Заявления по основанию и статусу: количество, заявленные и одобренные суммы.',
    dataset: 'recalculations',
    rows: ['kind', 'status'],
    measures: ['count', 'requested', 'approved'],
  },
  {
    kind: 'builder',
    key: 'refunds-period',
    title: 'Возвраты за период',
    description: 'Возвраты по статусам и основаниям.',
    dataset: 'refunds',
    rows: ['status', 'basis'],
    measures: ['amount', 'done', 'count'],
  },
  {
    kind: 'builder',
    key: 'attendance-summary',
    title: 'Посещаемость (сводка)',
    description:
      'Отметки посещаемости по филиалам: присутствовали, отсутствовали, болели, в отпуске.',
    dataset: 'attendance',
    rows: ['branch'],
    measures: ['marks', 'present', 'absent', 'sick', 'vacation', 'not_admitted'],
  },
  {
    kind: 'builder',
    key: 'fot',
    title: 'ФОТ по месяцам',
    description:
      'Фонд оплаты труда по утверждённым ведомостям (начислено, к выплате); по филиалам не делится (правило отнесения на согласовании с заказчиком).',
    dataset: 'payroll_fot',
    rows: ['month'],
    measures: ['accrued', 'net', 'employees'],
  },
  {
    kind: 'service',
    key: 'renewals-retention',
    title: 'Продления и удержание',
    description: 'Продление и удержание по филиалам (ТЗ 2.4.3) — расчёт модуля клиентской работы.',
    permissions: [P.CLIENT_WORK_ANALYTICS_READ],
  },
  {
    kind: 'service',
    key: 'branch-load',
    title: 'Загрузка филиалов',
    description:
      'Доступные, занятые и свободные часы залов и загрузка по филиалам (мощность, ТЗ 2.5.5).',
    permissions: [P.BRANCHES_ANALYTICS_READ],
  },
  {
    kind: 'existing',
    key: 'finance-debtors',
    title: 'Должники: список детей',
    description: 'Поимённый список должников на дату (существующий отчёт «Финансы»).',
    permissions: [P.FINANCE_REPORTS_READ],
    webPath: '/finance',
    path: '/finance/reports/debts',
  },
  {
    kind: 'existing',
    key: 'finance-accounts',
    title: 'Лицевые счета: список детей',
    description: 'Поимённый список остатков лицевых счетов (существующий отчёт «Финансы»).',
    permissions: [P.FINANCE_REPORTS_READ],
    webPath: '/finance',
    path: '/finance/reports/accounts',
  },
  {
    kind: 'existing',
    key: 'finance-receipts',
    title: 'Поступления: реестр оплат',
    description: 'Реестр оплат за период (существующий отчёт «Финансы»).',
    permissions: [P.FINANCE_REPORTS_READ],
    webPath: '/finance',
    path: '/finance/reports/receipts',
  },
  {
    kind: 'existing',
    key: 'finance-reconciliation',
    title: 'Сверка начислений и оплат',
    description: 'Сверка журнала финансов (существующий отчёт «Финансы»).',
    permissions: [P.FINANCE_REPORTS_READ],
    webPath: '/finance',
    path: '/finance/reports/reconciliation',
  },
  {
    kind: 'existing',
    key: 'attendance-timesheet',
    title: 'Табель посещаемости',
    description: 'Табель посещаемости с выгрузкой в Excel (существующий отчёт «Расписание»).',
    permissions: [P.ATTENDANCE_READ],
    webPath: '/schedule',
    path: '/schedule/timesheet/export',
  },
  {
    kind: 'existing',
    key: 'payroll-export',
    title: 'Зарплата: выгрузка ведомостей и выплат',
    description: 'Excel-выгрузка ведомостей и реестра выплат (существующий отчёт «Зарплата»).',
    permissions: [P.PAYROLL_EXPORT],
    webPath: '/payroll',
    path: '/payroll/periods/:month/export',
  },
  {
    kind: 'existing',
    key: 'pnl',
    title: 'Отчёт о прибылях и убытках',
    description:
      'ОПиУ организации за месяц с фиксацией снимка и выгрузкой в Excel (существующий раздел «ОПиУ», ТЗ 2.5.16).',
    permissions: [P.PNL_READ],
    webPath: '/pnl',
    path: '/pnl',
  },
  {
    kind: 'service',
    key: 'franchise-reporting',
    title: 'Отчётность франчайзи',
    description:
      'Отчёты франчайзи за период: тип, статус, срок, просрочка (отдельный признак), дата отправки и срок ответа головного офиса (ТЗ 2.5.12, 2.5.18).',
    permissions: [P.FRANCHISE_REPORTS_READ],
  },
  {
    kind: 'service',
    key: 'royalty',
    title: 'Роялти франчайзи',
    description:
      'Реестр роялти организации-франчайзи по месяцам: начислено, корректировки, оплачено, долг и срок (ТЗ 2.5.9, 2.5.12); база процента — методика royalty-base-v1 (на согласовании с заказчиком).',
    permissions: [P.ROYALTY_READ],
  },
];

/** Страницы веб-приложения для отчётов, построенных конструктором/сервисом (подсказка клиенту навигации). */
const WEB_PATHS: Record<string, string> = {
  'renewals-retention': '/analytics/client-work',
  'branch-load': '/analytics/capacity',
  fot: '/payroll',
  royalty: '/franchise',
  'franchise-reporting': '/franchise',
};

const ENTRY_BY_KEY = new Map(ENTRIES.map((e) => [e.key, e]));

export const BASE_REPORT_KEYS = ENTRIES.filter(
  (e) => e.kind === 'builder' || e.kind === 'service',
).map((e) => e.key);

function permissionsOf(e: Entry): PermissionCode[] {
  switch (e.kind) {
    case 'builder':
      return [P.ANALYTICS_REPORTS_READ, ...(DATASET_BY_KEY.get(e.dataset)?.permissions ?? [])];
    case 'service':
      return [P.ANALYTICS_REPORTS_READ, ...e.permissions];
    case 'existing':
      return e.permissions;
    case 'pending':
      return [P.ANALYTICS_REPORTS_READ];
  }
}

@Injectable()
export class BaseReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly engine: ReportEngineService,
    private readonly clientWork: ClientWorkMetricsService,
    private readonly capacity: CapacityService,
    private readonly royalty: RoyaltyService,
    private readonly franchiseReporting: ReportingService,
  ) {}

  /** Отчёты, доступные пользователю по правам. */
  list(ctx: AccessContext): BaseReportInfo[] {
    return ENTRIES.filter((e) => permissionsOf(e).every((p) => ctx.has(p))).map((e) => ({
      key: e.key,
      title: e.title,
      description: e.description,
      source: e.kind === 'builder' ? 'builder' : e.kind === 'service' ? 'service' : 'existing',
      dataset: e.kind === 'builder' ? e.dataset : null,
      permissions: permissionsOf(e),
      existingPath: e.kind === 'existing' ? e.path : null,
      webPath:
        e.kind === 'existing'
          ? e.webPath
          : e.kind === 'pending'
            ? null
            : (WEB_PATHS[e.key] ?? null),
      filters:
        e.kind === 'builder'
          ? [
              ...(DATASET_BY_KEY.get(e.dataset)?.time.kind === 'none' ? [] : (['period'] as const)),
              'organization' as const,
              ...(DATASET_BY_KEY.get(e.dataset)?.dimensions.some((d) => d.key === 'branch')
                ? (['branch'] as const)
                : []),
            ]
          : e.kind === 'service'
            ? ['period', 'organization', 'branch']
            : [],
      exportable: e.kind === 'builder' || e.kind === 'service',
      unavailable: e.kind === 'pending' ? e.reason : null,
    }));
  }

  /** Запрос конструктора для пресета; для сервисных и несуществующих отчётов — ошибка. */
  builderQuery(key: string, req: BaseReportRunRequest): ReportQuery {
    const e = this.entry(key);
    if (e.kind !== 'builder')
      throw AppException.badRequest(`Отчёт «${key}» не строится конструктором`);
    const ds = DATASET_BY_KEY.get(e.dataset)!;
    const filters: ReportFilter[] = [...(req.filters ?? [])];
    if (req.branchId) {
      if (!ds.dimensions.some((d) => d.key === 'branch'))
        throw AppException.validation([
          { field: 'branchId', messages: ['Фильтр по филиалу недоступен для этого отчёта'] },
        ]);
      filters.push({ dimension: 'branch', op: 'eq', value: req.branchId });
    }
    const to = req.to ?? today();
    const from = req.from ?? (ds.time.kind === 'asof' ? to : `${currentMonth()}`);
    return {
      dataset: e.dataset,
      measures: e.measures,
      rows: e.rows,
      ...(e.columns ? { columns: e.columns } : {}),
      filters,
      ...(ds.time.kind === 'none'
        ? {}
        : { period: { from: ds.time.kind === 'asof' ? to : from, to } }),
      ...(req.organizationId ? { organizationId: req.organizationId } : {}),
    };
  }

  isBuilder(key: string): boolean {
    return this.entry(key).kind === 'builder';
  }

  private entry(key: string): Entry {
    const e = ENTRY_BY_KEY.get(key);
    if (!e) throw AppException.notFound('Отчёт не найден');
    return e;
  }

  /** Запуск базового отчёта. Права: `analytics.reports.read` + право источника (проверяет движок/сервис). */
  async run(
    ctx: AccessContext,
    key: string,
    req: BaseReportRunRequest,
    options: { limit?: number } = {},
  ): Promise<ReportResult> {
    const e = this.entry(key);
    for (const p of permissionsOf(e)) if (!ctx.has(p)) throw AppException.forbidden();
    switch (e.kind) {
      case 'builder': {
        const result = await this.engine.run(ctx, this.builderQuery(key, req), options);
        return { ...result, title: e.title };
      }
      case 'service':
        if (key === 'renewals-retention') return this.renewals(ctx, e.title, req);
        if (key === 'royalty') return this.royaltyRegister(ctx, e.title, req);
        if (key === 'franchise-reporting') return this.franchiseReports(ctx, e.title, req);
        return this.branchLoad(ctx, e.title, req);
      case 'existing':
        throw AppException.badRequest(
          `Отчёт «${e.title}» уже существует: страница ${e.webPath} (не дублируется в конструкторе)`,
        );
      case 'pending':
        throw AppException.badRequest(`${e.reason.label}: ${e.reason.reason}`);
    }
  }

  // --------------------------------------------------------------------------- адаптеры

  private async renewals(
    ctx: AccessContext,
    title: string,
    req: BaseReportRunRequest,
  ): Promise<ReportResult> {
    const from = req.from ?? currentMonth();
    const to = req.to ?? today();
    const report = await this.clientWork.report(ctx, {
      from,
      to,
      ...(req.organizationId ? { organizationId: req.organizationId } : {}),
      ...(req.branchId ? { branchId: req.branchId } : {}),
    });
    const columns: ReportResultColumn[] = [
      { key: 'branch', label: 'Филиал', role: 'dimension', type: 'text' },
      { key: 'activeClients', label: 'Действующих клиентов в базе', role: 'measure', type: 'int' },
      { key: 'renewal', label: 'Продление, %', role: 'measure', type: 'percent' },
      { key: 'retention', label: 'Удержание, %', role: 'measure', type: 'percent' },
      { key: 'churn', label: 'Отток, клиентов', role: 'measure', type: 'int' },
    ];
    const toRow = (
      label: string,
      id: string | null,
      m: (typeof report)['total'],
    ): ReportResultRow => ({
      keys: { branch: id },
      values: {
        branch: label,
        activeClients: m.activeClients,
        renewal: m.renewal.percent,
        retention: m.retention.percent,
        churn: m.churn.count,
      },
    });
    const rows = report.byBranch.map((r) =>
      toRow(r.branch?.name ?? 'Без филиала', r.branch?.id ?? null, r.metrics),
    );
    return {
      dataset: 'client_work',
      title,
      generatedAt: new Date().toISOString(),
      period: report.period,
      columns,
      rows,
      totals: toRow('Итого', null, report.total).values,
      page: 1,
      pageSize: Math.max(rows.length, 1),
      totalRows: rows.length,
      notes: [
        'Продление и удержание — по ТЗ 2.4.3 (расчёт модуля клиентской работы); «Нет данных» — пустое значение',
      ],
      drillable: false,
    };
  }

  /** Реестр роялти организации за период (месяцы from..to); область и разрешение — `royalty.read`. */
  private async royaltyRegister(
    ctx: AccessContext,
    title: string,
    req: BaseReportRunRequest,
  ): Promise<ReportResult> {
    const organizationId = await resolveOrganizationForRequest(
      this.prisma,
      ctx,
      P.ROYALTY_READ,
      req.organizationId,
      { viaBranches: false },
    );
    const to = monthStart(req.to ?? today());
    const from = monthStart(req.from ?? `${to.slice(0, 4)}-01-01`);
    const items = await this.royalty.rowsForReport(ctx, organizationId, from, to);
    const columns: ReportResultColumn[] = [
      { key: 'month', label: 'Месяц', role: 'dimension', type: 'text' },
      { key: 'organization', label: 'Организация', role: 'dimension', type: 'text' },
      { key: 'status', label: 'Статус', role: 'dimension', type: 'text' },
      { key: 'model', label: 'Модель', role: 'dimension', type: 'text' },
      { key: 'fixedPart', label: 'Фикс. часть', role: 'measure', type: 'money' },
      { key: 'baseAmount', label: 'База процента', role: 'measure', type: 'money' },
      { key: 'percentPart', label: 'Процентная часть', role: 'measure', type: 'money' },
      { key: 'accrued', label: 'Начислено', role: 'measure', type: 'money' },
      { key: 'adjustments', label: 'Корректировки', role: 'measure', type: 'money' },
      { key: 'total', label: 'К оплате', role: 'measure', type: 'money' },
      { key: 'paid', label: 'Оплачено', role: 'measure', type: 'money' },
      { key: 'debt', label: 'Долг', role: 'measure', type: 'money' },
      { key: 'dueDate', label: 'Срок оплаты', role: 'dimension', type: 'text' },
      { key: 'overdue', label: 'Просрочено', role: 'dimension', type: 'text' },
    ];
    const rows: ReportResultRow[] = items.map((r) => ({
      keys: { month: r.month },
      values: {
        month: r.month.slice(0, 7),
        organization: r.organization.name,
        status:
          r.status === 'PAID'
            ? 'Оплачено'
            : r.status === 'PARTIALLY_PAID'
              ? 'Оплачено частично'
              : 'Начислено',
        model: r.model,
        fixedPart: r.fixedPart,
        baseAmount: r.baseAmount,
        percentPart: r.percentPart,
        accrued: r.accrued,
        adjustments: r.adjustments,
        total: r.total,
        paid: r.paid,
        debt: r.debt,
        dueDate: r.dueDate,
        overdue: r.overdue ? 'Да' : 'Нет',
      },
    }));
    const sumOf = (k: 'accrued' | 'adjustments' | 'total' | 'paid' | 'debt') =>
      items.reduce((acc, r) => acc + Math.round(Number(r[k]) * 100), 0) / 100;
    return {
      dataset: 'royalty',
      title,
      generatedAt: new Date().toISOString(),
      period: { from, to },
      columns,
      rows,
      totals: {
        accrued: sumOf('accrued').toFixed(2),
        adjustments: sumOf('adjustments').toFixed(2),
        total: sumOf('total').toFixed(2),
        paid: sumOf('paid').toFixed(2),
        debt: sumOf('debt').toFixed(2),
      },
      page: 1,
      pageSize: Math.max(rows.length, 1),
      totalRows: rows.length,
      notes: [
        'Роялти ведётся отдельно от долгов детей. База процента — методика royalty-base-v1 (утверждение заказчика не получено)',
      ],
      drillable: false,
    };
  }

  /** Отчёты франчайзи за период (по началу периода); область и разрешение — `franchise.reports.read`. */
  private async franchiseReports(
    ctx: AccessContext,
    title: string,
    req: BaseReportRunRequest,
  ): Promise<ReportResult> {
    const organizationId = await resolveOrganizationForRequest(
      this.prisma,
      ctx,
      P.FRANCHISE_REPORTS_READ,
      req.organizationId,
      { viaBranches: false },
    );
    const to = req.to ?? today();
    const from = req.from ?? `${to.slice(0, 4)}-01-01`;
    const items = await this.franchiseReporting.rowsForReport(ctx, organizationId, from, to);
    const columns: ReportResultColumn[] = [
      { key: 'period', label: 'Период', role: 'dimension', type: 'text' },
      { key: 'organization', label: 'Организация', role: 'dimension', type: 'text' },
      { key: 'type', label: 'Тип отчёта', role: 'dimension', type: 'text' },
      { key: 'mandatory', label: 'Обязательный', role: 'dimension', type: 'text' },
      { key: 'status', label: 'Статус', role: 'dimension', type: 'text' },
      { key: 'responsible', label: 'Ответственный', role: 'dimension', type: 'text' },
      { key: 'dueDate', label: 'Срок сдачи', role: 'dimension', type: 'text' },
      { key: 'overdue', label: 'Просрочен', role: 'dimension', type: 'text' },
      { key: 'submittedAt', label: 'Отправлен', role: 'dimension', type: 'text' },
      { key: 'reviewDueDate', label: 'Срок ответа ГО', role: 'dimension', type: 'text' },
      { key: 'hqOverdue', label: 'Ответ ГО просрочен', role: 'dimension', type: 'text' },
      { key: 'acceptedAt', label: 'Принят', role: 'dimension', type: 'text' },
    ];
    const day = (iso: string | null) => (iso ? iso.slice(0, 10) : '');
    const rows: ReportResultRow[] = items.map((r) => ({
      keys: { report: r.id },
      values: {
        period: r.periodStart.slice(0, 7),
        organization: r.organizationName,
        type: r.typeName,
        mandatory: r.mandatory ? 'Да' : 'Нет',
        status: FRANCHISE_REPORT_STATUS_LABELS[r.status],
        responsible: r.responsibleName ?? '',
        // Срок хранится как конец даты срока; в отчёте показываем саму дату срока.
        dueDate: day(new Date(new Date(r.dueAt).getTime() - 1).toISOString()),
        overdue: r.overdue ? 'Да' : 'Нет',
        submittedAt: day(r.submittedAt),
        reviewDueDate: day(r.reviewDueAt),
        hqOverdue: r.hqOverdue ? 'Да' : 'Нет',
        acceptedAt: day(r.acceptedAt),
      },
    }));
    return {
      dataset: 'franchise-reporting',
      title,
      generatedAt: new Date().toISOString(),
      period: { from, to },
      columns,
      rows,
      totals: {},
      page: 1,
      pageSize: Math.max(rows.length, 1),
      totalRows: rows.length,
      notes: [
        'Просрочка — отдельный признак (не статус); просрочка ответа головного офиса не ограничивает франчайзи (ТЗ 2.5.18)',
      ],
      drillable: false,
    };
  }

  private async branchLoad(
    ctx: AccessContext,
    title: string,
    req: BaseReportRunRequest,
  ): Promise<ReportResult> {
    const permission = P.BRANCHES_ANALYTICS_READ;
    const organizationId = await resolveOrganizationForRequest(
      this.prisma,
      ctx,
      permission,
      req.organizationId,
    );
    const f = ctx.scopeFilter(permission);
    if (!ctx.canAccessAny(permission, organizationId, f.kind === 'scoped' ? f.branchIds : []))
      throw AppException.notFound('Организация не найдена');
    const period = resolvePeriod(req.from, req.to);
    const branches = await this.prisma.branch.findMany({
      where: { organizationId, ...(req.branchId ? { id: req.branchId } : {}) },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
      take: 500,
    });
    const rows: ReportResultRow[] = [];
    for (const b of branches) {
      if (!ctx.canAccess(permission, { organizationId, branchId: b.id })) continue;
      const view = await this.capacity.capacity(ctx, b.id, period);
      const load = view.totals.load;
      rows.push({
        keys: { branch: b.id },
        values: {
          branch: b.name,
          activeHalls: view.totals.activeHalls,
          availableHours:
            view.totals.availableHours === null ? null : String(view.totals.availableHours),
          occupiedHours: String(view.totals.occupiedHours),
          freeHours: view.totals.freeHours === null ? null : String(view.totals.freeHours),
          load: load.status === 'AVAILABLE' ? String(load.percent) : null,
          loadStatus:
            load.status === 'AVAILABLE'
              ? 'Рассчитано'
              : load.status === 'NO_AVAILABLE_TIME'
                ? 'Нет доступного времени'
                : 'Нет данных',
        },
      });
    }
    if (req.branchId && rows.length === 0) throw AppException.notFound('Филиал не найден');
    const columns: ReportResultColumn[] = [
      { key: 'branch', label: 'Филиал', role: 'dimension', type: 'text' },
      { key: 'activeHalls', label: 'Действующих залов', role: 'measure', type: 'int' },
      { key: 'availableHours', label: 'Доступно, ч', role: 'measure', type: 'decimal' },
      { key: 'occupiedHours', label: 'Занято, ч', role: 'measure', type: 'decimal' },
      { key: 'freeHours', label: 'Свободно, ч', role: 'measure', type: 'decimal' },
      { key: 'load', label: 'Загрузка, %', role: 'measure', type: 'percent' },
      { key: 'loadStatus', label: 'Статус расчёта', role: 'measure', type: 'text' },
    ];
    return {
      dataset: 'capacity',
      title,
      generatedAt: new Date().toISOString(),
      period,
      columns,
      rows,
      totals: null,
      page: 1,
      pageSize: Math.max(rows.length, 1),
      totalRows: rows.length,
      notes: [
        'Доступные часы — из графика доступности залов; без графика загрузка не вычисляется (нет данных)',
      ],
      drillable: false,
    };
  }
}
