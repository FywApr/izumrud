import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  type ClientWorkReport,
  type KpiBranchRow,
  type KpiBranchTable,
  type KpiCard,
  type KpiDashboard,
  type KpiDrill,
  type KpiGroupRow,
  type KpiGroupTable,
  type KpiPeriod,
  type ReportQuery,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { CapacityService } from '../../branches/capacity.service.js';
import { ReportEngineService } from '../reports/report-engine.service.js';
import { ClientWorkMetricsService } from '../client-work-metrics.service.js';
import type { BaseFilter } from '../client-work-facts.repository.js';
import { resolveScope, validatePeriod, type AnalyticsScope } from '../scope.js';
import { serviceContinuesAfter, serviceRenewalDue, uuidList } from '../sql-fragments.js';
import {
  METHODOLOGY,
  buildCard,
  cell,
  noAccessCell,
  noAccessValue,
  pendingCell,
  pendingValue,
  previousPeriod,
  ratioPercent,
  ratioValue,
  type CardInit,
  type CardValue,
  type MethodologyKey,
} from './kpi-core.js';
import { activeChildrenFrom, type RenewalRow } from './kpi-sql.js';
import { isDenied, sourceScope } from './kpi-scope.js';

const P = PERMISSIONS;

export interface KpiQuery {
  from: string;
  to: string;
  organizationId?: string;
  branchId?: string;
}

type Totals = Record<string, string | number | null>;

const methodology = (key: MethodologyKey) => ({ ...METHODOLOGY[key] });

/** Ссылка на детализацию каталога: итог детализации = значение карточки. */
export function reportDrill(label: string, query: ReportQuery, measure: string): KpiDrill {
  return {
    label,
    target: {
      kind: 'REPORT_DRILL',
      endpoint: '/reports/drill',
      request: { query, rowKeys: {}, measure },
    },
  };
}

/**
 * Управленческая панель KPI (ТЗ 2.5.2). Карточки строятся из существующих расчётов:
 *  - деньги, посещаемость, остатки — набор данных каталога (`ReportEngineService`): значение карточки и
 *    детализация — один и тот же запрос;
 *  - продление, удержание, отток — `ClientWorkMetricsService` (ТЗ 2.4.3, ADR-055);
 *  - заполняемость групп, загрузка залов — `CapacityService` (ТЗ 2.1.16, 2.1.19);
 *  - «действующие дети» — общие фрагменты `sql-fragments.ts`.
 * Показатели с неутверждённой методикой отдаются без числа (`METHODOLOGY_PENDING`, ID вопроса).
 * Значение карточки раскрывается только при праве источника в области пользователя (иначе `NO_ACCESS`).
 */
