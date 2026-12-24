import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  SALE_TYPE_LABELS,
  type AdministratorSalesRow,
  type KpiPeriod,
  type TrialSalesRow,
  type TrialsAnalyticsView,
  type TrialStatus,
} from '@izumrud/shared';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { dateOnly, parseDateOnly } from '../../children-parents/shared/normalize.js';
import { D, ZERO, money } from '../../finance/domain/money.js';
import { trialMetrics, type FirstSales, type TrialFact } from '../../schedule/trial-metrics.js';
import { addDays } from '../../schedule/schedule-time.js';
import { ClientWorkMetricsService } from '../client-work-metrics.service.js';
import { resolveScope, validatePeriod } from '../scope.js';
import { RosterService } from '../../schedule/roster.service.js';
import { uuidList } from '../sql-fragments.js';
import { METHODOLOGY, cell, notConnectedCell, pendingCell, noAccessCell } from './kpi-core.js';
import { sourceScope } from './kpi-scope.js';
import type { KpiQuery } from './dashboard.service.js';

const P = PERMISSIONS;

type Facts = { fact: TrialFact; key: Record<string, [string, string]> };

const toRow = (
  key: string,
  label: string,
  facts: TrialFact[],
  sales: FirstSales,
  windowDays: number,
): TrialSalesRow => {
  const m = trialMetrics(facts, sales, windowDays);
  return {
    key,
    label,
    bookings: m.bookings,
    bookedChildren: m.bookedChildren,
    attended: m.attended,
    noShow: m.noShow,
    firstSales: m.firstSales,
    conversion: m.conversion === null ? null : m.conversion.toFixed(1),
  };
};

/**
 * Пробные, первые продажи и показатели администраторов (ТЗ 2.5.7). Только факты из `trial_bookings`,
 * `trial_offsets`, `charges`, `service_sales`; внутренней CRM/воронки нет. Конверсия — единая функция
 * `trialMetrics` (ТЗ 2.1.27). Продажи мероприятий/товаров, выполнение плана и «профессиональные качества»
 * источников не имеют — `NOT_CONNECTED` (Q-AN-07). Это явное указание этапа 7 (Q-AN-12) на 2.5.7.
 */
