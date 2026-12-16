import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import { monthStart } from '../finance/domain/billing.js';
import type { ChildFact, RiskSnapshotRow, TimelyPaymentRow } from './domain/client-metrics.js';
import {
  childStatusAt,
  mainCategoriesSql,
  serviceActiveOn,
  serviceContinuesAfter,
  serviceRenewalDue,
  uuidList,
} from './sql-fragments.js';
import type { AnalyticsScope } from './scope.js';

export interface BaseFilter extends AnalyticsScope {
  /** Только база этого администратора. */
  adminId: string | null;
}

export interface TimelyRow extends TimelyPaymentRow {
  childId: string;
  branchId: string;
  adminId: string;
}

interface FactSqlRow {
  child_id: string;
  branch_id: string;
  admin_id: string;
  status_start: string | null;
  status_end: string | null;
  main_start: boolean;
  main_end: boolean;
  renewal_required: boolean;
  renewal_continued: boolean;
  contacted: boolean;
}

const chunk = <T>(items: readonly T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

/**
 * Set-based выборки для показателей клиентской работы (ТЗ 2.4.3, 2.3.10): один SQL на период,
 * без запросов на ребёнка. Границы суток — в зоне филиала закрепления (`branches.time_zone`).
 *
 * Закрепление «на момент T»: `valid_from <= T AND (valid_to IS NULL OR valid_to > T)`.
 */
@Injectable()
export class ClientWorkFactsRepository {
  constructor(private readonly prisma: PrismaService) {}

  private filters(f: BaseFilter): Prisma.Sql {
    const branch = f.branchIds
      ? Prisma.sql`AND cra.branch_id IN (${uuidList(f.branchIds)})`
      : Prisma.empty;
    const admin = f.adminId ? Prisma.sql`AND cra.user_id = ${f.adminId}::uuid` : Prisma.empty;
    return Prisma.sql`${branch} ${admin}`;
  }

  /** Факты по детям базы на начало периода [from, to] (включительно). */
  async loadFacts(f: BaseFilter, from: string, to: string): Promise<ChildFact[]> {
    const rows = await this.prisma.$queryRaw<FactSqlRow[]>`
      WITH a AS (
        SELECT x.child_id, x.branch_id, x.admin_id, x.t0, x.t1
        FROM (
          SELECT cra.child_id, cra.branch_id, cra.user_id AS admin_id, cra.valid_from, cra.valid_to,
            (${from}::date)::timestamp AT TIME ZONE b.time_zone AS t0,
            ((${to}::date + 1))::timestamp AT TIME ZONE b.time_zone AS t1
          FROM child_responsible_admins cra
          JOIN branches b ON b.id = cra.branch_id
          WHERE cra.organization_id = ${f.organizationId}::uuid ${this.filters(f)}
        ) x
        WHERE x.valid_from <= x.t0 AND (x.valid_to IS NULL OR x.valid_to > x.t0)
      )
      SELECT a.child_id, a.branch_id, a.admin_id,
        ${childStatusAt('ch', Prisma.sql`a.t0`)} AS status_start,
        ${childStatusAt('ch', Prisma.sql`a.t1`)} AS status_end,
        EXISTS (SELECT 1 FROM child_services cs WHERE cs.child_id = a.child_id
          AND ${serviceActiveOn('cs', Prisma.sql`${from}::date`)}) AS main_start,
        EXISTS (SELECT 1 FROM child_services cs WHERE cs.child_id = a.child_id
          AND ${serviceActiveOn('cs', Prisma.sql`${to}::date`)}) AS main_end,
        (req.pe IS NOT NULL) AS renewal_required,
        (req.pe IS NOT NULL AND EXISTS (SELECT 1 FROM child_services cs WHERE cs.child_id = a.child_id
          AND ${serviceContinuesAfter('cs', Prisma.sql`req.pe`)})) AS renewal_continued,
        EXISTS (SELECT 1 FROM child_contacts cc WHERE cc.child_id = a.child_id
          AND cc.contacted_at >= a.t0 AND cc.contacted_at < a.t1) AS contacted
      FROM a
      JOIN children ch ON ch.id = a.child_id
      LEFT JOIN LATERAL (
        SELECT MAX(cs.planned_end_date) AS pe FROM child_services cs
        WHERE cs.child_id = a.child_id AND ${serviceRenewalDue('cs', from, to)}
      ) req ON true`;
    return rows.map((r) => ({
      childId: r.child_id,
      branchId: r.branch_id,
      adminId: r.admin_id,
      statusAtStart: r.status_start,
      statusAtEnd: r.status_end,
      mainServiceAtStart: r.main_start,
      mainServiceAtEnd: r.main_end,
      renewalRequired: r.renewal_required,
      renewalContinued: r.renewal_continued,
      contacted: r.contacted,
    }));
  }

  /**
   * Своевременная оплата (ТЗ 2.3.10) за расчётный месяц `month` (YYYY-MM): по каждому начислению
   * основных услуг месяца у детей, закреплённых на конец 20-го числа (зона филиала закрепления), —
   * чистое начисление (сумма + корректировки) и поступившее к 20-му.
   *
   * Поступившее = неотозванные на конец 20-го распределения: PAYMENT — платёж с `paid_on` ≤ 20-е;
   * BALANCE (зачёт остатка) — созданные до конца 20-го. Начисление считается в филиале закрепления.
   */
  async loadTimely(f: BaseFilter, month: string): Promise<TimelyRow[]> {
    const m01 = `${month}-01`;
    const m20 = `${month}-20`;
    const rows = await this.prisma.$queryRaw<
      {
        child_id: string;
        branch_id: string;
        admin_id: string;
        charged: Prisma.Decimal;
        received: Prisma.Decimal;
      }[]
    >`
      WITH a AS (
        SELECT x.child_id, x.branch_id, x.admin_id, x.cut
        FROM (
          SELECT cra.child_id, cra.branch_id, cra.user_id AS admin_id, cra.valid_from, cra.valid_to,
            ((${m20}::date + 1))::timestamp AT TIME ZONE b.time_zone AS cut
          FROM child_responsible_admins cra
          JOIN branches b ON b.id = cra.branch_id
          WHERE cra.organization_id = ${f.organizationId}::uuid ${this.filters(f)}
        ) x
        WHERE x.valid_from <= x.cut AND (x.valid_to IS NULL OR x.valid_to > x.cut)
      )
      SELECT a.child_id, a.branch_id, a.admin_id,
        c.amount + COALESCE(adj.s, 0) AS charged,
        COALESCE(rec.s, 0) AS received
      FROM a
      JOIN charges c ON c.child_id = a.child_id AND c.branch_id = a.branch_id
        AND c.period = ${m01}::date AND c.category IN (${mainCategoriesSql()})
      LEFT JOIN LATERAL (
        SELECT SUM(ca.amount) AS s FROM charge_adjustments ca WHERE ca.charge_id = c.id
      ) adj ON true
      LEFT JOIN LATERAL (
        SELECT SUM(pa.amount) AS s
        FROM payment_allocations pa
        LEFT JOIN payments p ON p.id = pa.payment_id
        WHERE pa.charge_id = c.id
          AND (pa.revoked_at IS NULL OR pa.revoked_at > a.cut)
          AND ((pa.source = 'PAYMENT' AND p.paid_on <= ${m20}::date)
            OR (pa.source = 'BALANCE' AND pa.created_at < a.cut))
      ) rec ON true`;
    return rows.map((r) => ({
      childId: r.child_id,
      branchId: r.branch_id,
      adminId: r.admin_id,
      charged: r.charged,
      received: r.received,
    }));
  }

  /** Снимки риска организации за период по детям (только коды причин). */
  async loadSnapshots(
    organizationId: string,
    childIds: readonly string[],
    from: string,
    to: string,
  ): Promise<(RiskSnapshotRow & { childId: string })[]> {
    const out: RiskSnapshotRow[] = [];
    for (const ids of chunk([...new Set(childIds)], 2000)) {
      const rows = await this.prisma.childRiskSnapshot.findMany({
        where: {
          organizationId,
          childId: { in: ids },
          date: { gte: new Date(`${from}T00:00:00.000Z`), lte: new Date(`${to}T00:00:00.000Z`) },
        },
        select: { childId: true, date: true, reasons: true },
      });
      for (const r of rows)
        out.push({
          childId: r.childId,
          date: r.date.toISOString().slice(0, 10),
          reasons: r.reasons,
        });
    }
    return out;
  }

  /** Месяцы (YYYY-MM), 20-е число которых входит в период. */
  static timelyMonths(from: string, to: string): string[] {
    const out: string[] = [];
    let m = monthStart(from).slice(0, 7);
    const last = to.slice(0, 7);
    while (m <= last) {
      const d20 = `${m}-20`;
      if (d20 >= from && d20 <= to) out.push(m);
      const [y, mo] = m.split('-').map(Number) as [number, number];
      m = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
    }
    return out;
  }
}