@Injectable()
export class KpiDashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly engine: ReportEngineService,
    private readonly clientWork: ClientWorkMetricsService,
    private readonly capacity: CapacityService,
  ) {}

  // ------------------------------------------------------------------ область и период

  async baseScope(ctx: AccessContext, q: Pick<KpiQuery, 'organizationId' | 'branchId'>) {
    return resolveScope(this.prisma, ctx, P.ANALYTICS_KPI_READ, q.organizationId, q.branchId);
  }

  async branchesOf(scope: AnalyticsScope) {
    return this.prisma.branch.findMany({
      where: {
        organizationId: scope.organizationId,
        status: { not: 'ARCHIVED' },
        ...(scope.branchIds ? { id: { in: scope.branchIds } } : {}),
      },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
  }

  /** Запрос каталога для области: филиалы сужают набор данных измерением «филиал». */
  reportQuery(
    scope: AnalyticsScope,
    dataset: string,
    measures: string[],
    period: KpiPeriod,
    rows?: string[],
  ): ReportQuery {
    return {
      dataset,
      measures,
      ...(rows ? { rows } : {}),
      period,
      organizationId: scope.organizationId,
      filters: scope.branchIds ? [{ dimension: 'branch', op: 'in', value: scope.branchIds }] : [],
    };
  }

  /** Итоги запроса каталога; `null` — нет права/области (карточка «Нет доступа»). */
  async totals(ctx: AccessContext, query: ReportQuery): Promise<Totals | null> {
    try {
      return (await this.engine.run(ctx, query)).totals ?? {};
    } catch (e) {
      if (isDenied(e)) return null;
      throw e;
    }
  }

  // ------------------------------------------------------------------ карточки

  /**
   * `opts.cards` — построить только перечисленные карточки (остальные не считаются и в ответ не попадают);
   * `opts.withPrevious = false` — не считать предыдущий период (поля `previous`/`delta` карточек будут пустыми).
   * Значение, статус, компоненты и причина построенных карточек от параметров не зависят.
   * Нужно потребителям, которым нужны отдельные карточки (обзор сети ГО), а не вся панель.
   */
  async dashboard(
    ctx: AccessContext,
    q: KpiQuery,
    opts: { cards?: readonly string[]; withPrevious?: boolean } = {},
  ): Promise<KpiDashboard> {
    validatePeriod(q.from, q.to);
    const base = await this.baseScope(ctx, q);
    const period: KpiPeriod = { from: q.from, to: q.to };
    const prev = previousPeriod(period);
    const cardPrev: KpiPeriod | null = opts.withPrevious === false ? null : prev;
    const wanted = (code: string): boolean => !opts.cards || opts.cards.includes(code);
    const skipped = (): Promise<KpiCard | null> => Promise.resolve(null);
    const cw = new Map<string, Promise<ClientWorkReport | null>>();
    const clientWorkFor = (p: KpiPeriod) => {
      const key = `${p.from}:${p.to}`;
      if (!cw.has(key)) cw.set(key, this.clientWorkReport(ctx, base, p));
      return cw.get(key) as Promise<ClientWorkReport | null>;
    };

    const built = await Promise.all([
      wanted('ACTIVE_CHILDREN')
        ? this.card(
            {
              code: 'ACTIVE_CHILDREN',
              label: 'Действующие дети',
              unit: 'COUNT',
              source:
                'children, child_branches, child_services, child_status_history (на конец периода)',
              methodology: methodology('ACTIVE_CHILDREN'),
              drills: [this.listDrill('active-children', base, period)],
            },
            period,
            cardPrev,
            (p) => this.activeChildren(ctx, base, p),
          )
        : skipped(),
      wanted('NEW_CLIENTS')
        ? this.card(
            {
              code: 'NEW_CLIENTS',
              label: 'Новые клиенты',
              unit: 'COUNT',
              source: 'Методика не утверждена',
              methodology: methodology('NEW_CLIENTS'),
            },
            period,
            null,
            async () =>
              pendingValue(
                'Определение «нового клиента» на согласовании с заказчиком; число не выводится. Первые продажи — в аналитике пробных /analytics/trials',
              ),
          )
        : skipped(),
      wanted('RENEWAL')
        ? this.card(
            {
              code: 'RENEWAL',
              label: 'Продление',
              unit: 'PERCENT',
              source: 'Работа с клиентами (ТЗ 2.4.3): ответственные администраторы, услуги детей',
              methodology: methodology('RENEWAL'),
              drills: [this.listDrill('renewal', base, period)],
            },
            period,
            cardPrev,
            async (p) => {
              const r = await clientWorkFor(p);
              if (!r) return noAccessValue();
              const m = r.total.renewal;
              return m.status === 'OK'
                ? ratioValue(m.numerator ?? 0, m.denominator ?? 0, [
                    'Продлили',
                    'Требовалось продление',
                  ])
                : {
                    status: 'NO_DATA',
                    value: null,
                    reason: 'Нет детей, которым требовалось продление',
                  };
            },
          )
        : skipped(),
      wanted('RETENTION')
        ? this.card(
            {
              code: 'RETENTION',
              label: 'Удержание',
              unit: 'PERCENT',
              source:
                'Работа с клиентами (ТЗ 2.4.3): ответственные администраторы, история статусов, услуги детей',
              methodology: methodology('RETENTION'),
              drills: [this.listDrill('retention', base, period)],
            },
            period,
            cardPrev,
            async (p) => {
              const r = await clientWorkFor(p);
              if (!r) return noAccessValue();
              const m = r.total.retention;
              if (m.status !== 'OK')
                return { status: 'NO_DATA', value: null, reason: 'Нулевая база на начало периода' };
              const v = ratioValue(m.numerator ?? 0, m.denominator ?? 0, [
                'Остались на конец',
                'База на начало',
              ]);
              v.components = [
                ...(v.components ?? []),
                { key: 'targetPercent', label: 'Цель удержания, %', value: m.targetPercent },
              ];
              return v;
            },
          )
        : skipped(),
      wanted('CHURN')
        ? this.card(
            {
              code: 'CHURN',
              label: 'Отток',
              unit: 'COUNT',
              source: 'client_work (ТЗ 2.4.3)',
              methodology: methodology('CHURN'),
              drills: [this.listDrill('churn', base, period)],
            },
            period,
            cardPrev,
            async (p) => {
              const r = await clientWorkFor(p);
              if (!r) return noAccessValue();
              const c = r.total.churn;
              return c.status === 'OK'
                ? {
                    status: 'OK',
                    value: String(c.count),
                    components: [{ key: 'percent', label: 'Доля базы, %', value: c.percent }],
                  }
                : { status: 'NO_DATA', value: null, reason: 'Нулевая база на начало периода' };
            },
          )
        : skipped(),
      wanted('MAIN_SERVICES_TURNOVER')
        ? this.card(
            {
              code: 'MAIN_SERVICES_TURNOVER',
              label: 'Оборот основных услуг',
              unit: 'MONEY_KZT',
              source: 'Методика не утверждена',
              methodology: methodology('TURNOVER'),
            },
            period,
            null,
            async () =>
              pendingValue(
                'На согласовании с заказчиком: начисления или оплаты, состав категорий; число не выводится',
              ),
          )
        : skipped(),
      wanted('DEBT') ? this.debtCard(ctx, base, period, cardPrev) : skipped(),
      wanted('AVG_ATTENDANCE') ? this.attendanceCard(ctx, base, period, cardPrev) : skipped(),
      wanted('GROUP_FILL') ? this.groupFillCard(ctx, base, period) : skipped(),
      wanted('FOT') ? this.fotCard(ctx, base, period, cardPrev) : skipped(),
    ]);
    const cards = built.filter((c): c is KpiCard => c !== null);

    return {
      organizationId: base.organizationId,
      branchId: q.branchId ?? null,
      period,
      previousPeriod: prev,
      cards,
      notes: [
        'Карточки считаются по одной организации; сеть как сумма организаций не выводится: методика на согласовании с заказчиком.',
        'Динамика — сравнение с предыдущим периодом той же длины (целые месяцы — с предыдущими целыми месяцами).',
        'Начислено, оплачено, оборот, задолженность и остатки счетов не смешиваются (ТЗ 2.5.4).',
      ],
      computedAt: new Date().toISOString(),
    };
  }

  /** Построение карточки: текущий период + предыдущий + дельта. */
  async card(
    init: Omit<CardInit, 'period'>,
    period: KpiPeriod,
    prev: KpiPeriod | null,
    fn: (p: KpiPeriod) => Promise<CardValue>,
  ): Promise<KpiCard> {
    const [cur, before] = await Promise.all([fn(period), prev ? fn(prev) : Promise.resolve(null)]);
    return buildCard(
      { ...init, period },
      cur,
      prev && before ? { period: prev, result: before } : null,
    );
  }

  listDrill(card: string, scope: AnalyticsScope, period: KpiPeriod): KpiDrill {
    const labels: Record<string, string> = {
      'active-children': 'Список действующих детей',
      renewal: 'Дети, которым требовалось продление',
      retention: 'База на начало периода (кто остался)',
      churn: 'Список ушедших детей',
    };
    return {
      label: labels[card] ?? card,
      target: {
        kind: 'LIST',
        endpoint: `/analytics/dashboard/drill/${card}`,
        params: {
          from: period.from,
          to: period.to,
          organizationId: scope.organizationId,
          ...(scope.branchIds && scope.branchIds.length === 1
            ? { branchId: scope.branchIds[0] as string }
            : {}),
        },
      },
    };
  }

  // ------------------------------------------------------------------ расчёты карточек

  /** Продление/удержание/отток — для области панели и права `client_work.analytics.read`. */
  private async clientWorkReport(
    ctx: AccessContext,
    base: AnalyticsScope,
    p: KpiPeriod,
  ): Promise<ClientWorkReport | null> {
    const scope = await sourceScope(this.prisma, ctx, P.CLIENT_WORK_ANALYTICS_READ, base);
    if (!scope) return null;
    const filter: BaseFilter = { ...scope, adminId: null };
    return this.clientWork.reportFor(filter, p.from, p.to);
  }

  /** Число действующих детей (ребёнок — один раз) на конец периода. */
  async activeChildrenCount(scope: AnalyticsScope, to: string): Promise<number> {
    const rows = await this.prisma.$queryRaw<{ n: bigint }[]>(
      Prisma.sql`SELECT COUNT(DISTINCT ch.id) AS n ${activeChildrenFrom(scope.organizationId, scope.branchIds, to)}`,
    );
    return Number(rows[0]?.n ?? 0);
  }

  private async activeChildren(
    ctx: AccessContext,
    base: AnalyticsScope,
    p: KpiPeriod,
  ): Promise<CardValue> {
    const scope = await sourceScope(this.prisma, ctx, P.CHILDREN_READ, base);
    if (!scope) return noAccessValue();
    return { status: 'OK', value: String(await this.activeChildrenCount(scope, p.to)) };
  }

  private async debtCard(
    ctx: AccessContext,
    base: AnalyticsScope,
    period: KpiPeriod,
    prev: KpiPeriod | null,
  ): Promise<KpiCard> {
    const scope = await sourceScope(this.prisma, ctx, P.FINANCE_REPORTS_READ, base);
    const query = (p: KpiPeriod) => this.reportQuery(scope ?? base, 'debts', ['debt'], p);
    return this.card(
      {
        code: 'DEBT',
        label: 'Задолженность',
        unit: 'MONEY_KZT',
        source: 'Набор данных «Задолженность на дату» на конец периода — журнал лицевых счетов',
        methodology: methodology('DEBT'),
        drills: scope ? [reportDrill('Начисления с задолженностью', query(period), 'debt')] : [],
      },
      period,
      prev,
      async (p) => {
        if (!scope) return noAccessValue();
        const t = await this.totals(ctx, query(p));
        return t ? { status: 'OK', value: String(t.debt) } : noAccessValue();
      },
    );
  }

  private async attendanceCard(
    ctx: AccessContext,
    base: AnalyticsScope,
    period: KpiPeriod,
    prev: KpiPeriod | null,
  ): Promise<KpiCard> {
    const scope = await sourceScope(this.prisma, ctx, P.ATTENDANCE_READ, base);
    const query = (p: KpiPeriod) =>
      this.reportQuery(scope ?? base, 'attendance', ['marks', 'present'], p);
    const drillQuery = (p: KpiPeriod, measure: string) => ({
      ...query(p),
      measures: [measure],
    });
    return this.card(
      {
        code: 'AVG_ATTENDANCE',
        label: 'Средняя посещаемость',
        unit: 'PERCENT',
        source:
          'Набор данных «Посещаемость» (отметки проведённых занятий) — как вкладка «Мощность» филиала',
        methodology: methodology('ATTENDANCE'),
        drills: scope
          ? [
              reportDrill('Все отметки периода', drillQuery(period, 'marks'), 'marks'),
              reportDrill('Отметки «Присутствовал»', drillQuery(period, 'present'), 'present'),
            ]
          : [],
      },
      period,
      prev,
      async (p) => {
        if (!scope) return noAccessValue();
        const t = await this.totals(ctx, query(p));
        if (!t) return noAccessValue();
        return ratioValue(Number(t.present), Number(t.marks), ['Присутствовали', 'Всего отметок']);
      },
    );
  }

  private async groupFillCard(
    ctx: AccessContext,
    base: AnalyticsScope,
    period: KpiPeriod,
  ): Promise<KpiCard> {
    const scope = await sourceScope(this.prisma, ctx, P.BRANCHES_ANALYTICS_READ, base);
    return this.card(
      {
        code: 'GROUP_FILL',
        label: 'Заполняемость групп',
        unit: 'PERCENT',
        source: 'Лимиты активных групп и действующие услуги на момент запроса',
        methodology: {
          ...methodology('GROUP_FILL'),
          text: `${METHODOLOGY.GROUP_FILL.text} Состояние на текущий момент: история записей по датам не хранится, динамика не рассчитывается.`,
        },
      },
      period,
      null,
      async () => {
        if (!scope) return noAccessValue();
        const branches = await this.branchesOf(scope);
        const facts = await this.capacity.factsFor(
          branches.map((b) => b.id),
          period.from,
          period.to,
        );
        let capacity = 0;
        let enrolled = 0;
        for (const f of facts.values()) {
          capacity += f.groups.capacity;
          enrolled += f.groups.enrollments;
        }
        return ratioValue(enrolled, capacity, ['Записей в группах', 'Σ лимитов групп']);
      },
    );
  }

  private async fotCard(
    ctx: AccessContext,
    base: AnalyticsScope,
    period: KpiPeriod,
    prev: KpiPeriod | null,
  ): Promise<KpiCard> {
    const org = base.organizationId;
    const allowed =
      ctx.canAccess(P.PAYROLL_READ, { organizationId: org }) &&
      ctx.canAccess(P.ANALYTICS_FOT_READ, { organizationId: org });
    const query = (p: KpiPeriod) =>
      this.reportQuery({ organizationId: org, branchIds: null }, 'payroll_fot', ['accrued'], p);
    return this.card(
      {
        code: 'FOT',
        label: 'ФОТ',
        unit: 'MONEY_KZT',
        source: 'Набор данных «ФОТ»: ведомости утверждённых и выплаченных периодов',
        methodology: methodology('FOT'),
        drills:
          allowed && base.branchIds === null
            ? [reportDrill('Ведомости периода', query(period), 'accrued')]
            : [],
      },
      period,
      prev,
      async (p) => {
        if (!allowed)
          return noAccessValue('Нужны payroll.read и analytics.fot.read на уровне организации');
        if (base.branchIds !== null)
          return pendingValue('ФОТ по филиалам: правило отнесения на согласовании с заказчиком');
        const t = await this.totals(ctx, query(p));
        return t ? { status: 'OK', value: String(t.accrued) } : noAccessValue();
      },
    );
  }

  // ------------------------------------------------------------------ таблица филиалов

  async branchTable(ctx: AccessContext, q: KpiQuery): Promise<KpiBranchTable> {
    validatePeriod(q.from, q.to);
    const base = await this.baseScope(ctx, q);
    const period: KpiPeriod = { from: q.from, to: q.to };
    const branches = await this.branchesOf(base);
    const ids = branches.map((b) => b.id);
    const [children, capacity, cwReport, att, debt] = await Promise.all([
      this.activeChildrenByBranch(ctx, base, ids, period.to),
      (async () => {
        const s = await sourceScope(this.prisma, ctx, P.BRANCHES_ANALYTICS_READ, base);
        return s ? this.capacity.factsFor(ids, period.from, period.to) : null;
      })(),
      this.clientWorkReport(ctx, base, period),
      this.byBranchTotals(ctx, base, 'attendance', ['marks', 'present'], period),
      this.byBranchTotals(ctx, base, 'debts', ['debt'], period),
    ]);

    const rows: KpiBranchRow[] = branches.map((b) => {
      const f = capacity?.get(b.id);
      const load = f?.totals.load;
      const cw = cwReport?.byBranch.find((x) => x.branch?.id === b.id)?.metrics;
      const a = att?.get(b.id);
      const d = debt?.get(b.id);
      return {
        branchId: b.id,
        name: b.name,
        analyticsPath: `/analytics/branches/${b.id}`,
        children: children ? cell(children.get(b.id) ?? 0) : noAccessCell(),
        groups: f ? cell(f.groups.count) : noAccessCell(),
        avgLoad: !f
          ? noAccessCell()
          : load?.status === 'AVAILABLE'
            ? cell(load.percent.toFixed(1))
            : cell(null, load?.status === 'NO_DATA' ? load.reason : 'Нет доступного времени залов'),
        mainServicesTurnover: pendingCell(
          'Q-AN-01',
          'Оборот основных услуг: методика на согласовании с заказчиком',
        ),
        renewal: !cwReport
          ? noAccessCell()
          : cell(cw?.renewal.percent ?? null, 'Нет детей, которым требовалось продление'),
        retention: !cwReport
          ? noAccessCell()
          : cell(cw?.retention.percent ?? null, 'Нулевая база на начало периода'),
        attendance: !att
          ? noAccessCell()
          : cell(
              a ? ratioPercent(Number(a.present), Number(a.marks)) : null,
              'Нет отметок посещаемости',
            ),
        debt: !debt ? noAccessCell() : cell(d ? String(d.debt) : '0.00'),
      };
    });
    return {
      organizationId: base.organizationId,
      period,
      rows,
      notes: [
        'Ребёнок с услугами в двух филиалах учитывается в каждом; в организации — один раз (карточки панели).',
        'Оборот основных услуг не выводится до утверждения методики.',
      ],
    };
  }

  private async activeChildrenByBranch(
    ctx: AccessContext,
    base: AnalyticsScope,
    branchIds: string[],
    to: string,
  ): Promise<Map<string, number> | null> {
    const scope = await sourceScope(this.prisma, ctx, P.CHILDREN_READ, base);
    if (!scope || branchIds.length === 0) return scope ? new Map() : null;
    const ids = scope.branchIds ? branchIds.filter((x) => scope.branchIds?.includes(x)) : branchIds;
    const rows = await this.prisma.$queryRaw<{ branch_id: string; n: bigint }[]>(
      Prisma.sql`SELECT cb.branch_id, COUNT(DISTINCT ch.id) AS n
        ${activeChildrenFrom(scope.organizationId, ids, to)} GROUP BY cb.branch_id`,
    );
    return new Map(rows.map((r) => [r.branch_id, Number(r.n)]));
  }

  /** Итоги набора данных по филиалам (через каталог); null — нет доступа. */
  private async byBranchTotals(
    ctx: AccessContext,
    base: AnalyticsScope,
    dataset: string,
    measures: string[],
    period: KpiPeriod,
  ): Promise<Map<string, Totals> | null> {
    const permission = dataset === 'attendance' ? P.ATTENDANCE_READ : P.FINANCE_REPORTS_READ;
    const scope = await sourceScope(this.prisma, ctx, permission, base);
    if (!scope) return null;
    try {
      const res = await this.engine.run(
        ctx,
        this.reportQuery(scope, dataset, measures, period, ['branch']),
      );
      return new Map(res.rows.map((r) => [r.keys.branch as string, r.values as Totals]));
    } catch (e) {
      if (isDenied(e)) return null;
      throw e;
    }
  }

  // ------------------------------------------------------------------ таблица групп

  async groupTable(
    ctx: AccessContext,
    q: KpiQuery & { page?: number; pageSize?: number },
  ): Promise<KpiGroupTable> {
    validatePeriod(q.from, q.to);
    const base = await this.baseScope(ctx, q);
    const period: KpiPeriod = { from: q.from, to: q.to };
    const capScope = await sourceScope(this.prisma, ctx, P.BRANCHES_ANALYTICS_READ, base);
    if (!capScope) throw AppException.forbidden();
    const page = Math.max(q.page ?? 1, 1);
    const pageSize = Math.min(Math.max(q.pageSize ?? 50, 1), 200);
    const where: Prisma.GroupWhereInput = {
      organizationId: base.organizationId,
      status: 'ACTIVE',
      branch: { status: { not: 'ARCHIVED' } },
      ...(capScope.branchIds ? { branchId: { in: capScope.branchIds } } : {}),
    };
    const [total, groups] = await Promise.all([
      this.prisma.group.count({ where }),
      this.prisma.group.findMany({
        where,
        select: {
          id: true,
          name: true,
          capacity: true,
          coach: { select: { id: true, fullName: true } },
          branch: { select: { id: true, name: true } },
          _count: { select: { services: { where: { status: 'ACTIVE' } } } },
        },
        orderBy: [{ branch: { name: 'asc' } }, { name: 'asc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    const groupIds = groups.map((g) => g.id);
    const [att, renewal] = await Promise.all([
      this.groupAttendance(ctx, base, period, groupIds),
      this.groupRenewal(ctx, base, period, groupIds),
    ]);
    const rows: KpiGroupRow[] = groups.map((g) => {
      const enrolled = g._count.services;
      const a = att?.get(g.id);
      const r = renewal?.get(g.id);
      return {
        groupId: g.id,
        name: g.name,
        coach: g.coach,
        branch: g.branch,
        children: cell(enrolled),
        limit: cell(g.capacity),
        peakLoad: pendingCell('Q-AN-01', '«Пиковая загрузка» не определена в ТЗ'),
        avgAttendance: !att
          ? noAccessCell()
          : cell(a ? ratioPercent(a.present, a.marks) : null, 'Нет отметок посещаемости в периоде'),
        renewal: !renewal
          ? noAccessCell()
          : cell(
              r && r.required > 0 ? ratioPercent(r.continued, r.required) : null,
              'Нет детей, которым требовалось продление',
            ),
        turnover: pendingCell(
          'Q-AN-01',
          'Оборот группы: методика оборота основных услуг на согласовании с заказчиком',
        ),
        freePlaces: cell(Math.max(g.capacity - enrolled, 0)),
      };
    });
    return {
      organizationId: base.organizationId,
      branchId: q.branchId ?? null,
      period,
      rows,
      page,
      pageSize,
      total,
    };
  }

  private async groupAttendance(
    ctx: AccessContext,
    base: AnalyticsScope,
    period: KpiPeriod,
    groupIds: string[],
  ): Promise<Map<string, { marks: number; present: number }> | null> {
    const scope = await sourceScope(this.prisma, ctx, P.ATTENDANCE_READ, base);
    if (!scope) return null;
    if (groupIds.length === 0) return new Map();
    try {
      const query = this.reportQuery(scope, 'attendance', ['marks', 'present'], period, ['group']);
      query.filters = [...(query.filters ?? []), { dimension: 'group', op: 'in', value: groupIds }];
      const res = await this.engine.run(ctx, query);
      return new Map(
        res.rows.map((r) => [
          r.keys.group as string,
          { marks: Number(r.values.marks), present: Number(r.values.present) },
        ]),
      );
    } catch (e) {
      if (isDenied(e)) return null;
      throw e;
    }
  }

  /** Продление группы: те же правила ТЗ 2.4.3 (`sql-fragments`), срез по группе услуги. */
  private async groupRenewal(
    ctx: AccessContext,
    base: AnalyticsScope,
    period: KpiPeriod,
    groupIds: string[],
  ): Promise<Map<string, { required: number; continued: number }> | null> {
    const scope = await sourceScope(this.prisma, ctx, P.CLIENT_WORK_ANALYTICS_READ, base);
    if (!scope) return null;
    if (groupIds.length === 0) return new Map();
    const rows = await this.prisma.$queryRaw<RenewalRow[]>(Prisma.sql`
      WITH req AS (
        SELECT cs.group_id, cs.child_id, MAX(cs.planned_end_date) AS pe
        FROM child_services cs
        WHERE cs.organization_id = ${base.organizationId}::uuid
          AND cs.group_id IN (${uuidList(groupIds)})
          AND ${serviceRenewalDue('cs', period.from, period.to)}
        GROUP BY cs.group_id, cs.child_id)
      SELECT req.group_id, COUNT(*) AS required,
        COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM child_services c2
          WHERE c2.child_id = req.child_id AND ${serviceContinuesAfter('c2', Prisma.sql`req.pe`)})) AS continued
      FROM req GROUP BY req.group_id`);
    return new Map(
      rows.map((r) => [
        r.group_id,
        { required: Number(r.required), continued: Number(r.continued) },
      ]),
    );
  }
}