@Injectable()
export class TrialsAnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clientWork: ClientWorkMetricsService,
    private readonly roster: RosterService,
  ) {}

  /**
   * `opts.withAdministrators = false` — не строить таблицу администраторов (`administrators` будет пустым):
   * остальные поля не меняются. Для потребителей итогов (обзор сети ГО).
   */
  async view(
    ctx: AccessContext,
    q: KpiQuery,
    opts: { withAdministrators?: boolean } = {},
  ): Promise<TrialsAnalyticsView> {
    validatePeriod(q.from, q.to);
    const scope = await resolveScope(
      this.prisma,
      ctx,
      P.TRIALS_ANALYTICS_READ,
      q.organizationId,
      q.branchId,
    );
    const org = scope.organizationId;
    const period: KpiPeriod = { from: q.from, to: q.to };
    const settings = await this.prisma.organizationTaskSettings.findUnique({
      where: { organizationId: org },
    });
    const windowDays = settings?.trialConversionWindowDays ?? 30;

    const rows = await this.prisma.trialBooking.findMany({
      where: {
        organizationId: org,
        ...(scope.branchIds ? { branchId: { in: scope.branchIds } } : {}),
        lesson: { date: { gte: parseDateOnly(q.from), lte: parseDateOnly(q.to) } },
      },
      select: {
        id: true,
        childId: true,
        lessonId: true,
        status: true,
        price: true,
        branch: { select: { id: true, name: true } },
        coach: { select: { id: true, fullName: true } },
        group: {
          select: { id: true, name: true, direction: { select: { id: true, name: true } } },
        },
        lesson: { select: { date: true, status: true, endsAt: true } },
        charge: { select: { amount: true } },
        offset: { select: { amount: true } },
      },
    });
    const now = new Date();
    // ПО1 (ADR-088): «проведено» — по единому правилу (отмечены все дети состава), а не по времени.
    const held = await this.roster.heldLessonIds(
      this.prisma,
      rows
        .filter((r) => r.lesson.status === 'SCHEDULED' && r.lesson.endsAt <= now)
        .map((r) => r.lessonId),
      now,
    );
    const sales = await this.prisma.serviceSale.findMany({
      where: {
        childId: { in: [...new Set(rows.map((r) => r.childId))] },
        saleType: 'FIRST_SALE',
        soldAt: { gte: new Date(`${addDays(q.from, -1)}T00:00:00Z`) },
        service: { organizationId: org },
      },
      select: { childId: true, soldAt: true, branch: { select: { timeZone: true } } },
    });
    const firstSales = new Map<string, string[]>();
    for (const s of sales) {
      const tz = s.branch?.timeZone ?? 'Asia/Almaty';
      const local = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(s.soldAt);
      firstSales.set(s.childId, [...(firstSales.get(s.childId) ?? []), local]);
    }

    const items: Facts[] = rows.map((r) => ({
      fact: {
        bookingId: r.id,
        childId: r.childId,
        lessonId: r.lessonId,
        status: r.status as TrialStatus,
        lessonDate: dateOnly(r.lesson.date),
        lessonHeld: held.has(r.lessonId),
      },
      key: {
        day: [dateOnly(r.lesson.date), dateOnly(r.lesson.date)],
        branch: [r.branch.id, r.branch.name],
        coach: [r.coach.id, r.coach.fullName],
        group: [r.group?.id ?? 'none', r.group?.name ?? 'Отдельное пробное'],
        direction: [r.group?.direction.id ?? 'none', r.group?.direction.name ?? 'Без направления'],
      },
    }));
    const by = (dim: string): TrialSalesRow[] => {
      const groups = new Map<string, { label: string; facts: TrialFact[] }>();
      for (const it of items) {
        const [key, label] = it.key[dim] as [string, string];
        const g = groups.get(key) ?? { label, facts: [] };
        g.facts.push(it.fact);
        groups.set(key, g);
      }
      return [...groups.entries()]
        .map(([key, g]) => toRow(key, g.label, g.facts, firstSales, windowDays))
        .sort((a, b) =>
          dim === 'day'
            ? a.key.localeCompare(b.key)
            : b.bookings - a.bookings || a.label.localeCompare(b.label, 'ru'),
        );
    };

    // Платные пробные: начислено и зачтено — отдельно, без выручки и без смешивания с оплатами.
    const live = rows.filter((r) => r.status !== 'CANCELLED');
    let charged = ZERO;
    let offsetSum = ZERO;
    let offsetCount = 0;
    let paidCount = 0;
    for (const r of live) {
      if (r.price && D(r.price).gt(0)) paidCount++;
      if (r.charge) charged = charged.add(r.charge.amount);
      if (r.offset) {
        offsetSum = offsetSum.add(r.offset.amount);
        offsetCount++;
      }
    }

    return {
      organizationId: org,
      period,
      totals: toRow(
        'total',
        'Всего',
        items.map((i) => i.fact),
        firstSales,
        windowDays,
      ),
      byDay: by('day'),
      byBranch: by('branch'),
      byCoach: by('coach'),
      byGroup: by('group'),
      byDirection: by('direction'),
      paidTrials: {
        count: paidCount,
        charged: money(charged),
        offsetAmount: money(offsetSum),
        offsetCount,
      },
      administrators:
        opts.withAdministrators === false ? [] : await this.administrators(ctx, scope, period),
      formula: {
        numerator: `Уникальные дети с первой платной продажей («${SALE_TYPE_LABELS.FIRST_SALE}») в окне после посещённого пробного`,
        denominator: 'Уникальные дети с посещённым пробным занятием в периоде',
        windowDays,
        windowAgreed: false,
      },
      methodology: { ...METHODOLOGY.TRIAL_CONVERSION },
      notes: [
        'Разрезы: день, филиал, тренер, группа, направление (ТЗ 2.5.7). Лиды и воронки — во внешней CRM, здесь не считаются.',
        `«Первые продажи» администратора — все продажи типа «${SALE_TYPE_LABELS.FIRST_SALE}» за период по снимку ответственного администратора; в конверсии — только после посещённого пробного.`,
        'Платные пробные: «начислено» и «зачтено в абонемент» — разные суммы, выручкой не являются (ТЗ 2.5.4).',
      ],
    };
  }

  private async administrators(
    ctx: AccessContext,
    scope: { organizationId: string; branchIds: string[] | null },
    period: KpiPeriod,
  ): Promise<AdministratorSalesRow[]> {
    const org = scope.organizationId;
    const branch = scope.branchIds
      ? Prisma.sql`AND ss.branch_id IN (${uuidList(scope.branchIds)})`
      : Prisma.empty;
    const sales = await this.prisma.$queryRaw<
      { admin_id: string | null; branch_id: string | null; n: bigint; amount: Prisma.Decimal }[]
    >(Prisma.sql`
      SELECT ss.responsible_admin_id AS admin_id, ss.branch_id, COUNT(*) AS n, SUM(ss.final_price) AS amount
      FROM service_sales ss
      JOIN child_services cs ON cs.id = ss.service_id
      LEFT JOIN branches b ON b.id = ss.branch_id
      WHERE cs.organization_id = ${org}::uuid AND ss.sale_type = 'FIRST_SALE' ${branch}
        AND (ss.sold_at AT TIME ZONE COALESCE(b.time_zone, 'Asia/Almaty'))::date
          BETWEEN ${period.from}::date AND ${period.to}::date
      GROUP BY 1, 2`);

    const cwScope = await sourceScope(this.prisma, ctx, P.CLIENT_WORK_ANALYTICS_READ, scope);
    const cw = cwScope
      ? await this.clientWork.reportFor({ ...cwScope, adminId: null }, period.from, period.to)
      : null;

    const adminIds = new Set<string>();
    for (const s of sales) if (s.admin_id) adminIds.add(s.admin_id);
    for (const a of cw?.byAdmin ?? []) if (a.admin) adminIds.add(a.admin.id);
    const users = adminIds.size
      ? await this.prisma.user.findMany({
          where: { id: { in: [...adminIds] } },
          select: { id: true, fullName: true },
        })
      : [];
    const nameOf = new Map(users.map((u) => [u.id, u.fullName]));

    const na = (reason: string) => notConnectedCell(reason, 'Q-AN-07');
    return [...adminIds]
      .map((id): AdministratorSalesRow => {
        const mine = sales.filter((s) => s.admin_id === id);
        const m = cw?.byAdmin.find((a) => a.admin?.id === id)?.metrics;
        return {
          adminId: id,
          fullName: nameOf.get(id) ?? id,
          branchId: mine.find((s) => s.branch_id)?.branch_id ?? null,
          firstSales: mine.reduce((sum, s) => sum + Number(s.n), 0),
          firstSalesAmount: money(mine.reduce((sum, s) => sum.add(s.amount), ZERO)),
          renewal: !cw
            ? noAccessCell()
            : cell(m?.renewal.percent ?? null, 'Нет детей на продление'),
          turnover: pendingCell(
            'Q-AN-01',
            'Оборот основных услуг: методика на согласовании с заказчиком',
          ),
          planFulfilment: na('Выполнение плана продаж: источника плана для администратора нет'),
          eventSales: na('Продажи мероприятий: сущности нет в ТЗ и системе'),
          goodsSales: na('Продажи товаров: сущности нет в ТЗ и системе'),
          professionalQualities: na('Профессиональные качества: источника данных нет'),
        };
      })
      .sort((a, b) => a.fullName.localeCompare(b.fullName, 'ru'));
  }
}
