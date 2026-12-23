import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  type KpiChildDrillCard,
  type KpiChildDrillResult,
  type KpiChildDrillRow,
  type KpiPeriod,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { ClientWorkFactsRepository } from '../client-work-facts.repository.js';
import { resolveFact, uniqueChildren, type ResolvedFact } from '../domain/client-metrics.js';
import { validatePeriod } from '../scope.js';
import { KpiDashboardService, type KpiQuery } from './dashboard.service.js';
import { activeChildrenFrom } from './kpi-sql.js';
import { sourceScope } from './kpi-scope.js';

const P = PERMISSIONS;

/**
 * Детализация карточек «действующие дети», «продление», «удержание», «отток» (ТЗ 2.5.2, 2.4.3: «переход к
 * списку детей»). Те же функции и фильтры, что у карточки: число строк = знаменатель карточки. Выдаются
 * только код ребёнка и признак (без ФИО, ИИН, контактов — CLAUDE.md п. 5).
 */
@Injectable()
export class KpiChildDrillService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly dashboard: KpiDashboardService,
    private readonly facts: ClientWorkFactsRepository,
  ) {}

  async drill(
    ctx: AccessContext,
    card: KpiChildDrillCard,
    q: KpiQuery & { page?: number; pageSize?: number },
  ): Promise<KpiChildDrillResult> {
    validatePeriod(q.from, q.to);
    const base = await this.dashboard.baseScope(ctx, q);
    const period: KpiPeriod = { from: q.from, to: q.to };
    const page = Math.max(q.page ?? 1, 1);
    const pageSize = Math.min(Math.max(q.pageSize ?? 50, 1), 200);

    if (card === 'active-children') {
      const scope = await sourceScope(this.prisma, ctx, P.CHILDREN_READ, base);
      if (!scope) throw AppException.forbidden();
      const from = activeChildrenFrom(scope.organizationId, scope.branchIds, period.to);
      const [count, rows] = await Promise.all([
        this.prisma.$queryRaw<{ n: bigint }[]>(
          Prisma.sql`SELECT COUNT(DISTINCT ch.id) AS n ${from}`,
        ),
        this.prisma.$queryRaw<{ id: string; code: string; branch_id: string }[]>(
          Prisma.sql`SELECT DISTINCT ON (ch.code, ch.id) ch.id, ch.code, cb.branch_id ${from}
            ORDER BY ch.code, ch.id, cb.branch_id LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
        ),
      ]);
      return {
        card,
        period,
        total: Number(count[0]?.n ?? 0),
        flagged: null,
        page,
        pageSize,
        rows: rows.map((r) => ({
          childId: r.id,
          childCode: r.code,
          branchId: r.branch_id,
          flag: null,
        })),
      };
    }

    const scope = await sourceScope(this.prisma, ctx, P.CLIENT_WORK_ANALYTICS_READ, base);
    if (!scope) throw AppException.forbidden();
    const resolved = (
      await this.facts.loadFacts({ ...scope, adminId: null }, period.from, period.to)
    ).map(resolveFact);
    const unique = uniqueChildren(resolved);
    const pick: Record<
      string,
      { keep: (f: ResolvedFact) => boolean; flag: (f: ResolvedFact) => boolean | null }
    > = {
      renewal: { keep: (f) => f.renewalRequired, flag: (f) => f.renewalContinued },
      retention: { keep: (f) => f.activeAtStart, flag: (f) => f.activeAtEnd },
      churn: { keep: (f) => f.activeAtStart && !f.activeAtEnd, flag: () => null },
    };
    const sel = pick[card];
    if (!sel) throw AppException.notFound('Неизвестная карточка');
    const selected = unique.filter(sel.keep);
    const codes = selected.length
      ? await this.prisma.child.findMany({
          where: {
            id: { in: selected.map((f) => f.childId) },
            organizationId: base.organizationId,
          },
          select: { id: true, code: true },
        })
      : [];
    const codeOf = new Map(codes.map((c) => [c.id, c.code]));
    const all: KpiChildDrillRow[] = selected
      .map((f) => ({
        childId: f.childId,
        childCode: codeOf.get(f.childId) ?? '',
        branchId: f.branchId,
        flag: sel.flag(f),
      }))
      .sort((a, b) => a.childCode.localeCompare(b.childCode) || a.childId.localeCompare(b.childId));
    return {
      card,
      period,
      total: all.length,
      flagged: card === 'churn' ? null : all.filter((r) => r.flag === true).length,
      page,
      pageSize,
      rows: all.slice((page - 1) * pageSize, page * pageSize),
    };
  }
}
